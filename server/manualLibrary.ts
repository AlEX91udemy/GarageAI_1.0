import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export interface ManualPageInput {
  pageNumber: number;
  text: string;
}

export interface ExtractedManualSpecs {
  engineOil: string | null;
  oilVolumeLiters: number | null;
  transmissionFluid: string | null;
  coolant: string | null;
  brakeFluid: string | null;
  sparkPlugs: string | null;
  tirePressure: string | null;
  intervals: Array<{
    title: string;
    intervalKm: number | null;
    intervalMonths: number | null;
    notes: string | null;
  }>;
}

export interface IngestedManualRecord {
  id: string;
  userId: string | null;
  make: string;
  model: string;
  makeNorm: string;
  modelNorm: string;
  generationNorm: string | null;
  yearFrom: number | null;
  yearTo: number | null;
  engineNorm: string | null;
  transmissionNorm: string | null;
  title: string;
  fileName: string | null;
  documentHash: string;
  pageCount: number;
  chunkCount: number;
  structuredSpecs: ExtractedManualSpecs;
  createdAt: string;
}

export interface ManualChunkRecord {
  id: string;
  manualId: string;
  pageNumber: number;
  sectionTitle: string | null;
  content: string;
  keywords: string[];
}

export type ManualChunkApplicability = "matched_dimensions" | "unknown";

export interface ManualChunkSearchParams {
  userId: string | null;
  make?: string;
  model?: string;
  year?: number | null;
  engine?: string;
  transmission?: string;
  query: string;
  limit?: number;
}

type ManualVehicleScope = Pick<IngestedManualRecord, "engineNorm" | "transmissionNorm" | "yearFrom" | "yearTo">;

function normalizeManualScopeDimension(value: unknown): string {
  const dimension = normalizeDimension(value);
  return ["unknown", "not specified", "n a", "неизвестно", "не указано"].includes(dimension) ? "" : dimension;
}

export function prepareManualVehicleScope(params: Pick<ManualChunkSearchParams, "year" | "engine" | "transmission">) {
  return {
    year: typeof params.year === "number" && Number.isInteger(params.year) && params.year >= 1900 && params.year <= 2100
      ? params.year : null,
    engineNorm: normalizeManualScopeDimension(params.engine),
    transmissionNorm: normalizeManualScopeDimension(params.transmission),
  };
}

function engineCodeWithOptionalDisplacement(label: string): string | null {
  // Permit "2.0L MR20DD" vs "MR20DD", but never a substring or a different engine suffix.
  const match = /^(?:(?:\d{1,2}(?: \d{1,2})?)\s*[l\u043b] )?([a-z0-9]+)$/.exec(label);
  const code = match?.[1];
  return code && /[a-z]/.test(code) && /\d/.test(code) ? code : null;
}

/**
 * Compare declared year/engine/transmission only; this does not certify the full configuration
 * or authenticity of the source. Missing bounds/fields permit generic fallback, never a match.
 * Both stores run this classifier after ownership and make/model checks.
 */
export function classifyManualVehicleScope(
  manual: ManualVehicleScope,
  vehicle: ReturnType<typeof prepareManualVehicleScope>,
): ManualChunkApplicability | null {
  const { year, engineNorm, transmissionNorm } = vehicle;
  const { yearFrom, yearTo } = manual;
  if (yearFrom !== null && yearTo !== null && yearFrom > yearTo) return null;
  if (year !== null && ((yearFrom !== null && year < yearFrom) || (yearTo !== null && year > yearTo))) return null;

  const manualEngine = normalizeManualScopeDimension(manual.engineNorm);
  const manualTransmission = normalizeManualScopeDimension(manual.transmissionNorm);
  if (engineNorm && manualEngine && engineNorm !== manualEngine) {
    const requestedCode = engineCodeWithOptionalDisplacement(engineNorm);
    const declaredCode = engineCodeWithOptionalDisplacement(manualEngine);
    // If both sides have differing displacement labels, do not erase the conflict.
    if (!requestedCode || requestedCode !== declaredCode || (engineNorm !== requestedCode && manualEngine !== declaredCode)) {
      return null;
    }
  }
  if (transmissionNorm && manualTransmission && transmissionNorm !== manualTransmission) return null;

  const boundedYear = year !== null && yearFrom !== null && yearTo !== null;
  return boundedYear && engineNorm && manualEngine && transmissionNorm && manualTransmission
    ? "matched_dimensions"
    : "unknown";
}

