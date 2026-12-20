import React, { useEffect, useRef, useState } from "react";
import { AlertTriangle, ArrowLeft, Camera, Check, CheckCircle2, Copy, Loader2, ScanLine, ShieldAlert, Sparkles, Upload } from "lucide-react";
import * as pdfjsLib from "pdfjs-dist";
import pdfWorkerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import { Vehicle, ServiceRecord, FuelRecord, MaintenanceCategory } from "../../types";
import { requestEstimateAuditAi, requestReceiptOcr, type EstimateAuditAiResponse } from "../../api";
import { SERVICE_WORK_CATALOG } from "../serviceWorkCatalog";
import { MAX_RECEIPT_DOCUMENT_BYTES, MAX_RECEIPT_DOCUMENT_PAGES, MAX_RECEIPT_IMAGE_BYTES, normalizeReceiptAmount, normalizeReceiptDate, normalizeReceiptMerchant, RECEIPT_INCOME_MESSAGE, RECEIPT_REFUND_MESSAGE, RECEIPT_SAVE_CONFLICT } from "../../receiptFields";
import { auditServiceEstimate, buildRecentServiceHistory } from "../../utils/serviceEstimateAudit";
import { AiEstimateAuditResult } from "../../components/AiEstimateAuditResult";
import { SAMPLE_RECEIPT_IMAGE } from "../../mockData";

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

interface ScanReceiptScreenProps {
  vehicle: Vehicle;
  serviceRecords?: ServiceRecord[];
  onBack: () => void;
  onConfirmRecord: (record: ServiceRecord) => boolean | Promise<boolean>;
  onConfirmFuel?: (record: FuelRecord) => boolean | Promise<boolean>;
}
type ScanStep = "scanning" | "processing" | "confirm";
type ReceiptImage = { dataUrl: string; mimeType: string; name: string };
type PdfPage = { text: string; image?: ReceiptImage };
export type ParsedReceiptPdf = { file: File; pages: (PdfPage | null)[]; previewImage: string; pageCount: number };
export async function convertReceiptPdf(file: File, previous?: ParsedReceiptPdf): Promise<ParsedReceiptPdf> {
  if (file.size > MAX_RECEIPT_DOCUMENT_BYTES) {
    throw new Error("PDF слишком большой. Максимальный размер — 6,7 МБ.");
  }
  let pdf: pdfjsLib.PDFDocumentProxy;
  try {
    pdf = await pdfjsLib.getDocument({ data: await file.arrayBuffer() }).promise;
  } catch {
    throw new Error("Не удалось открыть PDF. Выберите обычный, незащищённый PDF-файл.");
  }
  if (pdf.numPages > MAX_RECEIPT_DOCUMENT_PAGES) {
    await pdf.destroy();
    throw new Error(`В PDF слишком много страниц. Максимум — ${MAX_RECEIPT_DOCUMENT_PAGES}.`);
  }
  const pages = previous?.file === file ? [...previous.pages] : Array<PdfPage | null>(pdf.numPages).fill(null);
  let previewImage = previous?.file === file ? previous.previewImage : "";
  try {
    for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber += 1) {
      if (pages[pageNumber - 1]) continue;
      let page: pdfjsLib.PDFPageProxy | undefined;
      try {
        page = await pdf.getPage(pageNumber);
        const textContent = await page.getTextContent();
        const lines = new Map<number, Array<{ x: number; text: string }>>();
        for (const item of textContent.items) {
          if (!("str" in item) || !item.str.trim()) continue;
          const y = Math.round(item.transform[5]);
          const row = lines.get(y) ?? [];
          row.push({ x: item.transform[4], text: item.str });
          lines.set(y, row);
        }
        const text = [...lines.entries()]
          .sort(([left], [right]) => right - left)
          .map(([, row]) => row.sort((left, right) => left.x - right.x).map((part) => part.text).join(" "))
          .join("\n")
          .trim();
        let image: ReceiptImage | undefined;
        if (pageNumber === 1 || !text) {
          try {
            const base = page.getViewport({ scale: 1 });
            const viewport = page.getViewport({ scale: Math.min(2, 2400 / Math.max(base.width, base.height)) });
            const canvas = document.createElement("canvas");
            canvas.width = Math.ceil(viewport.width);
            canvas.height = Math.ceil(viewport.height);
            const context = canvas.getContext("2d");
            if (!context) throw new Error("Не удалось подготовить страницу PDF. Загрузите фото документа.");
            await page.render({ canvasContext: context, viewport }).promise;
            const dataUrl = canvas.toDataURL("image/jpeg", 0.84);
            if (pageNumber === 1) previewImage = dataUrl;
            if (!text) image = { dataUrl, mimeType: "image/jpeg", name: file.name };
          } catch (error) {
            if (!text) throw error; // A missing preview must not discard readable text.
          }
        }
        pages[pageNumber - 1] = { text, image };
      } catch {
        // Keep other prepared pages. Retry this page from the same File on demand.
      } finally {
        page?.cleanup();
      }
    }
  } finally {
    await pdf.destroy();
  }
  return { file, pages, previewImage, pageCount: pages.length };
}

