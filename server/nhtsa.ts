export type NhtsaMappedBodyType =
  | "suv"
  | "sedan"
  | "hatchback"
  | "coupe"
  | "wagon"
  | "convertible"
  | "minivan"
  | "pickup"
  | "van";

export interface NhtsaVinDecodeResult {
  vin: string;
  make?: string;
  model?: string;
  year?: number;
  bodyClass?: string;
  bodyType?: NhtsaMappedBodyType;
  engine?: string;
  fuelType?: string;
  transmission?: string;
  driveType?: string;
  plantCountry?: string;
  vehicleType?: string;
  errorCode?: string;
  source: "nhtsa_vpic";
}

export interface NhtsaRecallItem {
  campaignNumber: string;
  reportDate: string;
  component: string;
  summary: string;
  consequence: string;
  remedy: string;
  parkIt: boolean;
}

export interface NhtsaRecallsResult {
  make: string;
  model: string;
  year: number;
  count: number;
  recalls: NhtsaRecallItem[];
  source: "nhtsa_recalls";
}

export interface NhtsaComplaintComponentSummary {
  component: string;
  count: number;
  sampleSummary: string;
}

export interface NhtsaComplaintsResult {
  make: string;
  model: string;
  year: number;
  count: number;
  topComponents: NhtsaComplaintComponentSummary[];
  source: "nhtsa_complaints";
}

export type NhtsaLookupStatus = "available" | "unavailable";

export interface NhtsaSafetySnapshot {
  recallScope: "make_model_year";
  recallsStatus: NhtsaLookupStatus;
  complaintsStatus: NhtsaLookupStatus;
  recallsCount: number;
  recalls: NhtsaRecallItem[];
  complaintsCount: number;
  topComplaintComponents: NhtsaComplaintComponentSummary[];
}

const VIN_REGEX = /^[A-HJ-NPR-Z0-9]{17}$/;
const NHTSA_TIMEOUT_MS = 8_000;
const CACHE_TTL_MS = 15 * 60 * 1000;
const MAX_CACHE_ENTRIES = 500;

interface CacheEntry<T> {
  expiresAt: number;
  value: T;
}

const vinDecodeCache = new Map<string, CacheEntry<NhtsaVinDecodeResult>>();
const recallsCache = new Map<string, CacheEntry<NhtsaRecallsResult>>();
const complaintsCache = new Map<string, CacheEntry<NhtsaComplaintsResult>>();

export function clearNhtsaCaches(): void {
  vinDecodeCache.clear();
  recallsCache.clear();
  complaintsCache.clear();
}

export function normalizeVin(raw: unknown): string {
  if (typeof raw !== "string") return "";
  return raw.toUpperCase().replace(/[^A-Z0-9]/g, "");
}

export function isValidVin(vin: string): boolean {
  return VIN_REGEX.test(vin);
}

function getCached<T>(cache: Map<string, CacheEntry<T>>, key: string, now = Date.now()): T | null {
  const entry = cache.get(key);
  if (!entry) return null;
  if (entry.expiresAt <= now) {
    cache.delete(key);
    return null;
  }
  return entry.value;
}

function setCached<T>(cache: Map<string, CacheEntry<T>>, key: string, value: T, now = Date.now()): void {
  if (cache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = cache.keys().next().value;
    if (oldestKey !== undefined) cache.delete(oldestKey);
  }
  cache.set(key, { expiresAt: now + CACHE_TTL_MS, value });
}

function cleanField(value: unknown, maxLength = 160): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();
  if (!trimmed || /^(not applicable|null|n\/a|none)$/i.test(trimmed)) return undefined;
  return trimmed.slice(0, maxLength);
}

export function mapNhtsaBodyType(bodyClass?: string): NhtsaMappedBodyType | undefined {
  if (!bodyClass) return undefined;
  const lower = bodyClass.toLowerCase();
  if (lower.includes("pickup")) return "pickup";
  if (lower.includes("minivan")) return "minivan";
  if (lower.includes("cargo van") || lower.includes("van")) return "van";
  if (lower.includes("hatchback") || lower.includes("liftback")) return "hatchback";
  if (lower.includes("wagon")) return "wagon";
  if (lower.includes("convertible") || lower.includes("cabriolet") || lower.includes("roadster")) return "convertible";
  if (lower.includes("coupe")) return "coupe";
  if (lower.includes("suv") || lower.includes("sport utility") || lower.includes("crossover") || lower.includes("mpv")) return "suv";
  if (lower.includes("sedan") || lower.includes("saloon")) return "sedan";
  return undefined;
}

