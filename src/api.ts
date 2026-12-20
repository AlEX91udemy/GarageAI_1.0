import { RECEIPT_SAVE_CONFLICT } from "./receiptFields";
import {
  Vehicle,
  ServiceRecord,
  FuelRecord,
  OemScheduleItem,
  GaragePart,
  ToFixTask,
  TuningStage,
  DiagnosticResult,
  ReminderRecord,
} from "./types";import type { Brand, Model, Generation, Modification, KnowledgeChunk } from "./catalog/types";

let csrfToken: string | null = null;
let verifiedOwner: string | null = null;
let sessionRevision = 0;
export const SESSION_RECHECK_EVENT = "garagehub:session-rechecked";
export const ACTIVE_USER_KEY = "garagehub_active_user";

export function getActiveUsername(): string | null {
  try {
    return localStorage.getItem(ACTIVE_USER_KEY);
  } catch {
    return null;
  }
}

function setActiveUsername(username: string | undefined): void {
  try {
    if (username) localStorage.setItem(ACTIVE_USER_KEY, username.trim().toLowerCase());
    else localStorage.removeItem(ACTIVE_USER_KEY);
  } catch {
    // Storage can be unavailable in private or embedded browsers.
  }
}

export interface AuthSession {
  username: string;
  csrfToken: string;
  email?: string;
}

// A storage marker is a hint, never proof that the cookie belongs to this user.
export function getVerifiedUsername(): string | null {
  try {
    return localStorage.getItem(ACTIVE_USER_KEY) === verifiedOwner ? verifiedOwner : null;
  } catch {
    return verifiedOwner;
  }
}

function acceptSession(session: AuthSession): AuthSession {
  if (!session || typeof session.username !== "string" || !session.username.trim() ||
      typeof session.csrfToken !== "string" || !session.csrfToken.trim()) {
    throw new Error("Сервер не подтвердил владельца сессии.");
  }
  verifiedOwner = session.username.trim().toLowerCase();
  csrfToken = session.csrfToken;
  sessionRevision++;
  setActiveUsername(verifiedOwner);
  return session;
}

export function invalidateSessionView(): void {
  // A different tab changed its session. Forget only information owned by this tab.
  sessionRevision++;
  csrfToken = null;
  verifiedOwner = null;
}

function clearSession(): void {
  invalidateSessionView();
  setActiveUsername(undefined);
}

export interface PendingRegistration {
  pendingEmailVerification: true;
  email: string;
  message?: string;
}

export async function authenticatedFetch(input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  if (init.body && !headers.has("Content-Type")) headers.set("Content-Type", "application/json");
  if (init.method && !["GET", "HEAD", "OPTIONS"].includes(init.method.toUpperCase()) && csrfToken) {
    headers.set("x-csrf-token", csrfToken);
  }
  return fetch(input, { ...init, headers, credentials: "same-origin" });
}

