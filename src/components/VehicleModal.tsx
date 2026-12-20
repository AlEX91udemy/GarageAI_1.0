import { useModalFocus } from "./useModalFocus";
import React, { useEffect, useRef, useState } from "react";
import {
  X,
  Car,
  Plus,
  Trash2,
  Check,
  CheckCircle2,
  Sparkles,
  Gauge,
  Palette,
  Shield,
  Layers,
  HelpCircle,
  Lock,
  ChevronDown,
  ScanLine,
  Camera,
  Upload,
  Loader2,
} from "lucide-react";
import { Vehicle, VehicleRegistrationData, type ConfirmedVehicleMarket } from "../types";
import { nhtsaCountLabel } from "../utils/diagnosticTasks";
import { decodeVinViaNhtsa, requestVehicleDocumentOcr, VehicleDocumentOcrResult, type NhtsaVinResponse } from "../api";
import { LicensePlateBadge } from "./LicensePlateBadge";
import { CarCascadeSelector } from "./CarCascadeSelector";
import { CarBodyType, findGeneration } from "../carCatalog";
import { getVerifiedPowertrainOptions } from "../catalog/verifiedPowertrainProfiles";
import { decodeVin } from "../mobile/barcodeScannerService";
import { RoundedSelect } from "./RoundedSelect";
import { prepareVehiclePhotoDraft } from "../utils/vehiclePhotoDraft";
import { prepareVehiclePhotoInput } from "../utils/vehiclePhotoInput";
import { parseVehicleManufactureYear, vehicleManufactureYears } from "../utils/vehicleYear";
import { vehicleCatalogYearSuggestions } from "../utils/vehicleCatalogYears";
import { MAX_VEHICLE_MILEAGE_KM, parseOptionalVehicleVin, parseVehicleMileage } from "../utils/vehicleInput";

const STANDARD_VEHICLE_COLOR = "#dc2626";

interface VehicleModalProps {
  currentVehicle?: Vehicle;
  allVehicles: Vehicle[];
  initialMode?: "edit" | "add";
  initialVin?: string;
  initialOpenStsScanner?: boolean;
  onClose: () => void;
  onSaveVehicle: (vehicle: Vehicle) => boolean | void;
  onAddVehicle: (vehicle: Vehicle) => boolean | void;
  onDeleteVehicle: (vehicleId: string) => boolean | void;
}

// Preset vehicle templates for quick 1-click addition
const PRESETS: Array<{
  make: string;
  model: string;
  generation: string;
  bodyType: CarBodyType;
  year: number;
  engine: string;
  fuelType: string;
  transmission: string;
  driveType: string;
  mileage: number;
  colorHex: string;
}> = [
  {
    make: "Nissan",
    model: "X-Trail",
    generation: "T31 Рестайлинг",
    bodyType: "suv",
    year: 2008,
    engine: "2.0L MR20DE (141 л.с.)",
    fuelType: "Бензин (АИ-95)",
    transmission: "Вариатор Jatco JF011E",
    driveType: "Полный привод (All-Mode 4x4-i)",
    mileage: 206000,
    colorHex: STANDARD_VEHICLE_COLOR,
  },
  {
    make: "Toyota",
    model: "Corolla Cross",
    generation: "XG10",
    bodyType: "suv",
    year: 2025,
    engine: "2.0L Dynamic Force Hybrid (196 л.с.)",
    fuelType: "Бензин / Гибрид",
    transmission: "E-CVT",
    driveType: "Полный привод AWD-i",
    mileage: 18500,
    colorHex: STANDARD_VEHICLE_COLOR,
  },
  {
    make: "BMW",
    model: "3 Series 320d",
    generation: "F30 LCI",
    bodyType: "sedan",
    year: 2017,
    engine: "2.0d B47D20 (190 л.с.)",
    fuelType: "Дизель",
    transmission: "АКПП 8-ст ZF 8HP",
    driveType: "Полный привод xDrive",
    mileage: 142000,
    colorHex: STANDARD_VEHICLE_COLOR,
  },
  {
    make: "Chery",
    model: "Tiggo 7 Pro Max",
    generation: "I Рестайлинг",
    bodyType: "suv",
    year: 2023,
    engine: "1.6 TGDI SQRF4J16 (150 л.с.)",
    fuelType: "Бензин (АИ-92/95)",
    transmission: "РКПП 7DCT300",
    driveType: "AWD",
    mileage: 38000,
    colorHex: STANDARD_VEHICLE_COLOR,
  },
  {
    make: "Lada",
    model: "Vesta SW Cross",
    generation: "NG (Новое поколение)",
    bodyType: "suv",
    year: 2024,
    engine: "1.8 EVO (122 л.с.)",
    fuelType: "Бензин (АИ-95)",
    transmission: "Вариатор CVT WLY",
    driveType: "Передний привод",
    mileage: 12000,
    colorHex: STANDARD_VEHICLE_COLOR,
  },
];

const uniqueOptions = (current: string, suggested: string[] | undefined, defaults: string[]) =>
  Array.from(new Set([current, ...(suggested || []), ...defaults].filter(Boolean)));

interface ModernSelectProps {
  id: string;
  value: string;
  options: string[];
  placeholder: string;
  required?: boolean;
  onChange: (value: string) => void;
}

const ModernSelect: React.FC<ModernSelectProps> = ({ id, value, options, placeholder, required, onChange }) => {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handlePointerDown = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", handlePointerDown);
    return () => document.removeEventListener("pointerdown", handlePointerDown);
  }, []);

  return (
    <div ref={rootRef} className="relative">
      <button
        id={id}
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((current) => !current)}
        className={`w-full flex items-center justify-between gap-2 bg-neutral-50 border border-neutral-200 rounded-2xl px-3 py-2 text-xs text-left transition focus:outline-none focus:border-brand-light focus:ring-2 focus:ring-brand-border ${value ? "text-neutral-800" : "text-neutral-400"}`}
      >
        <span className="truncate">{value || placeholder}</span>
        <ChevronDown className={`w-4 h-4 shrink-0 text-neutral-400 transition-transform ${open ? "rotate-180" : ""}`} />
      </button>
      <input tabIndex={-1} aria-hidden="true" value={value} onChange={() => undefined} required={required} className="sr-only" />
      {open && (
        <div role="listbox" aria-labelledby={id} className="absolute left-0 right-0 top-full z-40 mt-1 max-h-56 overflow-y-auto rounded-2xl border border-neutral-200 dark:border-[#243044] bg-white dark:bg-[#17202e] p-1.5 shadow-xl shadow-neutral-900/10">
          {options.map((option) => (
            <button
              key={option}
              type="button"
              role="option"
              aria-selected={value === option}
              onClick={() => { onChange(option); setOpen(false); }}
              className={`w-full rounded-xl px-3 py-2 text-left text-xs transition ${value === option ? "bg-neutral-900 dark:bg-brand-strong text-white" : "text-neutral-700 dark:text-slate-200 hover:bg-neutral-100 dark:hover:bg-[#1E293B]"}`}
            >
              {option}
            </button>
          ))}
        </div>
      )}
    </div>
  );
};