function formatNhtsaEngine(row: Record<string, unknown>): string | undefined {
  const displacementL = cleanField(row.DisplacementL, 20);
  const cylinders = cleanField(row.EngineCylinders, 12);
  const engineModel = cleanField(row.EngineModel, 60);
  const hp = cleanField(row.EngineHP, 16);

  const parts: string[] = [];
  if (displacementL) {
    const num = Number(displacementL);
    parts.push(Number.isFinite(num) && num > 0 ? `${num.toFixed(1)}L` : `${displacementL}L`);
  }
  if (engineModel) parts.push(engineModel);
  else if (cylinders) parts.push(`${cylinders}-cyl`);
  if (hp) parts.push(`(${hp} hp)`);

  return parts.length ? parts.join(" ") : undefined;
}

function mapFuelType(raw?: string): string | undefined {
  if (!raw) return undefined;
  const lower = raw.toLowerCase();
  if (lower.includes("electric") && !lower.includes("hybrid")) return "Электричество";
  if (lower.includes("hybrid")) return "Бензин / Гибрид";
  if (lower.includes("diesel")) return "Дизель";
  if (lower.includes("gasoline") || lower.includes("petrol")) return "Бензин (АИ-95)";
  return raw;
}

function mapDriveType(raw?: string): string | undefined {
  if (!raw) return undefined;
  const lower = raw.toLowerCase();
  if (lower.includes("awd") || lower.includes("all-wheel") || lower.includes("4wd") || lower.includes("4x4")) {
    return "Полный привод (AWD/4WD)";
  }
  if (lower.includes("fwd") || lower.includes("front-wheel")) return "Передний привод";
  if (lower.includes("rwd") || lower.includes("rear-wheel")) return "Задний привод";
  return raw;
}

export async function decodeNhtsaVin(
  rawVin: string,
  fetchImpl: typeof fetch = fetch,
): Promise<NhtsaVinDecodeResult> {
  const vin = normalizeVin(rawVin);
  if (!isValidVin(vin)) {
    throw new Error("VIN должен содержать 17 латинских букв и цифр (без I, O, Q).");
  }

  const cached = getCached(vinDecodeCache, vin);
  if (cached) return cached;

  const url = `https://vpic.nhtsa.dot.gov/api/vehicles/DecodeVinValuesExtended/${encodeURIComponent(vin)}?format=json`;
  const response = await fetchImpl(url, {
    method: "GET",
    headers: { accept: "application/json" },
    signal: AbortSignal.timeout(NHTSA_TIMEOUT_MS),
  });
  if (!response.ok) {
    throw new Error(`NHTSA vPIC HTTP ${response.status}`);
  }
  const payload = (await response.json()) as { Results?: Array<Record<string, unknown>> };
  const row = Array.isArray(payload?.Results) && payload.Results[0] ? payload.Results[0] : null;
  if (!row) {
    throw new Error("NHTSA vPIC returned empty results");
  }

  const make = cleanField(row.Make, 80);
  const model = cleanField(row.Model, 80);
  const rawYear = Number(cleanField(row.ModelYear, 8));
  const year = Number.isInteger(rawYear) && rawYear >= 1950 && rawYear <= 2035 ? rawYear : undefined;
  const bodyClass = cleanField(row.BodyClass, 120);
  const transmissionStyle = cleanField(row.TransmissionStyle, 80);
  const transmissionSpeeds = cleanField(row.TransmissionSpeeds, 12);
  const transmission = transmissionStyle
    ? transmissionSpeeds
      ? `${transmissionStyle} (${transmissionSpeeds}-ст)`
      : transmissionStyle
    : undefined;

  const result: NhtsaVinDecodeResult = {
    vin,
    ...(make ? { make } : {}),
    ...(model ? { model } : {}),
    ...(year ? { year } : {}),
    ...(bodyClass ? { bodyClass } : {}),
    ...(mapNhtsaBodyType(bodyClass) ? { bodyType: mapNhtsaBodyType(bodyClass) } : {}),
    ...(formatNhtsaEngine(row) ? { engine: formatNhtsaEngine(row) } : {}),
    ...(mapFuelType(cleanField(row.FuelTypePrimary, 80)) ? { fuelType: mapFuelType(cleanField(row.FuelTypePrimary, 80)) } : {}),
    ...(transmission ? { transmission } : {}),
    ...(mapDriveType(cleanField(row.DriveType, 80)) ? { driveType: mapDriveType(cleanField(row.DriveType, 80)) } : {}),
    ...(cleanField(row.PlantCountry, 80) ? { plantCountry: cleanField(row.PlantCountry, 80) } : {}),
    ...(cleanField(row.VehicleType, 80) ? { vehicleType: cleanField(row.VehicleType, 80) } : {}),
    ...(cleanField(row.ErrorCode, 40) ? { errorCode: cleanField(row.ErrorCode, 40) } : {}),
    source: "nhtsa_vpic",
  };

  setCached(vinDecodeCache, vin, result);
  return result;
}

