import { getVehicleRecommendations } from "../src/catalog/recommendations";
import type { Vehicle } from "../src/types";
import type { ManualChunkSearchHit, ManualPageInput } from "./manualLibrary";

export interface InternetArchiveManual {
  identifier: string;
  title: string;
  year: string | null;
  url: string;
  source: "Internet Archive" | "Toyota Official";
  importable?: boolean;
}

export type ExternalManualLink = InternetArchiveManual;

export interface ManualRecommendationItem {
  title: string;
  action: string;
  dueKm: number | null;
  priority: "safety" | "urgent" | "routine" | "info";
  sourceBasis: "manual_excerpt" | "oem_schedule_estimate" | "service_history";
  citation: string | null;
}

export interface ManualRecommendationsResult {
  summary: string;
  drivingConditions: "normal" | "severe";
  oilAndFluids: {
    engineOil: string | null;
    oilVolumeLiters: number | null;
    transmissionFluid: string | null;
    coolant: string | null;
  };
  recommendations: ManualRecommendationItem[];
  manualAnswer: string | null;
  manuals: InternetArchiveManual[];
  catalogMatchesCount: number;
  mode: "ai_grounded" | "catalog_only";
}

function sanitizeText(value: unknown, maxLen: number): string {
  if (typeof value !== "string") return "";
  return value.replace(/[\r\n\t]+/g, " ").replace(/\s+/g, " ").trim().slice(0, maxLen);
}