// Quick VIN origin decoder helper
const decodeVinOrigin = (vinStr: string) => {
  if (!vinStr || vinStr.length < 3) return "";
  const first = vinStr.charAt(0).toUpperCase();
  const firstTwo = vinStr.substring(0, 2).toUpperCase();

  if (first === "J") return "Производство: Япония 🇯🇵";
  if (first === "W") return "Производство: Германия 🇩🇪";
  if (first === "K") return "Производство: Южная Корея 🇰🇷";
  if (first === "L") return "Производство: Китай 🇨🇳";
  if (first === "X" || firstTwo === "X7" || firstTwo === "X8") return "Производство: Россия 🇷🇺";
  if (first === "1" || first === "4" || first === "5") return "Производство: США 🇺🇸";
  if (first === "2") return "Производство: Канада 🇨🇦";
  if (first === "3") return "Производство: Мексика 🇲🇽";
  if (first === "S") return "Производство: Великобритания 🇬🇧";
  if (first === "V" && (firstTwo === "VF" || firstTwo === "VR")) return "Производство: Франция 🇫🇷";
  if (first === "Z") return "Производство: Италия 🇮🇹";
  return "Корректный формат VIN";
};

interface StsScannerProps {
  existingVin?: string;
  existingYear?: number;
  onClose: () => void;
  onApply: (result: VehicleDocumentOcrResult) => void;
}