function parseVehicleParams(params: { make: string; model: string; year: number }): {
  make: string;
  model: string;
  year: number;
  cacheKey: string;
} {
  const make = cleanField(params.make, 80);
  const model = cleanField(params.model, 80);
  const year = Number(params.year);
  if (!make || !model || !Number.isInteger(year) || year < 1950 || year > 2035) {
    throw new Error("Укажите корректные марку, модель и год выпуска (1950–2035).");
  }
  return {
    make,
    model,
    year,
    cacheKey: `${make.toLowerCase()}|${model.toLowerCase()}|${year}`,
  };
}

function isParkItFlag(value: unknown): boolean {
  return value === true || value === 1 ||
    (typeof value === "string" && /^(yes|true|y|1)$/i.test(value.trim()));
}

export async function fetchNhtsaRecalls(
  params: { make: string; model: string; year: number },
  fetchImpl: typeof fetch = fetch,
): Promise<NhtsaRecallsResult> {
  const { make, model, year, cacheKey } = parseVehicleParams(params);

  const cached = getCached(recallsCache, cacheKey);
  if (cached) return cached;

  const url = new URL("https://api.nhtsa.dot.gov/recalls/recallsByVehicle");
  url.searchParams.set("make", make);
  url.searchParams.set("model", model);
  url.searchParams.set("modelYear", String(year));

  const response = await fetchImpl(url.toString(), {
    method: "GET",
    headers: { accept: "application/json" },
    signal: AbortSignal.timeout(NHTSA_TIMEOUT_MS),
  });
  if (!response.ok) {
    throw new Error(`NHTSA Recalls HTTP ${response.status}`);
  }
  const payload = (await response.json()) as {
    Count?: number;
    results?: Array<Record<string, unknown>>;
  };
  if (!Array.isArray(payload?.results) || !payload.results.every((row) => row && typeof row === "object")) {
    throw new Error("NHTSA Recalls invalid response");
  }
  const rawList = payload.results;
  // Surface stop-driving campaigns before applying any display limit.
  const recalls: NhtsaRecallItem[] = rawList
    .slice()
    .sort((a, b) => Number(isParkItFlag(b.ParkIt)) - Number(isParkItFlag(a.ParkIt)))
    .slice(0, 15)
    .map((item) => ({
    campaignNumber: cleanField(item.NHTSACampaignNumber, 40) || "—",
    reportDate: cleanField(item.ReportReceivedDate, 32) || "",
    component: cleanField(item.Component, 160) || "Компонент не указан",
    summary: cleanField(item.Summary, 600) || "",
    consequence: cleanField(item.Consequence, 400) || "",
    remedy: cleanField(item.Remedy, 500) || "",
      parkIt: isParkItFlag(item.ParkIt),
    }));

  const result: NhtsaRecallsResult = {
    make,
    model,
    year,
    count: typeof payload.Count === "number" && Number.isSafeInteger(payload.Count) && payload.Count >= rawList.length
      ? payload.Count
      : rawList.length,
    recalls,
    source: "nhtsa_recalls",
  };

  setCached(recallsCache, cacheKey, result);
  return result;
}

// Keep even a cold miss below the old single 8 s timeout. The signal stays
// active while reading the body, not just until the headers arrive.
const COMPLAINTS_ATTEMPT_MS = [4_000, 2_000] as const;