export async function register(email: string, password: string): Promise<AuthSession | PendingRegistration> {
  const address = email.trim();
  const res = await authenticatedFetch("/api/auth/register", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    credentials: "same-origin",
    // Compatibility with the deployed API, which also requires an internal username.
    body: JSON.stringify({ email: address, password, username: "garage-" + crypto.randomUUID().replace(/-/g, "").slice(0, 16) }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || "Не удалось создать аккаунт");
  if (data.pendingEmailVerification === true && typeof data.email === "string") return data as PendingRegistration;
  if (!data.session?.csrfToken) throw new Error("Сервер не вернул состояние регистрации");
  return acceptSession(data.session);
}

export async function login(email: string, password: string): Promise<AuthSession> {
  const res = await authenticatedFetch("/api/auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    credentials: "same-origin",
    body: JSON.stringify({ email: email.trim(), password, username: email.trim() }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || "Не удалось войти");
  return acceptSession(data.session);
}

export async function requestEmailCode(email: string): Promise<void> {
  const res = await authenticatedFetch("/api/auth/email/request", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || "Не удалось отправить код");
}

export async function verifyEmailCode(email: string, code: string): Promise<AuthSession> {
  const res = await authenticatedFetch("/api/auth/email/verify", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, code }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || "Не удалось войти по коду");
  return acceptSession(data.session);
}

export async function requestPasswordReset(email: string): Promise<void> {
  const res = await authenticatedFetch("/api/auth/password/reset/request", {
    method: "POST",
    body: JSON.stringify({ email }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || "Не удалось запросить восстановление пароля");
}

export async function confirmPasswordReset(email: string, code: string, password: string): Promise<void> {
  const res = await authenticatedFetch("/api/auth/password/reset/confirm", {
    method: "POST",
    body: JSON.stringify({ email, code, password }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || "Не удалось изменить пароль");
}

let pendingRestore: { revision: number; promise: Promise<AuthSession | null> } | undefined;

export function restoreSession(): Promise<AuthSession | null> {
  const revision = sessionRevision;
  if (pendingRestore?.revision === revision) return pendingRestore.promise;
  const marker = getActiveUsername();
  const promise = (async () => {
    const res = await authenticatedFetch("/api/auth/session", { credentials: "same-origin" });
    const data = res.ok ? await res.json() : null;
    if (revision !== sessionRevision || marker !== getActiveUsername()) {
      throw new Error("Аккаунт изменился во время проверки.");
    }
    if (res.status === 401) {
      clearSession();
      if (marker) window.dispatchEvent(new Event(SESSION_RECHECK_EVENT));
      return null;
    }
    if (!res.ok) throw new Error("Сессия не проверена: " + res.status);
    const session = acceptSession(data);
    if (marker !== getVerifiedUsername()) window.dispatchEvent(new Event(SESSION_RECHECK_EVENT));
    return session;
  })();
  pendingRestore = { revision, promise };
  const release = () => { if (pendingRestore?.promise === promise) pendingRestore = undefined; };
  void promise.then(release, release);
  return promise;
}

export async function logout(): Promise<void> {
  const owner = getActiveUsername();
  const res = await authenticatedFetch("/api/auth/logout", { method: "POST" });
  const acknowledged = res.status === 401 || res.status === 204 ||
    (res.ok && (await res.json().catch(() => null))?.success === true);
  if (!acknowledged) throw new Error("Выход не подтверждён: " + res.status);
  if (owner !== getActiveUsername()) throw new Error("Аккаунт изменился во время выхода.");
  clearSession();
}

export async function deleteAccount(password: string): Promise<void> {
  const username = getVerifiedUsername();
  const res = await authenticatedFetch("/api/auth/account", {
    method: "DELETE",
    body: JSON.stringify({ password }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || "Не удалось удалить аккаунт");
  try {
    if (username) {
      const prefix = `garagehub:${username}:`;
      for (let index = localStorage.length - 1; index >= 0; index -= 1) {
        const key = localStorage.key(index);
        if (key?.startsWith(`garagehub:account:${encodeURIComponent(username)}:`) ||
            (username !== "guest" && /^[a-z0-9.-]+$/.test(username) && key?.startsWith(prefix))) localStorage.removeItem(key);
      }
    }
  } catch {
    // Storage cleanup is best effort; the deleted server account cannot be restored.
  }
  clearSession();
}

export interface FullGarageData {
  vehicles: Vehicle[];
  reminders: ReminderRecord[];
  serviceRecords: ServiceRecord[];
  fuelRecords: FuelRecord[];
  oemSchedules: OemScheduleItem[];
  garageParts: GaragePart[];
  toFixTasks: ToFixTask[];
  tuningStages: TuningStage[];
  lastUpdated: string;
}

export interface VehicleStats {
  vehicleId: string;
  currentMileage: number;
  totalInvested: number;
  totalServiceCost: number;
  totalFuelCost: number;
  totalPartsCost: number;
  totalFuelLiters: number;
  avgFuelPrice: string;
  avgConsumption: string | null;
  pendingTasksCount: number;
  urgentMaintenanceCount: number;
  upcomingAlerts: Array<{
    id: string;
    title: string;
    intervalKm: number;
    kmRemaining: number;
    isOverdue: boolean;
    isUrgent: boolean;
  }>;
}

// Reminder APIs
export async function fetchReminders(): Promise<ReminderRecord[]> {
  const res = await authenticatedFetch("/api/reminders");
  if (!res.ok) throw new Error("Не удалось загрузить напоминания");
  return res.json();
}

export async function createReminder(reminder: Partial<ReminderRecord>): Promise<ReminderRecord> {
  const res = await authenticatedFetch("/api/reminders", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(reminder),
  });
  if (!res.ok) throw new Error("Не удалось создать напоминание");
  return res.json();
}

export async function updateReminder(id: string, reminder: Partial<ReminderRecord>): Promise<ReminderRecord> {
  const res = await authenticatedFetch(`/api/reminders/${encodeURIComponent(id)}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(reminder),
  });
  if (!res.ok) throw new Error("Не удалось обновить напоминание");
  return res.json();
}

export async function deleteReminder(id: string): Promise<void> {
  const res = await authenticatedFetch(`/api/reminders/${encodeURIComponent(id)}`, { method: "DELETE" });
  if (!res.ok) throw new Error("Не удалось удалить напоминание");
}
export interface PartLookupResult {
  standardName: string;
  oemArticle: string;
  recommendedBrands: Array<{
    tier: string;
    brand: string;
    partNumber: string;
    approxPriceRub: string;
    rating: string;
  }>;
  replacementTip: string;
  intervalsAdvice: string;
}

export interface CatalogSearchResult extends Model {
  brand: Brand | null;
  generations: Generation[];
}

export async function fetchCatalogBrands(): Promise<Brand[]> {
  const res = await authenticatedFetch("/api/vehicles/brands");
  if (!res.ok) throw new Error("Не удалось загрузить марки каталога");
  return res.json();
}

export async function fetchCatalogModels(brandId: string): Promise<Model[]> {
  const res = await authenticatedFetch(`/api/vehicles/brands/${encodeURIComponent(brandId)}/models`);
  if (!res.ok) throw new Error("Не удалось загрузить модели каталога");
  return res.json();
}

export async function fetchCatalogGenerations(modelId: string): Promise<Generation[]> {
  const res = await authenticatedFetch(`/api/vehicles/models/${encodeURIComponent(modelId)}/generations`);
  if (!res.ok) throw new Error("Не удалось загрузить поколения каталога");
  return res.json();
}

export async function fetchCatalogModifications(generationId: string): Promise<Modification[]> {
  const res = await authenticatedFetch(`/api/vehicles/generations/${encodeURIComponent(generationId)}/modifications`);
  if (!res.ok) throw new Error("Не удалось загрузить модификации каталога");
  return res.json();
}

export async function searchVehicleCatalog(query: string): Promise<CatalogSearchResult[]> {
  const res = await authenticatedFetch(`/api/vehicles/search?q=${encodeURIComponent(query)}`);
  if (!res.ok) throw new Error("Не удалось выполнить поиск в каталоге");
  return res.json();
}

export async function searchTechnicalKnowledge(query: string, context: Partial<{ brand: string; model: string; generation: string; category: string }> = {}): Promise<{ chunks: Array<KnowledgeChunk & { score: number }>; sources: unknown[] }> {
  const params = new URLSearchParams({ q: query });
  Object.entries(context).forEach(([key, value]) => value && params.set(key, value));
  const res = await authenticatedFetch(`/api/knowledge/search?${params.toString()}`);
  if (!res.ok) throw new Error("Не удалось выполнить поиск технических знаний");
  return res.json();
}

export interface VehicleRecommendationResponse {
  recommendations: Array<{ id: string; title: string; text: string; category: string; risk: "safety" | "urgent" | "routine" | "informational"; confidence: "high" | "medium" | "low"; sourceIds: string[]; sources: Array<{ id: string; title: string; publisher: string; url: string; notes: string }>; applicability: string; evidenceType?: "general_guidance" | "make_guidance" | "model_series_guidance" | "vehicle_document_excerpt"; knowledgeLevel?: "make" | "model" | "generation" | "configuration"; citation?: { locator: string; documentHash: string; documentName?: string; sourceUrl?: string } }>;
  sources: unknown[];
}

export async function fetchVehicleRecommendations(vehicle: Partial<Vehicle>, query = ""): Promise<VehicleRecommendationResponse> {
  // Recommendations only need allowed technical fields; omit internal, visual, and PII keys.
  const technicalVehicle: Record<string, unknown> = {};
  for (const key of ["make", "model", "generation", "market", "engine", "transmission", "driveType", "fuelType"] as const) {
    const val = vehicle[key];
    if (typeof val === "string" && val.trim()) technicalVehicle[key] = val.trim();
  }
  if (typeof vehicle.year === "number" && Number.isInteger(vehicle.year)) technicalVehicle.year = vehicle.year;
  if (typeof vehicle.currentMileage === "number" && Number.isInteger(vehicle.currentMileage) && vehicle.currentMileage >= 0) {
    technicalVehicle.currentMileage = vehicle.currentMileage;
  }
  const params = new URLSearchParams({ vehicle: JSON.stringify(technicalVehicle) });
  if (query.trim()) params.set("q", query.trim());
  const res = await authenticatedFetch("/api/knowledge/recommendations?" + params.toString());
  if (!res.ok) throw new Error("Не удалось загрузить рекомендации по автомобилю");
  return res.json();
}

export async function fetchPublicKnowledgeSources(): Promise<{ sources: unknown[]; statuses?: unknown[]; generatedAt: string; note: string }> {
  const res = await authenticatedFetch("/api/knowledge/sources");
  if (!res.ok) throw new Error("Не удалось загрузить реестр источников");
  return res.json();
}

export interface KnowledgeSourceRefreshResponse {
  checkedAt: string;
  statuses: Array<{
    sourceId: string;
    checkedAt: string;
    status: "reachable" | "http_error" | "network_error" | "not_checked";
    httpStatus?: number;
    responseUrl?: string;
    error?: string;
  }>;
}

export async function refreshPublicKnowledgeSources(): Promise<KnowledgeSourceRefreshResponse> {
  const res = await authenticatedFetch("/api/knowledge/sources/refresh", { method: "POST" });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(typeof data.error === "string" ? data.error : "Не удалось проверить источники");
  return data;
}

// Fetch all garage data
export async function fetchGarageData(): Promise<FullGarageData> {
  const revision = sessionRevision;
  const marker = getActiveUsername();
  const res = await authenticatedFetch("/api/data");
  if (!res.ok) {
    if (res.status === 401 && revision === sessionRevision && marker === getActiveUsername()) {
      clearSession();
      if (marker) window.dispatchEvent(new Event(SESSION_RECHECK_EVENT));
    }
    throw new Error(`Ошибка загрузки данных с сервера: ${res.status}`);
  }
  return res.json();
}

// Health check
export async function checkBackendHealth(): Promise<{
  status: string;
  timestamp: string;
}> {
  const res = await authenticatedFetch("/api/health");
  if (!res.ok) {
    throw new Error("Сервер недоступен");
  }
  return res.json();
}

// Vehicle APIs
export async function createVehicle(vehicle: Partial<Vehicle>): Promise<Vehicle> {
  const res = await authenticatedFetch("/api/vehicles", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(vehicle),
  });
  if (!res.ok) throw new Error("Не удалось создать автомобиль");
  return res.json();
}

export async function updateVehicle(id: string, vehicle: Partial<Vehicle>): Promise<Vehicle> {
  const res = await authenticatedFetch(`/api/vehicles/${id}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(vehicle),
  });
  if (!res.ok) throw new Error("Не удалось обновить данные автомобиля");
  return res.json();
}

export async function updateMileage(id: string, mileage: number): Promise<Vehicle> {
  const res = await authenticatedFetch(`/api/vehicles/${id}/mileage`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ mileage }),
  });
  if (!res.ok) throw new Error("Не удалось обновить пробег");
  return res.json();
}

export async function deleteVehicle(id: string): Promise<void> {
  const res = await authenticatedFetch(`/api/vehicles/${id}`, { method: "DELETE" });
  if (!res.ok) throw new Error("Не удалось удалить автомобиль");
}

// Service Record APIs
export async function createServiceRecord(
  record: Partial<ServiceRecord> & { completedTaskId?: string }
): Promise<ServiceRecord> {
  const res = await authenticatedFetch("/api/services", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(record),
  });
  if (res.status === 409 && record.id?.includes("-scan-") && (await res.json().catch(() => null))?.error === RECEIPT_SAVE_CONFLICT) throw new Error(RECEIPT_SAVE_CONFLICT);
  if (!res.ok) throw new Error("Не удалось сохранить запись ТО");
  return res.json();
}

export async function updateServiceRecord(id: string, record: Partial<ServiceRecord>): Promise<ServiceRecord> {
  const res = await authenticatedFetch(`/api/services/${id}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(record),
  });
  if (!res.ok) throw new Error("Не удалось обновить запись ТО");
  return res.json();
}

export async function deleteServiceRecord(id: string): Promise<void> {
  const res = await authenticatedFetch(`/api/services/${id}`, { method: "DELETE" });
  if (!res.ok) throw new Error("Не удалось удалить запись ТО");
}

// Fuel APIs
export async function createFuelRecord(fuel: Partial<FuelRecord>): Promise<FuelRecord> {
  const res = await authenticatedFetch("/api/fuel", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(fuel),
  });
  if (res.status === 409 && fuel.id?.includes("-scan-") && (await res.json().catch(() => null))?.error === RECEIPT_SAVE_CONFLICT) throw new Error(RECEIPT_SAVE_CONFLICT);
  if (!res.ok) throw new Error("Не удалось сохранить заправку");
  return res.json();
}

export async function deleteFuelRecord(id: string): Promise<void> {
  const res = await authenticatedFetch(`/api/fuel/${id}`, { method: "DELETE" });
  if (!res.ok) throw new Error("Не удалось удалить заправку");
}

// Spare Parts Warehouse APIs
export async function createGaragePart(part: Partial<GaragePart>): Promise<GaragePart> {
  const res = await authenticatedFetch("/api/inventory", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(part),
  });
  if (!res.ok) throw new Error("Не удалось добавить деталь на склад");
  return res.json();
}

export async function updateGaragePart(id: string, part: Partial<GaragePart>): Promise<GaragePart> {
  const res = await authenticatedFetch(`/api/inventory/${id}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(part),
  });
  if (!res.ok) throw new Error("Не удалось обновить деталь");
  return res.json();
}