export interface ManualChunkSearchHit {
  manualId: string;
  manualTitle: string;
  documentHash: string;
  pageNumber: number;
  sectionTitle: string | null;
  content: string;
  score: number;
  applicability?: ManualChunkApplicability;
  structuredSpecs: ExtractedManualSpecs;
}

interface ManualLibraryDiskPayload {
  manuals: IngestedManualRecord[];
  chunks: ManualChunkRecord[];
}

export function normalizeDimension(value: unknown): string {
  if (typeof value !== "string") return "";
  return value.trim().toLowerCase().replace(/[^a-z0-9а-яё]+/gi, " ").replace(/\s+/g, " ").trim();
}

function sanitizeField(value: unknown, maxLen: number): string {
  if (typeof value !== "string") return "";
  return value.replace(/[\r\n\t]+/g, " ").replace(/\s+/g, " ").trim().slice(0, maxLen);
}

export function emptyManualSpecs(): ExtractedManualSpecs {
  return {
    engineOil: null,
    oilVolumeLiters: null,
    transmissionFluid: null,
    coolant: null,
    brakeFluid: null,
    sparkPlugs: null,
    tirePressure: null,
    intervals: [],
  };
}

const AUTOMOTIVE_SYNONYM_GROUPS: Array<{ triggers: string[]; terms: string[] }> = [
  { triggers: ["масл", "oil", "lubricant"], terms: ["oil", "lubricant", "sae", "масло"] },
  { triggers: ["двигател", "двс", "мотор", "engine", "motor"], terms: ["engine", "motor", "двигатель", "мотор"] },
  { triggers: ["объем", "объём", "емкост", "capacity", "volume", "liters", "quarts"], terms: ["capacity", "volume", "liters", "quarts", "объём"] },
  { triggers: ["вязк", "допуск", "viscos", "api", "ilsac", "acea", "sae"], terms: ["viscosity", "sae", "api", "ilsac", "acea", "вязкость", "допуск"] },
  { triggers: ["вариатор", "cvt", "акпп", "мкпп", "кпп", "трансмис", "transmission", "atf"], terms: ["transmission", "cvt", "atf", "fluid", "вариатор", "акпп", "трансмиссия"] },
  { triggers: ["антифриз", "охлажд", "тосол", "coolant", "antifreeze", "radiator"], terms: ["coolant", "antifreeze", "cooling", "антифриз", "охлаждающая"] },
  { triggers: ["тормоз", "колод", "brake", "dot"], terms: ["brake", "dot", "pad", "fluid", "тормоз", "тормозная"] },
  { triggers: ["свеч", "зажиг", "spark", "ignition"], terms: ["spark", "plug", "ignition", "свеча", "свечи"] },
  { triggers: ["шин", "колес", "колёс", "давлен", "tire", "tyre", "pressure", "psi"], terms: ["tire", "pressure", "psi", "kpa", "шина", "давление"] },
  { triggers: ["фильтр", "воздуш", "салон", "filter", "cabin"], terms: ["filter", "air", "cabin", "фильтр"] },
  { triggers: ["регламент", "интервал", "график", "schedule", "maintenance", "interval", "service"], terms: ["maintenance", "schedule", "interval", "service", "регламент", "интервал"] },
  { triggers: ["предохранит", "реле", "прикуриват", "fuse", "relay"], terms: ["fuse", "relay", "предохранитель", "реле"] },
  { triggers: ["аккумулятор", "акб", "батар", "battery"], terms: ["battery", "аккумулятор", "акб"] },
  { triggers: ["ламп", "фар", "bulb", "lamp", "headlight"], terms: ["bulb", "headlight", "lamp", "лампа", "фара"] },
  { triggers: ["грм", "ремен", "цеп", "timing", "belt"], terms: ["timing", "belt", "chain", "грм", "ремень"] },
];