function sanitizeSearchTerm(value: string): string {
  return value.replace(/["()\\:*?<>|]/g, " ").replace(/\s+/g, " ").trim();
}

const IA_NOISE_PATTERN = /cia-readingroom|extrasensory|paranormal|jprs|magazine|driver_march/i;

const TOYOTA_TCOM_MODELS: Record<string, string> = {
  camry: "CAMRY",
  rav4: "RAV4",
  "rav 4": "RAV4",
  corolla: "COROLLA",
  highlander: "HIGHLANDER",
  prius: "PRIUS",
  "land cruiser": "LANDCRUISER",
  "4runner": "4RUNNER",
  tacoma: "TACOMA",
  tundra: "TUNDRA",
  sienna: "SIENNA",
  avalon: "AVALON",
  "c-hr": "C-HR",
  chr: "C-HR",
  venza: "VENZA",
  sequoia: "SEQUOIA",
  yaris: "YARIS",
};

async function runInternetArchiveSearch(
  query: string,
  fetchImpl: typeof fetch,
): Promise<InternetArchiveManual[] | null> {
  const url =
    "https://archive.org/advancedsearch.php?" +
    new URLSearchParams({
      q: query,
      "fl[]": "identifier,title,year",
      sort: "downloads desc",
      rows: "10",
      page: "1",
      output: "json",
    }).toString();

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 4000);
  try {
    const response = await fetchImpl(url, {
      method: "GET",
      headers: { Accept: "application/json" },
      signal: controller.signal,
    });
    if (!response.ok) return null;
    const data = (await response.json()) as {
      response?: { docs?: Array<{ identifier?: unknown; title?: unknown; year?: unknown }> };
    };
    const docs = Array.isArray(data?.response?.docs) ? data.response.docs : [];
    const results: InternetArchiveManual[] = [];
    for (const doc of docs) {
      const identifier = sanitizeText(doc?.identifier, 120);
      const title = sanitizeText(doc?.title, 180);
      if (!identifier || !title || !/^[a-zA-Z0-9._-]+$/.test(identifier)) continue;
      if (IA_NOISE_PATTERN.test(identifier) || IA_NOISE_PATTERN.test(title)) continue;
      results.push({
        identifier,
        title,
        year: typeof doc?.year === "string" || typeof doc?.year === "number" ? String(doc.year).slice(0, 10) : null,
        url: `https://archive.org/details/${encodeURIComponent(identifier)}`,
        source: "Internet Archive",
        importable: true,
      });
      if (results.length >= 3) break;
    }
    return results;
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

export async function searchInternetArchiveManuals(
  params: { make: string; model: string; year?: number | null },
  fetchImpl: typeof fetch = fetch,
): Promise<InternetArchiveManual[]> {
  const safeMake = sanitizeSearchTerm(sanitizeText(params.make, 60));
  const safeModel = sanitizeSearchTerm(sanitizeText(params.model, 80));
  if (!safeMake || !safeModel) return [];

  const yearPart =
    typeof params.year === "number" && Number.isInteger(params.year) && params.year >= 1950 && params.year <= 2100
      ? ` ${params.year}`
      : "";
  const primaryQuery = `(title:("${safeMake}" AND "${safeModel}"${yearPart}) AND (collection:manuals_automotive OR identifier:car-service-manuals-* OR title:(manual OR owner OR owners OR service OR workshop OR руководство))) AND mediatype:texts`;

  const primaryResults = await runInternetArchiveSearch(primaryQuery, fetchImpl);
  if (primaryResults === null) return [];
  if (primaryResults.length > 0) return primaryResults;

  const fallbackQuery = `title:("${safeMake}" AND "${safeModel}") AND mediatype:texts AND (manual OR owners OR service)`;
  const fallbackResults = await runInternetArchiveSearch(fallbackQuery, fetchImpl);
  return fallbackResults ?? [];
}

/**
 * Discovers official owner/warranty manual PDF links from Toyota's public TCOM JSON endpoint.
 * Note: Does NOT download PDFs from assets.sipb.toyota.com (links are external-only, importable: false).
 */
export async function searchToyotaOfficialManuals(
  params: { make: string; model: string; year?: number | null },
  fetchImpl: typeof fetch = fetch,
): Promise<InternetArchiveManual[]> {
  if (sanitizeText(params.make, 40).toLowerCase() !== "toyota") return [];
  if (typeof params.year !== "number" || !Number.isInteger(params.year) || params.year < 2000 || params.year > 2030) {
    return [];
  }

  const normalizedModel = sanitizeText(params.model, 60).toLowerCase();
  const code = TOYOTA_TCOM_MODELS[normalizedModel];
  if (!code) return [];

  const url = `https://www.toyota.com/service/tcom/cs/manuals/downloads/${code}/${params.year}`;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 4000);
  try {
    const response = await fetchImpl(url, {
      method: "GET",
      headers: { Accept: "application/json" },
      signal: controller.signal,
    });
    if (!response.ok) return [];
    const data = (await response.json()) as {
      ownerManuals?: Array<{
        pubTitle?: unknown;
        pubNumber?: unknown;
        documents?: Array<{ contentLink?: unknown }>;
      }>;
      warrantyGuides?: Array<{
        pubTitle?: unknown;
        pubNumber?: unknown;
        documents?: Array<{ contentLink?: unknown }>;
      }>;
    };

    const entries = [
      ...(Array.isArray(data?.ownerManuals) ? data.ownerManuals : []),
      ...(Array.isArray(data?.warrantyGuides) ? data.warrantyGuides : []),
    ];

    const results: InternetArchiveManual[] = [];
    for (const entry of entries) {
      const pubTitle = sanitizeText(entry?.pubTitle, 180);
      const pubNumber = sanitizeText(entry?.pubNumber, 80);
      const title = pubTitle || pubNumber;
      const firstDoc = Array.isArray(entry?.documents) ? entry.documents[0] : undefined;
      const contentLink = sanitizeText(firstDoc?.contentLink, 500);
      if (!title || !contentLink) continue;

      let isHttps = false;
      try {
        isHttps = new URL(contentLink).protocol === "https:";
      } catch {
        isHttps = false;
      }
      if (!isHttps) continue;

      const slugSource = pubNumber || `${code.toLowerCase()}-${params.year}-${results.length + 1}`;
      const cleanSlug = slugSource
        .replace(/[^a-zA-Z0-9._-]+/g, "-")
        .replace(/^-+|-+$/g, "")
        .slice(0, 80);
      if (!cleanSlug) continue;

      results.push({
        identifier: `toyota-${cleanSlug}`,
        title,
        year: String(params.year),
        url: contentLink,
        source: "Toyota Official",
        importable: false,
      });
      if (results.length >= 2) break;
    }

    return results;
  } catch {
    return [];
  } finally {
    clearTimeout(timeout);
  }
}

/**
 * Discovers vehicle manuals across official OEM endpoints and Internet Archive in parallel,
 * prioritizing official manuals first and deduplicating by URL and identifier.
 */
export async function discoverVehicleManuals(
  params: { make: string; model: string; year?: number | null },
  fetchImpl: typeof fetch = fetch,
): Promise<InternetArchiveManual[]> {
  const isToyota = sanitizeText(params.make, 40).toLowerCase() === "toyota";
  const [toyotaItems, archiveItems] = await Promise.all([
    isToyota ? searchToyotaOfficialManuals(params, fetchImpl) : Promise.resolve([]),
    searchInternetArchiveManuals(params, fetchImpl),
  ]);

  const seenUrls = new Set<string>();
  const seenIdentifiers = new Set<string>();
  const combined: InternetArchiveManual[] = [];

  for (const item of [...toyotaItems, ...archiveItems]) {
    if (seenUrls.has(item.url) || seenIdentifiers.has(item.identifier)) continue;
    seenUrls.add(item.url);
    seenIdentifiers.add(item.identifier);
    combined.push(item);
    if (combined.length >= 4) break;
  }

  return combined;
}

const ARCHIVE_ID_PATTERN = /^[a-zA-Z0-9._-]{2,120}$/;
const MAX_ARCHIVE_TXT_FILE_BYTES = 8 * 1024 * 1024;
const MAX_ARCHIVE_TEXT_CHARS = 1_500_000;
const MAX_ARCHIVE_PAGES = 250;

/**
 * Fetches plain text (_djvu.txt / .txt) for a vetted archive.org manual item
 * and splits it into page inputs ready for ManualLibraryStore indexing.
 */
export async function fetchInternetArchiveManualPages(
  identifier: string,
  fetchImpl: typeof fetch = fetch,
): Promise<{ title: string | null; fileName: string; pages: ManualPageInput[] }> {
  const cleanId = sanitizeText(identifier, 120);
  if (!ARCHIVE_ID_PATTERN.test(cleanId)) {
    throw new Error("Некорректный идентификатор документа Internet Archive.");
  }

  const metaController = new AbortController();
  const metaTimer = setTimeout(() => metaController.abort(), 6000);
  let selectedFileName = "";
  let metadataTitle: string | null = null;
  try {
    const metaRes = await fetchImpl(`https://archive.org/metadata/${encodeURIComponent(cleanId)}`, {
      method: "GET",
      headers: { Accept: "application/json" },
      signal: metaController.signal,
    });
    if (!metaRes.ok) {
      throw new Error("Не удалось получить метаданные руководства из Internet Archive.");
    }
    const meta = (await metaRes.json()) as {
      metadata?: { title?: unknown };
      files?: Array<{ name?: unknown; size?: unknown; format?: unknown }>;
    };
    metadataTitle = sanitizeText(meta?.metadata?.title, 180) || null;
    const files = Array.isArray(meta?.files) ? meta.files : [];
    const txtCandidates = files.filter((f) => {
      const name = typeof f?.name === "string" ? f.name.trim() : "";
      if (!name || name.includes("..") || name.startsWith("/")) return false;
      if (!/\.(txt)$/i.test(name)) return false;
      const size = Number(f?.size);
      return !Number.isFinite(size) || size <= MAX_ARCHIVE_TXT_FILE_BYTES;
    });
    const preferred =
      txtCandidates.find((f) => String(f.name).toLowerCase().endsWith("_djvu.txt")) ||
      txtCandidates[0];
    if (!preferred || typeof preferred.name !== "string") {
      throw new Error("У этого мануала в Internet Archive нет готового текстового слоя (.txt). Скачайте PDF и загрузите его вручную.");
    }
    selectedFileName = preferred.name.trim();
  } finally {
    clearTimeout(metaTimer);
  }

  const fileController = new AbortController();
  const fileTimer = setTimeout(() => fileController.abort(), 8000);
  let rawText = "";
  try {
    const encodedPath = selectedFileName.split("/").map(encodeURIComponent).join("/");
    const textRes = await fetchImpl(
      `https://archive.org/download/${encodeURIComponent(cleanId)}/${encodedPath}`,
      { method: "GET", headers: { Accept: "text/plain" }, signal: fileController.signal },
    );
    if (!textRes.ok) {
      throw new Error("Не удалось скачать текст руководства из Internet Archive.");
    }
    rawText = (await textRes.text()).slice(0, MAX_ARCHIVE_TEXT_CHARS);
  } finally {
    clearTimeout(fileTimer);
  }

  const pages: ManualPageInput[] = [];
  if (rawText.includes("\f")) {
    const formFeedPages = rawText.split("\f");
    for (let idx = 0; idx < formFeedPages.length && pages.length < MAX_ARCHIVE_PAGES; idx += 1) {
      const text = formFeedPages[idx].trim();
      if (text.length >= 30) {
        pages.push({ pageNumber: idx + 1, text });
      }
    }
  } else {
    const pageSpan = 2200;
    for (let offset = 0, pageNum = 1; offset < rawText.length && pages.length < MAX_ARCHIVE_PAGES; offset += pageSpan, pageNum += 1) {
      const text = rawText.slice(offset, offset + pageSpan).trim();
      if (text.length >= 30) {
        pages.push({ pageNumber: pageNum, text });
      }
    }
  }

  if (pages.length === 0) {
    throw new Error("Текстовый файл из Internet Archive пуст.");
  }

  return { title: metadataTitle, fileName: selectedFileName, pages };
}

export function buildManualRecommendationPrompt(input: {
  vehicle: Partial<Vehicle>;
  drivingConditions: "normal" | "severe";
  question?: string;
  serviceHistory?: Array<{ date?: string; mileage?: number; title?: string; category?: string }>;
  manuals: InternetArchiveManual[];
  uploadedChunks?: ManualChunkSearchHit[];
}): { prompt: string; catalogMatchesCount: number; catalogContext: ReturnType<typeof getVehicleRecommendations> } {
  const safeVehicle: Partial<Vehicle> = {
    make: sanitizeText(input.vehicle.make, 80),
    model: sanitizeText(input.vehicle.model, 120),
    generation: sanitizeText(input.vehicle.generation, 80) || undefined,
    market: sanitizeText(input.vehicle.market, 40) || undefined,
    year: typeof input.vehicle.year === "number" && Number.isInteger(input.vehicle.year) ? input.vehicle.year : undefined,
    engine: sanitizeText(input.vehicle.engine, 120) || undefined,
    transmission: sanitizeText(input.vehicle.transmission, 80) || undefined,
    fuelType: sanitizeText(input.vehicle.fuelType, 40) || undefined,
    currentMileage:
      typeof input.vehicle.currentMileage === "number" && Number.isFinite(input.vehicle.currentMileage)
        ? Math.max(0, Math.round(input.vehicle.currentMileage))
        : undefined,
  };

  const question = sanitizeText(input.question, 400);
  const catalogContext = getVehicleRecommendations(safeVehicle, question);
  const uploadedChunks = Array.isArray(input.uploadedChunks) ? input.uploadedChunks.slice(0, 6) : [];
  const uploadedLines = uploadedChunks.map((hit, idx) => {
    const loc = `Стр. ${hit.pageNumber}${hit.sectionTitle ? `, ${hit.sectionTitle}` : ""}`;
    return `[U${idx + 1}] (${hit.manualTitle}, ${loc}): ${hit.content}`;
  });
  const firstSpecs = uploadedChunks.find((c) => c.structuredSpecs && (c.structuredSpecs.engineOil || c.structuredSpecs.transmissionFluid))?.structuredSpecs;
  const specsLine = firstSpecs
    ? `Извлечённые параметры из загруженного PDF: масло ДВС=${firstSpecs.engineOil || "н/д"}, объём=${firstSpecs.oilVolumeLiters ?? "н/д"} л, КПП=${firstSpecs.transmissionFluid || "н/д"}, антифриз=${firstSpecs.coolant || "н/д"}.`
    : "";
  const excerptLines = catalogContext.slice(0, 6).map((item, idx) => {
    const citation = item.citation ? ` [${item.citation.documentName || "Документ"}, ${item.citation.locator}]` : "";
    return `${idx + 1}. (${item.evidenceType || "general"}) ${item.title}: ${item.text}${citation}`;
  });

  const historyLines = (input.serviceHistory || [])
    .slice(0, 8)
    .map((rec) => {
      const date = sanitizeText(rec.date, 20);
      const title = sanitizeText(rec.title, 120);
      const mileage = typeof rec.mileage === "number" && Number.isFinite(rec.mileage) ? `${Math.round(rec.mileage)} км` : "пробег не указан";
      return `- ${date || "дата н/д"} (${mileage}): ${title}`;
    });

  const manualLines = input.manuals.map((m) => `- ${m.title}${m.year ? ` (${m.year})` : ""}: ${m.url}`);

  const prompt = `Ты — технический ассистент GarageAI. Сформируй персонализированные рекомендации для водителя на основе руководства по эксплуатации, параметров автомобиля и истории обслуживания.

Параметры автомобиля (без персональных данных):
- Марка / модель: ${safeVehicle.make || "не указано"} ${safeVehicle.model || ""}
- Поколение / рынок: ${safeVehicle.generation || "не указано"} / ${safeVehicle.market || "не указан"}
- Год выпуска: ${safeVehicle.year || "не указан"}
- Двигатель / топливо: ${safeVehicle.engine || "не указан"} / ${safeVehicle.fuelType || "не указано"}
- Коробка передач: ${safeVehicle.transmission || "не указана"}
- Текущий пробег: ${safeVehicle.currentMileage !== undefined ? `${safeVehicle.currentMileage} км` : "не указан"}
- Условия эксплуатации: ${input.drivingConditions === "severe" ? "тяжёлые (городские пробки, короткие поездки, зима, пыль — интервалы сокращаются на 30-50%)" : "обычные"}

Фрагменты из загруженного PDF-руководства владельца (приоритетный источник):
${uploadedLines.length > 0 ? uploadedLines.join("\n") : "Пользователь не загрузил PDF-инструкцию для этой модели."}
${specsLine ? specsLine + "\n" : ""}
Подтверждённые фрагменты и правила из базы знаний GarageAI:
${excerptLines.length > 0 ? excerptLines.join("\n") : "Нет прямых выдержек для этой модификации — используй заводские регламенты OEM с честной пометкой oem_schedule_estimate."}

Найденные открытые руководства (Internet Archive):
${manualLines.length > 0 ? manualLines.join("\n") : "Не найдено"}

Последние записи обслуживания владельца:
${historyLines.length > 0 ? historyLines.join("\n") : "История обслуживания пуста"}

${question ? `Вопрос водителя по инструкции: "${question}"` : "Дай 3-5 самых важных рекомендаций под текущий пробег, условия эксплуатации и историю ТО."}

Строгие правила:
1. Не выдумывай точные номера страниц или цитаты, если их нет в подтверждённых фрагментах выше.
2. Если использован фрагмент из загруженного PDF или базы знаний выше, ставь sourceBasis: "manual_excerpt" и укажи точную ссылку (например, название мануала и Стр. X). Если расчёт по истории ТО — "service_history". Иначе — "oem_schedule_estimate".
3. Верни ТОЛЬКО валидный JSON:
{
  "summary": "краткий вывод для водителя (1-2 предложения)",
  "oilAndFluids": {
    "engineOil": "вязкость и допуск или null",
    "oilVolumeLiters": 4.4,
    "transmissionFluid": "допуск масла КПП или null",
    "coolant": "тип антифриза или null"
  },
  "recommendations": [
    {
      "title": "короткий заголовок",
      "action": "конкретное действие с учётом пробега и истории",
      "dueKm": 15000,
      "priority": "safety|urgent|routine|info",
      "sourceBasis": "manual_excerpt|oem_schedule_estimate|service_history",
      "citation": "ссылка на документ или null"
    }
  ],
  "manualAnswer": "подробный ответ на вопрос водителя или null если вопроса не было"
}`;

  return { prompt, catalogMatchesCount: catalogContext.length + uploadedChunks.length, catalogContext };
}

export function normalizeManualRecommendationsResponse(
  raw: unknown,
  extras: {
    drivingConditions: "normal" | "severe";
    manuals: InternetArchiveManual[];
    catalogMatchesCount: number;
    mode: "ai_grounded" | "catalog_only";
  },
): ManualRecommendationsResult | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const summary = sanitizeText(obj.summary, 500);
  if (!summary) return null;

  const fluidsRaw =
    obj.oilAndFluids && typeof obj.oilAndFluids === "object" && !Array.isArray(obj.oilAndFluids)
      ? (obj.oilAndFluids as Record<string, unknown>)
      : {};
  const oilVolume = Number(fluidsRaw.oilVolumeLiters);

  const recsRaw = Array.isArray(obj.recommendations) ? obj.recommendations : [];
  const recommendations: ManualRecommendationItem[] = [];
  for (const item of recsRaw.slice(0, 8)) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const rec = item as Record<string, unknown>;
    const title = sanitizeText(rec.title, 160);
    const action = sanitizeText(rec.action, 500);
    if (!title || !action) continue;
    const priority =
      rec.priority === "safety" || rec.priority === "urgent" || rec.priority === "routine" || rec.priority === "info"
        ? rec.priority
        : "routine";
    const sourceBasis =
      rec.sourceBasis === "manual_excerpt" || rec.sourceBasis === "service_history" || rec.sourceBasis === "oem_schedule_estimate"
        ? rec.sourceBasis
        : "oem_schedule_estimate";
    const dueKmRaw = Number(rec.dueKm);
    recommendations.push({
      title,
      action,
      dueKm: Number.isFinite(dueKmRaw) && dueKmRaw >= 0 ? Math.round(dueKmRaw) : null,
      priority,
      sourceBasis,
      citation: sanitizeText(rec.citation, 200) || null,
    });
  }

  return {
    summary,
    drivingConditions: extras.drivingConditions,
    oilAndFluids: {
      engineOil: sanitizeText(fluidsRaw.engineOil, 120) || null,
      oilVolumeLiters: Number.isFinite(oilVolume) && oilVolume > 0 && oilVolume < 30 ? Math.round(oilVolume * 10) / 10 : null,
      transmissionFluid: sanitizeText(fluidsRaw.transmissionFluid, 120) || null,
      coolant: sanitizeText(fluidsRaw.coolant, 120) || null,
    },
    recommendations,
    manualAnswer: sanitizeText(obj.manualAnswer, 1200) || null,
    manuals: extras.manuals,
    catalogMatchesCount: extras.catalogMatchesCount,
    mode: extras.mode,
  };
}