export async function installGaragePart(id: string): Promise<{ success: boolean; part: GaragePart }> {
  const res = await authenticatedFetch(`/api/inventory/${id}/install`, { method: "POST" });
  if (!res.ok) throw new Error("Не удалось установить деталь");
  return res.json();
}

export async function deleteGaragePart(id: string): Promise<void> {
  const res = await authenticatedFetch(`/api/inventory/${id}`, { method: "DELETE" });
  if (!res.ok) throw new Error("Не удалось удалить деталь со склада");
}

// To-Fix Tasks APIs
export async function createToFixTask(task: Partial<ToFixTask>): Promise<ToFixTask> {
  const res = await authenticatedFetch("/api/to-fix", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(task),
  });
  if (!res.ok) throw new Error("Не удалось создать задачу");
  return res.json();
}

export async function updateToFixTask(id: string, task: Partial<ToFixTask>): Promise<ToFixTask> {
  const res = await authenticatedFetch(`/api/to-fix/${id}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(task),
  });
  if (!res.ok) throw new Error("Не удалось обновить задачу");
  return res.json();
}

export async function completeToFixTask(id: string): Promise<{ success: boolean; task: ToFixTask }> {
  const res = await authenticatedFetch(`/api/to-fix/${id}/complete`, { method: "POST" });
  if (!res.ok) throw new Error("Не удалось завершить задачу");
  return res.json();
}

export async function deleteToFixTask(id: string): Promise<void> {
  const res = await authenticatedFetch(`/api/to-fix/${id}`, { method: "DELETE" });
  if (!res.ok) throw new Error("Не удалось удалить задачу");
}

// OEM Schedule APIs
export async function updateOemScheduleItem(id: string, item: Partial<OemScheduleItem>): Promise<OemScheduleItem> {
  const res = await authenticatedFetch(`/api/oem-schedule/${id}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(item),
  });
  if (!res.ok) throw new Error("Не удалось обновить пункт регламента");
  return res.json();
}