export function tokenize(text: string): string[] {
  const words = text
    .toLowerCase()
    .replace(/[^a-z0-9а-яё]+/gi, " ")
    .split(/\s+/)
    .filter((w) => w.length >= 2);
  return Array.from(new Set(words));
}

export function expandAutomotiveQuery(query: string): { primary: string[]; expanded: string[] } {
  const primary = tokenize(query);
  const expandedSet = new Set<string>();
  const primarySet = new Set(primary);
  for (const token of primary) {
    for (const group of AUTOMOTIVE_SYNONYM_GROUPS) {
      if (group.triggers.some((t) => token.startsWith(t) || t.startsWith(token))) {
        for (const term of group.terms) {
          if (!primarySet.has(term)) expandedSet.add(term);
        }
      }
    }
  }
  return { primary, expanded: Array.from(expandedSet) };
}

export function buildBilingualSearchQuery(query: string): string {
  const { primary, expanded } = expandAutomotiveQuery(query);
  return [...primary, ...expanded].join(" ").trim();
}

function detectSectionTitle(text: string): string | null {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  for (const line of lines.slice(0, 4)) {
    if (line.length >= 4 && line.length <= 90 && !/^\d+$/.test(line)) {
      return line;
    }
  }
  return null;
}

export function chunkManualPages(
  manualId: string,
  pages: ManualPageInput[],
  options: { maxChars?: number; overlapChars?: number } = {},
): ManualChunkRecord[] {
  const maxChars = options.maxChars ?? 900;
  const overlapChars = options.overlapChars ?? 140;
  const chunks: ManualChunkRecord[] = [];
  let seq = 0;

  for (const page of pages) {
    const pageNumber = Number(page.pageNumber);
    if (!Number.isInteger(pageNumber) || pageNumber < 1) continue;
    const cleaned = typeof page.text === "string"
      ? page.text.replace(/\r/g, "").replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim()
      : "";
    if (cleaned.length < 30) continue;

    const sectionTitle = detectSectionTitle(cleaned);
    let offset = 0;
    while (offset < cleaned.length) {
      let end = Math.min(cleaned.length, offset + maxChars);
      if (end < cleaned.length) {
        const lastSpace = cleaned.lastIndexOf(" ", end);
        if (lastSpace > offset + maxChars * 0.5) end = lastSpace;
      }
      const slice = cleaned.slice(offset, end).trim();
      if (slice.length >= 25) {
        seq += 1;
        chunks.push({
          id: `${manualId}-c${seq}`,
          manualId,
          pageNumber,
          sectionTitle,
          content: slice,
          keywords: tokenize(`${sectionTitle || ""} ${slice}`).slice(0, 40),
        });
      }
      if (end >= cleaned.length) break;
      offset = Math.max(offset + 1, end - overlapChars);
    }
  }

  return chunks;
}