async function requestComplaints(url: URL, fetchImpl: typeof fetch) {
  for (const [index, timeoutMs] of COMPLAINTS_ATTEMPT_MS.entries()) {
    const canRetry = index < COMPLAINTS_ATTEMPT_MS.length - 1;
    const signal = AbortSignal.timeout(timeoutMs);
    let response: Response;
    try {
      response = await fetchImpl(url.toString(), {
        method: "GET",
        headers: { accept: "application/json" },
        signal,
      });
      if (response.ok) {
        const payload = (await response.json()) as {
          count?: number;
          results?: Array<Record<string, unknown>>;
        };
        if (!Array.isArray(payload?.results)) throw new Error("NHTSA Complaints invalid response");
        return { count: payload.count, results: payload.results };
      }
    } catch (error) {
      // Fetch rejects with TypeError on transport failures. Invalid JSON or
      // an invalid successful response must not be cached as zero complaints.
      if (canRetry && (signal.aborted || error instanceof TypeError)) continue;
      throw error;
    }
    void response.body?.cancel().catch(() => undefined);
    if (canRetry && [502, 503, 504].includes(response.status) && !response.headers.has("retry-after")) continue;
    throw new Error(`NHTSA Complaints HTTP ${response.status}`);
  }
  throw new Error("NHTSA Complaints unavailable");
}

/**
 * Fetches and aggregates NHTSA owner complaints by component for a make/model/year.
 */
export async function fetchNhtsaComplaints(
  params: { make: string; model: string; year: number },
  fetchImpl: typeof fetch = fetch,
): Promise<NhtsaComplaintsResult> {
  const { make, model, year, cacheKey } = parseVehicleParams(params);

  const cached = getCached(complaintsCache, cacheKey);
  if (cached) return cached;

  const url = new URL("https://api.nhtsa.gov/complaints/complaintsByVehicle");
  url.searchParams.set("make", make);
  url.searchParams.set("model", model);
  url.searchParams.set("modelYear", String(year));

  const payload = await requestComplaints(url, fetchImpl);
  const rawList = payload.results;
  const grouped = new Map<string, NhtsaComplaintComponentSummary>();

  for (const item of rawList) {
    const component = cleanField(item.components, 100) || "Прочее";
    const normalizedKey = component.toLowerCase();
    const summary = cleanField(item.summary, 220) || "";
    const existing = grouped.get(normalizedKey);
    if (existing) {
      existing.count += 1;
      if (!existing.sampleSummary && summary) {
        existing.sampleSummary = summary;
      }
    } else {
      grouped.set(normalizedKey, {
        component,
        count: 1,
        sampleSummary: summary,
      });
    }
  }

  const topComponents = Array.from(grouped.values())
    .sort((a, b) => b.count - a.count)
    .slice(0, 5);

  const rawCount = payload?.count;
  const count =
    rawCount !== undefined && rawCount !== null && Number.isFinite(Number(rawCount))
      ? Number(rawCount)
      : rawList.length;

  const result: NhtsaComplaintsResult = {
    make,
    model,
    year,
    count,
    topComponents,
    source: "nhtsa_complaints",
  };

  setCached(complaintsCache, cacheKey, result);
  return result;
}

/**
 * Check recalls and complaints independently within the same request budget.
 * A slow or failed check must not hide an available result for the other.
 */
export async function fetchNhtsaSafetySnapshot(
  params: { make: string; model: string; year: number },
  fetchImpl: typeof fetch = fetch,
  timeoutMs = 2500,
): Promise<NhtsaSafetySnapshot | null> {
  let validParams: { make: string; model: string; year: number };
  try {
    validParams = parseVehicleParams(params);
  } catch {
    return null;
  }

  const effectiveTimeoutMs = Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : 2500;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), effectiveTimeoutMs);
  });
  const settleBeforeDeadline = <T>(request: Promise<T>) =>
    Promise.race([request.catch(() => null), deadline]);
  try {
    const [recalls, complaints] = await Promise.all([
      settleBeforeDeadline(fetchNhtsaRecalls(validParams, fetchImpl)),
      settleBeforeDeadline(fetchNhtsaComplaints(validParams, fetchImpl)),
    ]);
    return {
      recallScope: "make_model_year",
      recallsStatus: recalls ? "available" : "unavailable",
      complaintsStatus: complaints ? "available" : "unavailable",
      recallsCount: recalls?.count ?? 0,
      recalls: recalls?.recalls.slice(0, 3) ?? [],
      complaintsCount: complaints?.count ?? 0,
      topComplaintComponents: complaints?.topComponents.slice(0, 4) ?? [],
    };
  } finally {
    clearTimeout(timer);
  }
}