export async function saveOemScheduleItems(vehicleId: string, items: Partial<OemScheduleItem>[]): Promise<OemScheduleItem[]> {
  const res = await authenticatedFetch("/api/oem-schedule", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ vehicleId, items }),
  });
  if (!res.ok) throw new Error("Не удалось сохранить регламент");
  return res.json();
}

// Aggregated Stats
export async function fetchVehicleStats(vehicleId: string): Promise<VehicleStats> {
  const res = await authenticatedFetch(`/api/stats/${vehicleId}`);
  if (!res.ok) throw new Error("Не удалось загрузить аналитику");
  return res.json();
}

export type GarageAiAgentName =
  | "architect"
  | "developer"
  | "qa"
  | "ops"
  | "argon_reviewer"
  | "carbon_reviewer"
  | "neon_reviewer"
  | "hydrogen_reviewer"
  | "orchestrator";

export type GarageAiModelName =
  | ""
  | "gemini-pro-orchestrator"
  | "gemini-4-carbon"
  | "gemini-4-carbon-high"
  | "gemini-4-carbon-medium"
  | "gemini-4-carbon-low"
  | "gemini-4-argon"
  | "gemini-4-argon-high"
  | "gemini-4-argon-medium"
  | "gemini-4-argon-low"
  | "gemini-4-neon"
  | "gemini-4-neon-xhigh"
  | "gemini-4-neon-high"
  | "gemini-4-neon-medium"
  | "gemini-4-neon-low"
  | "gemini-4-hydrogen"
  | "gemini-4-hydrogen-high"
  | "gemini-4-hydrogen-medium"
  | "gemini-4-hydrogen-low"
  | "gemini-3.8-flash"
  | "gemini-3.7-flash"
  | "gemini-3.6-flash"
  | "gemini-3.1-pro"
  | "gemini-2.5-pro"
  | "gemini-2.5-flash";