export function buildManualSpecsExtractionPrompt(input: {
  make: string;
  model: string;
  year?: number | null;
  engine?: string;
  chunks: ManualChunkRecord[];
}): string {
  const relevantKeywords = [
    "масл", "вязк", "api", "acea", "ilsac", "sae", "0w", "5w", "10w",
    "антифриз", "охлажд", "тормозн", "dot", "вариатор", "акпп", "мкпп", "atf", "cvt",
    "свеч", "давлен", "шин", "регламент", "интервал", "объем", "объём", "литр", "oil", "fluid", "capacity", "spark", "tire", "maintenance",
  ];
  const prioritized = [...input.chunks]
    .sort((a, b) => {
      const scoreA = relevantKeywords.reduce((s, kw) => s + (a.content.toLowerCase().includes(kw) ? 1 : 0), 0);
      const scoreB = relevantKeywords.reduce((s, kw) => s + (b.content.toLowerCase().includes(kw) ? 1 : 0), 0);
      return scoreB - scoreA;
    })
    .slice(0, 12);

  const excerpts = prioritized
    .map((c) => `[Стр. ${c.pageNumber}${c.sectionTitle ? `, ${c.sectionTitle}` : ""}] ${c.content}`)
    .join("\n\n");

  return `Извлеки ТОЛЬКО явно указанные в фрагментах руководства по эксплуатации технические характеристики и регламенты ТО для ${input.make} ${input.model}${input.year ? ` (${input.year})` : ""}${input.engine ? `, ${input.engine}` : ""}.
Если какой-то параметр в фрагментах НЕ указан, ставь null — ничего не выдумывай.

Фрагменты руководства:
${excerpts}

Верни ТОЛЬКО JSON:
{
  "engineOil": "вязкость/допуск или null",
  "oilVolumeLiters": 4.2,
  "transmissionFluid": "жидкость КПП/вариатора или null",
  "coolant": "тип антифриза или null",
  "brakeFluid": "DOT-3/DOT-4 или null",
  "sparkPlugs": "маркировка свечей или null",
  "tirePressure": "давление в шинах или null",
  "intervals": [
    {
      "title": "название работы",
      "intervalKm": 15000,
      "intervalMonths": 12,
      "notes": "краткое примечание или null"
    }
  ]
}`;
}

export function normalizeExtractedManualSpecs(raw: unknown): ExtractedManualSpecs {
  const empty = emptyManualSpecs();
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return empty;
  const obj = raw as Record<string, unknown>;
  const vol = Number(obj.oilVolumeLiters);
  const intervalsRaw = Array.isArray(obj.intervals) ? obj.intervals : [];
  const intervals: ExtractedManualSpecs["intervals"] = [];
  for (const item of intervalsRaw.slice(0, 20)) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const row = item as Record<string, unknown>;
    const title = sanitizeField(row.title, 120);
    if (!title) continue;
    const km = Number(row.intervalKm);
    const months = Number(row.intervalMonths);
    intervals.push({
      title,
      intervalKm: Number.isFinite(km) && km > 0 ? Math.round(km) : null,
      intervalMonths: Number.isFinite(months) && months > 0 ? Math.round(months) : null,
      notes: sanitizeField(row.notes, 200) || null,
    });
  }

  return {
    engineOil: sanitizeField(obj.engineOil, 120) || null,
    oilVolumeLiters: Number.isFinite(vol) && vol > 0 && vol < 30 ? Math.round(vol * 10) / 10 : null,
    transmissionFluid: sanitizeField(obj.transmissionFluid, 120) || null,
    coolant: sanitizeField(obj.coolant, 120) || null,
    brakeFluid: sanitizeField(obj.brakeFluid, 80) || null,
    sparkPlugs: sanitizeField(obj.sparkPlugs, 120) || null,
    tirePressure: sanitizeField(obj.tirePressure, 120) || null,
    intervals,
  };
}

function scoreChunkTokens(
  chunk: ManualChunkRecord,
  queryTokens: string[],
  synonymTokens: string[],
): number {
  if (queryTokens.length === 0) return 1;
  const lowerContent = chunk.content.toLowerCase();
  const lowerSection = (chunk.sectionTitle || "").toLowerCase();
  let score = 0;
  for (const token of queryTokens) {
    const stem = token.length >= 5 ? token.slice(0, token.length - 1) : token;
    if (lowerSection.includes(stem)) score += 3;
    if (lowerContent.includes(stem)) score += 2;
    if (chunk.keywords.some((kw) => kw.startsWith(stem))) score += 1;
  }
  for (const syn of synonymTokens) {
    if (lowerSection.includes(syn)) score += 2;
    if (lowerContent.includes(syn)) score += 1.5;
  }
  return score;
}