/**
 * Builds a grounded catalog + uploaded-manual fallback response when AI generation
 * is unconfigured, temporarily unavailable, or returns an invalid payload.
 */
export function buildManualRecommendationFallback(input: {
  drivingConditions: "normal" | "severe";
  question?: string;
  manuals: InternetArchiveManual[];
  uploadedChunks: ManualChunkSearchHit[];
  catalogContext: ReturnType<typeof getVehicleRecommendations>;
  catalogMatchesCount: number;
  reason: "missing_config" | "provider_error";
}): ManualRecommendationsResult {
  const firstSpecs = input.uploadedChunks.find(
    (c) =>
      c.structuredSpecs &&
      (c.structuredSpecs.engineOil ||
        c.structuredSpecs.oilVolumeLiters ||
        c.structuredSpecs.transmissionFluid ||
        c.structuredSpecs.coolant),
  )?.structuredSpecs;

  const recommendations: ManualRecommendationItem[] = [
    ...input.uploadedChunks.slice(0, 3).map((chunk) => ({
      title: chunk.sectionTitle || `${chunk.manualTitle} (стр. ${chunk.pageNumber})`,
      action: chunk.content.slice(0, 320),
      dueKm: null,
      priority: "routine" as const,
      sourceBasis: "manual_excerpt" as const,
      citation: `${chunk.manualTitle} · Стр. ${chunk.pageNumber}`,
    })),
    ...input.catalogContext.slice(0, 4).map((item) => ({
      title: item.title,
      action: item.text,
      dueKm: null,
      priority: (item.risk === "safety" ? "safety" : item.risk === "urgent" ? "urgent" : "routine") as
        | "safety"
        | "urgent"
        | "routine",
      sourceBasis: (item.evidenceType === "vehicle_document_excerpt" ? "manual_excerpt" : "oem_schedule_estimate") as
        | "manual_excerpt"
        | "oem_schedule_estimate",
      citation: item.citation ? `${item.citation.documentName || "Документ"} · ${item.citation.locator}` : null,
    })),
  ];

  const cleanQuestion = sanitizeText(input.question, 400);
  const topChunk = input.uploadedChunks[0];
  const manualAnswer =
    cleanQuestion && topChunk
      ? `Выдержка из загруженной инструкции (${topChunk.manualTitle}, стр. ${topChunk.pageNumber}): ${topChunk.content.slice(0, 420)}`
      : null;

  const conditionNote = input.drivingConditions === "severe" ? " (учтены тяжёлые условия эксплуатации)" : "";
  const summary =
    input.reason === "missing_config"
      ? `Найдено выдержек и правил: ${input.catalogMatchesCount}${conditionNote}. AI-анализ недоступен без настройки Gemini или OpenRouter API.`
      : `Показаны выдержки из загруженного мануала и базы знаний: ${input.catalogMatchesCount}${conditionNote}. Облачный AI временно недоступен, применён локальный справочный разбор.`;

  return {
    summary,
    drivingConditions: input.drivingConditions,
    oilAndFluids: firstSpecs
      ? {
          engineOil: firstSpecs.engineOil ?? null,
          oilVolumeLiters: firstSpecs.oilVolumeLiters ?? null,
          transmissionFluid: firstSpecs.transmissionFluid ?? null,
          coolant: firstSpecs.coolant ?? null,
        }
      : { engineOil: null, oilVolumeLiters: null, transmissionFluid: null, coolant: null },
    recommendations,
    manualAnswer,
    manuals: input.manuals,
    catalogMatchesCount: input.catalogMatchesCount,
    mode: "catalog_only",
  };
}