export interface GarageAiAgentRunResult {
  task: string;
  results: Record<string, string>;
}

export async function runGarageAiAgents(payload: {
  task: string;
  agents?: GarageAiAgentName[];
  model?: GarageAiModelName;
}): Promise<GarageAiAgentRunResult> {
  const res = await authenticatedFetch("/api/agents/run", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(
      typeof data.error === "string" ? data.error : "Не удалось запустить AI-агентов",
    );
  }
  if (
    !data ||
    typeof data.task !== "string" ||
    !data.results ||
    typeof data.results !== "object" ||
    Array.isArray(data.results) ||
    Object.values(data.results).some((value) => typeof value !== "string")
  ) {
    throw new Error("Сервис AI-агентов вернул некорректный ответ");
  }
  return data as GarageAiAgentRunResult;
}

// AI APIs
export async function requestAiDiagnosis(payload: {
  vehicle: Vehicle;
  problemDescription: string;
  userNotes?: string;
  recentHistory?: string;
  obdCodes?: string[];
  conditionTags?: string[];
}): Promise<DiagnosticResult> {
  const { vin: _vin, licensePlate: _licensePlate, photoUrl: _photoUrl, model3dUrl: _model3dUrl, registrationData: _registrationData, ...technicalVehicle } = payload.vehicle;
  const res = await authenticatedFetch("/api/ai/diagnose", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      ...payload,
      vehicle: technicalVehicle,
    }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || "Не удалось получить AI-диагностику");
  }
  return res.json();
}

export async function requestReceiptOcr(imageBase64: string, mimeType = "image/jpeg", receiptText?: string): Promise<any> {
  const res = await authenticatedFetch("/api/ai/scan-receipt", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ imageBase64, mimeType, ...(receiptText ? { receiptText } : {}) }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || "Не удалось распознать чек");
  }
  const data: unknown = await res.json().catch(() => null);
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    throw new Error("Сервис OCR вернул некорректный ответ");
  }
  return data;
}

export interface VehicleDocumentOcrResult {
  documentType?: "sts" | "pts" | "epts" | "tts" | "vin" | "unknown";
  make?: string;
  model?: string;
  generation?: string;
  year?: number;
  licensePlate?: string;
  vin?: string;
  engine?: string;
  engineDisplacementCc?: number;
  enginePowerKw?: number;
  enginePowerHp?: number;
  fuelType?: string;
  bodyType?: string;
  maxMassKg?: number;
  massKg?: number;
  seats?: number;
  registrationDate?: string;
  stsNumber?: string;
  stsIssueDate?: string;
  confidence?: Record<string, number>;
}