export class ManualLibraryStore {
  private manuals: IngestedManualRecord[] = [];
  private chunks: ManualChunkRecord[] = [];
  private readonly filePath: string | null;

  constructor(filePath?: string | null) {
    this.filePath =
      filePath === undefined
        ? (process.env.GARAGE_MANUALS_FILE?.trim() || path.resolve(process.cwd(), "data/manuals-rag.json"))
        : filePath;
    this.loadFromDisk();
  }

  private loadFromDisk(): void {
    if (!this.filePath) return;
    try {
      if (!fs.existsSync(this.filePath)) return;
      const raw = fs.readFileSync(this.filePath, "utf8");
      const parsed = JSON.parse(raw) as Partial<ManualLibraryDiskPayload>;
      if (Array.isArray(parsed.manuals)) this.manuals = parsed.manuals;
      if (Array.isArray(parsed.chunks)) this.chunks = parsed.chunks;
    } catch {
      this.manuals = [];
      this.chunks = [];
    }
  }

  private saveToDisk(): void {
    if (!this.filePath) return;
    try {
      fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
      const payload: ManualLibraryDiskPayload = {
        manuals: this.manuals,
        chunks: this.chunks,
      };
      fs.writeFileSync(this.filePath, JSON.stringify(payload), "utf8");
    } catch (error) {
      console.error("Failed to persist manual library:", error instanceof Error ? error.message : "unknown");
    }
  }

  ingestManual(input: {
    userId: string | null;
    make: string;
    model: string;
    generation?: string | null;
    yearFrom?: number | null;
    yearTo?: number | null;
    engine?: string | null;
    transmission?: string | null;
    title: string;
    fileName?: string | null;
    pages: ManualPageInput[];
    structuredSpecs?: ExtractedManualSpecs;
  }): IngestedManualRecord {
    const make = sanitizeField(input.make, 80);
    const model = sanitizeField(input.model, 120);
    const makeNorm = normalizeDimension(make);
    const modelNorm = normalizeDimension(model);
    if (!makeNorm || !modelNorm) {
      throw new Error("Укажите марку и модель автомобиля для индексации инструкции.");
    }

    const combinedText = input.pages
      .map((p) => `${p.pageNumber}:${typeof p.text === "string" ? p.text.trim() : ""}`)
      .join("\n");
    if (combinedText.trim().length < 50) {
      throw new Error("В PDF не найден текстовый слой для индексации.");
    }

    const documentHash = crypto.createHash("sha256").update(combinedText).digest("hex");
    const existing = this.manuals.find(
      (m) => m.userId === input.userId && m.documentHash === documentHash,
    );
    if (existing) {
      return existing;
    }

    const manualId = `man_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`;
    const chunks = chunkManualPages(manualId, input.pages);
    if (chunks.length === 0) {
      throw new Error("Не удалось извлечь текстовые фрагменты из инструкции.");
    }

    const record: IngestedManualRecord = {
      id: manualId,
      userId: input.userId,
      make,
      model,
      makeNorm,
      modelNorm,
      generationNorm: normalizeDimension(input.generation) || null,
      yearFrom: typeof input.yearFrom === "number" && Number.isInteger(input.yearFrom) ? input.yearFrom : null,
      yearTo: typeof input.yearTo === "number" && Number.isInteger(input.yearTo) ? input.yearTo : null,
      engineNorm: normalizeDimension(input.engine) || null,
      transmissionNorm: normalizeDimension(input.transmission) || null,
      title: sanitizeField(input.title, 180) || `${make} ${model} Manual`,
      fileName: sanitizeField(input.fileName, 140) || null,
      documentHash,
      pageCount: input.pages.length,
      chunkCount: chunks.length,
      structuredSpecs: input.structuredSpecs ?? emptyManualSpecs(),
      createdAt: new Date().toISOString(),
    };

    this.manuals.unshift(record);
    this.chunks.push(...chunks);
    this.saveToDisk();
    return record;
  }