export function inferMaintenanceCategory(raw: any): MaintenanceCategory {
  if (raw?.category === "tires") return "Шины и диски";
  if (raw?.category === "fuel") return "Другое";
  const workDescriptions = Array.isArray(raw?.works)
    ? raw.works.map((work: any) => work?.description)
    : [];
  const partDescriptions = Array.isArray(raw?.parts)
    ? raw.parts.map((part: any) => part?.name ?? part?.description)
    : [];
  for (const description of [...workDescriptions, ...partDescriptions, raw?.description]) {
    if (typeof description !== "string" || !description.trim()) continue;
    if (/(тормоз|колодк|диск)/i.test(description)) return "Тормозная система";
    if (/(масл|фильтр|техническ|регламент)/i.test(description)) return "ТО и замена жидкостей";
    if (/(двигател|мотор|свеч|грм)/i.test(description)) return "Двигатель";
    if (/(подвес|амортиз|шаровой|ступичн|развал)/i.test(description)) return "Подвеска и рулевое";
    if (/(сцеплен|коробк|трансмисс)/i.test(description)) return "Трансмиссия";
    const words = new Set(description.toLocaleLowerCase("ru").match(/[а-яё]{4,}/g) ?? []);
    const matchingWork = SERVICE_WORK_CATALOG
      .filter((work) => work.category !== "Другое")
      .sort((left, right) =>
        Math.max(...right.aliases.map((alias) => alias.length), right.title.length) -
        Math.max(...left.aliases.map((alias) => alias.length), left.title.length)
      )
      .find((work) =>
      [...work.aliases, work.title].some((phrase) =>
        phrase.toLocaleLowerCase("ru").match(/[а-яё]{4,}/g)?.some((word) => words.has(word))
      )
      );
    if (matchingWork) return matchingWork.category;
  }
  return "Другое";
}

function normalizeResult(raw: any, image: string) {
  const parts = Array.isArray(raw?.parts) ? raw.parts.map((p: any, i: number) => ({
    id: `ocr-${Date.now()}-${i}`,
    name: typeof p?.name === "string" && p.name.trim() ? p.name.trim() : (typeof p?.description === "string" && p.description.trim() ? p.description.trim() : "Запчасть"),
    brand: typeof p?.brand === "string" ? p.brand.trim() : "",
    partNumber: typeof p?.partNumber === "string" ? p.partNumber.trim() : (typeof p?.sku === "string" ? p.sku.trim() : ""),
    quantity: Number.isFinite(Number(p?.quantity)) && Number(p.quantity) > 0 ? Number(p.quantity) : 1,
    unitPrice: Number.isFinite(Number(p?.price ?? p?.unitPrice)) && Number(p.price ?? p.unitPrice) >= 0 ? Number(p.price ?? p.unitPrice) : 0,
  })) : [];
  const works = Array.isArray(raw?.works) ? raw.works : [];
  const laborCost = Number.isFinite(Number(raw?.laborCost)) && Number(raw.laborCost) >= 0
    ? Number(raw.laborCost)
    : works.reduce((sum: number, w: any) => sum + (Number.isFinite(Number(w?.cost)) && Number(w.cost) >= 0 ? Number(w.cost) : 0), 0);
  return {
    title: typeof raw?.description === "string" && raw.description.trim() ? raw.description.trim() : "Расход по документу",
    serviceCenter: normalizeReceiptMerchant(raw?.merchantName) ?? normalizeReceiptMerchant(raw?.serviceCenter) ?? "",
    date: normalizeReceiptDate(raw?.date) ?? "",
    totalCost: normalizeReceiptAmount(raw?.totalAmount ?? raw?.totalCost) ?? "",
    liters: normalizeReceiptAmount(raw?.fuelDetails?.liters) ?? "",
    pricePerLiter: normalizeReceiptAmount(raw?.fuelDetails?.pricePerLiter) ?? "",
    fuelType: typeof raw?.fuelDetails?.fuelType === "string" ? raw.fuelDetails.fuelType : "",
    vin: typeof raw?.vin === "string" ? raw.vin : "",
    licensePlate: typeof raw?.licensePlate === "string" ? raw.licensePlate : "",
    laborCost, works, parts, image, category: raw?.category, maintenanceCategory: inferMaintenanceCategory(raw),
  };
}

