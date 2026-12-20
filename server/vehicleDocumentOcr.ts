import { parseDocumentManufactureYear } from "../src/utils/vehicleYear";
import { normalizeReceiptDate } from "../src/receiptFields";
import { normalizeExtractedVin, normalizeOcrHomoglyphs, normalizeRussianPlate } from "./documentOcr";

export interface ParsedVehicleDocument {
  documentType: "sts" | "pts" | "tts" | "vin" | "unknown";
  make: string | null;
  model: string | null;
  generation: string | null;
  year: number | null;
  licensePlate: string | null;
  vin: string | null;
  engine: string | null;
  engineDisplacementCc: number | null;
  enginePowerKw: number | null;
  enginePowerHp: number | null;
  fuelType: string | null;
  bodyType: string | null;
  maxMassKg: number | null;
  massKg: number | null;
  seats: number | null;
  registrationDate: string | null;
  stsNumber: string | null;
  stsIssueDate: string | null;
  confidence?: Record<string, number>;
  rawText: string | null;
  _source?: string;
}

const CYR_TO_LAT_PLATE_PREFIX = "A-ZАВЕКМНОРСТУХ0";

function sanitizeLineText(value: unknown, maxLength = 100): string | null {
  if (typeof value !== "string") return null;
  const cleaned = value.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();
  if (!cleaned || /^(?:null|none|unknown|нет|не указан[оа]?|отсутствует|нечитаемо|-+|—+)$/i.test(cleaned)) {
    return null;
  }
  return cleaned.slice(0, maxLength);
}

function toPositiveNumber(value: unknown, min: number, max: number): number | null {
  if (value === null || value === undefined || value === "") return null;
  const raw = typeof value === "number" ? value : Number(String(value).replace(/\s+/g, "").replace(",", "."));
  if (!Number.isFinite(raw) || raw < min || raw > max) return null;
  return Math.round(raw * 10) / 10;
}

/**
 * Extracts a 17-character automotive VIN from arbitrary OCR text, handling
 * Cyrillic/Latin lookalike confusions while avoiding pure numeric barcodes.
 */
export function extractVinFromText(text: string | null | undefined): string | null {
  if (!text || typeof text !== "string") return null;

  const lines = text.split(/\r?\n/);
  const vinLabelRe = /(?:\bVIN\b|идентификацион|кузов|шасси|^\s*E(?:\s|$|[.:]))/i;
  const prioritizedLines = lines.filter((line) => vinLabelRe.test(line));
  const wrappedLabeledLines: string[] = [];
  for (let i = 0; i < lines.length - 1; i++) {
    if (vinLabelRe.test(lines[i])) {
      wrappedLabeledLines.push(`${lines[i]} ${lines[i + 1]}`);
    }
  }

  for (const candidateSource of [...prioritizedLines, ...wrappedLabeledLines, text]) {
    // 1. First look for exact contiguous 17-character alphanumeric tokens bounded by non-alnum characters
    const exactTokens = candidateSource.match(/(?<![A-ZА-ЯЁ0-9])[A-ZА-ЯЁ0-9]{17}(?![A-ZА-ЯЁ0-9])/gi) ?? [];
    for (const exactToken of exactTokens) {
      const normalized = normalizeExtractedVin(exactToken);
      if (normalized && /[A-HJ-NPR-Z]/.test(normalized) && /\d/.test(normalized)) {
        return normalized;
      }
    }

    // 2. Fallback: look for single-line VIN tokens split by occasional spaces/hyphens, rejecting >17-char concatenations
    const tokenMatches = candidateSource.match(/[A-ZА-ЯЁ0-9][A-ZА-ЯЁ0-9 \t-]{15,21}[A-ZА-ЯЁ0-9]/gi) ?? [];
    for (const rawToken of tokenMatches) {
      const alnumOnly = normalizeOcrHomoglyphs(rawToken).replace(/[^0-9A-ZА-ЯЁ]/g, "");
      if (alnumOnly.length !== 17) continue;
      const normalized = normalizeExtractedVin(rawToken);
      if (normalized && /[A-HJ-NPR-Z]/.test(normalized) && /\d/.test(normalized)) {
        return normalized;
      }
    }
  }
  return null;
}