  listManuals(filter: { userId: string | null; make?: string; model?: string }): IngestedManualRecord[] {
    const makeNorm = normalizeDimension(filter.make);
    const modelNorm = normalizeDimension(filter.model);
    return this.manuals.filter((m) => {
      if (m.userId !== null && m.userId !== filter.userId) return false;
      if (makeNorm && m.makeNorm !== makeNorm) return false;
      if (modelNorm && m.modelNorm !== modelNorm) return false;
      return true;
    });
  }

  deleteManual(userId: string, manualId: string): boolean {
    const idx = this.manuals.findIndex((m) => m.id === manualId && m.userId === userId);
    if (idx < 0) return false;
    this.manuals.splice(idx, 1);
    this.chunks = this.chunks.filter((c) => c.manualId !== manualId);
    this.saveToDisk();
    return true;
  }

  getManualChunks(params: {
    userId: string | null;
    manualId: string;
    query?: string;
    limit?: number;
  }): ManualChunkRecord[] | null {
    const manual = this.manuals.find(
      (m) => m.id === params.manualId && (m.userId === null || m.userId === params.userId),
    );
    if (!manual) return null;
    const limit = Math.max(1, Math.min(params.limit ?? 8, 20));
    const manualChunks = this.chunks.filter((c) => c.manualId === params.manualId);
    const trimmedQuery = (params.query || "").trim();
    if (!trimmedQuery) {
      return manualChunks.slice(0, limit);
    }
    const { primary, expanded } = expandAutomotiveQuery(trimmedQuery);
    return manualChunks
      .map((chunk) => ({ chunk, score: scoreChunkTokens(chunk, primary, expanded) }))
      .filter((entry) => entry.score > 0)
      .sort((a, b) => b.score - a.score || a.chunk.pageNumber - b.chunk.pageNumber)
      .slice(0, limit)
      .map((entry) => entry.chunk);
  }

  searchRelevantChunks(params: ManualChunkSearchParams): ManualChunkSearchHit[] {
    const makeNorm = normalizeDimension(params.make);
    const modelNorm = normalizeDimension(params.model);
    const { primary: queryTokens, expanded: synonymTokens } = expandAutomotiveQuery(params.query);
    if (!makeNorm || !modelNorm || queryTokens.length === 0) return [];

    const vehicleScope = prepareManualVehicleScope(params);
    const limit = Math.max(1, Math.min(params.limit ?? 6, 12));
    const eligible = new Map<string, { manual: IngestedManualRecord; applicability: ManualChunkApplicability }>();
    for (const manual of this.manuals) {
      if (manual.userId !== null && manual.userId !== params.userId) continue;
      if (manual.makeNorm !== makeNorm || manual.modelNorm !== modelNorm) continue;
      const applicability = classifyManualVehicleScope(manual, vehicleScope);
      if (applicability) eligible.set(manual.id, { manual, applicability });
    }

    if (eligible.size === 0) return [];
    const hits: ManualChunkSearchHit[] = [];
    for (const chunk of this.chunks) {
      const match = eligible.get(chunk.manualId);
      if (!match) continue;
      const score = scoreChunkTokens(chunk, queryTokens, synonymTokens);
      if (score <= 0) continue;
      const { manual, applicability } = match;
      hits.push({
        manualId: manual.id,
        manualTitle: manual.title,
        documentHash: manual.documentHash,
        pageNumber: chunk.pageNumber,
        sectionTitle: chunk.sectionTitle,
        content: chunk.content,
        score,
        applicability,
        structuredSpecs: manual.structuredSpecs,
      });
    }

    return hits.sort((a, b) =>
      Number(b.applicability === "matched_dimensions") - Number(a.applicability === "matched_dimensions")
      || b.score - a.score
      || a.pageNumber - b.pageNumber
    ).slice(0, limit);
  }
}