export function mergeReceiptPages(pages: Record<string, any>[]) {
  if (pages.some((p) => p.operation === "refund")) throw new Error(RECEIPT_REFUND_MESSAGE);
  if (pages.some((p) => p.operation === "income")) throw new Error(RECEIPT_INCOME_MESSAGE);
  const totals = new Set(pages.map((p) => normalizeReceiptAmount(p.totalAmount ?? p.totalCost)).filter((v) => v !== null));
  const dates = new Set(pages.map((p) => normalizeReceiptDate(p.date)).filter((v) => v !== null));
  const raw = pages.reduce<Record<string, any>>((merged, page) => {
    for (const [k,v] of Object.entries(page)) {
      if (v !== null && v !== undefined && v !== "" && merged[k] == null) merged[k] = v;
    }
    return merged;
  }, {});
  raw.parts = pages.flatMap((p) => Array.isArray(p.parts) ? p.parts : []);
  raw.works = pages.flatMap((p) => Array.isArray(p.works) ? p.works : []);
  raw.category = pages.find((p) => p.category && p.category !== "other")?.category ?? raw.category;
  raw.totalAmount = totals.size === 1 ? [...totals][0] : null;
  raw.totalCost = raw.totalAmount;
  raw.date = dates.size === 1 ? [...dates][0] : null;
  return { raw, conflict: totals.size > 1 || dates.size > 1 };
}