export async function requestVehicleDocumentOcr(imageBase64: string, mimeType = "image/jpeg", signal?: AbortSignal): Promise<VehicleDocumentOcrResult> {
  const res = await authenticatedFetch("/api/ai/scan-vehicle-document", {
    method: "POST",
    signal,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ imageBase64, mimeType }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || "Не удалось распознать СТС");
  }
  const data: unknown = await res.json().catch(() => null);
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    throw new Error("Сервис OCR СТС вернул некорректный ответ");
  }
  return data as VehicleDocumentOcrResult;
}

export async function requestDocumentOcr(imageBase64: string, mimeType = "image/jpeg"): Promise<{ text: string; sources?: { vision: string | null; local: string; confidence: number }; preprocessing?: { variants: string[]; mimeType: string }; warning?: string | null }> {
  const res = await authenticatedFetch("/api/ai/scan-document", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ imageBase64, mimeType }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || "Не удалось распознать документ");
  }
  const data: unknown = await res.json().catch(() => null);
  if (!data || typeof data !== "object" || Array.isArray(data) || typeof (data as Record<string, unknown>).text !== "string") {
    throw new Error("Сервис OCR документа вернул некорректный ответ");
  }
  return data as { text: string; sources?: { vision: string | null; local: string; confidence: number }; preprocessing?: { variants: string[]; mimeType: string }; warning?: string | null };
}

export interface OemScheduleAiItem {
  title: string;
  category?: string;
  intervalKm: number;
  intervalMonths: number;
  description?: string;
  notes?: string;
  oemPartHint?: string;
}

export interface OemScheduleAiResponse {
  recommendationSummary?: string;
  oilSpec?: string;
  oilVolumeLiters?: number;
  items: OemScheduleAiItem[];
  criticalWeakPoints?: string[];
  confidence?: "manual_grounded" | "ai_fallback";
  knowledgeSources?: Array<{
    evidenceType: "vehicle_document_excerpt" | "make_guidance" | "model_series_guidance" | "general_guidance";
    title: string;
    documentName?: string;
    locator?: string;
    sourceUrl?: string;
    applicability: string;
  }>;
}

export async function requestOemScheduleAi(payload: {
  make: string;
  model: string;
  generation?: string;
  year: number;
  engine?: string;
  fuelType?: string;
  transmission?: string;
}): Promise<OemScheduleAiResponse> {
  const res = await authenticatedFetch("/api/ai/oem-schedule", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || "Не удалось загрузить OEM регламент");
  }
  const data: unknown = await res.json().catch(() => null);
  if (!data || typeof data !== "object" || Array.isArray(data) || !Array.isArray((data as Record<string, unknown>).items)) {
    throw new Error("Сервис OEM-регламента вернул некорректный ответ");
  }
  return data as OemScheduleAiResponse;
}

export interface ManualRecommendationsResponse {
  summary: string;
  drivingConditions: "normal" | "severe";
  oilAndFluids: {
    engineOil: string | null;
    oilVolumeLiters: number | null;
    transmissionFluid: string | null;
    coolant: string | null;
  };
  recommendations: Array<{
    title: string;
    action: string;
    dueKm: number | null;
    priority: "safety" | "urgent" | "routine" | "info";
    sourceBasis: "manual_excerpt" | "oem_schedule_estimate" | "service_history";
    citation: string | null;
  }>;
  manualAnswer: string | null;
  manuals: Array<{
    identifier: string;
    title: string;
    year: string | null;
    url: string;
    source: "Internet Archive" | "Toyota Official";
    importable?: boolean;
  }>;
  catalogMatchesCount: number;
  mode: "ai_grounded" | "catalog_only";
}

export async function requestManualRecommendationsAi(payload: {
  vehicle: Partial<Vehicle>;
  drivingConditions?: "normal" | "severe";
  question?: string;
  serviceHistory?: Array<{ date: string; mileage: number; title: string; category: string }>;
}): Promise<ManualRecommendationsResponse> {
  const { vin: _vin, licensePlate: _licensePlate, photoUrl: _photoUrl, model3dUrl: _model3dUrl, registrationData: _registrationData, ...technicalVehicle } = payload.vehicle;
  const res = await authenticatedFetch("/api/ai/manual-recommendations", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      vehicle: technicalVehicle,
      drivingConditions: payload.drivingConditions || "normal",
      question: payload.question || "",
      serviceHistory: payload.serviceHistory || [],
    }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || "Не удалось получить рекомендации по инструкции");
  }
  return res.json();
}

export interface IngestedManualSummary {
  id: string;
  make: string;
  model: string;
  title: string;
  fileName: string | null;
  pageCount: number;
  chunkCount: number;
  createdAt: string;
  structuredSpecs: {
    engineOil: string | null;
    oilVolumeLiters: number | null;
    transmissionFluid: string | null;
    coolant: string | null;
    brakeFluid: string | null;
    sparkPlugs: string | null;
    tirePressure: string | null;
  };
}

export interface ManualChunkPreview {
  id: string;
  manualId: string;
  pageNumber: number;
  sectionTitle: string | null;
  content: string;
  keywords: string[];
}