/**
 * Extracts a Russian vehicle registration plate (e.g. А123ВС777) from text
 * or labels like "A А123ВС777", "Госномер: A123BC 77".
 */
export function extractRussianPlateFromText(text: string | null | undefined): string | null {
  if (!text || typeof text !== "string") return null;
  const normalizedText = normalizeOcrHomoglyphs(text);

  const plateRegex = new RegExp(
    `([${CYR_TO_LAT_PLATE_PREFIX}]\\s*\\d{3}\\s*[${CYR_TO_LAT_PLATE_PREFIX}]{2}\\s*\\d{2,3})`,
    "gi"
  );

  const lines = normalizedText.split(/\r?\n/);
  const prioritizedLines = lines.filter((line) =>
    /(?:гос\.?\s*номер|грз|рег\.?\s*знак|регистрационный знак|^\s*[AА](?:\s|$|[.:]))/i.test(line)
  );

  for (const block of [...prioritizedLines, normalizedText]) {
    for (const match of block.matchAll(plateRegex)) {
      const normalized = normalizeRussianPlate(match[1]);
      if (normalized) return normalized;
    }
  }
  return null;
}

/**
 * Extracts Russian STS series & number (e.g. "99 12 345678" or "77 УЕ 123456").
 */
export function extractStsNumberFromText(text: string | null | undefined): string | null {
  if (!text || typeof text !== "string") return null;
  const normalizedText = text.replace(/\bCTC\b/gi, "СТС");
  const patterns = [
    /(?:СТС|свидетельств[оа]\s*(?:о\s*регистрации)?|серия\s*и\s*(?:№|номер))\s*[:№#-]?\s*(\d{2}\s*(?:\d{2}|[А-ЯЁA-Z]{2})\s*(?:№\s*)?\d{6})/i,
    /(?:^|\n)\s*(\d{2}\s+(?:\d{2}|[А-ЯЁ]{2})\s+\d{6})\s*(?:$|\n)/i,
  ];
  for (const pattern of patterns) {
    const match = normalizedText.match(pattern);
    if (match?.[1]) {
      return match[1].replace(/№/g, " ").replace(/\s+/g, " ").trim().toUpperCase();
    }
  }
  return null;
}

function normalizeMakeModelName(value: string | null): string | null {
  if (!value) return null;
  return value
    .replace(/^(?:марка|модель|d\.?\s*[123]|наименование(?:\s*\(тип\s*тс\))?)\s*[:.-]?\s*/i, "")
    .replace(/[ \t]{2,}.*$/, "")
    .replace(/[ \t]+[A-ZА-ЯЁ0-9]\.\d.*$/i, "")
    .replace(/\s+/g, " ")
    .trim() || null;
}

/**
 * Parses Russian vehicle documents (СТС, ПТС/ЭПТС, ТТС, or plain VIN/plate photos)
 * from raw OCR text without inventing missing fields.
 */
export function parseVehicleDocumentText(rawInputText: string): ParsedVehicleDocument {
  const rawText = typeof rawInputText === "string" ? rawInputText.trim() : "";
  const normalizedHeaderText = rawText.replace(/\bCTC\b/gi, "СТС").replace(/\bТC\b/gi, "ТС");

  const isSts =
    /свидетельство\s+о\s+регистрации|(?<![A-ZА-ЯЁ0-9])стс(?![A-ZА-ЯЁ0-9])/i.test(normalizedHeaderText) ||
    (/(?:\bD\.?1\b|\bP\.?1\b|\bP\.?2\b)/i.test(normalizedHeaderText) && /транспортного средства|(?<![A-ZА-ЯЁ0-9])тс(?![A-ZА-ЯЁ0-9])/i.test(normalizedHeaderText));
  const isPts = /паспорт\s+транспортного\s+средства|(?<![A-ZА-ЯЁ0-9])(?:эптс|птс)(?![A-ZА-ЯЁ0-9])/i.test(normalizedHeaderText);
  const isTts = /таможенн[а-я]+\s+(?:документ|ордер|приходн)|(?<![A-ZА-ЯЁ0-9])ттс(?![A-ZА-ЯЁ0-9])/i.test(normalizedHeaderText);

  const vin = extractVinFromText(rawText);
  const licensePlate = extractRussianPlateFromText(rawText);
  const stsNumber = extractStsNumberFromText(rawText);

  let documentType: ParsedVehicleDocument["documentType"] = "unknown";
  if (isSts) documentType = "sts";
  else if (isPts) documentType = "pts";
  else if (isTts) documentType = "tts";
  else if (vin) documentType = "vin";

  // Extract make / model from Russian STS/PTS field markers (stay on single line and stop before 2+ column spaces)
  // On Russian technical faces one horizontal label may cover both values.
  // Read only a recognized make on the same row as the label, or on its
  // immediately following row. Never split arbitrary names/owner details.
  const combined = isSts ? rawText.match(/(?:^|\n)[ \t]*Марка[ \t]*[,.;][ \t]*модель[ \t]*[:.-]?[ \t]*(?:\r?\n[ \t]*)?(LAND ROVER|MERCEDES-BENZ|VOLKSWAGEN|ФОЛЬКСВАГЕН|TOYOTA|ТОЙОТА|NISSAN|HYUNDAI|HONDA|SKODA|RENAULT|FORD|GEELY|CHERY|HAVAL|KIA|LADA|ЛАДА|УАЗ|ГАЗ|ВАЗ|BMW|AUDI|MAZDA|VOLVO|UAZ|GAZ)[ -]+([A-ZА-ЯЁ0-9][A-ZА-ЯЁ0-9/-]*(?: [A-ZА-ЯЁ0-9][A-ZА-ЯЁ0-9/-]*){0,2})[ \t]*(?=\r?$)/imu) : null;
  const makeMatch =
    rawText.match(/(?:^|\n)[ \t]*(?:[D0O]\.?[ \t]*1(?:[ \t]+Марка)?|Марка(?:[ \t]*,[ \t]*модель)?)[ \t]*[:.-]?[ \t]*([A-ZА-ЯЁ0-9](?:[A-ZА-ЯЁ0-9-]| (?![ \t]|[A-ZА-ЯЁ0-9]\.\d)){1,40})/i) ??
    rawText.match(/\b(NISSAN|TOYOTA|HYUNDAI|KIA|LADA|ВАЗ|BMW|MERCEDES(?:-BENZ)?|VOLKSWAGEN|VW|AUDI|SKODA|RENAULT|FORD|CHEVROLET|MAZDA|HONDA|MITSUBISHI|SUBARU|SUZUKI|LEXUS|VOLVO|GEELY|CHERY|HAVAL|OMODA|EXCEED|EXEED|JAECOO|TANK|JETOUR|CHANGAN|OPEL|PEUGEOT|CITROEN|LAND ROVER|PORSCHE|INFINITI|UAZ|УАЗ|GAZ|ГАЗ)\b/i);
  const ambiguousCombined = /^\s*марка[ \t]*[,.;][ \t]*модель/imu.test(makeMatch?.[0] ?? "");
  const make = normalizeMakeModelName(sanitizeLineText(combined?.[1] ?? (ambiguousCombined ? null : makeMatch?.[1]), 60));

  const modelMatch =
    rawText.match(/(?:^|\n)[ \t]*(?:[D0O]\.?[ \t]*[23](?:[ \t]+Модель)?|Модель)[ \t]*[:.-]?[ \t]*([A-ZА-ЯЁ0-9](?:[A-ZА-ЯЁ0-9./-]| (?![ \t]|[A-ZА-ЯЁ0-9]\.\d)){1,50})/i) ??
    (make
      ? rawText.match(new RegExp(`\\b${make.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}[ \\t]+([A-ZА-ЯЁ0-9][A-ZА-ЯЁ0-9-]{1,30}(?: [A-ZА-ЯЁ0-9-]{1,20})?)`, "i"))
      : null);
  let model = normalizeMakeModelName(sanitizeLineText(combined?.[2] ?? modelMatch?.[1], 80));
  // «Модель двигателя» labels the engine, never the vehicle model.
  if (model && (/^(?:двигател[ья]|мотора)(?:$|[ :.])/iu.test(model) || (make && model.toUpperCase() === make.toUpperCase()))) {
    model = null;
  }

  // Extract year: look for explicit year label or standalone 4-digit year outside dd.mm.yyyy dates
  const yearLabelMatch = rawText.match(/(?:год[ \t]*(?:изготовления|выпуска)?(?:[ \t]+[ТT][СC])?|выпуск(?:а)?(?:[ \t]+[ТT][СC])?)\s*[:.-]?\s*((?:19|20)\d{2})\b/i);
  // An unlabeled four-digit token may be a displacement, mass, series or
  // model ("Peugeot 2008"). Keep only the known year + B registration-date
  // layout as a fallback; a lone year without a label is not evidence.
  const standaloneYearMatch = rawText.match(/^[ \t]*((?:19|20)\d{2})[ \t]+[BВ][ \t]+\d{1,2}[./-]\d{1,2}[./-](?:19|20)\d{2}(?=[ \t\r]|$)/imu);
  const yearRaw = Number(yearLabelMatch?.[1] || standaloneYearMatch?.[1]);
  const year = Number.isInteger(yearRaw) ? parseDocumentManufactureYear(yearRaw) ?? null : null;

  // Engine displacement (P.1 / см3, accounting for Cyrillic Р homoglyph and label words)
  const ccMatch =
    rawText.match(/(?:[PР]\.?[ \t]*1(?:[ \t]*(?:рабочий\s*)?объ[её]м(?:\s*двигателя)?)?|(?:рабочий\s*)?объ[её]м(?:\s*двигателя)?)[ \t]*[:.-]?[ \t]*(\d{3,5})[ \t]*(?:см|куб|cc|cm|c)?/i) ??
    rawText.match(/\b(\d{3,5})[ \t]*(?:см3|см³|куб\.?\s*см|cc)(?![A-ZА-ЯЁ0-9])/i);
  const engineDisplacementCc = toPositiveNumber(ccMatch?.[1], 400, 12000);

  // Power (kW and HP)
  const kwMatch = rawText.match(/(\d{2,4}(?:[.,]\d+)?)[ \t]*(?:квт|kw)(?![A-ZА-ЯЁ0-9])/i);
  const hpMatch = rawText.match(/(\d{2,4}(?:[.,]\d+)?)[ \t]*(?:л\.?\s*с\.?|hp)(?![A-ZА-ЯЁ0-9])/i);
  const enginePowerKw = toPositiveNumber(kwMatch?.[1], 10, 1500);
  let enginePowerHp = toPositiveNumber(hpMatch?.[1], 10, 2000);
  if (enginePowerHp === null && enginePowerKw !== null) {
    enginePowerHp = Math.round(enginePowerKw * 1.35962);
  }

  // Fuel type (P.3)
  let fuelType: string | null = null;
  if (/дизель|diesel/i.test(rawText)) fuelType = "Дизель";
  else if (/гибрид|hybrid/i.test(rawText)) fuelType = "Бензин / Гибрид";
  else if (/электр|electric/i.test(rawText)) fuelType = "Электричество";
  else if (/бензин|petrol|gasoline/i.test(rawText)) {
    const octane = rawText.match(/(?:^|[^а-яёa-z0-9])(АИ[- ]?(?:80|92|95|98|100))(?=$|[^а-яёa-z0-9])/i);
    fuelType = octane ? `Бензин (${octane[1].toUpperCase().replace(/\s+/g, "-")})` : "Бензин";
  }

  // Dates (B = date of first registration, I = issue date)
  const dateBMatch = rawText.match(/(?:^|[\s])(?:[BВ][ \t]+(?:первая[ \t]+регистрация[ \t]*[:.-]?[ \t]*)?|(?:дата[ \t]+(?:первой[ \t]+)?регистрации|первая[ \t]+регистрация)[ \t]*[:.-]?[ \t]*)(\d{2}\.\d{2}\.(?:19|20)\d{2})\b/i);
  const dateIMatch = rawText.match(/(?:^|\s)(?:I|дата\s+выдачи)\s*[:.-]?\s*(\d)[ \t\r\n]*(\d)\.[ \t]*(\d{2})\.[ \t]*((?:19|20)\d{2})\b/i);
  const rawIssueDate = dateIMatch ? `${dateIMatch[1]}${dateIMatch[2]}.${dateIMatch[3]}.${dateIMatch[4]}` : undefined;
  const registrationDate = normalizeReceiptDate(dateBMatch?.[1]) ?? null;
  const stsIssueDate = normalizeReceiptDate(rawIssueDate) ?? null;

  // Mass (G / F.1) & seats (S.1), allowing Latin/Cyrillic homoglyphs like "Macca"
  const maxMassMatch = rawText.match(/(?:(?:^|\s)(?:F\.?\s*[12]|[ЕE]\.\s*[12])(?:[^\d\n]{0,30}?)|разреш[её]нная\s*(?:max|макс\.?)\s*[мm][аa][сc][сc][аa]\s*[:.-]?)\s*(\d{3,5})\s*(?:кг|kg)?/i);
  const massMatch = rawText.match(/(?:^|\s)(?:[GС](?:\s+[мm][аa][сc][сc][аa][^\d\n]{0,20}?)?|[мm][аa][сc][сc][аa]\s+без\s+нагрузки\s*[:.-]?)\s*(\d{3,5})\s*(?:кг|kg)?/i);
  const seatsMatch = rawText.match(/(?:(?:^|\s)(?:S\.?\s*1|5\.\s*1)(?:\s*мест)?|кол(?:ичество|\.)\s*мест|\bмест)\s*[:.-]?\s*(\d{1,2})\b/i);

  const engineParts: string[] = [];
  if (engineDisplacementCc) {
    engineParts.push(`${(engineDisplacementCc / 1000).toFixed(1)}L`);
  }
  if (fuelType) {
    engineParts.push(fuelType.toLowerCase().includes("дизел") ? "дизель" : fuelType.toLowerCase().includes("электр") ? "электро" : "бензин");
  }
  const engine = engineParts.length ? engineParts.join(" ") : null;

  return {
    documentType,
    make,
    model,
    generation: null,
    year,
    licensePlate,
    vin,
    engine,
    engineDisplacementCc,
    enginePowerKw,
    enginePowerHp,
    fuelType,
    bodyType: null,
    maxMassKg: toPositiveNumber(maxMassMatch?.[1], 300, 50000),
    massKg: toPositiveNumber(massMatch?.[1], 300, 40000),
    seats: toPositiveNumber(seatsMatch?.[1], 1, 60),
    registrationDate,
    stsNumber,
    stsIssueDate,
    confidence: {
      make: make ? 0.85 : 0,
      model: model ? 0.85 : 0,
      year: year ? 0.85 : 0,
      licensePlate: licensePlate ? 0.92 : 0,
      vin: vin ? 0.95 : 0,
    },
    rawText: rawText || null,
  };
}

/**
 * Normalizes any structured result (from Vision LLM or local parser), enforcing
 * canonical VIN and Russian plate normalization and optionally backfilling
 * missing fields from extracted OCR text.
 */
export function normalizeVehicleDocumentResult(
  raw: Record<string, unknown> | null | undefined,
  fallbackText?: string
): Omit<ParsedVehicleDocument, "rawText"> {
  const input = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  const inputRawText = typeof input.rawText === "string" ? input.rawText.trim() : "";
  const safeFallbackText = typeof fallbackText === "string" ? fallbackText.trim() : "";
  const combinedFallbackText =
    safeFallbackText && inputRawText && safeFallbackText !== inputRawText
      ? `${safeFallbackText}\n${inputRawText}`
      : safeFallbackText || inputRawText;
  const fromFallback = combinedFallbackText ? parseVehicleDocumentText(combinedFallbackText) : null;

  const rawVin = sanitizeLineText(input.vin, 40);
  const vin =
    (rawVin ? extractVinFromText(rawVin) ?? normalizeExtractedVin(rawVin) : null) ??
    fromFallback?.vin ??
    null;

  const rawPlate = sanitizeLineText(input.licensePlate, 24);
  const licensePlate =
    (rawPlate ? normalizeRussianPlate(rawPlate) ?? extractRussianPlateFromText(rawPlate) : null) ??
    fromFallback?.licensePlate ??
    null;

  const rawStsNumber = sanitizeLineText(input.stsNumber, 32);
  const stsNumber = rawStsNumber
    ? rawStsNumber.replace(/\bCTC\b/gi, "СТС").trim()
    : fromFallback?.stsNumber ?? null;

  const allowedTypes = new Set(["sts", "pts", "tts", "vin", "unknown"]);
  const rawType = typeof input.documentType === "string" ? input.documentType.toLowerCase().trim() : "unknown";
  let documentType: ParsedVehicleDocument["documentType"] = allowedTypes.has(rawType)
    ? (rawType as ParsedVehicleDocument["documentType"])
    : "unknown";
  if (documentType === "unknown" && fromFallback && fromFallback.documentType !== "unknown") {
    documentType = fromFallback.documentType;
  } else if (documentType === "unknown" && vin) {
    documentType = "vin";
  }

  const enginePowerKw = toPositiveNumber(input.enginePowerKw, 10, 1500) ?? fromFallback?.enginePowerKw ?? null;
  let enginePowerHp = toPositiveNumber(input.enginePowerHp, 10, 2000) ?? fromFallback?.enginePowerHp ?? null;
  if (enginePowerHp === null && enginePowerKw !== null) {
    enginePowerHp = Math.round(enginePowerKw * 1.35962);
  }

  const year = parseDocumentManufactureYear(input.year) ?? fromFallback?.year ?? null;

  return {
    documentType,
    make: sanitizeLineText(input.make, 60) ?? fromFallback?.make ?? null,
    model: sanitizeLineText(input.model, 80) ?? fromFallback?.model ?? null,
    generation: sanitizeLineText(input.generation, 80) ?? fromFallback?.generation ?? null,
    year,
    licensePlate,
    vin,
    engine: sanitizeLineText(input.engine, 100) ?? fromFallback?.engine ?? null,
    engineDisplacementCc: toPositiveNumber(input.engineDisplacementCc, 400, 12000) ?? fromFallback?.engineDisplacementCc ?? null,
    enginePowerKw,
    enginePowerHp,
    fuelType: sanitizeLineText(input.fuelType, 60) ?? fromFallback?.fuelType ?? null,
    bodyType: sanitizeLineText(input.bodyType, 60) ?? fromFallback?.bodyType ?? null,
    maxMassKg: toPositiveNumber(input.maxMassKg, 300, 50000) ?? fromFallback?.maxMassKg ?? null,
    massKg: toPositiveNumber(input.massKg, 300, 40000) ?? fromFallback?.massKg ?? null,
    seats: toPositiveNumber(input.seats, 1, 60) ?? fromFallback?.seats ?? null,
    registrationDate: normalizeReceiptDate(input.registrationDate) ?? fromFallback?.registrationDate ?? null,
    stsNumber,
    stsIssueDate: normalizeReceiptDate(input.stsIssueDate) ?? fromFallback?.stsIssueDate ?? null,
    confidence:
      input.confidence && typeof input.confidence === "object" && !Array.isArray(input.confidence)
        ? (input.confidence as Record<string, number>)
        : fromFallback?.confidence,
    ...(typeof input._source === "string" ? { _source: input._source } : {}),
  };
}