export const ScanReceiptScreen: React.FC<ScanReceiptScreenProps> = ({ vehicle, serviceRecords = [], onBack, onConfirmRecord, onConfirmFuel }) => {
  const [step, setStep] = useState<ScanStep>("scanning"); const [images, setImages] = useState<ReceiptImage[]>([]); const [pdfDocument, setPdfDocument] = useState<ParsedReceiptPdf | null>(null); const [result, setResult] = useState<ReturnType<typeof normalizeResult> | null>(null); const [error, setError] = useState<string | null>(null); const [copiedAudit, setCopiedAudit] = useState(false);
  const [aiAuditState, setAiAuditState] = useState<{ loading: boolean; data: EstimateAuditAiResponse | null; error: string | null }>({ loading: false, data: null, error: null });
  const photoFileRef = useRef<HTMLInputElement>(null); const fileRef = useRef<HTMLInputElement>(null);
  const pdfFileRef = useRef<HTMLInputElement>(null);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const [isDemo, setIsDemo] = useState(false);
  const saving = useRef(false); const [isSaving, setIsSaving] = useState(false);
  const scanning = useRef(false); const ocrCache = useRef(new Map<number, Record<string, any>>());
  const draftId = useRef(""); const selection = useRef(0);
  const handleFile = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const input = event.currentTarget;
    const file = input.files?.[0];
    input.value = "";
    if (!file) return;
    const generation = ++selection.current;
    setIsDemo(false); setCopiedAudit(false); setAiAuditState({ loading: false, data: null, error: null });
    ocrCache.current.clear(); draftId.current = ""; setResult(null); setImages([]); setPdfDocument(null);
    if (file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf")) {
      try {
        setError(null);
        const parsedPdf = await convertReceiptPdf(file);
        if (generation !== selection.current) return;
        if (parsedPdf.pages.some((p) => !p)) setError("Не все страницы PDF прочитаны. Повторите распознавание, чтобы дочитать документ.");
        setPdfDocument(parsedPdf);
        setImages([]);
      } catch (error) {
        if (generation !== selection.current) return;
        setError(error instanceof Error ? error.message : "Не удалось открыть PDF. Попробуйте выбрать другой файл.");
      }
      return;
    }
    if (!file.type.startsWith("image/")) {
      setError("Выберите фото или документ PDF.");
      return;
    }
    if (file.size > MAX_RECEIPT_IMAGE_BYTES) {
      setError("Фото слишком большое. Максимальный размер — 6,7 МБ.");
      return;
    }
    setError(null);
    const reader = new FileReader();
    reader.onload = () => {
      if (generation !== selection.current) return;
      const value = typeof reader.result === "string" ? reader.result : "";
      if (!value) {
        setError("Не удалось прочитать изображение. Попробуйте выбрать фото ещё раз.");
        return;
      }
      setImages([{ dataUrl: value, mimeType: file.type, name: file.name }]);
      setPdfDocument(null);
    };
    reader.onerror = () => generation === selection.current && setError("Не удалось прочитать файл. Попробуйте другое фото.");
    reader.onabort = () => generation === selection.current && setError("Чтение фотографии было прервано. Попробуйте ещё раз.");
    reader.readAsDataURL(file);
  };
  const scan = async () => {
    if ((!images.length && !pdfDocument) || scanning.current) return;
    scanning.current = true;
    setStep("processing");
    setError(null);
    try {
      let pdf = pdfDocument;
      if (pdf?.pages.some((p) => !p)) {
        pdf = await convertReceiptPdf(pdf.file, pdf);
        setPdfDocument(pdf);
        if (pdf.pages.some((p) => !p)) throw new Error("Не все страницы PDF прочитаны. Подготовленные страницы сохранены до выхода. Повторите распознавание или выберите другой файл.");
      }
      const units = (pdf?.pages.flatMap((p) => p?.image ? [p.image] : []) ?? images)
        .map((image) => ({ data: image.dataUrl, mime: image.mimeType || "image/jpeg", text: "" }));
      // As before, submit all selectable PDF text in one request. Never silently truncate it.
      const textPages = pdf?.pages.map((p) => p?.text).filter(Boolean) ?? [];
      const text = textPages.join("\n\n");
      if (text && text.length > 12000) throw new Error("Текст PDF превышает лимит распознавания. Выберите более короткий документ.");
      if (text) units.push({ data: "", mime: "text/plain", text });
      if (!units.length) throw new Error("В документе нет данных для распознавания.");
      for (const [index, unit] of units.entries()) {
        if (!mounted.current) return;
        if (!ocrCache.current.has(index)) {
          try {
            const raw = await requestReceiptOcr(unit.data, unit.mime, unit.text || undefined);
            ocrCache.current.set(index, raw);
          } catch (error) {
            if (!ocrCache.current.size) throw error;
            throw new Error(`Обработано частей: ${ocrCache.current.size} из ${units.length}. Запись не сохранена. Повторите распознавание: готовые части обрабатываться повторно не будут.`);
          }
        }
      }
      const { raw, conflict } = mergeReceiptPages([...ocrCache.current.values()]);
      if (textPages.length > 1) {
        // Batched selectable text has no per-page totals/dates to reconcile. Ask the owner, not the OCR, for these fields.
        raw.totalAmount = raw.totalCost = raw.date = null;
        setError("Текст нескольких страниц распознан вместе. Сверьте документ и введите дату и итоговую сумму вручную.");
      }
      setResult(normalizeResult(raw, images[0]?.dataUrl || pdf?.previewImage || ""));
      if (conflict) setError("Данные на страницах расходятся. Сверьте дату и итоговую сумму с документом и заполните пустые поля.");
      setStep("confirm");
    } catch (error) {
      setError(error instanceof Error ? error.message : "Не удалось распознать документ. Проверьте фото.");
      setStep("scanning");
    } finally { scanning.current = false; }
  };
  const save = async () => {
    if (!result || isDemo || saving.current) return;
    const date = normalizeReceiptDate(result.date);
    const totalCost = normalizeReceiptAmount(result.totalCost);
    if (!date || totalCost === null || totalCost <= 0 || !result.title.trim()) {
      setError("Укажите название, дату операции и сумму больше нуля.");
      return;
    }
    saving.current = true; setIsSaving(true); setError(null);
    let saved = false;
    try {
      const id = draftId.current ||= crypto.randomUUID();
      if (result.category === "fuel") {
        if (!onConfirmFuel) throw new Error("Сохранение заправки недоступно.");
        const liters = normalizeReceiptAmount(result.liters);
        const pricePerLiter = normalizeReceiptAmount(result.pricePerLiter);
        if (!liters || !pricePerLiter || !result.fuelType.trim()) {
          setError("Укажите тип топлива, объём и цену за литр.");
          return;
        }
        saved = await onConfirmFuel({ id: `fuel-scan-${id}`, vehicleId: vehicle.id, date, mileage: vehicle.currentMileage, liters, pricePerLiter, totalCost, fuelType: result.fuelType.trim(), isFullTank: false, station: result.serviceCenter.trim() });
      } else {
        const receiptImages = images.length ? images.map((item) => item.dataUrl) : (pdfDocument?.previewImage ? [pdfDocument.previewImage] : []);
        saved = await onConfirmRecord({ id: `srv-scan-${id}`, vehicleId: vehicle.id, title: result.title.trim(), category: result.maintenanceCategory, date, mileage: vehicle.currentMileage, totalCost, laborCost: result.laborCost, serviceCenter: result.serviceCenter.trim(), description: result.title.trim(), parts: result.parts, receiptImages });
      }
      if (!mounted.current) return;
      if (saved) onBack();
      else setError("Сохранение отменено. Данные чека остались на экране.");
    } catch (error) {
      setError(error instanceof Error && error.message === RECEIPT_SAVE_CONFLICT ? RECEIPT_SAVE_CONFLICT : "Не удалось сохранить запись. Проверьте подключение или доступное место и повторите сохранение.");
    } finally {
      if (!saved) { saving.current = false; setIsSaving(false); }
    }
  };
  const loadDemoUpsellEstimate = () => {
    ++selection.current; setIsDemo(true);
    setError(null);
    draftId.current = ""; setImages([]); setPdfDocument(null); ocrCache.current.clear();
    setCopiedAudit(false);
    setAiAuditState({ loading: false, data: null, error: null });
    setResult(
      normalizeResult(
        {
          merchantName: "СТО АвтоСпец • Заказ-наряд",
          date: "2026-11-20",
          totalAmount: 24900,
          category: "repair",
          description: "Плановое ТО + промывка инжектора и смазка петель",
          works: [
            { description: "Замена масла ДВС и масляного фильтра", cost: 1800 },
            { description: "Промывка инжектора и дроссельной заслонки", cost: 4500 },
            { description: "Смазка петель и замков дверей, расходные материалы цеха", cost: 1200 },
            { description: "Антибактериальная обработка кондиционера", cost: 2200 },
          ],
          parts: [
            { name: "Моторное масло 5W-40 (4.5л)", brand: "Motul", partNumber: "102784", quantity: 1, price: 6200 },
            { name: "Фильтр масляный", brand: "Mann", partNumber: "", quantity: 1, price: 900 },
            { name: "Присадка защитная в двигатель", brand: "Suprotec", partNumber: "SUP-01", quantity: 1, price: 2600 },
          ],
        },
        SAMPLE_RECEIPT_IMAGE
      )
    );
    setStep("confirm");
  };

  const runDeepAiEstimateAudit = async () => {
    if (!result || isDemo || aiAuditState.loading) return;
    const generation = selection.current;
    setAiAuditState({ loading: true, data: null, error: null });
    try {
      const data = await requestEstimateAuditAi({
        vehicle,
        estimate: {
          title: result.title,
          serviceCenter: result.serviceCenter,
          totalCost: Number(result.totalCost) || 0,
          works: result.works,
          parts: result.parts,
        },
        serviceHistory: buildRecentServiceHistory(serviceRecords, vehicle.id),
      });
      if (!mounted.current || generation !== selection.current) return;
      setAiAuditState({ loading: false, data, error: null });
    } catch (err) {
      if (!mounted.current || generation !== selection.current) return;
      setAiAuditState({
        loading: false,
        data: null,
        error: err instanceof Error ? err.message : "Не удалось выполнить AI-аудит по регламенту",
      });
    }
  };

  const estimateAudit =
    result && result.category !== "fuel"
      ? auditServiceEstimate({
          title: result.title,
          serviceCenter: result.serviceCenter,
          totalCost: Number(result.totalCost) || 0,
          laborCost: result.laborCost,
          works: result.works,
          parts: result.parts,
        })
      : null;

  return <div className="flex flex-col h-full w-full bg-[#F4F5F8] dark:bg-[#0d131d] text-neutral-900 dark:text-white"><header className="px-4 py-3 flex items-center justify-between border-b border-neutral-200 dark:border-[#243044] bg-white dark:bg-[#17202e]"><button disabled={isSaving} onClick={onBack} className="flex items-center gap-1 text-xs text-neutral-600"><ArrowLeft className="w-4 h-4"/>Назад</button><div className="flex items-center gap-1 text-xs font-bold text-brand-strong"><ScanLine className="w-4 h-4"/>Сканер и AI-Аудит СТО</div><span className="w-12" aria-hidden="true"/></header>
    {step === "scanning" && <main className="flex-1 flex flex-col gap-4 p-4 overflow-y-auto"><div className="text-center"><h2 className="text-lg font-black">Сфотографируйте чек или смету СТО</h2><p className="text-xs text-neutral-500 mt-1">AI извлечёт работы и запчасти и проверит заказ-наряд на навязанные услуги.</p></div><div className="relative w-full max-w-md mx-auto aspect-[4/3] rounded-2xl overflow-hidden border-2 border-brand/70 bg-neutral-200 dark:bg-[#1E293B]">{images.length || pdfDocument?.previewImage ? <img src={images[0]?.dataUrl || pdfDocument?.previewImage} alt={images.length > 1 ? `Страница 1 из ${images.length}` : "Предпросмотр документа"} className="w-full h-full object-contain"/> : <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-neutral-500"><Camera className="w-10 h-10"/><span className="text-xs">Фото или PDF ещё не выбраны</span></div>}{pdfDocument && <p className="absolute bottom-2 left-2 right-2 rounded-lg bg-white/90 px-2 py-1 text-center text-xs text-neutral-700">PDF, страниц: {pdfDocument.pageCount}</p>}<div className="absolute inset-5 border-2 border-dashed border-white/80 rounded-xl pointer-events-none"/></div>{error && <p role="alert" className="text-xs text-brand-strong text-center">{error}</p>}<div className="flex flex-wrap justify-center gap-2"><button onClick={() => photoFileRef.current?.click()} className="px-4 py-2 rounded-xl bg-brand-strong text-white text-xs font-bold flex items-center gap-2"><Camera className="w-4 h-4"/>Сделать фото</button><button onClick={() => fileRef.current?.click()} className="px-4 py-2 rounded-xl bg-neutral-200 text-neutral-800 text-xs font-bold flex items-center gap-2 border border-neutral-300"><Upload className="w-4 h-4"/>Выбрать фото</button><button onClick={() => pdfFileRef.current?.click()} className="px-4 py-2 rounded-xl bg-neutral-200 text-neutral-800 text-xs font-bold flex items-center gap-2 border border-neutral-300"><Upload className="w-4 h-4"/>Выбрать PDF</button><input ref={photoFileRef} type="file" accept="image/*" capture="environment" onChange={handleFile} className="hidden"/><input ref={fileRef} type="file" accept="image/*" onChange={handleFile} className="hidden"/><input ref={pdfFileRef} type="file" accept="application/pdf,.pdf" onChange={handleFile} className="hidden"/></div><button disabled={!images.length && !pdfDocument} onClick={scan} className="w-full max-w-md mx-auto py-3 rounded-xl bg-neutral-900 dark:bg-brand-strong text-white text-xs font-black disabled:opacity-40 flex items-center justify-center gap-2"><Sparkles className="w-4 h-4"/>Распознать документ</button><button id="scan-demo-upsell-btn" type="button" onClick={loadDemoUpsellEstimate} className="w-full max-w-md mx-auto py-2.5 px-3 rounded-xl border border-amber-300 dark:border-amber-500/30 bg-amber-50 dark:bg-amber-500/10 hover:bg-amber-100/80 dark:hover:bg-amber-500/20 text-amber-900 dark:text-amber-200 text-xs font-bold flex items-center justify-center gap-2 transition cursor-pointer"><ShieldAlert className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0"/>Проверить демо-смету СТО с навязанными услугами</button></main>}
    {step === "processing" && <main className="flex-1 flex flex-col items-center justify-center gap-3 text-center"><Loader2 className="w-10 h-10 text-brand-strong animate-spin"/><h2 className="font-bold">Распознаём документ...</h2><p className="text-xs text-neutral-500">Извлекаем организацию, дату, сумму и запчасти.</p></main>}
    {step === "confirm" && result && <main className="flex-1 overflow-y-auto p-4 space-y-3">
      <img src={result.image} alt="Скан документа" className="w-full max-h-48 object-contain rounded-xl bg-neutral-200"/>
      {estimateAudit && (
        <div
          id="service-estimate-audit-card"
          className={`rounded-2xl border p-4 space-y-3 ${
            estimateAudit.status === "attention"
              ? "bg-amber-50/90 border-amber-300 text-neutral-900"
              : "bg-emerald-50/90 border-emerald-200 text-neutral-900"
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-xs font-black">
              {estimateAudit.status === "attention" ? (
                <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
              ) : (
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
              )}
              <span>AI-Аудит сметы СТО</span>
            </div>
            <span
              className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                estimateAudit.status === "attention"
                  ? "bg-amber-200/80 text-amber-900"
                  : "bg-emerald-200/70 text-emerald-900"
              }`}
            >
              {estimateAudit.status === "attention"
                ? `Спорных позиций: ${(estimateAudit.flaggedUpsellRub + estimateAudit.unexplainedDiffRub).toLocaleString("ru-RU")} ₽`
                : "Навязанных услуг не найдено"}
            </span>
          </div>

          {estimateAudit.findings.length > 0 && (
            <div className="space-y-2">
              {estimateAudit.findings.map((finding) => (
                <div key={finding.id} className="rounded-xl bg-white/90 border border-amber-200/80 p-2.5 text-xs">
                  <div className="flex items-start justify-between gap-2 font-bold text-neutral-900">
                    <span>{finding.title}</span>
                    {finding.amountRub ? (
                      <span className="font-mono text-brand-strong shrink-0">
                        {finding.amountRub.toLocaleString("ru-RU")} ₽
                      </span>
                    ) : null}
                  </div>
                  <p className="text-[11px] text-neutral-600 mt-1 leading-snug">{finding.detail}</p>
                </div>
              ))}
            </div>
          )}

          <div className="rounded-xl bg-white/80 border border-neutral-200/80 p-2.5 text-xs">
            <div className="font-bold text-neutral-800 mb-1">Что спросить у мастера-приёмщика:</div>
            <ul className="list-disc pl-4 space-y-1 text-[11px] text-neutral-700">
              {estimateAudit.questionsForAdvisor.map((q, idx) => (
                <li key={idx}>{q}</li>
              ))}
            </ul>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <button
              id="deep-ai-estimate-audit-btn"
              type="button"
              disabled={isDemo || aiAuditState.loading}
              onClick={() => void runDeepAiEstimateAudit()}
              className="w-full py-2 px-3 rounded-xl bg-brand-strong hover:bg-brand-hover text-white text-xs font-bold flex items-center justify-center gap-1.5 transition cursor-pointer disabled:opacity-60"
            >
              {aiAuditState.loading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
              <span>{aiAuditState.loading ? "Сверяем с мануалом…" : "Углублённый AI-аудит по мануалу"}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                void navigator.clipboard?.writeText((isDemo ? "Демонстрационная смета.\n" : "") + estimateAudit.summaryText);
                setCopiedAudit(true);
              }}
              className="w-full py-2 px-3 rounded-xl bg-neutral-900 dark:bg-[#1E293B] hover:bg-neutral-800 dark:hover:bg-[#243044] text-white text-xs font-bold flex items-center justify-center gap-1.5 transition cursor-pointer border border-transparent dark:border-[#243044]"
            >
              <Copy className="w-3.5 h-3.5" />
              <span>{copiedAudit ? "Разбор сметы скопирован!" : "Скопировать разбор сметы"}</span>
            </button>
          </div>
          <AiEstimateAuditResult data={aiAuditState.data} error={aiAuditState.error} />
        </div>
      )}
      <div className="rounded-2xl bg-white border border-neutral-200 p-4 space-y-3">
        <p className="text-xs font-bold text-neutral-700">{isDemo ? "Демонстрационная смета. Она не сохраняется в гараж и не отправляется на AI-аудит." : "Проверьте данные перед сохранением"}</p>
        <label className="block text-xs text-neutral-600">Запись
          <select value={result.category === "fuel" ? "fuel" : "other"} onChange={e => setResult({ ...result, category: e.target.value })} className="w-full mt-1 px-3 py-2 rounded-xl border border-neutral-200">
            <option value="other">Журнал обслуживания</option>
            {onConfirmFuel && <option value="fuel">Расходы на топливо</option>}
          </select>
        </label>
        {result.category !== "fuel" && <label className="block text-xs text-neutral-600">Категория обслуживания
          <select value={result.maintenanceCategory} onChange={e => setResult({ ...result, maintenanceCategory: e.target.value as MaintenanceCategory })} className="w-full mt-1 px-3 py-2 rounded-xl border border-neutral-200">
            <option value="ТО и замена жидкостей">ТО и замена жидкостей</option>
            <option value="Двигатель">Двигатель</option>
            <option value="Система охлаждения">Система охлаждения</option>
            <option value="Ходовая часть">Ходовая часть</option>
            <option value="Климатическая система">Климатическая система</option>
            <option value="Трансмиссия">Трансмиссия</option>
            <option value="Трансмиссия и сцепление">Трансмиссия и сцепление</option>
            <option value="Подвеска и рулевое">Подвеска и рулевое</option>
            <option value="Тормозная система">Тормозная система</option>
            <option value="Электрика и датчики">Электрика и датчики</option>
            <option value="Выхлопная система">Выхлопная система</option>
            <option value="Кузов и стекла">Кузов и стекла</option>
            <option value="Шины и диски">Шины и диски</option>
            <option value="Другое">Другое</option>
          </select>
        </label>}
        {([
          ["Название", "title", "text"], ["Организация", "serviceCenter", "text"], ["Дата операции", "date", "date"], ["Сумма, ₽", "totalCost", "number"],
          ...(result.category === "fuel" ? [["Тип топлива", "fuelType", "text"], ["Объём, л", "liters", "number"], ["Цена за литр, ₽", "pricePerLiter", "number"]] as const : []),
        ] as const).map(([label, key, type]) => (
          <label key={key} className="block text-xs text-neutral-600">{label}
            <input type={type} step={type === "number" ? "any" : undefined} min={type === "number" ? 0 : undefined} value={result[key]} onChange={e => setResult({ ...result, [key]: e.target.value })} className="w-full mt-1 px-3 py-2 rounded-xl bg-neutral-50 border border-neutral-200 text-neutral-900 text-xs"/>
          </label>
        ))}
        {(result.vin || result.licensePlate) && (
          <div className="rounded-xl bg-neutral-50 border border-neutral-200 px-3 py-2 text-[11px] text-neutral-700 flex flex-wrap gap-3">
            {result.vin && <span><strong className="text-neutral-900">VIN в чеке:</strong> <span className="font-mono">{result.vin}</span></span>}
            {result.licensePlate && <span><strong className="text-neutral-900">Госномер:</strong> <span className="font-mono">{result.licensePlate}</span></span>}
          </div>
        )}
      </div>
      {error && <p role="alert" className="text-xs text-brand-strong">{error}</p>}
      <button disabled={isDemo || isSaving} onClick={save} className="w-full py-3 rounded-xl bg-brand-strong text-white text-xs font-bold flex items-center justify-center gap-2"><Check className="w-4 h-4"/>Сохранить запись</button>
      <button disabled={isSaving} onClick={() => { ++selection.current; draftId.current = ""; setStep("scanning"); setResult(null); setError(null); }} className="w-full py-2 text-xs font-semibold">Выбрать другое фото или PDF</button>
    </main>}</div>;
};