export async function fetchManualChunks(manualId: string, query?: string, limit = 8): Promise<ManualChunkPreview[]> {
  const params = new URLSearchParams();
  if (query?.trim()) params.set("q", query.trim());
  params.set("limit", String(limit));
  const res = await authenticatedFetch(`/api/manuals/${encodeURIComponent(manualId)}/chunks?${params.toString()}`);
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || "Не удалось загрузить фрагменты инструкции");
  }
  const data = await res.json().catch(() => ({}));
  return Array.isArray(data?.chunks) ? data.chunks : [];
}

export async function fetchIngestedManuals(make?: string, model?: string): Promise<IngestedManualSummary[]> {
  const params = new URLSearchParams();
  if (make?.trim()) params.set("make", make.trim());
  if (model?.trim()) params.set("model", model.trim());
  const qs = params.toString();
  const res = await authenticatedFetch(`/api/manuals${qs ? `?${qs}` : ""}`);
  if (!res.ok) return [];
  const data = await res.json().catch(() => ({}));
  return Array.isArray(data?.manuals) ? data.manuals : [];
}

export async function ingestPdfManual(payload: {
  vehicle: Partial<Vehicle>;
  title: string;
  fileName: string;
  pages: Array<{ pageNumber: number; text: string }>;
}): Promise<IngestedManualSummary> {
  const { vin: _vin, licensePlate: _licensePlate, photoUrl: _photoUrl, model3dUrl: _model3dUrl, registrationData: _registrationData, ...technicalVehicle } = payload.vehicle;
  const res = await authenticatedFetch("/api/manuals/ingest", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      vehicle: technicalVehicle,
      title: payload.title,
      fileName: payload.fileName,
      pages: payload.pages,
    }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || "Не удалось загрузить инструкцию");
  }
  const data = await res.json();
  return data.manual;
}

export async function deleteIngestedManual(id: string): Promise<void> {
  const res = await authenticatedFetch(`/api/manuals/${encodeURIComponent(id)}`, {
    method: "DELETE",
  });
  if (!res.ok) {
    throw new Error("Не удалось удалить инструкцию");
  }
}

export async function importArchiveManual(payload: {
  identifier: string;
  title?: string;
  vehicle: Partial<Vehicle>;
}): Promise<IngestedManualSummary> {
  const { vin: _vin, licensePlate: _licensePlate, photoUrl: _photoUrl, model3dUrl: _model3dUrl, registrationData: _registrationData, ...technicalVehicle } = payload.vehicle;
  const res = await authenticatedFetch("/api/manuals/import-archive", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      identifier: payload.identifier,
      title: payload.title,
      vehicle: technicalVehicle,
    }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || "Не удалось импортировать мануал из Internet Archive");
  }
  const data = await res.json();
  return data.manual;
}

export interface EstimateAuditAiResponse {
  verdict: string;
  riskLevel: "low" | "medium" | "high";
  potentialSavingsRub: number;
  findings: Array<{
    title: string;
    severity: "warning" | "info";
    reason: string;
    potentialSavingRub: number | null;
    sourceBasis: "manual_excerpt" | "service_history" | "oem_estimate";
  }>;
  questionsForAdvisor: string[];
  manualReferences: string[];
  mode: "ai_grounded" | "catalog_only";
}

export async function requestEstimateAuditAi(payload: {
  vehicle: Partial<Vehicle>;
  estimate: {
    title?: string;
    serviceCenter?: string;
    totalCost?: number;
    works?: Array<{ description?: string; cost?: number }>;
    parts?: Array<{ name?: string; brand?: string; partNumber?: string; quantity?: number; unitPrice?: number }>;
  };
  serviceHistory?: Array<{ date: string; mileage: number; title: string }>;
}): Promise<EstimateAuditAiResponse> {
  const { vin: _vin, licensePlate: _licensePlate, photoUrl: _photoUrl, model3dUrl: _model3dUrl, registrationData: _registrationData, ...technicalVehicle } = payload.vehicle;
  const res = await authenticatedFetch("/api/ai/audit-estimate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      vehicle: technicalVehicle,
      estimate: payload.estimate,
      serviceHistory: payload.serviceHistory || [],
    }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || "Не удалось выполнить AI-аудит сметы");
  }
  return res.json();
}