const StsScanner: React.FC<StsScannerProps> = ({ existingVin, existingYear, onClose, onApply }) => {
  const [image, setImage] = useState<string | null>(null);
  const [pdf, setPdf] = useState<File | null>(null);
  const selection = useRef(0);
  const preparation = useRef<AbortController | null>(null);
  const scanRequest = useRef<AbortController | null>(null);
  const [result, setResult] = useState<VehicleDocumentOcrResult | null>(null);
  const [manualVin, setManualVin] = useState("");
  const [busy, setBusy] = useState(false);
  const [preparing, setPreparing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const cameraRef = useRef<HTMLInputElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const retryFocusRef = useRef<HTMLButtonElement>(null);
  const resultHeadingRef = useRef<HTMLHeadingElement>(null);
  const scannerRef = useModalFocus(onClose, true, '[data-modal-trigger="vehicle-sts"]', true);

  useEffect(() => {
    if (result) resultHeadingRef.current?.focus();
  }, [result]);

  useEffect(() => () => {
    preparation.current?.abort();
    scanRequest.current?.abort();
  }, []);

  const chooseFile = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const input = event.currentTarget;
    const file = input.files?.[0];
    input.value = "";
    if (!file || busy) return;
    const revision = ++selection.current;
    preparation.current?.abort();
    setPreparing(false);
    setImage(null);
    setPdf(null);
    setResult(null);
    if (file.type === "application/pdf" || (!file.type && /\.pdf$/i.test(file.name))) {
      setError(null);
      setPdf(file);
      return;
    }
    if (!file.type.startsWith("image/")) {
      setError("Выберите фото (JPG, PNG или WebP) либо PDF-выписку ЭПТС.");
      return;
    }
    setError(null);
    setPreparing(true);
    const controller = new AbortController();
    preparation.current = controller;
    try {
      const next = await prepareVehiclePhotoInput(file, controller.signal);
      if (selection.current === revision && !controller.signal.aborted) setImage(next);
    } catch (e) {
      if (selection.current === revision && !controller.signal.aborted) {
        setError(e instanceof Error ? e.message : "Не удалось прочитать фото. Попробуйте другой файл.");
      }
    } finally {
      if (selection.current === revision && !controller.signal.aborted) setPreparing(false);
    }
  };

  const scan = async () => {
    if ((!image && !pdf) || busy || scanRequest.current) return;
    const controller = new AbortController();
    scanRequest.current = controller;
    setBusy(true);
    setError(null);
    try {
      if (pdf) {
        const { readVehicleEptsPdf } = await import("../utils/vehicleEptsPdf");
        if (controller.signal.aborted) return;
        const draft = await readVehicleEptsPdf(pdf);
        if (controller.signal.aborted) return;
        if (existingVin && existingVin.trim().toUpperCase() !== draft.vin) {
          setError("VIN в выписке отличается от VIN автомобиля. Проверьте выписку или добавьте отдельный автомобиль.");
          return;
        }
        if (existingYear && draft.year !== undefined && draft.year !== existingYear) {
          setError("Год в выписке отличается от указанного у автомобиля. Сверьте его и исправьте вручную.");
          return;
        }
        setResult(draft);
        return;
      }
      if (!image) return;
      const mime = image.match(/^data:([^;]+);/)?.[1] || "image/jpeg";
      const recognized = await requestVehicleDocumentOcr(image, mime, controller.signal);
      if (controller.signal.aborted) return;
      const photo = prepareVehiclePhotoDraft(recognized, { vin: existingVin, year: existingYear });
      if (!photo.ok) {
        setError({
          unreadable: "Не удалось надёжно распознать документ. Попробуйте другое фото или введите VIN вручную.",
          vin: "Не удалось сверить VIN на фото с карточкой. Попробуйте другое фото или отредактируйте карточку вручную.",
          year: "Год на фото отличается от года в карточке. Сверьте его и исправьте вручную.",
        }[photo.reason]);
        return;
      }
      setResult(photo.draft);
    } catch (e) {
      if (!controller.signal.aborted) setError(e instanceof Error ? e.message : (pdf ? "Не удалось прочитать PDF-выписку. Введите VIN вручную." : "Не удалось распознать СТС"));
    } finally {
      scanRequest.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  };

  const applyManualVin = () => {
    if (busy) return;
    const vin = manualVin.toUpperCase().replace(/[^A-Z0-9]/g, "");
    if (vin.length !== 17 || /[IOQ]/.test(vin)) {
      setError("VIN должен содержать 17 символов и не содержать I, O или Q.");
      return;
    }
    setResult({ documentType: "vin", vin, confidence: { vin: 1 } });
    setError(null);
  };

  const fields = result ? [
    ["Марка", result.make], ["Модель", result.model], ["Год", result.year],
    ["Госномер", result.licensePlate], ["VIN", result.vin],
    ["Серия и № СТС", result.stsNumber], ["Дата регистрации", result.registrationDate], ["Дата выдачи СТС", result.stsIssueDate],
    ["Двигатель", result.engine],
    ["Объём", result.engineDisplacementCc ? String(result.engineDisplacementCc) + " см³" : undefined],
    ["Мощность", result.enginePowerHp ? String(result.enginePowerHp) + " л.с." : result.enginePowerKw ? String(result.enginePowerKw) + " кВт" : undefined],
    ["Топливо", result.fuelType], ["Масса", result.massKg ? String(result.massKg) + " кг" : undefined],
  ].filter(([, value]) => value !== undefined && value !== null && String(value).trim()) : [];

  return <div ref={scannerRef} role="dialog" aria-modal="true" aria-labelledby="vehicle-document-scanner-title" tabIndex={-1} className="fixed inset-0 z-[80] bg-[#F4F5F8] text-neutral-900 flex flex-col">
    <header className="px-4 py-3 flex items-center justify-between border-b border-neutral-200 bg-white"><button type="button" onClick={onClose} className="text-xs text-neutral-600 hover:text-neutral-900">← Назад</button><span id="vehicle-document-scanner-title" className="text-sm font-black text-neutral-900">Сканирование авто-документа</span><span className="w-12" /></header>
    <main aria-busy={busy || preparing} className="flex-1 overflow-y-auto p-4 space-y-4">
      {!result && <>
        <div className="text-center"><h2 className="text-lg font-black">Сфотографируйте документ автомобиля</h2><p className="text-xs text-neutral-500 mt-1">Подойдут фото СТС, ПТС, ТТС или PDF-выписка ЭПТС с текстовым слоем. PDF читается на устройстве.</p></div>
        <div className="relative aspect-[4/3] rounded-2xl overflow-hidden border-2 border-brand/70 bg-neutral-200 max-w-xl mx-auto">{image ? <img src={image} alt="Предпросмотр СТС" className="w-full h-full object-contain" /> : <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-neutral-500"><Camera className="w-10 h-10" /><span className="text-xs">{pdf ? "PDF-выписка выбрана" : preparing ? "Подготавливаем фото…" : "Фото ещё не выбрано"}</span></div>}<div className="absolute inset-4 border-2 border-dashed border-white/80 rounded-xl pointer-events-none" /></div>
        {error && <p role="alert" className="text-xs text-brand-strong text-center">{error}</p>}
        <div className="flex justify-center gap-2"><button type="button" onClick={() => cameraRef.current?.click()} className="px-4 py-2 rounded-xl bg-brand-strong text-white text-xs font-bold flex items-center gap-2"><Camera className="w-4 h-4" />Камера</button><button ref={retryFocusRef} type="button" onClick={() => fileRef.current?.click()} className="px-4 py-2 rounded-xl bg-neutral-200 text-neutral-800 text-xs font-bold flex items-center gap-2 border border-neutral-300"><Upload className="w-4 h-4" />Файл</button><input ref={cameraRef} type="file" accept="image/*" capture="environment" onChange={chooseFile} className="hidden" /><input ref={fileRef} type="file" accept="image/*,application/pdf,.pdf" onChange={chooseFile} className="hidden" /></div>
        <button type="button" disabled={(!image && !pdf) || busy} onClick={scan} className="w-full max-w-xl mx-auto py-3 rounded-xl bg-brand-strong hover:bg-brand-hover text-white text-xs font-black disabled:opacity-40 flex items-center justify-center gap-2 transition">{busy ? <><Loader2 className="w-4 h-4 animate-spin" />Распознаём документ...</> : <><ScanLine className="w-4 h-4" />Распознать и заполнить данные</>}</button>
        <div className="max-w-xl mx-auto border-t border-neutral-200 pt-3">
          <label className="block text-xs font-semibold text-neutral-700">Или введите VIN вручную
            <div className="mt-1 flex gap-2"><input aria-label="VIN вручную" value={manualVin} maxLength={24} onChange={(event) => setManualVin(event.target.value.toUpperCase())} placeholder="17 символов" className="min-w-0 flex-1 rounded-xl border border-neutral-200 bg-white px-3 py-2 font-mono"/><button type="button" onClick={applyManualVin} className="rounded-xl bg-neutral-200 px-3 py-2">Проверить</button></div>
          </label>
        </div>
      </>}
      {result && <>
        <div className="text-center"><h2 ref={resultHeadingRef} tabIndex={-1} className="text-lg font-black">Данные распознаны</h2><p className="text-xs text-neutral-500 mt-1">{result.documentType === "vin" ? "VIN проверен по формату. Модель и год не определяются только по первым символам." : `Тип документа: ${{ sts: "СТС", pts: "ПТС / ЭПТС", epts: "выписка ЭПТС (PDF)", tts: "ТТС", unknown: "автодокумент", vin: "VIN" }[result.documentType || "unknown"]}. Проверьте значения перед переносом.${image ? " VIN с фото не переносится: введите его вручную." : ""}`}</p></div>
        <div className="rounded-2xl bg-white border border-neutral-200 p-4 grid grid-cols-2 gap-2">{fields.map(([label, value]) => <div key={label} className="rounded-xl bg-neutral-50 border border-neutral-100 p-2"><div className="text-[10px] text-neutral-500">{label}</div><div className="text-xs font-bold text-neutral-900 break-words">{String(value)}</div></div>)}</div>
        <div className="flex gap-2"><button type="button" onClick={() => { setResult(null); requestAnimationFrame(() => retryFocusRef.current?.focus()); }} className="flex-1 py-3 rounded-xl bg-neutral-200 text-neutral-800 text-xs font-bold">Переснять</button><button type="button" onClick={() => onApply(result)} className="flex-1 py-3 rounded-xl bg-brand-strong text-white text-xs font-bold">Заполнить автомобиль</button></div>
      </>}
    </main>
  </div>;
};

export const VehicleModal: React.FC<VehicleModalProps> = ({
  currentVehicle,
  allVehicles,
  initialMode = "edit",
  initialVin,
  initialOpenStsScanner = false,
  onClose,
  onSaveVehicle,
  onAddVehicle,
  onDeleteVehicle,
}) => {
  const [mode, setMode] = useState<"edit" | "add">(initialMode);
  const [showStsScanner, setShowStsScanner] = useState(Boolean(initialOpenStsScanner));

  // Form states
  const [make, setMake] = useState(mode === "add" ? "" : (currentVehicle?.make || ""));
  const [model, setModel] = useState(mode === "add" ? "" : (currentVehicle?.model || ""));
  const [generation, setGeneration] = useState(mode === "add" ? "" : (currentVehicle?.generation || ""));
  const [market, setMarket] = useState(mode === "add" ? "" : (currentVehicle?.market || ""));
  const [confirmedMarket, setConfirmedMarket] = useState<ConfirmedVehicleMarket | undefined>(mode === "add" ? undefined : currentVehicle?.confirmedMarket);
  const confirmedMarketForProfile = market === confirmedMarket ? confirmedMarket : undefined;
  const [bodyType, setBodyType] = useState<CarBodyType | undefined>(
    mode === "add" ? undefined : currentVehicle?.bodyType
  );
  const [year, setYear] = useState<number | "">(mode === "add" ? "" : (currentVehicle?.year ?? ""));
  const [chooseOutsideCatalog, setChooseOutsideCatalog] = useState(false);
  const validYear = parseVehicleManufactureYear(year);
  const allYears = vehicleManufactureYears();
  const catalogYears = vehicleCatalogYearSuggestions(make, model, generation);
  const usesCatalog = catalogYears.length > 0;
  const documentYearMode = usesCatalog && (chooseOutsideCatalog || (validYear !== undefined && !catalogYears.includes(validYear)));
  const [engine, setEngine] = useState(mode === "add" ? "" : (currentVehicle?.engine || ""));
  const [fuelType, setFuelType] = useState(mode === "add" ? "" : (currentVehicle?.fuelType || ""));
  const [transmission, setTransmission] = useState(mode === "add" ? "" : (currentVehicle?.transmission || ""));
  const [driveType, setDriveType] = useState(mode === "add" ? "" : (currentVehicle?.driveType || ""));
  const [drivingConditions, setDrivingConditions] = useState<"normal" | "severe">(
    mode === "add" ? "normal" : (currentVehicle?.drivingConditions === "severe" ? "severe" : "normal")
  );
  const matchedGeneration = findGeneration(make, model, generation);
  const verifiedPowertrain = getVerifiedPowertrainOptions({ make, model, generation, market: confirmedMarketForProfile, year: year === "" ? undefined : year });
  const transmissionOptions = uniqueOptions(transmission, [...verifiedPowertrain.transmissions, ...(matchedGeneration?.transmissionSuggestions ?? [])], [
    "АКПП",
    "МКПП",
    "Вариатор (CVT)",
    "Роботизированная КПП (DCT)",
  ]);
  const driveOptions = uniqueOptions(driveType, matchedGeneration?.driveTypeSuggestions, [
    "Передний привод",
    "Задний привод",
    "Полный привод (AWD/4WD)",
  ]);
  const engineOptions = uniqueOptions(engine, [...verifiedPowertrain.engines, ...(matchedGeneration?.engineSuggestions ?? [])], [
    "1.6L бензин",
    "2.0L бензин",
    "2.5L бензин",
    "Дизельный двигатель",
    "Гибридная установка",
    "Электродвигатель",
  ]);
  const fuelOptions = uniqueOptions(fuelType, matchedGeneration?.fuelTypeSuggestions, [
    "Бензин (АИ-95)",
    "Бензин (АИ-92)",
    "Дизель",
    "Бензин / Гибрид",
    "Электричество",
  ]);

  const [mileage, setMileage] = useState<number | "">(mode === "add" ? "" : (currentVehicle?.currentMileage ?? ""));
  const colorHex = STANDARD_VEHICLE_COLOR;
  const [licensePlate, setLicensePlate] = useState(mode === "add" ? "" : (currentVehicle?.licensePlate || ""));
  const [vin, setVin] = useState(mode === "add" ? "" : (currentVehicle?.vin || ""));
  const [registrationData, setRegistrationData] = useState<VehicleRegistrationData>(mode === "add" ? {} : (currentVehicle?.registrationData || {}));
  const [nhtsaBusy, setNhtsaBusy] = useState(false);
  const [nhtsaError, setNhtsaError] = useState<string | null>(null);
  const [nhtsaResult, setNhtsaResult] = useState<NhtsaVinResponse | null>(null);
  const decodedVin = decodeVin(vin, currentVehicle, allVehicles);

  const handleNhtsaVinLookup = async () => {
    const normalized = vin.trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
    if (normalized.length !== 17 || /[IOQ]/.test(normalized)) {
      setNhtsaError("Для проверки NHTSA введите 17-значный VIN без букв I, O, Q.");
      return;
    }
    setNhtsaBusy(true);
    setNhtsaError(null);
    try {
      const response = await decodeVinViaNhtsa(normalized);
      setNhtsaResult(response);
      const { decoded } = response;
      if (decoded.make) setMake(decoded.make);
      if (decoded.model) setModel(decoded.model);
      // NHTSA returns a model year, not the manufacture year printed on the vehicle document.
      if (decoded.bodyType) setBodyType(decoded.bodyType);
      if (decoded.engine) setEngine(decoded.engine);
      if (decoded.fuelType) setFuelType(decoded.fuelType);
      if (decoded.transmission) setTransmission(decoded.transmission);
      if (decoded.driveType) setDriveType(decoded.driveType);
    } catch (err) {
      setNhtsaError(err instanceof Error ? err.message : "Не удалось выполнить запрос к NHTSA.");
    } finally {
      setNhtsaBusy(false);
    }
  };

  useEffect(() => {
    const cleanedVin = initialVin?.replace(/[^A-Za-z0-9]/g, "").toUpperCase();
    if (cleanedVin && cleanedVin !== vin) setVin(cleanedVin);
  }, [initialVin]);

  const applyStsData = (data: VehicleDocumentOcrResult) => {
    setRegistrationData((current) => ({
      ...current,
      ...Object.fromEntries(
        Object.entries({
          engineDisplacementCc: data.engineDisplacementCc, enginePowerKw: data.enginePowerKw,
          enginePowerHp: data.enginePowerHp, maxMassKg: data.maxMassKg, massKg: data.massKg,
          seats: data.seats, registrationDate: data.registrationDate, stsNumber: data.stsNumber, stsIssueDate: data.stsIssueDate,
        }).filter(([, value]) => value !== undefined && value !== null && value !== "")
      ),
    }));
    if (data.make) setMake(data.make.trim());
    if (data.model) setModel(data.model.trim());
    if (data.generation) setGeneration(data.generation.trim());
    const documentYear = parseVehicleManufactureYear(data.year);
    if (documentYear !== undefined) setYear(documentYear);
    if (data.licensePlate) setLicensePlate(data.licensePlate.trim().toUpperCase());
    if (data.vin) {
      const normalizedVin = data.vin.replace(/[^A-Za-z0-9]/g, "").toUpperCase();
      if (normalizedVin.length === 17 && !/[IOQ]/.test(normalizedVin)) setVin(normalizedVin);
    }
    if (data.engine) setEngine(data.engine.trim());
    else if (data.engineDisplacementCc) setEngine(String(data.engineDisplacementCc) + " см³" + (data.enginePowerHp ? ", " + data.enginePowerHp + " л.с." : ""));
    if (data.fuelType) setFuelType(data.fuelType.trim());
    if (data.bodyType) {
      const type = data.bodyType.toLowerCase();
      const mapped: CarBodyType | undefined = type.includes("внедорож") || type.includes("крос") ? "suv" : type.includes("седан") ? "sedan" : type.includes("хэтч") ? "hatchback" : type.includes("универс") ? "wagon" : type.includes("купе") ? "coupe" : bodyType;
      setBodyType(mapped);
    }
    setShowStsScanner(false);
  };

  // Only an exact VIN match in the garage may fill model and year automatically.
  // Unknown VINs leave the user's existing vehicle details untouched.
  useEffect(() => {
    const decoded = decodeVin(vin, currentVehicle, allVehicles);
    if (!decoded) return;

    if (decoded.make && decoded.make !== "Иномарка / OEM") {
      setMake(decoded.make);
    }
    const isGenericModel = !decoded.model || decoded.model === "Автомобиль" || / \(\d{4}\)$/.test(decoded.model);
    if (!isGenericModel) {
      setModel(decoded.model.replace(/ \(F30\)$/, ""));
    }
    const savedYear = parseVehicleManufactureYear(decoded.year);
    if (savedYear !== undefined) setYear(savedYear);
  }, [vin, currentVehicle, allVehicles]);

  const applyPreset = (p: typeof PRESETS[0]) => {
    setMake(p.make);
    setModel(p.model);
    setGeneration(p.generation);
    setBodyType(p.bodyType);
    setYear(p.year);
    setEngine(p.engine);
    setFuelType(p.fuelType);
    setTransmission(p.transmission);
    setDriveType(p.driveType);
    setMileage(p.mileage);
  };

  const handleStartAdd = () => {
    setMode("add");
    setMake("");
    setModel("");
    setGeneration("");
    setMarket("");
    setConfirmedMarket(undefined);
    setBodyType(undefined);
    setYear("");
    setChooseOutsideCatalog(false);
    setEngine("");
    setFuelType("");
    setTransmission("");
    setDriveType("");
    setDrivingConditions("normal");
    setMileage("");
    setLicensePlate("");
    setVin("");
    setRegistrationData({});
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const validMileage = parseVehicleMileage(mileage);
    const parsedVin = parseOptionalVehicleVin(vin);
    const unchangedLegacyVin = mode === "edit" && vin === currentVehicle?.vin;
    if (!make.trim() || !model.trim() || validYear === undefined || validMileage === undefined ||
        (parsedVin === null && !unchangedLegacyVin)) return;

    if (mode === "edit" && currentVehicle) {
      const updated: Vehicle = {
        ...currentVehicle,
        make: make.trim(),
        model: model.trim(),
        generation: generation.trim() || undefined,
        market,
        confirmedMarket: confirmedMarketForProfile,
        bodyType,
        year: validYear,
        engine: engine.trim(),
        fuelType: fuelType.trim(),
        transmission: transmission.trim(),
        driveType: driveType.trim(),
        drivingConditions,
        currentMileage: validMileage,
        colorHex: currentVehicle.colorHex || STANDARD_VEHICLE_COLOR,
        licensePlate: currentVehicle?.licensePlate, // Locked upon creation
        vin: unchangedLegacyVin ? currentVehicle.vin : parsedVin ?? "",
        registrationData,
        photoUrl: undefined,
        lastMileageUpdate: new Date().toLocaleDateString("ru-RU"),
      };
      if (onSaveVehicle(updated) === false) return;
    } else {
      const newV: Vehicle = {
        id: "car-" + crypto.randomUUID(),
        make: make.trim(),
        model: model.trim(),
        generation: generation.trim() || undefined,
        market: market || undefined,
        confirmedMarket: confirmedMarketForProfile,
        bodyType,
        year: validYear,
        engine: engine.trim(),
        fuelType: fuelType.trim(),
        transmission: transmission.trim(),
        driveType: driveType.trim(),
        drivingConditions,
        currentMileage: validMileage,
        colorHex,
        licensePlate: licensePlate.trim() || undefined,
        vin: parsedVin ?? undefined,
        registrationData,
        photoUrl: undefined,
        lastMileageUpdate: new Date().toLocaleDateString("ru-RU"),
      };
      if (onAddVehicle(newV) === false) return;
    }
    onClose();
  };

  const dialogRef = useModalFocus(onClose);

  return (
    <div
      ref={dialogRef} role="dialog" aria-modal="true" aria-label="Автомобили" tabIndex={-1}
      className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-4 bg-black/80 backdrop-blur-sm overflow-hidden"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="bg-white rounded-3xl w-full max-w-2xl shadow-2xl border border-neutral-200 flex flex-col max-h-[92vh] overflow-hidden animate-in fade-in zoom-in-95 duration-150">
        {/* Fixed Header */}
        <div className="p-4 sm:p-5 pb-3 border-b border-neutral-100 shrink-0 bg-white">
          <div className="flex items-center justify-between pb-3">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-2xl bg-brand-strong/10 text-brand-strong flex items-center justify-center shrink-0">
                <Car className="w-5 h-5" />
              </div>
              <div>
                <div className="text-[11px] font-bold text-brand-strong uppercase tracking-wider">
                  Управление автопарком
                </div>
                <h2 className="text-lg sm:text-xl font-bold text-neutral-900 leading-tight">
                  {mode === "edit" ? "Редактировать автомобиль" : "Добавить новый автомобиль"}
                </h2>
              </div>
            </div>
            <button
              onClick={onClose}
              className="p-2 hover:bg-neutral-100 rounded-full text-neutral-400 hover:text-neutral-700 transition cursor-pointer"
              title="Закрыть (Esc)"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

        {/* Mode switcher tabs */}
          <div className="flex items-center justify-between pt-3 pb-2 text-xs border-b border-neutral-100">
          <div className="flex items-center gap-2 flex-wrap">
            <button
              onClick={() => {
                setMode("edit");
                if (currentVehicle) {
                  setMake(currentVehicle.make || "");
                  setModel(currentVehicle.model || "");
                  setGeneration(currentVehicle.generation || "");
                  setMarket(currentVehicle.market || "");
                  setConfirmedMarket(currentVehicle.confirmedMarket);
                  setBodyType(currentVehicle.bodyType);
                  setYear(currentVehicle.year ?? "");
                  setEngine(currentVehicle.engine || "");
                  setFuelType(currentVehicle.fuelType || "");
                  setTransmission(currentVehicle.transmission || "");
                  setDriveType(currentVehicle.driveType || "");
                  setDrivingConditions(currentVehicle.drivingConditions === "severe" ? "severe" : "normal");
                  setMileage(currentVehicle.currentMileage ?? "");
                  setLicensePlate(currentVehicle.licensePlate || "");
                  setVin(currentVehicle.vin || "");
                  setRegistrationData(currentVehicle.registrationData || {});
                }
              }}
              className={`px-3.5 py-1.5 rounded-xl font-bold transition cursor-pointer ${
                mode === "edit" ? "bg-neutral-900 dark:bg-brand-strong text-white shadow-sm" : "bg-neutral-100 dark:bg-[#1E293B] text-neutral-600 dark:text-slate-300 hover:bg-neutral-200 dark:hover:bg-[#243044]"
              }`}
            >
              Редактировать {currentVehicle ? `(${currentVehicle.make} ${currentVehicle.model})` : ""}
            </button>
            <button
              onClick={handleStartAdd}
              className={`px-3.5 py-1.5 rounded-xl font-bold transition flex items-center gap-1.5 cursor-pointer ${
                mode === "add" ? "bg-brand-strong text-white shadow-sm" : "bg-neutral-100 text-neutral-700 hover:bg-neutral-200"
              }`}
            >
              <Plus className="w-3.5 h-3.5" />
              <span>+ Добавить авто</span>
            </button>
            <button data-modal-trigger="vehicle-sts"
              type="button"
              onClick={() => setShowStsScanner(true)}
              className="px-3.5 py-1.5 rounded-xl font-bold transition flex items-center gap-1.5 cursor-pointer bg-neutral-100 text-neutral-800 hover:bg-neutral-200 border border-neutral-200"
            >
              <ScanLine className="w-3.5 h-3.5" />
              <span>Сканировать СТС</span>
            </button>
          </div>

          {allVehicles.length > 1 && mode === "edit" && currentVehicle && (
            <button
              type="button"
              onClick={() => {
                if (onDeleteVehicle(currentVehicle.id) !== false) onClose();
              }}
              className="text-xs text-brand-strong hover:text-brand-hover font-semibold flex items-center gap-1 transition cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Удалить</span>
            </button>
          )}
        </div>
      </div>

      {/* Scrollable Form Body */}
      <div className="overflow-y-auto p-4 sm:p-6 flex-1 space-y-4">
        {/* Vehicle Preview Card with Car Icon */}
        <div className="mt-3 p-3 bg-neutral-50 rounded-2xl border border-neutral-200 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div
              className="w-12 h-12 rounded-xl flex items-center justify-center border border-neutral-200 shadow-sm"
              style={{ backgroundColor: colorHex ? `${colorHex}18` : "#F8FAFC" }}
            >
              <Car className="w-6 h-6" style={{ color: colorHex || "#dc2626" }} />
            </div>
            <div>
              <div className="text-xs font-bold text-neutral-900">
                {make || "Марка"} {model || "Модель"} {year ? `(${year})` : ""}
              </div>
              <div className="text-[11px] text-neutral-500">
                {generation || bodyType ? `${generation || ""} • ${bodyType || ""}` : "Параметры авто"}
              </div>
            </div>
          </div>
          {licensePlate && (
            <LicensePlateBadge plate={licensePlate} size="sm" />
          )}
        </div>

        {/* Quick Presets row when in add mode or switching */}
        <div className="mt-3 p-3 bg-neutral-50 rounded-2xl border border-neutral-200/80">
          <div className="text-[11px] font-bold text-neutral-500 uppercase tracking-wider mb-2 flex items-center justify-between">
            <span>Быстрые шаблоны автомобилей:</span>
            <span className="text-[10px] text-neutral-400 font-normal">кликните для автозаполнения</span>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 gap-1.5">
            {PRESETS.map((p, idx) => (
              <button
                key={idx}
                type="button"
                onClick={() => applyPreset(p)}
                className="p-2 bg-white hover:bg-neutral-100 hover:border-brand-light border border-neutral-200 rounded-xl text-left text-xs transition cursor-pointer shadow-xs"
              >
                <div className="flex items-center gap-1.5 mb-0.5">
                  <span
                    className="w-2.5 h-2.5 rounded-full shrink-0 border border-neutral-300"
                    style={{ backgroundColor: p.colorHex }}
                  />
                  <span className="font-bold text-neutral-900 truncate">
                    {p.make}
                  </span>
                </div>
                <div className="text-[11px] text-neutral-600 font-medium truncate">
                  {p.model}
                </div>
                <div className="text-[10px] text-neutral-400 font-mono">
                  {p.year} г.
                </div>
              </button>
            ))}
          </div>
        </div>

        {/* Main Vehicle Form */}
        <form onSubmit={handleSubmit} className="space-y-3 mt-3 text-xs flex flex-col">
          <div style={{ order: 2 }}>
          {/* Linked Hierarchical Selector: Make -> Model -> Generation -> Body Type */}
          <CarCascadeSelector
            make={make}
            model={model}
            generation={generation}
            bodyType={bodyType}
            year={year === "" ? undefined : year}
            engine={engine}
            fuelType={fuelType}
            transmission={transmission}
            driveType={driveType}
            onChangeMake={(value) => {
              if (value !== make) { setYear(""); setChooseOutsideCatalog(false); }
              setMake(value);
            }}
            onChangeModel={(value) => {
              if (value !== model) { setYear(""); setChooseOutsideCatalog(false); }
              setModel(value);
            }}
            onChangeGeneration={(gen) => setGeneration(gen)}
            onChangeBodyType={(bt) => setBodyType(bt)}
            onChangeYear={(y) => setYear(y)}
            onChangeEngine={(eng) => setEngine(eng)}
            onChangeFuelType={(f) => setFuelType(f)}
            onChangeTransmission={(tr) => setTransmission(tr)}
            onChangeDriveType={(dt) => setDriveType(dt)}
          />
          </div>

          {/* Row 2: License Plate & VIN Number */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5" style={{ order: 1 }}>
            {/* License Plate (Configured only once when adding vehicle) */}
            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="font-semibold text-neutral-700">
                  Госномер автомобиля
                </label>
                {mode === "edit" ? (
                  <span className="text-[10px] text-neutral-500 bg-neutral-200/80 px-1.5 py-0.5 rounded flex items-center gap-1 font-medium">
                    <Lock className="w-3 h-3 text-neutral-500" />
                    Зафиксирован
                  </span>
                ) : null}
              </div>
              <div className="relative">
                {mode === "add" ? (
                  <input
                    type="text"
                    value={licensePlate}
                    onChange={(e) => setLicensePlate(e.target.value.toUpperCase())}
                    placeholder="О 742 УМ 197 или М777ММ 777"
                    className="w-full bg-neutral-50 border border-neutral-200 rounded-xl px-3 py-2 text-xs font-mono font-bold uppercase focus:outline-none focus:border-brand"
                  />
                ) : (
                  <input
                    type="text"
                    value={currentVehicle?.licensePlate || "Без госномера"}
                    readOnly
                    disabled
                    title="Госномер зафиксирован при регистрации автомобиля"
                    className="w-full bg-neutral-100 border border-neutral-200 rounded-xl px-3 py-2 text-xs font-mono font-bold uppercase text-neutral-600 cursor-not-allowed"
                  />
                )}
              </div>
            </div>

            {/* VIN Number */}
            <div>
              <div className="flex items-center justify-between mb-1">
                <label htmlFor="vehiclemodal-vin" className="font-semibold text-neutral-700 flex items-center gap-1">
                  <Shield className="w-3.5 h-3.5 text-neutral-500" />
                  <span>VIN-номер (17 символов)</span>
                </label>
                <span className={`text-[10px] font-mono ${vin.length === 17 ? "text-emerald-600 font-bold" : "text-neutral-400"}`}>
                  {vin.length}/17
                </span>
              </div>
              <div className="flex gap-1.5">
                <input
                  type="text"
                  id="vehiclemodal-vin"
                  maxLength={17}
                  pattern={mode === "edit" && vin === currentVehicle?.vin ? undefined : "[A-HJ-NPR-Z0-9]{17}"}
                  title="17 латинских букв и цифр, без I, O и Q. Если VIN нет, оставьте поле пустым."
                  value={vin}
                  onChange={(e) => {
                    setVin(e.target.value.toUpperCase());
                    setNhtsaError(null);
                  }}
                  placeholder="17 символов, если есть"
                  className="min-w-0 flex-1 bg-neutral-50 border border-neutral-200 rounded-xl px-3 py-2 text-xs font-mono font-bold uppercase focus:outline-none focus:border-brand"
                />
                <button
                  id="vehiclemodal-nhtsa-btn"
                  type="button"
                  disabled={nhtsaBusy || vin.trim().length !== 17}
                  onClick={() => void handleNhtsaVinLookup()}
                  className="shrink-0 px-3 py-2 rounded-xl bg-neutral-900 dark:bg-brand-strong hover:bg-neutral-800 dark:hover:bg-brand text-white text-[11px] font-bold disabled:opacity-40 flex items-center gap-1 transition cursor-pointer"
                  title="Расшифровать VIN и искать кампании NHTSA по марке, модели и году"
                >
                  {nhtsaBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
                  <span>NHTSA</span>
                </button>
              </div>
              <p className="text-[10px] text-neutral-500 mt-1">VIN с фото введите вручную. Текстовая выписка ЭПТС и расшифровка NHTSA доступны отдельно.</p>
              {vin && (
                <div className="text-[10px] text-neutral-500 mt-1 flex items-center gap-1">
                  <span>{decodeVinOrigin(vin)}</span>
                </div>
              )}
              {nhtsaError && (
                <div role="alert" className="text-[10px] text-brand-strong mt-1 font-medium">
                  {nhtsaError}
                </div>
              )}
              {nhtsaResult && (
                <div className="mt-1.5 rounded-xl border border-emerald-200 dark:border-emerald-500/30 bg-emerald-50/80 dark:bg-emerald-500/10 p-2 text-[10px] text-emerald-900 dark:text-emerald-200 space-y-1">
                  <div className="font-bold flex items-center justify-between gap-2">
                    <span>
                      NHTSA: {nhtsaResult.decoded.make || "—"} {nhtsaResult.decoded.model || ""} {nhtsaResult.decoded.year || ""}
                      {nhtsaResult.decoded.plantCountry ? ` (${nhtsaResult.decoded.plantCountry})` : ""}
                    </span>
                    <span className={nhtsaResult.recallsStatus !== "available" || nhtsaResult.recallsCount > 0 ? "text-amber-700 dark:text-amber-300 font-extrabold" : "text-emerald-700 dark:text-emerald-300"}>
                      Кампании: {nhtsaCountLabel(nhtsaResult.recallsStatus, nhtsaResult.recallsCount)}
                    </span>
                  </div>
                  <div>По марке, модели и году, не подтверждение применимости по VIN.</div>
                  {nhtsaResult.recallsStatus === "available" && nhtsaResult.recalls.slice(0, 2).map((recall) => (
                    <div key={recall.campaignNumber} className="text-[10px] text-amber-900 dark:text-amber-200 bg-amber-100/70 dark:bg-amber-500/15 rounded-lg px-2 py-1">
                      <strong>{recall.parkIt ? "[STOP / Park It] " : ""}{recall.campaignNumber}</strong> • {recall.component}: {recall.summary}
                    </div>
                  ))}
                </div>
              )}
              {decodedVin && decodedVin.model !== "Автомобиль" && !/ \(\d{4}\)$/.test(decodedVin.model) && (
                <div className="text-[10px] text-emerald-700 mt-1 flex items-center gap-1">
                  <CheckCircle2 className="w-3 h-3 shrink-0" />
                  <span>Распознано: {decodedVin.make} {decodedVin.model}, {decodedVin.year} г.</span>
                </div>
              )}
            </div>
          </div>

          {/* Row 4: Year, Transmission, Drive Type */}
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5" style={{ order: 3 }}>
            <div>
              <label htmlFor="vehiclemodal-year" className="block font-semibold text-neutral-700 mb-1">
                Год выпуска <span className="text-brand-strong">*</span>
              </label>
              <select
                id="vehiclemodal-year"
                value={validYear ?? ""}
                onChange={(event) => {
                  const value = event.target.value;
                  if (value === "other" || value === "catalog") {
                    setChooseOutsideCatalog(value === "other");
                    setYear("");
                    return;
                  }
                  setYear(parseVehicleManufactureYear(value) ?? "");
                }}
                className="vehicle-year-field w-full bg-neutral-50 border border-neutral-200 rounded-xl px-3 py-2 text-xs font-mono font-bold focus:outline-none focus:ring-0 focus:border-brand"
                required
              >
                <option value="" disabled>{documentYearMode ? "Выберите год из СТС / ПТС" : "Выберите год"}</option>
                {(usesCatalog && !documentYearMode ? catalogYears : allYears).map((value) => (
                  <option value={value} key={value}>{value}</option>
                ))}
                {usesCatalog && <option value={documentYearMode ? "catalog" : "other"}>
                  {documentYearMode ? "Вернуться к годам модели" : "Другой год по документу"}
                </option>}
              </select>
            </div>
            <div>
              <label htmlFor="vehiclemodal-market" className="block font-semibold text-neutral-700 mb-1">Страна / рынок поставки</label>
              <RoundedSelect
                id="vehiclemodal-market"
                value={market}
                onChange={(value) => {
                  setMarket(value);
                  setConfirmedMarket(value && value !== "OTHER" ? value as ConfirmedVehicleMarket : undefined);
                }}
                placeholder="Не указан"
                options={[
                  { value: "", label: "Не указан" },
                  { value: "RU", label: "Россия" },
                  { value: "EU", label: "Европа" },
                  { value: "US", label: "США" },
                  { value: "CA", label: "Канада" },
                  { value: "JP", label: "Япония" },
                  { value: "TH", label: "Таиланд" },
                  { value: "OTHER", label: "Другой рынок (в том числе ЕАЭС вне России)" },
                ]}
              />
              <p className="mt-1 text-[10px] text-neutral-500">{confirmedMarketForProfile ? "Страна первоначальной поставки" : "Для точных данных сверьте рынок с документами и выберите его заново"}</p>
            </div>
            <div>
              <label htmlFor="vehiclemodal-field-1" className="block font-semibold text-neutral-700 mb-1">
                Трансмиссия (КПП)
              </label>
              <ModernSelect
                id="vehiclemodal-field-1"
                value={transmission}
                onChange={setTransmission}
                options={transmissionOptions}
                placeholder="Выберите трансмиссию"
              />
            </div>
            <div>
              <label htmlFor="vehiclemodal-field-2" className="block font-semibold text-neutral-700 mb-1">
                Привод
              </label>
              <ModernSelect
                id="vehiclemodal-field-2"
                value={driveType}
                onChange={setDriveType}
                options={driveOptions}
                placeholder="Выберите привод"
              />
            </div>
          </div>

          {/* Row 5: Engine, Fuel, Mileage */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5" style={{ order: 4 }}>
            <div>
              <label className="block font-semibold text-neutral-700 mb-1">
                Двигатель
              </label>
              <ModernSelect
                value={engine}
                onChange={setEngine}
                options={engineOptions}
                placeholder="Выберите двигатель"
                id="vehiclemodal-field-engine"
              />
            </div>
            <div>
              <label htmlFor="vehiclemodal-field-3" className="block font-semibold text-neutral-700 mb-1">
                Топливо
              </label>
              <ModernSelect
                id="vehiclemodal-field-3"
                value={fuelType}
                onChange={setFuelType}
                options={fuelOptions}
                placeholder="Выберите топливо"
              />
            </div>
            <div>
              <label className="block font-semibold text-neutral-700 mb-1">
                Текущий пробег <span className="text-brand-strong">*</span>
              </label>
              <div className="relative">
                <input
                  type="number"
                  min="0"
                  max={MAX_VEHICLE_MILEAGE_KM}
                  step={1}
                  value={mileage}
                  onChange={(e) => setMileage(e.target.value === "" ? "" : Number(e.target.value))}
                  className="w-full bg-neutral-50 border border-neutral-200 rounded-xl px-3 pr-10 py-2 text-xs font-mono font-bold"
                  required
                />
                <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-xs text-neutral-400">км</span>
              </div>
            </div>
          </div>

          {/* Row 6: Driving conditions */}
          <div style={{ order: 4 }}>
            <label className="block font-semibold text-neutral-700 mb-1">
              Условия эксплуатации (для расчёта интервалов ТО)
            </label>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                aria-pressed={drivingConditions === "normal"}
                onClick={() => setDrivingConditions("normal")}
                className={`px-3 py-2 rounded-xl border text-xs font-semibold transition cursor-pointer ${
                  drivingConditions === "normal"
                    ? "bg-neutral-900 dark:bg-brand-strong text-white border-neutral-900 dark:border-brand-strong"
                    : "bg-neutral-50 dark:bg-[#1E293B] text-neutral-700 dark:text-slate-300 border-neutral-200 dark:border-[#243044] hover:bg-neutral-100 dark:hover:bg-[#243044]"
                }`}
              >
                Обычные
              </button>
              <button
                type="button"
                aria-pressed={drivingConditions === "severe"}
                onClick={() => setDrivingConditions("severe")}
                className={`px-3 py-2 rounded-xl border text-xs font-semibold transition cursor-pointer ${
                  drivingConditions === "severe"
                    ? "bg-brand-strong text-white border-brand-strong"
                    : "bg-neutral-50 dark:bg-[#1E293B] text-neutral-700 dark:text-slate-300 border-neutral-200 dark:border-[#243044] hover:bg-neutral-100 dark:hover:bg-[#243044]"
                }`}
              >
                Тяжёлые (пробки, зима)
              </button>
            </div>
          </div>

          {/* Action buttons */}
          <div className="flex justify-end gap-2 pt-4 border-t border-neutral-100" style={{ order: 5 }}>
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 bg-neutral-100 hover:bg-neutral-200 text-neutral-700 rounded-xl font-medium transition cursor-pointer"
            >
              Отмена
            </button>
            <button
              type="submit"
              className="px-6 py-2 bg-brand-strong hover:bg-brand text-white font-bold rounded-xl shadow-lg shadow-brand-strong/30 transition cursor-pointer"
            >
              {mode === "edit" ? "Сохранить параметры" : "Добавить автомобиль в гараж"}
            </button>
          </div>
        </form>
      </div>
      {showStsScanner && <StsScanner existingVin={mode === "edit" ? currentVehicle?.vin : undefined} existingYear={mode === "edit" ? currentVehicle?.year : undefined} onClose={() => setShowStsScanner(false)} onApply={applyStsData} />}
    </div>
  </div>
);
};