export async function requestPartLookupAi(payload: {
  partName: string;
  vehicle: Vehicle;
  partNumber?: string;
}): Promise<PartLookupResult> {
  const res = await authenticatedFetch("/api/ai/part-lookup", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || "Не удалось подобрать кроссы детали");
  }
  const data: unknown = await res.json().catch(() => null);
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    throw new Error("Сервис подбора вернул некорректный ответ");
  }
  const source = data as Record<string, unknown>;
  const text = (value: unknown, maxLength: number): string => {
    if (typeof value !== "string") return "";
    return value.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, maxLength);
  };
  const standardName = text(source.standardName, 160);
  if (!standardName) throw new Error("Сервис подбора вернул некорректный ответ");
  const recommendedBrands = (Array.isArray(source.recommendedBrands) ? source.recommendedBrands : [])
    .slice(0, 100)
    .flatMap((item) => {
      if (!item || typeof item !== "object" || Array.isArray(item)) return [];
      const candidate = item as Record<string, unknown>;
      const brand = text(candidate.brand, 80);
      const partNumber = text(candidate.partNumber, 80);
      const approxPriceRub = typeof candidate.approxPriceRub === "number"
        ? Number.isFinite(candidate.approxPriceRub) && candidate.approxPriceRub > 0 && candidate.approxPriceRub <= 100_000_000
          ? String(candidate.approxPriceRub)
          : ""
        : text(candidate.approxPriceRub, 80);
      const priceValues = approxPriceRub.match(/\d+(?:[.,]\d+)?/g)?.map((token) => Number(token.replace(",", "."))) || [];
      if (!brand || !partNumber || !priceValues.length || priceValues.some((amount) => !Number.isFinite(amount) || amount <= 0 || amount > 100_000_000)) return [];
      return [{
        tier: text(candidate.tier, 80) || "Рекомендованный вариант",
        brand,
        partNumber,
        approxPriceRub,
        rating: text(candidate.rating, 120) || "Без оценки",
      }];
    });
  return {
    standardName,
    oemArticle: text(source.oemArticle, 80),
    recommendedBrands,
    replacementTip: text(source.replacementTip, 500),
    intervalsAdvice: text(source.intervalsAdvice, 300),
  };
}

// ---------------------------------------------------------------------------
// Tuning Stage APIs
// ---------------------------------------------------------------------------

export async function createTuningStage(stage: Partial<TuningStage>): Promise<TuningStage> {
  const res = await authenticatedFetch("/api/tuning", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(stage),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || "Не удалось создать этап тюнинга");
  }
  return res.json();
}

export async function updateTuningStage(id: string, updates: Partial<TuningStage>): Promise<TuningStage> {
  const res = await authenticatedFetch(`/api/tuning/${encodeURIComponent(id)}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(updates),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || "Не удалось обновить этап тюнинга");
  }
  return res.json();
}

export async function deleteTuningStage(id: string): Promise<void> {
  const res = await authenticatedFetch(`/api/tuning/${encodeURIComponent(id)}`, { method: "DELETE" });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || "Не удалось удалить этап тюнинга");
  }
}

export interface NhtsaVinDecodeResult {
  vin: string;
  make?: string;
  model?: string;
  year?: number;
  bodyClass?: string;
  bodyType?: Vehicle["bodyType"];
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

export interface NhtsaVinResponse {
  decoded: NhtsaVinDecodeResult;
  recallsStatus?: import("./types").SafetyDataStatus;
  recallScope?: "make_model_year";
  recallsCount: number;
  recalls: NhtsaRecallItem[];
  source: "NHTSA";
}

export interface NhtsaRecallsResponse {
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

export interface NhtsaComplaintsResponse {
  make: string;
  model: string;
  year: number;
  count: number;
  topComponents: NhtsaComplaintComponentSummary[];
  source: "nhtsa_complaints";
}

export async function decodeVinViaNhtsa(vin: string): Promise<NhtsaVinResponse> {
  const cleanVin = vin.trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
  const res = await authenticatedFetch(`/api/nhtsa/decode/${encodeURIComponent(cleanVin)}`);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(typeof data.error === "string" ? data.error : "Не удалось расшифровать VIN через NHTSA");
  }
  return data as NhtsaVinResponse;
}

export async function fetchNhtsaRecalls(params: {
  make: string;
  model: string;
  year: number;
}): Promise<NhtsaRecallsResponse> {
  const search = new URLSearchParams({
    make: params.make.trim(),
    model: params.model.trim(),
    year: String(params.year),
  });
  const res = await authenticatedFetch(`/api/nhtsa/recalls?${search.toString()}`);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(typeof data.error === "string" ? data.error : "Не удалось загрузить отзывные кампании NHTSA");
  }
  return data as NhtsaRecallsResponse;
}

export async function fetchNhtsaComplaints(params: {
  make: string;
  model: string;
  year: number;
}): Promise<NhtsaComplaintsResponse> {
  const search = new URLSearchParams({
    make: params.make.trim(),
    model: params.model.trim(),
    year: String(params.year),
  });
  const res = await authenticatedFetch(`/api/nhtsa/complaints?${search.toString()}`);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(typeof data.error === "string" ? data.error : "Не удалось загрузить жалобы владельцев NHTSA");
  }
  return data as NhtsaComplaintsResponse;
}

// Backup and reset APIs. The server scopes these operations to the authenticated account.
export async function resetDatabase(): Promise<FullGarageData> {
  const res = await authenticatedFetch("/api/backup/reset", {
    method: "POST",
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || "Не удалось сбросить данные текущего аккаунта.");
  }
  const data = await res.json();
  return data.data;
}

export async function importDatabaseBackup(backupData: FullGarageData): Promise<void> {
  const res = await authenticatedFetch("/api/backup/import", {
    method: "POST",
    body: JSON.stringify(backupData),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || "Не удалось импортировать данные текущего аккаунта.");
  }
}
