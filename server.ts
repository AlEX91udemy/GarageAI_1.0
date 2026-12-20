import { receiptReplay } from "./server/receiptReplay";
import express from "express";
import path from "path";
import fs from "fs";
import crypto from "crypto";
import { AsyncLocalStorage } from "async_hooks";
import { createServer as createViteServer } from "vite";
import { GoogleGenAI } from "@google/genai";
import { v1 as documentai } from "@google-cloud/documentai";
import dotenv from "dotenv";

import {
  INITIAL_VEHICLES,
  INITIAL_SERVICE_RECORDS,
  INITIAL_FUEL_RECORDS,
  INITIAL_OEM_SCHEDULES,
  INITIAL_GARAGE_PARTS,
  INITIAL_TO_FIX_TASKS,
  INITIAL_TUNING_STAGES,
} from "./src/mockData";
import {
  Vehicle,
  ServiceRecord,
  FuelRecord,
  OemScheduleItem,
  GaragePart,
  ToFixTask,
  TuningStage,
  ReminderRecord,
  ReminderKind,
} from "./src/types";
import {
  brands as catalogBrands,
  models as catalogModels,
  generations as catalogGenerations,
  modifications as catalogModifications,
  engines as catalogEngines,
  transmissions as catalogTransmissions,
  bodyTypes as catalogBodyTypes,
  drivetrains as catalogDrivetrains,
  fuelTypes as catalogFuelTypes,
  catalogSources,
  modificationEvidence,
  catalogStats,
  top100 as catalogTop100,
  catalogSearch,
} from "./src/catalog/database";
import { ingestedKnowledgeChunks, searchKnowledge } from "./src/catalog/knowledge";
import { acceptKnowledgeChunkImport, loadReviewedKnowledgeChunks } from "./src/catalog/ingestion";
import type { IngestedKnowledgeChunk } from "./src/catalog/types";
import { publicKnowledgeSources } from "./src/catalog/publicSources";
import { getVehicleRecommendations } from "./src/catalog/recommendations";
import { verifyModification } from "./src/catalog/verification";
import {
  prepareDocumentImage,
  prepareVisionDocumentTiles,
  recognizeDocumentImage,
} from "./server/documentOcr";
import { GarageStore, UserAlreadyExistsError, emptyGarage, type GarageData, type EmailAuthChallengeRecord } from "./server/store";
import { ConcurrentGarageUpdateError, PostgresPersistence } from "./server/postgresPersistence";
import { hasAiConfiguration, hasGeminiConfiguration, hasOcrConfiguration, hasTextAiConfiguration } from "./server/aiConfig";
import { AgentServiceClientError, runAgentService } from "./server/agentServiceClient";
import { assertProductionStorageSafe } from "./server/storageSafety";
import { validateGarageBackup } from "./server/backup";
import { generateEmailCode, hashEmailCode, normalizeEmail } from "./server/emailCodeAuth";
import { safeHttpErrorResponse } from "./server/httpErrorResponse";
import { classifyReceiptText, getReceiptContentRejection, isReceiptRefund, parseBankReceiptText, parseLocalReceiptText, parseReceiptText } from "./server/receiptClassification";
import { normalizeVehicleDocumentResult, parseVehicleDocumentText } from "./server/vehicleDocumentOcr";
import { resolveConfirmedGroundingVehicle, resolveVehicleMarketUpdate } from "./server/vehicleMarketConfirmation";
import { decodeFiscalReceiptQr } from "./server/receiptQr";
import { decodeNhtsaVin, fetchNhtsaComplaints, fetchNhtsaRecalls, fetchNhtsaSafetySnapshot, isValidVin, normalizeVin } from "./server/nhtsa";
import {
  buildManualRecommendationFallback,
  buildManualRecommendationPrompt,
  discoverVehicleManuals,
  fetchInternetArchiveManualPages,
  normalizeManualRecommendationsResponse,
} from "./server/manualRecommendations";
import {
  buildManualSpecsExtractionPrompt,
  chunkManualPages,
  emptyManualSpecs,
  ManualLibraryStore,
  normalizeExtractedManualSpecs,
} from "./server/manualLibrary";
import { auditEstimateWithEvidence } from "./server/estimateAuditAi";
import {
  applyDiagnosticSafetyFloor,
  buildDiagnosticFallbackResponse,
  extractObdCodes,
  lookupObdCodes,
} from "./server/diagnosticSupport";
import { normalizeReceiptAmount, normalizeReceiptDate, normalizeReceiptMerchant } from "./src/receiptFields";
import {
  SESSION_RENEW_THRESHOLD_MS,
  SESSION_TTL_MS,
  createSession,
  hashPassword,
  hashToken,
  newId,
  verifyCsrf,
  verifyPassword,
  type SessionRecord,
} from "./server/security";
import {
  asNonNegativeNumber,
  asStrictNonNegativeNumber,
  asTrimmedString,
  isValidDate,
  isValidYear,
  validateCredentials,
  validateDiagnosticResult,
  sanitizeDiagnosticResult,
} from "./server/validation";

// Production logs must stay focused on request and startup failures.
dotenv.config({ quiet: true });

const app = express();
const PORT = Number(process.env.PORT || 3000);

// Express 4 does not forward rejected promises from async route handlers.
// Wrap route registration once so unexpected failures reach the JSON error
// middleware instead of becoming unhandled rejections.
const asyncRoute = (handler: (...args: any[]) => unknown) =>
  (req: express.Request, res: express.Response, next: express.NextFunction) => {
    Promise.resolve()
      .then(() => handler(req, res, next))
      .catch(next);
  };

// Express route methods accept callback arrays as well as individual handlers.
// Preserve that overload while wrapping every non-error callback.
const wrapRouteHandler = (handler: unknown): unknown => {
  if (Array.isArray(handler)) return handler.map(wrapRouteHandler);
  if (typeof handler !== "function" || handler.length === 4) return handler;
  return asyncRoute(handler as (...args: any[]) => unknown);
};
for (const method of ["get", "post", "put", "patch", "delete"] as const) {
  const original = app[method].bind(app) as (...args: any[]) => unknown;
  (app as any)[method] = (pathOrPaths: unknown, ...handlers: Array<(...args: any[]) => unknown>) =>
    original(pathOrPaths, ...handlers.map(wrapRouteHandler));
}

const GEMINI_MODEL = process.env.GEMINI_MODEL || "gemini-3.8-flash";
const manualLibrary = new ManualLibraryStore();

async function usePostgresManualLibrary(): Promise<boolean> {
  return store instanceof PostgresPersistence && await store.hasVehicleManualTables();
}

async function listScopedManuals(filter: { userId: string | null; make?: string; model?: string }) {
  return (await usePostgresManualLibrary())
    ? (store as PostgresPersistence).listVehicleManuals(filter)
    : manualLibrary.listManuals(filter);
}

async function ingestScopedManual(input: Parameters<ManualLibraryStore["ingestManual"]>[0]) {
  return (await usePostgresManualLibrary())
    ? (store as PostgresPersistence).ingestVehicleManual(input)
    : manualLibrary.ingestManual(input);
}

async function deleteScopedManual(userId: string, manualId: string) {
  return (await usePostgresManualLibrary())
    ? (store as PostgresPersistence).deleteVehicleManual(userId, manualId)
    : manualLibrary.deleteManual(userId, manualId);
}

async function searchScopedManualChunks(params: Parameters<ManualLibraryStore["searchRelevantChunks"]>[0]) {
  return (await usePostgresManualLibrary())
    ? (store as PostgresPersistence).searchVehicleManualChunks(params)
    : manualLibrary.searchRelevantChunks(params);
}

async function getScopedManualChunks(params: Parameters<ManualLibraryStore["getManualChunks"]>[0]) {
  return (await usePostgresManualLibrary())
    ? (store as PostgresPersistence).getVehicleManualChunks(params)
    : manualLibrary.getManualChunks(params);
}
const PAID_VISION_MODEL = "google/gemini-2.5-flash";
function resolveVisionModel(value: string | undefined): string {
  const model = value?.trim();
  return !model || model === "openrouter/free" || model.endsWith(":free") ? PAID_VISION_MODEL : model;
}
const OPENROUTER_MODEL = resolveVisionModel(process.env.OPENROUTER_MODEL);
const OPENROUTER_RECEIPT_MODEL = resolveVisionModel(process.env.OPENROUTER_RECEIPT_MODEL || OPENROUTER_MODEL);
const OPENROUTER_DOCUMENT_MODEL = resolveVisionModel(process.env.OPENROUTER_DOCUMENT_MODEL || OPENROUTER_MODEL);
const OPENROUTER_DOCUMENT_REFINEMENT_ENABLED = process.env.OPENROUTER_DOCUMENT_REFINEMENT_ENABLED === "true";
const OPENROUTER_URL = "https://openrouter.ai/api/v1/chat/completions";
let documentAiClient: documentai.DocumentProcessorServiceClient | null = null;
function getDocumentAiClient() {
  if (!documentAiClient) {
    const location = process.env.DOCUMENT_AI_LOCATION || "us";
    documentAiClient = new documentai.DocumentProcessorServiceClient({ apiEndpoint: `${location}-documentai.googleapis.com` });
  }
  return documentAiClient;
}
function documentProcessorName(id: string) {
  return `projects/${process.env.GOOGLE_CLOUD_PROJECT}/locations/${process.env.DOCUMENT_AI_LOCATION || "us"}/processors/${id}`;
}
function documentEntityValue(entities: Array<{ type?: string; mentionText?: string; normalizedValue?: { text?: string; moneyValue?: { currencyCode?: string; units?: string; nanos?: number } } }>, types: string[]) {
  const entity = entities.find(item => types.some(type => (item.type || "").toLowerCase().includes(type)));
  return entity?.normalizedValue?.text || entity?.mentionText || null;
}
async function processWithDocumentAi(content: Buffer, mimeType: string, processorId: string) {
  const [result] = await getDocumentAiClient().processDocument({
    name: documentProcessorName(processorId),
    rawDocument: { content, mimeType },
  });
  return result.document;
}

// Trust only the configured reverse-proxy hop count. This keeps client IP
// based rate limits from being bypassed by spoofed X-Forwarded-For headers.
const trustedProxyHops = Number.parseInt(process.env.TRUSTED_PROXY_HOPS || "0", 10);
app.set("trust proxy", Number.isInteger(trustedProxyHops) && trustedProxyHops >= 0 ? trustedProxyHops : 0);

// Backups contain private garage data; apply this before parsing/auth so errors are not cacheable either.
app.use("/api/backup", (_req, res, next) => {
  res.setHeader("Cache-Control", "no-store");
  next();
});

// Middleware for parsing JSON with a 10mb limit for receipt photos
app.use(express.json({ limit: "10mb" }));

const ALLOWED_ORIGIN_HOSTS = new Set(
  (process.env.ALLOWED_ORIGINS || "https://garageai.site,https://garageai-1-0.sambur91.workers.dev,http://localhost:3000,http://localhost:8080")
    .split(",")
    .map((item) => {
      try {
        return new URL(item.trim()).host;
      } catch {
        return item.trim();
      }
    })
    .filter(Boolean)
);

// Защита от клиентских подделок Origin на state-changing запросах с поддержкой reverse-proxy.
app.use((req, res, next) => {
  if (req.method === "GET" || req.method === "HEAD" || req.method === "OPTIONS") return next();
  const origin = req.headers.origin;
  if (typeof origin === "string") {
    let originHost: string;
    try {
      originHost = new URL(origin).host;
    } catch {
      return res.status(403).json({ error: "Некорректный Origin" });
    }
    const hostMatches =
      originHost === req.headers.host ||
      ALLOWED_ORIGIN_HOSTS.has(originHost);
    if (!hostMatches) {
      return res.status(403).json({ error: "Запрос отклонён: несовпадение origin" });
    }
  }
  return next();
});

// Serve static assets from /public directory (e.g. 3D models in /models/*.glb)
const PUBLIC_DIR = path.join(process.cwd(), "public");
app.use(express.static(PUBLIC_DIR));
app.use("/models", express.static(path.join(PUBLIC_DIR, "models")));

// ---------------------------------------------------------------------------
// Database Storage Engine (JSON file persistence with atomic write)
// ---------------------------------------------------------------------------

interface GarageDatabase {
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

const DATA_DIR = path.join(process.cwd(), "data");
const SESSIONS_FILE = process.env.GARAGE_SESSIONS_FILE
  ? path.resolve(process.env.GARAGE_SESSIONS_FILE)
  : path.join(DATA_DIR, "sessions.json");
const DB_FILE = process.env.GARAGE_DB_FILE
  ? path.resolve(process.env.GARAGE_DB_FILE)
  : path.join(DATA_DIR, "garage_store.json");
const VALID_BODY_TYPES = new Set<NonNullable<Vehicle["bodyType"]>>([
  "suv", "sedan", "hatchback", "coupe", "wagon", "convertible", "minivan", "pickup", "van", "minibus", "liftback", "crossover-coupe",
]);

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function uniqueId(preferred: unknown, prefix: string, existing: { id: string }[]): string {
  const candidate = typeof preferred === "string" && preferred.trim() ? preferred.trim() : newId(prefix);
  return existing.some((item) => item.id === candidate) ? newId(prefix) : candidate;
}

function hasVehicle(vehicleId: unknown): vehicleId is string {
  return typeof vehicleId === "string" && dbMemory.vehicles.some((vehicle) => vehicle.id === vehicleId);
}

function getInitialDatabase(): GarageDatabase {
  return {
    vehicles: clone(INITIAL_VEHICLES),
    reminders: [],
    serviceRecords: clone(INITIAL_SERVICE_RECORDS),
    fuelRecords: clone(INITIAL_FUEL_RECORDS),
    oemSchedules: clone(INITIAL_OEM_SCHEDULES),
    garageParts: clone(INITIAL_GARAGE_PARTS),
    toFixTasks: clone(INITIAL_TO_FIX_TASKS),
    tuningStages: clone(INITIAL_TUNING_STAGES),
    lastUpdated: new Date().toISOString(),
  };
}

function isSafeAssetUrl(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 5_000_000) return false;
  return (
    trimmed.startsWith("https://") ||
    trimmed.startsWith("http://") ||
    trimmed.startsWith("/") ||
    /^data:image\/(jpeg|jpg|png|webp|gif);base64,/i.test(trimmed)
  );
}

// Refuse accidental production deployment while the backend still uses local JSON files.
assertProductionStorageSafe(process.env);

// PostgreSQL is selected only when explicitly configured; local development keeps JSON storage.
const store = process.env.DATABASE_URL?.trim()
  ? new PostgresPersistence({
      connectionString: process.env.DATABASE_URL,
      host: process.env.DATABASE_HOST?.trim() || undefined,
      port: Number.isInteger(Number(process.env.DATABASE_PORT)) ? Number(process.env.DATABASE_PORT) : undefined,
      maxConnections: Number(process.env.DATABASE_POOL_MAX) || 5,
      ssl: process.env.DATABASE_SSL === "true" ? "require" : false,
      runMigrations: process.env.NODE_ENV !== "production" || process.env.DATABASE_AUTO_MIGRATE === "true",
    })
  : new GarageStore(DB_FILE, () => getInitialDatabase());

// Текущий пользователь определяется в requireAuth и кладётся в контекст запроса.
// Обращения во всех маршрутах идут через dbMemory, который проксирует в данные
// текущего пользователя, поэтому доступ к чужому гаражу невозможен по построению.
// AsyncLocalStorage исключает смешивание данных между параллельными запросами.
interface RequestContext {
  userId: string;
  garage: GarageData;
  session: SessionRecord;
  revision?: number;
  response: express.Response;
}

const requestContext = new AsyncLocalStorage<RequestContext>();

// Serialize same-user writes so concurrent requests cannot overwrite a newer garage snapshot.
const pendingUserWrites = new Map<string, Promise<void>>();

function currentContext(): RequestContext {
  const context = requestContext.getStore();
  if (!context) throw new Error("Нет активной сессии для доступа к данным гаража");
  return context;
}

const dbMemory = new Proxy({} as GarageDatabase, {
  get(_target, property: string) {
    return (currentContext().garage as unknown as Record<string, unknown>)[property];
  },
  set(_target, property: string, value: unknown) {
    (currentContext().garage as unknown as Record<string, unknown>)[property] = value;
    return true;
  },
  ownKeys() {
    return ["vehicles", "reminders", "serviceRecords", "fuelRecords", "oemSchedules", "garageParts", "toFixTasks", "tuningStages", "lastUpdated"];
  },
  getOwnPropertyDescriptor() {
    return { enumerable: true, configurable: true };
  },
});

async function saveDatabase(): Promise<boolean> {
  const context = requestContext.getStore();
  if (!context) return true;
  try {
    if (store instanceof PostgresPersistence) {
      const revision = context.revision ?? 0;
      const result = await store.commitGarageVersioned(context.userId, context.garage, revision);
      context.garage = result.garage;
      context.revision = result.revision;
      return true;
    }
    await store.schedulePersist(context.userId, context.garage);
    return true;
  } catch (error) {
    if (error instanceof ConcurrentGarageUpdateError) {
      if (!context.response.headersSent) context.response.status(409).json({ error: "Данные гаража изменились в другом запросе. Обновите данные и повторите попытку." });
      return false;
    }
    console.error("Garage persistence failed:", error instanceof Error ? error.message : "unknown error");
    if (!context.response.headersSent) context.response.status(503).json({ error: "Не удалось сохранить данные гаража. Повторите попытку позже." });
    return false;
  }
}

// ---------------------------------------------------------------------------
// Google GenAI Lazy Initialization
// ---------------------------------------------------------------------------

let aiClient: GoogleGenAI | null = null;
function getAi(): GoogleGenAI {
  if (!aiClient) {
    const key = process.env.GEMINI_API_KEY || "";
    const useVertex = process.env.GOOGLE_GENAI_USE_VERTEXAI === "true";
    const location = process.env.GOOGLE_CLOUD_LOCATION || "eu";
    aiClient = useVertex
      ? new GoogleGenAI({
          vertexai: true,
          project: process.env.GOOGLE_CLOUD_PROJECT,
          location,
          ...(location === "eu" ? { httpOptions: { baseUrl: "https://aiplatform.eu.rep.googleapis.com" } } : {}),
        })
      : new GoogleGenAI({
          apiKey: key,
          httpOptions: {
            headers: {
              "User-Agent": "garagehub-applet",
            },
          },
        });
  }
  return aiClient;
}

type OpenRouterPurpose = "receipt" | "document";

function getOpenRouterConfig(purpose: OpenRouterPurpose = "receipt") {
  const key = purpose === "document"
    ? process.env.OPENROUTER_DOCUMENT_API_KEY || process.env.OPENROUTER_API_KEY
    : process.env.OPENROUTER_RECEIPT_API_KEY || process.env.OPENROUTER_API_KEY;
  const model = purpose === "document" ? OPENROUTER_DOCUMENT_MODEL : OPENROUTER_RECEIPT_MODEL;
  return { key, model };
}

async function requestOpenRouter(body: Record<string, unknown>, title: string, key: string) {
  // OCR must fail over to local Tesseract quickly during provider outages.
  const maxAttempts = 1;
  let currentBody: Record<string, unknown> = { ...body };
  let lastError: Error | null = null;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const response = await fetch(OPENROUTER_URL, {
        signal: AbortSignal.timeout(15_000),
        method: "POST",
        headers: {
          Authorization: "Bearer " + key,
          "Content-Type": "application/json",
          "HTTP-Referer": process.env.APP_URL || "https://garageai.site",
          "X-Title": title,
        },
        body: JSON.stringify(currentBody),
      });

      let payload = await response.json().catch(() => ({}));

      // Если модель не поддерживает response_format: json_object — повторяем без него
      if (!response.ok && response.status === 400 && currentBody.response_format) {
        const { response_format: _ignored, ...fallbackBody } = currentBody;
        currentBody = fallbackBody;
        const retryResponse = await fetch(OPENROUTER_URL, {
          signal: AbortSignal.timeout(15_000),
          method: "POST",
          headers: {
            Authorization: "Bearer " + key,
            "Content-Type": "application/json",
            "HTTP-Referer": process.env.APP_URL || "https://garageai.site",
            "X-Title": title,
          },
          body: JSON.stringify(currentBody),
        });
        payload = await retryResponse.json().catch(() => ({}));
        if (retryResponse.ok) return payload;
      }

      if (response.ok) {
        return payload;
      }

      const status = response.status;
      const errMsg = payload?.error?.message || `OpenRouter request failed (${status})`;
      lastError = new Error(errMsg);

      // Повторяем при 408, 429 и 5xx ошибках провайдера
      if ((status === 408 || status === 429 || status >= 500) && attempt < maxAttempts) {
        await new Promise((r) => setTimeout(r, attempt * 1500));
        continue;
      }
      throw lastError;
    } catch (error) {
      lastError = error instanceof Error ? error : new Error(String(error));
      const isNetworkOrTimeout =
        lastError.message.includes("fetch failed") ||
        lastError.message.includes("timeout") ||
        lastError.message.includes("aborted") ||
        lastError.message.includes("ECONNRESET") ||
        lastError.message.includes("socket");
      if (isNetworkOrTimeout && attempt < maxAttempts) {
        await new Promise((r) => setTimeout(r, attempt * 1500));
        continue;
      }
      throw lastError;
    }
  }
  throw lastError || new Error("OpenRouter request failed after retries");
}

async function requestOpenRouterVision(
  imageBase64: string,
  mimeType: string,
  prompt: string,
  purpose: OpenRouterPurpose = "receipt"
): Promise<string> {
  const { key, model } = getOpenRouterConfig(purpose);
  if (!key) throw new Error("OpenRouter API key is not configured");

  let imageContents: Array<Record<string, unknown>>;
  if (purpose === "document") {
    const rawBase64 = imageBase64.replace(/^data:[^;]+;base64,/, "");
    const inputBuffer = Buffer.from(rawBase64, "base64");
    const tiles = await prepareVisionDocumentTiles(inputBuffer);
    imageContents = tiles.map((tile) => ({
      type: "image_url",
      image_url: { url: `data:${tile.mimeType};base64,${tile.base64}` },
    }));
  } else {
    const imageUrl = imageBase64.startsWith("data:") ? imageBase64 : "data:" + mimeType + ";base64," + imageBase64;
    imageContents = [{ type: "image_url", image_url: { url: imageUrl } }];
  }

  const payload = await requestOpenRouter(
    {
      model,
      messages: [{ role: "user", content: [{ type: "text", text: prompt }, ...imageContents] }],
      temperature: 0,
      max_tokens: 8192,
      response_format: { type: "json_object" },
    },
    "Garage AI",
    key
  );
  const content = payload?.choices?.[0]?.message?.content;
  if (Array.isArray(content)) return content.map((part: any) => part?.text || "").join("");
  if (typeof content !== "string") throw new Error("OpenRouter returned an empty response");
  return content;
}

async function requestOpenRouterDocumentText(imageBase64: string, mimeType: string): Promise<string> {
  const { key, model } = getOpenRouterConfig("document");
  if (!key) throw new Error("Document OpenRouter API key is not configured");

  const rawBase64 = imageBase64.replace(/^data:[^;]+;base64,/, "");
  const inputBuffer = Buffer.from(rawBase64, "base64");
  const tiles = await prepareVisionDocumentTiles(inputBuffer);

  const imageParts = tiles.map((tile) => ({
    type: "image_url",
    image_url: { url: `data:${tile.mimeType};base64,${tile.base64}` },
  }));

  const promptText =
    tiles.length > 1
      ? "You are a high-precision document OCR engine. You are given the full document page followed by zoomed-in top and bottom crops of the same page to read small or faint print. Transcribe EVERY visible word, printed form field label (even if the field is blank), table column header, cell value, checkbox label, header, footer, margin number, stamp, and handwritten annotation in natural top-to-bottom reading order. Preserve exact spelling, casing, numbers, and punctuation. Do not repeat lines from the overlapping region, and do not summarize, translate, or omit anything. Return only the raw plain text transcription."
      : "You are a high-precision document OCR engine. Transcribe EVERY visible word, printed form field label, table header, cell value, header, footer, margin code, stamp, and handwritten annotation in natural reading order. Preserve exact spelling, numbers, punctuation and line breaks. Do not summarize, translate, or omit anything. Return only the plain text transcription.";

  const payload = await requestOpenRouter(
    {
      model,
      messages: [{ role: "user", content: [{ type: "text", text: promptText }, ...imageParts] }],
      temperature: 0,
      max_tokens: 8192,
    },
    "Garage AI OCR",
    key
  );
  const content = payload?.choices?.[0]?.message?.content;
  if (Array.isArray(content)) return content.map((part: any) => part?.text || "").join("");
  if (typeof content !== "string") throw new Error("Document OCR returned an empty response");
  return content.trim();
}

async function requestOpenRouterReceiptFields(ocrText: string): Promise<Record<string, any>> {
  const { key, model } = getOpenRouterConfig("receipt");
  if (!key) throw new Error("Receipt OpenRouter API key is not configured");
  const safeOcrText = ocrText.slice(0, 12000);
  const payload = await requestOpenRouter(
    {
      model,
      messages: [
        {
          role: "user",
          content: `Извлеки поля только если OCR-текст содержит чек или подтверждение покупки; иначе верни {"notReceipt": true}. Не классифицируй продукты и бытовые покупки как автозапчасти. Автокатегорию ставь только при явных признаках, иначе укажи other. Не угадывай отсутствующие значения. Для даты используй YYYY-MM-DD; сумма должна быть итогом к оплате. Верни JSON: {"notReceipt": boolean, "merchantName": string|null, "date": string|null, "totalAmount": number|null, "currency": string|null, "category": "repair"|"fuel"|"parts"|"wash"|"tires"|"tuning"|"other", "description": string, "notes": string|null}. OCR-текст:\n${safeOcrText}`,
        },
      ],
      temperature: 0,
      max_tokens: 2048,
      response_format: { type: "json_object" },
    },
    "Garage AI Receipt Parser",
    key
  );
  const content = payload?.choices?.[0]?.message?.content;
  const text = Array.isArray(content) ? content.map((part: any) => part?.text || "").join("") : content;
  if (typeof text !== "string") throw new Error("Receipt parser returned an empty response");
  return parseJsonSafely(text, {});
}

async function requestOpenRouterDocumentRefinement(ocrText: string): Promise<string> {
  const { key, model } = getOpenRouterConfig("document");
  if (!key) throw new Error("Document OpenRouter API key is not configured");
  const payload = await requestOpenRouter(
    {
      model,
      messages: [
        {
          role: "user",
          content: `Исправь только очевидные OCR-ошибки в распознанном тексте документа. Не добавляй догадки, не меняй имена, даты, номера и суммы без явного основания. Сохрани порядок и строки. Верни только исправленный текст.\n\n${ocrText.slice(0, 15000)}`,
        },
      ],
      temperature: 0,
      max_tokens: 8192,
    },
    "Garage AI Document OCR",
    key
  );
  const content = payload?.choices?.[0]?.message?.content;
  const text = Array.isArray(content) ? content.map((part: any) => part?.text || "").join("") : content;
  if (typeof text !== "string" || !text.trim()) throw new Error("Document refiner returned an empty response");
  return text.trim();
}

function mergeOcrText(...texts: string[]) {
  const valid = texts.map((t) => (typeof t === "string" ? t.trim() : "")).filter(Boolean);
  if (valid.length === 0) return "";
  if (valid.length === 1) return valid[0];

  const primaryLines = valid[0].split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const normalizeLine = (line: string) => line.toLowerCase().replace(/[^0-9a-zа-яё]+/gi, "");
  const seenNormalized = new Set(primaryLines.map(normalizeLine).filter(Boolean));
  const seenWords = new Set(
    valid[0]
      .toLowerCase()
      .split(/[^0-9a-zа-яё]+/i)
      .filter((w) => w.length >= 2)
  );

  const extraLines: string[] = [];
  for (const secondary of valid.slice(1)) {
    for (const rawLine of secondary.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line) continue;
      const norm = normalizeLine(line);
      if (!norm || seenNormalized.has(norm)) continue;

      const words = line
        .toLowerCase()
        .split(/[^0-9a-zа-яё]+/i)
        .filter((w) => w.length >= 2);
      const newWordsCount = words.filter((w) => !seenWords.has(w)).length;
      if (newWordsCount > 0) {
        seenNormalized.add(norm);
        words.forEach((w) => seenWords.add(w));
        extraLines.push(line);
      }
    }
  }

  return extraLines.length > 0 ? [...primaryLines, ...extraLines].join("\n") : primaryLines.join("\n");
}

function parseJsonSafely<T = any>(text: string | undefined | null, fallback: T): T {
  if (!text) return fallback;
  const cleaned = text
    .trim()
    .replace(/^\`\`\`(?:json)?\s*/i, "")
    .replace(/\s*\`\`\`$/i, "")
    .trim();

  const tryParse = (candidate: string): T | undefined => {
    try {
      return JSON.parse(candidate) as T;
    } catch {
      try {
        // Чиним висящие запятые и неэкранированные переносы строк внутри JSON
        const sanitized = candidate
          .replace(/,\s*([}\]])/g, "$1")
          .replace(/[\u0000-\u0019]+/g, " ");
        return JSON.parse(sanitized) as T;
      } catch {
        return undefined;
      }
    }
  };

  const direct = tryParse(cleaned);
  if (direct !== undefined) return direct;

  const match = cleaned.match(/\{[\s\S]*\}|\[[\s\S]*\]/);
  if (match) {
    const extracted = tryParse(match[0]);
    if (extracted !== undefined) return extracted;
  }

  // Если длинный JSON обрезался по лимиту токенов — пытаемся закрыть открытую строку и объект
  if (cleaned.startsWith("{") && !cleaned.endsWith("}")) {
    for (const suffix of ['"}', 'null}', '"]}']) {
      const repaired = tryParse(cleaned + suffix);
      if (repaired !== undefined) return repaired;
    }
  }

  return fallback;
}

const PART_LOOKUP_PLACEHOLDER_RE = /^(?:n\/?a|нет|не указано|не указан|unknown|н\/д|[-—])$/i;

function normalizePartLookupText(value: unknown, maxLength: number): string {
  if (typeof value !== "string") return "";
  const normalized = value.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();
  if (!normalized || PART_LOOKUP_PLACEHOLDER_RE.test(normalized)) return "";
  return normalized.slice(0, maxLength);
}

function normalizePartLookupPrice(value: unknown): string {
  const price = typeof value === "number" && Number.isFinite(value) ? String(value) : normalizePartLookupText(value, 80);
  if (!price || !/\d/.test(price)) return "";
  const numericValues = price.match(/\d+(?:[.,]\d+)?/g)?.map((token) => Number(token.replace(",", "."))) || [];
  if (!numericValues.length || numericValues.some((amount) => !Number.isFinite(amount) || amount <= 0 || amount > 100_000_000)) return "";
  return price;
}

function normalizePartLookupResponse(value: unknown): {
  standardName: string;
  oemArticle: string;
  recommendedBrands: Array<{ tier: string; brand: string; partNumber: string; approxPriceRub: string; rating: string }>;
  replacementTip: string;
  intervalsAdvice: string;
} | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const source = value as Record<string, unknown>;
  const standardName = normalizePartLookupText(source.standardName, 160);
  if (!standardName) return null;

  const recommendedBrands = (Array.isArray(source.recommendedBrands) ? source.recommendedBrands : [])
    .slice(0, 100)
    .map((item) => {
      if (!item || typeof item !== "object" || Array.isArray(item)) return null;
      const candidate = item as Record<string, unknown>;
      const brand = normalizePartLookupText(candidate.brand, 80);
      const partNumber = normalizePartLookupText(candidate.partNumber, 80);
      const approxPriceRub = normalizePartLookupPrice(candidate.approxPriceRub);
      if (!brand || !partNumber || !approxPriceRub) return null;
      return {
        tier: normalizePartLookupText(candidate.tier, 80) || "Рекомендованный вариант",
        brand,
        partNumber,
        approxPriceRub,
        rating: normalizePartLookupText(candidate.rating, 120) || "Без оценки",
      };
    })
    .filter((item): item is NonNullable<typeof item> => item !== null);

  return {
    standardName,
    oemArticle: normalizePartLookupText(source.oemArticle, 80),
    recommendedBrands,
    replacementTip: normalizePartLookupText(source.replacementTip, 500),
    intervalsAdvice: normalizePartLookupText(source.intervalsAdvice, 300),
  };
}

function mapManualChunksToKnowledgeSources(
  chunks: Array<{ manualTitle: string; sectionTitle?: string | null; pageNumber: number }>,
  applicability: string,
) {
  return chunks.map((chunk) => ({
    evidenceType: "general_guidance" as const,
    title: chunk.sectionTitle || chunk.manualTitle,
    documentName: chunk.manualTitle,
    locator: `Стр. ${chunk.pageNumber}`,
    sourceUrl: undefined as string | undefined,
    applicability: `${applicability}; загруженный документ, полная применимость к комплектации не подтверждена.`,
  }));
}

function normalizeOemScheduleResponse(value: unknown): {
  recommendationSummary?: string;
  oilSpec?: string;
  oilVolumeLiters?: number;
  items: Array<{ title: string; category: string; intervalKm: number; intervalMonths: number; description: string; oemPartHint: string }>;
  criticalWeakPoints: string[];
} | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const source = value as Record<string, unknown>;
  const items = (Array.isArray(source.items) ? source.items : [])
    .slice(0, 100)
    .map((item) => {
      if (!item || typeof item !== "object" || Array.isArray(item)) return null;
      const candidate = item as Record<string, unknown>;
      const title = normalizePartLookupText(candidate.title, 160);
      const intervalKm = Number(candidate.intervalKm);
      const intervalMonths = Number(candidate.intervalMonths);
      if (!title || !Number.isFinite(intervalKm) || intervalKm <= 0 || intervalKm > 1_000_000 || !Number.isFinite(intervalMonths) || intervalMonths <= 0 || intervalMonths > 240) return null;
      return {
        title,
        category: normalizePartLookupText(candidate.category, 100) || "ТО и замена жидкостей",
        intervalKm: Math.round(intervalKm),
        intervalMonths: Math.round(intervalMonths),
        description: normalizePartLookupText(candidate.description, 500),
        oemPartHint: normalizePartLookupText(candidate.oemPartHint, 200),
      };
    })
    .filter((item): item is NonNullable<typeof item> => item !== null && item.intervalKm > 0 && item.intervalMonths > 0);
  if (!items.length) return null;

  const criticalWeakPoints = (Array.isArray(source.criticalWeakPoints) ? source.criticalWeakPoints : [])
    .slice(0, 10)
    .map((item) => normalizePartLookupText(item, 300))
    .filter(Boolean);
  const recommendationSummary = normalizePartLookupText(source.recommendationSummary, 400) || undefined;
  const oilSpec = normalizePartLookupText(source.oilSpec, 160) || undefined;
  const rawVolume = Number(source.oilVolumeLiters);
  const oilVolumeLiters = Number.isFinite(rawVolume) && rawVolume >= 0.5 && rawVolume <= 30
    ? Math.round(rawVolume * 10) / 10
    : undefined;
  return {
    ...(recommendationSummary ? { recommendationSummary } : {}),
    ...(oilSpec ? { oilSpec } : {}),
    ...(oilVolumeLiters !== undefined ? { oilVolumeLiters } : {}),
    items,
    criticalWeakPoints,
  };
}

// ---------------------------------------------------------------------------
// REST API Routes
// ---------------------------------------------------------------------------

// Каталог и поиск по нему — общие справочные данные, они не содержат
// пользовательских данных и остаются доступными без входа.
const PUBLIC_ROUTES = new Set(["/health", "/vehicles/brands", "/catalog/meta", "/auth/session"]);

// Всё остальное требует действующей сессии владельца гаража.
app.use("/api", (req, res, next) => {
  const fullPath = req.path.replace(/^\//, "");
  const isPublic =
    PUBLIC_ROUTES.has(req.path) ||
    req.path.startsWith("/vehicles/brands/") ||
    req.path.startsWith("/vehicles/models/") ||
    req.path.startsWith("/vehicles/generations/") ||
    req.path === "/vehicles/search" ||
    req.path === "/vehicles/top100" ||
    req.path.startsWith("/catalog/modifications/") ||
    req.path === "/knowledge/search" ||
    req.path === "/knowledge/sources" ||
    req.path === "/knowledge/recommendations" ||
    req.path.startsWith("/nhtsa/decode/") ||
    req.path === "/nhtsa/recalls" ||
    req.path === "/nhtsa/complaints" ||
    req.path === "/ai/scan-receipt" ||
    req.path === "/ai/scan-vehicle-document" ||
    req.path === "/ai/scan-document" ||
    req.path === "/auth/register" ||
    req.path === "/auth/login" ||
    req.path === "/auth/logout" ||
    req.path === "/auth/email/request" ||
    req.path === "/auth/email/request-code" ||
    req.path === "/auth/email/verify" ||
    req.path === "/auth/email/verify-code" ||
    req.path === "/auth/password/reset/request" ||
    req.path === "/auth/password/reset/confirm" ||
    req.path.startsWith("/auth/session");
  if (isPublic) return next();
  if (req.path === "/health" || !fullPath) return next();
  return requireAuth(req, res, next);
});

// 1. Health and Meta Check
app.get("/api/health", async (_req, res) => {
  if (store instanceof PostgresPersistence) {
    try {
      await store.healthCheck();
    } catch {
      return res.status(503).json({ status: "degraded", timestamp: new Date().toISOString() });
    }
  }
  res.json({
    status: "ok",
    timestamp: new Date().toISOString(),
  });
});

// 2. Complete State Sync
app.get("/api/data", (_req, res) => {
  res.json({
    vehicles: dbMemory.vehicles,
    reminders: dbMemory.reminders,
    serviceRecords: dbMemory.serviceRecords,
    fuelRecords: dbMemory.fuelRecords,
    oemSchedules: dbMemory.oemSchedules,
    garageParts: dbMemory.garageParts,
    toFixTasks: dbMemory.toFixTasks,
    tuningStages: dbMemory.tuningStages,
    lastUpdated: dbMemory.lastUpdated,
  });
});

// ---------------------------------------------------------------------------
// Vehicles API
// ---------------------------------------------------------------------------

app.get("/api/vehicles", (_req, res) => {
  res.json(dbMemory.vehicles);
});

// ---------------------------------------------------------------------------
// Reminders API (ОСАГО / КАСКО / налог)
// ---------------------------------------------------------------------------

const VALID_REMINDER_KINDS = new Set<ReminderKind>(["osago", "kasko", "tax"]);

function normalizeReminder(body: Partial<ReminderRecord>): { value?: ReminderRecord; error?: string } {
  const kind = body.kind;
  if (kind === undefined || !VALID_REMINDER_KINDS.has(kind)) return { error: "Некорректный тип напоминания" };
  if (typeof body.vehicleId !== "string" || !body.vehicleId.trim()) return { error: "vehicleId обязателен" };
  if (typeof body.startDate !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(body.startDate) || Number.isNaN(Date.parse(body.startDate))) {
    return { error: "startDate должен быть датой в формате YYYY-MM-DD" };
  }
  if (!dbMemory.vehicles.some((vehicle) => vehicle.id === body.vehicleId)) {
    return { error: "Автомобиль не найден" };
  }
  if (body.durationMonths !== undefined && (!Number.isInteger(Number(body.durationMonths)) || Number(body.durationMonths) < 1 || Number(body.durationMonths) > 60)) {
    return { error: "durationMonths должен быть целым числом от 1 до 60" };
  }
  if (body.price !== undefined && (!Number.isFinite(Number(body.price)) || Number(body.price) < 0)) {
    return { error: "price должен быть неотрицательным числом" };
  }
  return {
    value: {
      id: body.id || `reminder-${Date.now()}`,
      vehicleId: body.vehicleId,
      kind,
      startDate: body.startDate,
      durationMonths: body.durationMonths === undefined ? undefined : Number(body.durationMonths),
      price: body.price === undefined ? undefined : Number(body.price),
      notes: typeof body.notes === "string" ? body.notes.trim().slice(0, 500) : undefined,
    },
  };
}

app.get("/api/reminders", (_req, res) => {
  res.json(dbMemory.reminders);
});

app.post("/api/reminders", async (req, res) => {
  const { value, error } = normalizeReminder(req.body || {});
  if (error) return res.status(400).json({ error });
  if (!value) return res.status(400).json({ error: "Некорректное напоминание" });
  const reminder = { ...value, id: uniqueId(value.id, "reminder", dbMemory.reminders) };
  dbMemory.reminders.push(reminder);
  if (!(await saveDatabase())) return;
  res.status(201).json(reminder);
});

app.put("/api/reminders/:id", async (req, res) => {
  const index = dbMemory.reminders.findIndex((item) => item.id === req.params.id);
  if (index === -1) return res.status(404).json({ error: "Напоминание не найдено" });
  const { value, error } = normalizeReminder({ ...req.body, id: req.params.id });
  if (error) return res.status(400).json({ error });
  dbMemory.reminders[index] = value as ReminderRecord;
  if (!(await saveDatabase())) return;
  res.json(dbMemory.reminders[index]);
});

app.delete("/api/reminders/:id", async (req, res) => {
  const len = dbMemory.reminders.length;
  dbMemory.reminders = dbMemory.reminders.filter((item) => item.id !== req.params.id);
  if (dbMemory.reminders.length === len) return res.status(404).json({ error: "Напоминание не найдено" });
  if (!(await saveDatabase())) return;
  res.json({ success: true });
});

// Normalized vehicle catalog API. These routes intentionally precede /:id.
app.get("/api/vehicles/brands", (_req, res) => res.json(catalogBrands));
app.get("/api/vehicles/brands/:brandId/models", (req, res) => {
  const brand = catalogBrands.find((item) => item.id === req.params.brandId);
  if (!brand) return res.status(404).json({ error: "Марка не найдена" });
  res.json(catalogModels.filter((item) => item.brandId === brand.id));
});
app.get("/api/vehicles/models/:modelId/generations", (req, res) => {
  const model = catalogModels.find((item) => item.id === req.params.modelId);
  if (!model) return res.status(404).json({ error: "Модель не найдена" });
  res.json(catalogGenerations.filter((item) => item.modelId === model.id));
});
app.get("/api/vehicles/generations/:generationId/modifications", (req, res) => {
  const generation = catalogGenerations.find((item) => item.id === req.params.generationId);
  if (!generation) return res.status(404).json({ error: "Поколение не найдено" });
  res.json(catalogModifications.filter((item) => item.generationId === generation.id));
});
app.get("/api/vehicles/search", (req, res) => {
  const query = typeof req.query.q === "string" ? req.query.q : "";
  res.json(catalogSearch(query));
});
app.get("/api/vehicles/top100", (_req, res) => {
  const items = catalogTop100.map((modification, index) => {
    const generation = catalogGenerations.find((item) => item.id === modification.generationId);
    const model = generation && catalogModels.find((item) => item.id === generation.modelId);
    const brand = model && catalogBrands.find((item) => item.id === model.brandId);
    return { rank: index + 1, verified: false, brand, model, generation, modification };
  });
  res.json({ items, provisional: true, note: "Требует подтверждения статистикой рынка РФ и официальными спецификациями", sourceIds: catalogSources.map((source) => source.id) });
});
app.get("/api/catalog/meta", (_req, res) => res.json({ ...catalogStats, sources: catalogSources, bodyTypes: catalogBodyTypes, drivetrains: catalogDrivetrains, fuelTypes: catalogFuelTypes, engines: catalogEngines, transmissions: catalogTransmissions }));
app.get("/api/catalog/modifications/:id", (req, res) => {
  const modification = catalogModifications.find((item) => item.id === req.params.id);
  if (!modification) return res.status(404).json({ error: "Модификация не найдена" });
  const generation = catalogGenerations.find((item) => item.id === modification.generationId);
  const model = generation && catalogModels.find((item) => item.id === generation.modelId);
  const brand = model && catalogBrands.find((item) => item.id === model.brandId);
  res.json({ modification, generation, model, brand, engine: catalogEngines.find((item) => item.id === modification.engineId) || null, transmission: catalogTransmissions.find((item) => item.id === modification.transmissionId) || null, source: catalogSources.find((item) => item.id === modification.sourceId) || null, evidence: modificationEvidence.filter((item) => item.modificationId === modification.id), verification: verifyModification(modification, modificationEvidence, catalogSources) });
});
app.get("/api/knowledge/search", (req, res) => {
  if (req.query.q !== undefined && typeof req.query.q !== "string") return res.status(400).json({ error: "Параметр q должен быть строкой" });
  const query = typeof req.query.q === "string" ? req.query.q.trim().slice(0, KNOWLEDGE_QUERY_MAX_LENGTH) : "";
  const filters = { brand: typeof req.query.brand === "string" ? req.query.brand : undefined, model: typeof req.query.model === "string" ? req.query.model : undefined, generation: typeof req.query.generation === "string" ? req.query.generation : undefined, category: typeof req.query.category === "string" ? req.query.category : undefined };
  res.json({ chunks: searchKnowledge(query, filters as any), sources: [...catalogSources, ...publicKnowledgeSources] });
});
const KNOWLEDGE_QUERY_MAX_LENGTH = 200;
const KNOWLEDGE_VEHICLE_MAX_LENGTH = 4_000;
const KNOWLEDGE_REFRESH_LIMIT = 3;
const KNOWLEDGE_REFRESH_WINDOW_MS = 15 * 60 * 1000;
const knowledgeRefreshAttempts = new Map<string, { count: number; startedAt: number }>();
const KNOWLEDGE_VEHICLE_KEYS = new Set(["make", "model", "generation", "market", "year", "engine", "transmission", "driveType", "fuelType", "currentMileage"]);
const KNOWLEDGE_QUERY_KEYS = new Set(["vehicle", "q", ...KNOWLEDGE_VEHICLE_KEYS]);

function parseKnowledgeVehicle(value: unknown): { vehicle?: Record<string, unknown>; error?: string } {
  if (typeof value !== "string") return { vehicle: {} };
  if (value.length > KNOWLEDGE_VEHICLE_MAX_LENGTH) return { error: "Профиль автомобиля слишком большой" };
  let parsed: unknown;
  try { parsed = JSON.parse(value); } catch { return { error: "Некорректный JSON профиля автомобиля" }; }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return { error: "Профиль автомобиля должен быть объектом" };
  const source = parsed as Record<string, unknown>;
  const unknownKeys = Object.keys(source).filter((key) => !KNOWLEDGE_VEHICLE_KEYS.has(key));
  if (unknownKeys.length) return { error: "Профиль содержит недопустимые поля" };
  const vehicle: Record<string, unknown> = {};
  for (const key of KNOWLEDGE_VEHICLE_KEYS) {
    const raw = source[key];
    if (raw === undefined || raw === null) continue;
    if (["year", "currentMileage"].includes(key)) {
      if (typeof raw !== "number" || !Number.isFinite(raw) || !Number.isInteger(raw)) return { error: "Числовое поле профиля некорректно" };
      if (key === "year" && (raw < 1886 || raw > 2100)) return { error: "Год автомобиля вне допустимого диапазона" };
      if (key === "currentMileage" && (raw < 0 || raw > 1_000_000)) return { error: "Пробег вне допустимого диапазона" };
      vehicle[key] = raw;
      continue;
    }
    if (typeof raw !== "string" || raw.length > 160) return { error: "Текстовое поле профиля некорректно" };
    const text = raw.trim();
    if (text) vehicle[key] = text;
  }
  return { vehicle };
}

function parseKnowledgeVehicleQuery(query: express.Request["query"]): { vehicle?: Record<string, unknown>; error?: string } {
  const vehicle: Record<string, unknown> = {};
  for (const key of KNOWLEDGE_VEHICLE_KEYS) {
    const raw = query[key];
    if (raw === undefined) continue;
    if (typeof raw !== "string") return { error: "Параметр профиля должен быть строкой" };
    if (["year", "currentMileage"].includes(key)) {
      if (!/^\d+$/.test(raw)) return { error: "Числовое поле профиля некорректно" };
      const number = Number(raw);
      if (!Number.isSafeInteger(number)) return { error: "Числовое поле профиля некорректно" };
      if (key === "year" && (number < 1886 || number > 2100)) return { error: "Год автомобиля вне допустимого диапазона" };
      if (key === "currentMileage" && number > 1_000_000) return { error: "Пробег вне допустимого диапазона" };
      vehicle[key] = number;
      continue;
    }
    if (raw.length > 160) return { error: "Текстовое поле профиля некорректно" };
    const text = raw.trim();
    if (text) vehicle[key] = text;
  }
  return { vehicle };
}

async function rateLimitKnowledgeRefresh(req: express.Request, res: express.Response): Promise<boolean> {
  const key = hashToken(req.ip || "unknown");
  if (store instanceof PostgresPersistence) {
    try {
      const result = await store.consumeRateLimit("knowledge-refresh", key, KNOWLEDGE_REFRESH_LIMIT, KNOWLEDGE_REFRESH_WINDOW_MS);
      if (!result.allowed) {
        res.setHeader("Retry-After", Math.max(1, Math.ceil(result.retryAfterMs / 1000)));
        res.status(429).json({ error: "Слишком много проверок источников. Повторите позже." });
        return true;
      }
      return false;
    } catch {
      res.status(503).json({ error: "Проверка источников временно недоступна." });
      return true;
    }
  }
  const now = Date.now();
  const current = knowledgeRefreshAttempts.get(key);
  if (current && now - current.startedAt < KNOWLEDGE_REFRESH_WINDOW_MS && current.count >= KNOWLEDGE_REFRESH_LIMIT) {
    res.setHeader("Retry-After", Math.max(1, Math.ceil((current.startedAt + KNOWLEDGE_REFRESH_WINDOW_MS - now) / 1000)));
    res.status(429).json({ error: "Слишком много проверок источников. Повторите позже." });
    return true;
  }
  const window = !current || now - current.startedAt >= KNOWLEDGE_REFRESH_WINDOW_MS ? { count: 0, startedAt: now } : current;
  window.count += 1;
  knowledgeRefreshAttempts.set(key, window);
  return false;
}

app.get("/api/knowledge/sources", (_req, res) => {
  const sourceIdsWithChunks = new Set(ingestedKnowledgeChunks.map((chunk) => chunk.metadata.sourceId));
  const inventory = publicKnowledgeSources.map((source) => ({ ...source, documentStatus: source.documentStatus || "entry_page_only", excerptCount: ingestedKnowledgeChunks.filter((chunk) => chunk.metadata.sourceId === source.id).length, availableForRecommendations: sourceIdsWithChunks.has(source.id) }));
  res.json({ sources: inventory, statuses: Array.from(publicKnowledgeSourceStatuses.values()), generatedAt: "2026-11-18", statusScope: "instance-local", note: "Ссылка на страницу производителя не равна загруженному руководству. Рекомендации по выдержкам появляются только при наличии проверенного цитируемого фрагмента с совпадающими маркой, моделью, поколением, рынком, годом, двигателем и КПП." });
});
const publicKnowledgeSourceStatuses = new Map<string, { sourceId: string; checkedAt: string; status: "reachable" | "http_error" | "network_error" | "not_checked"; httpStatus?: number; responseUrl?: string; error?: string }>();
async function refreshPublicKnowledgeSources() {
  const checkedAt = new Date().toISOString();
  await Promise.all(publicKnowledgeSources.map(async (source) => {
    try {
      const response = await fetch(source.url, { method: "HEAD", redirect: "follow", signal: AbortSignal.timeout(8_000) });
      publicKnowledgeSourceStatuses.set(source.id, { sourceId: source.id, checkedAt, status: response.ok ? "reachable" : "http_error", httpStatus: response.status, responseUrl: response.url });
    } catch (error) {
      publicKnowledgeSourceStatuses.set(source.id, { sourceId: source.id, checkedAt, status: "network_error", error: error instanceof Error ? error.message.slice(0, 240) : "network request failed" });
    }
  }));
  return { checkedAt, statuses: Array.from(publicKnowledgeSourceStatuses.values()) };
}
app.post("/api/knowledge/sources/refresh", requireAuth, async (req, res) => {
  if (await rateLimitKnowledgeRefresh(req, res)) return;
  res.json(await refreshPublicKnowledgeSources());
});
app.get("/api/knowledge/recommendations", (req, res) => {
  const unknownQueryKeys = Object.keys(req.query).filter((key) => !KNOWLEDGE_QUERY_KEYS.has(key));
  if (unknownQueryKeys.length) return res.status(400).json({ error: "Запрос содержит недопустимые поля" });
  if (req.query.vehicle !== undefined && typeof req.query.vehicle !== "string") return res.status(400).json({ error: "Профиль автомобиля должен быть JSON-строкой" });
  const parsedVehicle = req.query.vehicle && typeof req.query.vehicle === "string"
    ? parseKnowledgeVehicle(req.query.vehicle)
    : parseKnowledgeVehicleQuery(req.query);
  if (parsedVehicle.error) return res.status(400).json({ error: parsedVehicle.error });
  if (req.query.q !== undefined && typeof req.query.q !== "string") return res.status(400).json({ error: "Параметр q должен быть строкой" });
  const rawQuery = typeof req.query.q === "string" ? req.query.q.trim() : "";
  if (rawQuery.length > KNOWLEDGE_QUERY_MAX_LENGTH) return res.status(400).json({ error: "Запрос слишком длинный" });
  const query = rawQuery;
  res.json({ recommendations: getVehicleRecommendations(parsedVehicle.vehicle || {}, query), sources: publicKnowledgeSources });
});

app.post("/api/knowledge/chunks/validate", requireAuth, (req, res) => {
  const value = req.body?.chunk;
  if (!value || typeof value !== "object" || Array.isArray(value)) return res.status(400).json({ valid: false, errors: ["Фрагмент должен быть объектом"] });
  const result = (() => { try { acceptKnowledgeChunkImport(value, [...catalogSources, ...publicKnowledgeSources]); return { valid: true, errors: [] }; } catch (error) { return { valid: false, errors: [error instanceof Error ? error.message : "Фрагмент отклонён"] }; } })();
  res.status(result.valid ? 200 : 400).json(result);
});

const NHTSA_RATE_LIMIT = 20;
const NHTSA_RATE_WINDOW_MS = 15 * 60 * 1000;
const nhtsaRateAttempts = new Map<string, { count: number; startedAt: number }>();

async function rateLimitNhtsa(req: express.Request, res: express.Response): Promise<boolean> {
  const key = hashToken(req.ip || "unknown");
  if (store instanceof PostgresPersistence) {
    try {
      const result = await store.consumeRateLimit("nhtsa-lookup", key, NHTSA_RATE_LIMIT, NHTSA_RATE_WINDOW_MS);
      if (!result.allowed) {
        res.setHeader("Retry-After", Math.max(1, Math.ceil(result.retryAfterMs / 1000)));
        res.status(429).json({ error: "Слишком много запросов к базе NHTSA. Повторите позже." });
        return true;
      }
      return false;
    } catch {
      res.status(503).json({ error: "Проверка через NHTSA временно недоступна." });
      return true;
    }
  }
  const now = Date.now();
  const current = nhtsaRateAttempts.get(key);
  if (current && now - current.startedAt < NHTSA_RATE_WINDOW_MS && current.count >= NHTSA_RATE_LIMIT) {
    res.setHeader("Retry-After", Math.max(1, Math.ceil((current.startedAt + NHTSA_RATE_WINDOW_MS - now) / 1000)));
    res.status(429).json({ error: "Слишком много запросов к базе NHTSA. Повторите позже." });
    return true;
  }
  const window = !current || now - current.startedAt >= NHTSA_RATE_WINDOW_MS ? { count: 0, startedAt: now } : current;
  window.count += 1;
  nhtsaRateAttempts.set(key, window);
  return false;
}

app.get("/api/nhtsa/decode/:vin", async (req, res) => {
  const vin = normalizeVin(req.params.vin);
  if (!isValidVin(vin)) {
    return res.status(400).json({ error: "Некорректный VIN: требуется 17 символов (без букв I, O, Q)." });
  }
  if (await rateLimitNhtsa(req, res)) return;
  try {
    const decoded = await decodeNhtsaVin(vin);
    let recalls = [] as Awaited<ReturnType<typeof fetchNhtsaRecalls>>["recalls"];
    let recallsCount = 0;
    let recallsStatus: "available" | "unavailable" = "unavailable";
    if (decoded.make && decoded.model && decoded.year) {
      try {
        const recallData = await fetchNhtsaRecalls({
          make: decoded.make,
          model: decoded.model,
          year: decoded.year,
        });
        recalls = recallData.recalls;
        recallsCount = recallData.count;
        recallsStatus = "available";
      } catch {
        // Recalls lookup is supplementary; VIN decode still succeeds if recalls fail.
      }
    }
    return res.json({ decoded, recallsCount, recalls, recallsStatus, recallScope: "make_model_year", source: "NHTSA" });
  } catch {
    return res.status(502).json({ error: "Сервис NHTSA временно недоступен. Попробуйте позже." });
  }
});

async function handleNhtsaVehicleQuery<T>(
  req: express.Request,
  res: express.Response,
  fetcher: (params: { make: string; model: string; year: number }) => Promise<T>,
  unavailableMessage: string,
) {
  const make = typeof req.query.make === "string" ? req.query.make.trim() : "";
  const model = typeof req.query.model === "string" ? req.query.model.trim() : "";
  const year = typeof req.query.year === "string" ? Number(req.query.year) : Number.NaN;
  if (!make || !model || make.length > 80 || model.length > 80 || !Number.isInteger(year) || year < 1950 || year > 2035) {
    return res.status(400).json({ error: "Укажите корректные параметры make, model и year (1950–2035)." });
  }
  if (await rateLimitNhtsa(req, res)) return;
  try {
    const data = await fetcher({ make, model, year });
    return res.json(data);
  } catch {
    return res.status(502).json({ error: unavailableMessage });
  }
}

app.get("/api/nhtsa/recalls", (req, res) =>
  handleNhtsaVehicleQuery(req, res, (params) => fetchNhtsaRecalls(params), "База отзывных кампаний NHTSA временно недоступна."));

app.get("/api/nhtsa/complaints", (req, res) =>
  handleNhtsaVehicleQuery(req, res, (params) => fetchNhtsaComplaints(params), "База жалоб владельцев NHTSA временно недоступна."));

app.get("/api/vehicles/:id", (req, res) => {
  const vehicle = dbMemory.vehicles.find((v) => v.id === req.params.id);
  if (!vehicle) {
    return res.status(404).json({ error: "Автомобиль не найден" });
  }
  res.json(vehicle);
});

app.post("/api/vehicles", async (req, res) => {
  const body = req.body as Partial<Vehicle>;
  if (typeof body.make !== "string" || !body.make.trim() || typeof body.model !== "string" || !body.model.trim()) {
    return res.status(400).json({ error: "Марка и модель обязательны для заполнения" });
  }
  if (body.bodyType !== undefined && !VALID_BODY_TYPES.has(body.bodyType)) {
    return res.status(400).json({ error: "Некорректный тип кузова" });
  }
  if (body.year !== undefined && (!Number.isInteger(Number(body.year)) || Number(body.year) < 1886 || Number(body.year) > new Date().getFullYear() + 1)) {
    return res.status(400).json({ error: "Некорректный год выпуска" });
  }
  if (body.currentMileage !== undefined && (!Number.isFinite(Number(body.currentMileage)) || Number(body.currentMileage) < 0)) {
    return res.status(400).json({ error: "Некорректный пробег" });
  }

  const colorHex =
    typeof body.colorHex === "string" && /^#[0-9a-f]{6}$/i.test(body.colorHex)
      ? body.colorHex
      : "#2563eb";
  if (body.photoUrl !== undefined && body.photoUrl !== "" && !isSafeAssetUrl(body.photoUrl)) {
    return res.status(400).json({ error: "Некорректный URL фотографии автомобиля" });
  }
  if (body.model3dUrl !== undefined && body.model3dUrl !== "" && !isSafeAssetUrl(body.model3dUrl)) {
    return res.status(400).json({ error: "Некорректный URL 3D-модели" });
  }
  if (body.drivingConditions !== undefined && body.drivingConditions !== "normal" && body.drivingConditions !== "severe") {
    return res.status(400).json({ error: "Некорректные условия эксплуатации" });
  }

  const market = resolveVehicleMarketUpdate({}, req.body);
  if (market.error) return res.status(400).json({ error: market.error });
  const newVehicle: Vehicle = {
    ...market.fields,
    id: uniqueId(body.id, "car", dbMemory.vehicles),
    make: asTrimmedString(body.make, 100),
    model: asTrimmedString(body.model, 100),
    generation: asTrimmedString(body.generation, 100),
    year: Number(body.year) || new Date().getFullYear(),
    licensePlate: asTrimmedString(body.licensePlate, 32),
    vin: asTrimmedString(body.vin, 32),
    engine: asTrimmedString(body.engine, 100) || "Стандарт",
    fuelType: asTrimmedString(body.fuelType, 60) || "Бензин (АИ-95)",
    transmission: asTrimmedString(body.transmission, 60) || "Автомат",
    driveType: asTrimmedString(body.driveType, 60) || "Передний",
    ...(body.drivingConditions ? { drivingConditions: body.drivingConditions } : {}),
    currentMileage: Number(body.currentMileage) || 0,
    lastMileageUpdate: new Date().toLocaleDateString("ru-RU"),
    colorHex,
    bodyType: body.bodyType || "sedan",
    photoUrl: isSafeAssetUrl(body.photoUrl) ? body.photoUrl.trim() : undefined,
    model3dUrl: isSafeAssetUrl(body.model3dUrl) ? body.model3dUrl.trim() : undefined,
  };

  dbMemory.vehicles.push(newVehicle);
  if (!(await saveDatabase())) return;
  res.status(201).json(newVehicle);
});

app.put("/api/vehicles/:id", async (req, res) => {
  const index = dbMemory.vehicles.findIndex((v) => v.id === req.params.id);
  if (index === -1) {
    return res.status(404).json({ error: "Автомобиль не найден" });
  }

  const updates = (req.body || {}) as Partial<Vehicle>;
  if (updates.make !== undefined && (typeof updates.make !== "string" || !updates.make.trim())) {
    return res.status(400).json({ error: "Марка не может быть пустой" });
  }
  if (updates.model !== undefined && (typeof updates.model !== "string" || !updates.model.trim())) {
    return res.status(400).json({ error: "Модель не может быть пустой" });
  }
  if (updates.bodyType !== undefined && !VALID_BODY_TYPES.has(updates.bodyType)) {
    return res.status(400).json({ error: "Некорректный тип кузова" });
  }
  if (updates.year !== undefined && !isValidYear(updates.year)) {
    return res.status(400).json({ error: "Некорректный год выпуска" });
  }
  if (updates.currentMileage !== undefined && asNonNegativeNumber(updates.currentMileage) === null) {
    return res.status(400).json({ error: "Некорректный пробег" });
  }
  if (
    updates.colorHex !== undefined &&
    (typeof updates.colorHex !== "string" || !/^#[0-9a-f]{6}$/i.test(updates.colorHex))
  ) {
    return res.status(400).json({ error: "Некорректный цвет кузова" });
  }
  if (updates.photoUrl !== undefined && updates.photoUrl !== "" && !isSafeAssetUrl(updates.photoUrl)) {
    return res.status(400).json({ error: "Некорректный URL фотографии автомобиля" });
  }
  if (updates.model3dUrl !== undefined && updates.model3dUrl !== "" && !isSafeAssetUrl(updates.model3dUrl)) {
    return res.status(400).json({ error: "Некорректный URL 3D-модели" });
  }
  if (updates.drivingConditions !== undefined && updates.drivingConditions !== "normal" && updates.drivingConditions !== "severe") {
    return res.status(400).json({ error: "Некорректные условия эксплуатации" });
  }

  const current = dbMemory.vehicles[index];
  const market = resolveVehicleMarketUpdate(current, updates);
  if (market.error) return res.status(400).json({ error: market.error });
  dbMemory.vehicles[index] = {
    ...current,
    ...market.fields,
    make: updates.make !== undefined ? asTrimmedString(updates.make, 100) : current.make,
    model: updates.model !== undefined ? asTrimmedString(updates.model, 100) : current.model,
    generation: updates.generation !== undefined ? asTrimmedString(updates.generation, 100) : current.generation,
    year: updates.year !== undefined ? Number(updates.year) : current.year,
    licensePlate: updates.licensePlate !== undefined ? asTrimmedString(updates.licensePlate, 32) : current.licensePlate,
    vin: updates.vin !== undefined ? asTrimmedString(updates.vin, 32) : current.vin,
    engine: updates.engine !== undefined ? asTrimmedString(updates.engine, 100) : current.engine,
    fuelType: updates.fuelType !== undefined ? asTrimmedString(updates.fuelType, 60) : current.fuelType,
    transmission: updates.transmission !== undefined ? asTrimmedString(updates.transmission, 60) : current.transmission,
    driveType: updates.driveType !== undefined ? asTrimmedString(updates.driveType, 60) : current.driveType,
    drivingConditions: updates.drivingConditions !== undefined ? updates.drivingConditions : current.drivingConditions,
    currentMileage: updates.currentMileage !== undefined ? Number(updates.currentMileage) : current.currentMileage,
    colorHex: updates.colorHex !== undefined ? updates.colorHex : current.colorHex,
    bodyType: updates.bodyType !== undefined ? updates.bodyType : current.bodyType,
    photoUrl:
      updates.photoUrl === ""
        ? undefined
        : updates.photoUrl !== undefined
        ? updates.photoUrl.trim()
        : current.photoUrl,
    model3dUrl:
      updates.model3dUrl === ""
        ? undefined
        : updates.model3dUrl !== undefined
        ? updates.model3dUrl.trim()
        : current.model3dUrl,
    id: req.params.id,
  };

  if (!(await saveDatabase())) return;
  res.json(dbMemory.vehicles[index]);
});

app.patch("/api/vehicles/:id/mileage", async (req, res) => {
  const { mileage } = req.body;
  const numMileage = Number(mileage);
  if (isNaN(numMileage) || numMileage < 0) {
    return res.status(400).json({ error: "Некорректное значение пробега" });
  }

  const vehicle = dbMemory.vehicles.find((v) => v.id === req.params.id);
  if (!vehicle) {
    return res.status(404).json({ error: "Автомобиль не найден" });
  }

  vehicle.currentMileage = numMileage;
  vehicle.lastMileageUpdate = new Date().toLocaleDateString("ru-RU");
  if (!(await saveDatabase())) return;
  res.json(vehicle);
});

app.delete("/api/vehicles/:id", async (req, res) => {
  const id = req.params.id;
  const initialCount = dbMemory.vehicles.length;
  dbMemory.vehicles = dbMemory.vehicles.filter((v) => v.id !== id);

  if (dbMemory.vehicles.length === initialCount) {
    return res.status(404).json({ error: "Автомобиль не найден" });
  }

  // Also clean up linked records
  dbMemory.reminders = dbMemory.reminders.filter((r) => r.vehicleId !== id);
  dbMemory.serviceRecords = dbMemory.serviceRecords.filter((r) => r.vehicleId !== id);
  dbMemory.fuelRecords = dbMemory.fuelRecords.filter((r) => r.vehicleId !== id);
  dbMemory.oemSchedules = dbMemory.oemSchedules.filter((s) => s.vehicleId !== id);
  dbMemory.garageParts = dbMemory.garageParts.filter((p) => p.vehicleId !== id);
  dbMemory.toFixTasks = dbMemory.toFixTasks.filter((t) => t.vehicleId !== id);
  dbMemory.tuningStages = dbMemory.tuningStages.filter((t) => t.vehicleId !== id);

  if (!(await saveDatabase())) return;
  res.json({ success: true, message: "Автомобиль и связанные записи удалены" });
});

// ---------------------------------------------------------------------------
// Service Records API
// ---------------------------------------------------------------------------

app.get("/api/services", (req, res) => {
  const { vehicleId, category, search } = req.query;
  let list = [...dbMemory.serviceRecords];

  if (vehicleId && typeof vehicleId === "string") {
    list = list.filter((r) => r.vehicleId === vehicleId);
  }
  if (category && typeof category === "string") {
    list = list.filter((r) => r.category === category);
  }
  if (search && typeof search === "string") {
    const q = search.toLowerCase();
    list = list.filter(
      (r) =>
        r.title.toLowerCase().includes(q) ||
        r.description.toLowerCase().includes(q) ||
        r.parts.some(
          (p) =>
            p.name.toLowerCase().includes(q) ||
            p.partNumber.toLowerCase().includes(q) ||
            p.brand.toLowerCase().includes(q)
        )
    );
  }

  // Sort descending by date
  list.sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
  res.json(list);
});

app.post("/api/services", async (req, res) => {
  const body = req.body as Partial<ServiceRecord> & {
    completedTaskId?: string;
    installedPartIds?: string[];
  };

  if (typeof body.vehicleId !== "string" || !body.vehicleId.trim() || typeof body.title !== "string" || !body.title.trim() || typeof body.date !== "string" || !body.date.trim()) {
    return res.status(400).json({ error: "vehicleId, title и date обязательны" });
  }
  if (!dbMemory.vehicles.some((vehicle) => vehicle.id === body.vehicleId)) {
    return res.status(404).json({ error: "Автомобиль не найден" });
  }
  const mileage = asStrictNonNegativeNumber(body.mileage, 1_000_000_000);
  if (!isValidDate(body.date) || mileage === null) {
    return res.status(400).json({ error: "Некорректная дата или пробег" });
  }

  let parts: ServiceRecord["parts"] = [];
  if (Array.isArray(body.parts)) {
    const normalizedParts = body.parts.map((p, idx) => {
      const quantity = asStrictNonNegativeNumber(p?.quantity, 1_000_000);
      const unitPrice = asStrictNonNegativeNumber(p?.unitPrice, 1_000_000_000);
      if (quantity === null || quantity <= 0 || unitPrice === null) return null;
      return {
        id: typeof p?.id === "string" && p.id.trim() ? p.id.trim() : `part-${Date.now()}-${idx}`,
        name: asTrimmedString(p?.name, 200),
        brand: asTrimmedString(p?.brand, 100),
        partNumber: asTrimmedString(p?.partNumber, 100),
        quantity,
        unitPrice,
      };
    });
    if (normalizedParts.some((part) => part === null)) {
      return res.status(400).json({ error: "Количество и цена запчастей должны быть корректными" });
    }
    parts = normalizedParts as NonNullable<typeof normalizedParts[number]>[];
  }
  const partsCost = parts.reduce((sum, p) => sum + p.quantity * p.unitPrice, 0);
  const laborCost = body.laborCost === undefined ? 0 : asStrictNonNegativeNumber(body.laborCost, 1_000_000_000);
  const totalCost = body.totalCost === undefined ? (laborCost === null ? null : laborCost + partsCost) : asStrictNonNegativeNumber(body.totalCost, 1_000_000_000);
  if (laborCost === null || totalCost === null) {
    return res.status(400).json({ error: "Стоимость должна быть неотрицательным числом" });
  }

  const newRecord: ServiceRecord = {
    id: uniqueId(body.id, "rec", dbMemory.serviceRecords),
    vehicleId: body.vehicleId.trim(),
    date: body.date.trim(),
    mileage,
    category: body.category || "ТО и замена жидкостей",
    title: body.title.trim(),
    description: asTrimmedString(body.description, 2000),
    laborCost,
    parts,
    totalCost,
    serviceCenter: asTrimmedString(body.serviceCenter, 300),
    receiptImages: Array.isArray(body.receiptImages)
      ? body.receiptImages.filter((img): img is string => typeof img === "string")
      : [],
    notes: asTrimmedString(body.notes, 2000),
  };

  if (typeof body.id === "string" && body.id.startsWith("srv-scan-") && (body.completedTaskId || body.installedPartIds?.length)) return res.status(400).json({ error: "Чек не может завершать задачи или устанавливать выбранные детали" });
  const replay = receiptReplay("srv", body.id, dbMemory.serviceRecords, newRecord);
  if (replay.status === "match") return res.status(200).json(replay.record);
  if (replay.status === "conflict") return res.status(409).json({ error: "Этот чек уже сохранён с другими данными. Проверьте запись в гараже." });
  dbMemory.serviceRecords.unshift(newRecord);

  // Auto-update car mileage if record mileage is higher
  const car = dbMemory.vehicles.find((v) => v.id === newRecord.vehicleId);
  if (car && newRecord.mileage > car.currentMileage) {
    car.currentMileage = newRecord.mileage;
    car.lastMileageUpdate = new Date().toLocaleDateString("ru-RU");
  }

  // Mark task completed if linked
  if (body.completedTaskId) {
    const task = dbMemory.toFixTasks.find((t) => t.id === body.completedTaskId);
    if (task) task.status = "completed";
  }

  // Mark garage parts installed if part numbers or installedPartIds match.
  const installedIds = new Set(
    Array.isArray(body.installedPartIds)
      ? body.installedPartIds.filter((id): id is string => typeof id === "string")
      : []
  );
  if (parts.length > 0 || installedIds.size > 0) {
    dbMemory.garageParts.forEach((gp) => {
      if (gp.status !== "in_stock") return;
      if (gp.vehicleId !== newRecord.vehicleId && gp.vehicleId !== "all") return;
      const gpNumber = (gp.partNumber || "").trim().toLowerCase();
      const matchedPart = parts.find(
        (p) =>
          (gpNumber !== "" && p.partNumber.toLowerCase() === gpNumber) ||
          installedIds.has(gp.id) ||
          p.id === `gp-${gp.id}`
      );
      if (matchedPart || installedIds.has(gp.id)) {
        const usedQty = matchedPart ? matchedPart.quantity : 1;
        if (gp.quantity > usedQty) {
          gp.quantity -= usedQty;
        } else {
          gp.quantity = 1;
          gp.status = "installed";
        }
      }
    });
  }

  if (!(await saveDatabase())) return;
  res.status(201).json(newRecord);
});

app.put("/api/services/:id", async (req, res) => {
  const index = dbMemory.serviceRecords.findIndex((r) => r.id === req.params.id);
  if (index === -1) {
    return res.status(404).json({ error: "Запись сервиса не найдена" });
  }

  // Валидация и белым списком разрешённые поля вместо слепого ...req.body
  const current = dbMemory.serviceRecords[index];
  const body = (req.body || {}) as Partial<ServiceRecord>;
  if (body.vehicleId !== undefined && !hasVehicle(body.vehicleId)) {
    return res.status(404).json({ error: "Автомобиль не найден" });
  }

  if (body.date !== undefined && !isValidDate(body.date)) {
    return res.status(400).json({ error: "Некорректная дата записи" });
  }
  const mileage = body.mileage === undefined ? current.mileage : asStrictNonNegativeNumber(body.mileage, 1_000_000_000);
  const laborCost = body.laborCost === undefined ? current.laborCost : asStrictNonNegativeNumber(body.laborCost, 1_000_000_000);
  const totalCost = body.totalCost === undefined ? current.totalCost : asStrictNonNegativeNumber(body.totalCost, 1_000_000_000);
  if (mileage === null || laborCost === null || totalCost === null) {
    return res.status(400).json({ error: "Пробег и стоимость должны быть неотрицательными числами" });
  }

  let parts = current.parts;
  if (Array.isArray(body.parts)) {
    const normalizedParts = body.parts.map((p, i) => {
      const quantity = asStrictNonNegativeNumber(p?.quantity, 1_000_000);
      const unitPrice = asStrictNonNegativeNumber(p?.unitPrice, 1_000_000_000);
      if (quantity === null || quantity <= 0 || unitPrice === null) return null;
      return {
        id: typeof p?.id === "string" ? p.id : `part-${Date.now()}-${i}`,
        name: typeof p?.name === "string" ? p.name : "",
        brand: typeof p?.brand === "string" ? p.brand : "",
        partNumber: typeof p?.partNumber === "string" ? p.partNumber : "",
        quantity,
        unitPrice,
      };
    });
    if (normalizedParts.some((part) => part === null)) {
      return res.status(400).json({ error: "Количество и цена запчастей должны быть корректными" });
    }
    parts = normalizedParts as NonNullable<typeof normalizedParts[number]>[];
  }

  dbMemory.serviceRecords[index] = {
    ...current,
    vehicleId:
      typeof body.vehicleId === "string" && body.vehicleId.trim()
        ? body.vehicleId
        : current.vehicleId,
    date: typeof body.date === "string" && body.date.trim() ? body.date : current.date,
    mileage,
    category:
      typeof body.category === "string" && body.category.trim()
        ? (body.category as ServiceRecord["category"])
        : current.category,
    title: typeof body.title === "string" && body.title.trim() ? body.title.trim() : current.title,
    description: typeof body.description === "string" ? body.description : current.description,
    laborCost,
    parts,
    totalCost,
    serviceCenter:
      typeof body.serviceCenter === "string" ? body.serviceCenter : current.serviceCenter,
    receiptImages: Array.isArray(body.receiptImages)
      ? body.receiptImages.map((img) => String(img))
      : current.receiptImages,
    notes: typeof body.notes === "string" ? body.notes : current.notes,
    id: req.params.id,
  };

  if (!(await saveDatabase())) return;
  res.json(dbMemory.serviceRecords[index]);
});

app.delete("/api/services/:id", async (req, res) => {
  const id = req.params.id;
  const initialLen = dbMemory.serviceRecords.length;
  dbMemory.serviceRecords = dbMemory.serviceRecords.filter((r) => r.id !== id);

  if (dbMemory.serviceRecords.length === initialLen) {
    return res.status(404).json({ error: "Запись сервиса не найдена" });
  }

  if (!(await saveDatabase())) return;
  res.json({ success: true, message: "Запись сервиса удалена" });
});

// ---------------------------------------------------------------------------
// Fuel Records API
// ---------------------------------------------------------------------------

app.get("/api/fuel", (req, res) => {
  const { vehicleId } = req.query;
  let list = [...dbMemory.fuelRecords];
  if (vehicleId && typeof vehicleId === "string") {
    list = list.filter((f) => f.vehicleId === vehicleId);
  }
  list.sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
  res.json(list);
});

app.post("/api/fuel", async (req, res) => {
  const body = req.body as Partial<FuelRecord>;
  if (
    typeof body.vehicleId !== "string" ||
    !body.vehicleId.trim() ||
    typeof body.date !== "string" ||
    !isValidDate(body.date)
  ) {
    return res.status(400).json({ error: "vehicleId, корректная date (YYYY-MM-DD) и liters обязательны" });
  }

  const liters = asStrictNonNegativeNumber(body.liters, 5_000);
  if (liters === null || liters <= 0) {
    return res.status(400).json({ error: "Объём топлива должен быть больше нуля" });
  }
  if (!dbMemory.vehicles.some((vehicle) => vehicle.id === body.vehicleId)) {
    return res.status(404).json({ error: "Автомобиль не найден" });
  }
  const pricePerLiter = body.pricePerLiter === undefined
    ? 0
    : asStrictNonNegativeNumber(body.pricePerLiter, 100_000);
  if (pricePerLiter === null) {
    return res.status(400).json({ error: "Цена топлива должна быть неотрицательным числом" });
  }
  const totalCost = body.totalCost === undefined
    ? Math.round(liters * pricePerLiter)
    : asStrictNonNegativeNumber(body.totalCost, 1_000_000_000);
  if (totalCost === null) {
    return res.status(400).json({ error: "Сумма заправки должна быть неотрицательным числом" });
  }
  const mileage = body.mileage === undefined ? 0 : asStrictNonNegativeNumber(body.mileage, 1_000_000_000);
  if (mileage === null) {
    return res.status(400).json({ error: "Пробег должен быть неотрицательным числом" });
  }

  // Calculate fuel consumption if there's a previous full tank record
  let calculatedConsumption: number | undefined = undefined;
  if (body.isFullTank && mileage > 0) {
    const prevRecords = dbMemory.fuelRecords
      .filter((f) => f.vehicleId === body.vehicleId && f.mileage < mileage && f.isFullTank)
      .sort((a, b) => b.mileage - a.mileage);

    if (prevRecords.length > 0) {
      const distance = mileage - prevRecords[0].mileage;
      if (distance > 0 && distance < 2000) {
        calculatedConsumption = Number(((liters / distance) * 100).toFixed(1));
      }
    }
  }

  const newFuel: FuelRecord = {
    id: uniqueId(body.id, "fuel", dbMemory.fuelRecords),
    vehicleId: body.vehicleId,
    date: body.date.trim(),
    mileage,
    liters,
    pricePerLiter,
    totalCost,
    fuelType: body.fuelType || "АИ-95",
    isFullTank: Boolean(body.isFullTank),
    station: body.station?.trim() || "",
    calculatedConsumption,
  };

  const replay = receiptReplay("fuel", body.id, dbMemory.fuelRecords, newFuel);
  if (replay.status === "match") return res.status(200).json(replay.record);
  if (replay.status === "conflict") return res.status(409).json({ error: "Этот чек уже сохранён с другими данными. Проверьте запись в гараже." });
  dbMemory.fuelRecords.unshift(newFuel);

  // Update vehicle mileage if higher
  const car = dbMemory.vehicles.find((v) => v.id === newFuel.vehicleId);
  if (car && newFuel.mileage > car.currentMileage) {
    car.currentMileage = newFuel.mileage;
    car.lastMileageUpdate = new Date().toLocaleDateString("ru-RU");
  }

  if (!(await saveDatabase())) return;
  res.status(201).json(newFuel);
});

app.delete("/api/fuel/:id", async (req, res) => {
  const id = req.params.id;
  const len = dbMemory.fuelRecords.length;
  dbMemory.fuelRecords = dbMemory.fuelRecords.filter((f) => f.id !== id);

  if (dbMemory.fuelRecords.length === len) {
    return res.status(404).json({ error: "Запись заправки не найдена" });
  }

  if (!(await saveDatabase())) return;
  res.json({ success: true, message: "Запись заправки удалена" });
});

// ---------------------------------------------------------------------------
// Spare Parts Warehouse / Inventory API
// ---------------------------------------------------------------------------

app.get("/api/inventory", (req, res) => {
  const { vehicleId, status } = req.query;
  let list = dbMemory.garageParts;

  if (vehicleId && typeof vehicleId === "string") {
    list = list.filter((p) => p.vehicleId === vehicleId || p.vehicleId === "all");
  }
  if (status && typeof status === "string") {
    list = list.filter((p) => p.status === status);
  }

  res.json(list);
});

app.post("/api/inventory", async (req, res) => {
  const body = req.body as Partial<GaragePart>;
  if (typeof body.name !== "string" || !body.name.trim()) {
    return res.status(400).json({ error: "Название детали обязательно" });
  }

  const partNumber =
    typeof body.partNumber === "string" && body.partNumber.trim()
      ? body.partNumber.trim().toUpperCase()
      : `SKU-${Date.now().toString().slice(-6)}`;
  if (body.vehicleId !== undefined && body.vehicleId !== "all" && !hasVehicle(body.vehicleId)) {
    return res.status(404).json({ error: "Автомобиль не найден" });
  }

  const newPart: GaragePart = {
    id: uniqueId(body.id, "gp", dbMemory.garageParts),
    vehicleId: body.vehicleId || "all",
    name: body.name.trim(),
    brand: body.brand?.trim() || "OEM",
    partNumber,
    quantity: body.quantity === undefined ? 1 : asStrictNonNegativeNumber(body.quantity, 1_000_000) || 0,
    purchasePrice: body.purchasePrice === undefined ? 0 : asStrictNonNegativeNumber(body.purchasePrice, 1_000_000_000) || 0,
    purchaseDate: body.purchaseDate || new Date().toISOString().split("T")[0],
    location: body.location?.trim() || "Стеллаж в гараже",
    status: body.status || "in_stock",
    category: body.category || "ТО и замена жидкостей",
  };

  if (newPart.quantity <= 0) {
    return res.status(400).json({ error: "Количество детали должно быть больше нуля" });
  }
  if (body.quantity !== undefined && asStrictNonNegativeNumber(body.quantity, 1_000_000) === null) {
    return res.status(400).json({ error: "Количество детали должно быть неотрицательным числом" });
  }
  if (body.purchasePrice !== undefined && asStrictNonNegativeNumber(body.purchasePrice, 1_000_000_000) === null) {
    return res.status(400).json({ error: "Цена детали должна быть неотрицательным числом" });
  }

  dbMemory.garageParts.unshift(newPart);
  if (!(await saveDatabase())) return;
  res.status(201).json(newPart);
});

app.put("/api/inventory/:id", async (req, res) => {
  const index = dbMemory.garageParts.findIndex((p) => p.id === req.params.id);
  if (index === -1) {
    return res.status(404).json({ error: "Деталь не найдена" });
  }

  // Валидация и белым списком разрешённые поля вместо слепого ...req.body
  const current = dbMemory.garageParts[index];
  const body = (req.body || {}) as Partial<GaragePart>;
  if (body.vehicleId !== undefined && body.vehicleId !== "all" && !hasVehicle(body.vehicleId)) {
    return res.status(404).json({ error: "Автомобиль не найден" });
  }

  dbMemory.garageParts[index] = {
    ...current,
    vehicleId: typeof body.vehicleId === "string" && body.vehicleId.trim() ? body.vehicleId : current.vehicleId,
    name: typeof body.name === "string" && body.name.trim() ? body.name.trim() : current.name,
    brand: typeof body.brand === "string" ? body.brand : current.brand,
    partNumber:
      typeof body.partNumber === "string" && body.partNumber.trim()
        ? body.partNumber.trim().toUpperCase()
        : current.partNumber,
    quantity: body.quantity !== undefined ? asStrictNonNegativeNumber(body.quantity, 1_000_000) ?? current.quantity : current.quantity,
    purchasePrice: body.purchasePrice !== undefined ? asStrictNonNegativeNumber(body.purchasePrice, 1_000_000_000) ?? current.purchasePrice : current.purchasePrice,
    purchaseDate: typeof body.purchaseDate === "string" ? body.purchaseDate : current.purchaseDate,
    location: typeof body.location === "string" ? body.location : current.location,
    status:
      body.status === "in_stock" || body.status === "installed" || body.status === "ordered"
        ? body.status
        : current.status,
    category:
      typeof body.category === "string" && body.category.trim()
        ? (body.category as GaragePart["category"])
        : current.category,
    id: req.params.id,
  };

  if (!(await saveDatabase())) return;
  res.json(dbMemory.garageParts[index]);
});

app.post("/api/inventory/:id/install", async (req, res) => {
  const part = dbMemory.garageParts.find((p) => p.id === req.params.id);
  if (!part) {
    return res.status(404).json({ error: "Деталь не найдена" });
  }

  part.status = "installed";
  if (!(await saveDatabase())) return;
  res.json({ success: true, part });
});

app.delete("/api/inventory/:id", async (req, res) => {
  const id = req.params.id;
  const len = dbMemory.garageParts.length;
  dbMemory.garageParts = dbMemory.garageParts.filter((p) => p.id !== id);

  if (dbMemory.garageParts.length === len) {
    return res.status(404).json({ error: "Деталь не найдена" });
  }

  if (!(await saveDatabase())) return;
  res.json({ success: true, message: "Деталь удалена со склада" });
});

// ---------------------------------------------------------------------------
// Parts Catalog & Garage Availability Check API
// ---------------------------------------------------------------------------

app.post("/api/parts/check-availability", (req, res) => {
  const { code, partNumber, brand } = req.body;
  const rawKey = String(partNumber || code || "").trim();
  const searchKey = rawKey.toUpperCase().replace(/[\s-_]/g, "");

  // 1. Search in Garage Inventory
  const foundInGarage = dbMemory.garageParts.find((gp) => {
    const gpKey = gp.partNumber.toUpperCase().replace(/[\s-_]/g, "");
    return (
      (searchKey.length >= 3 && (gpKey.includes(searchKey) || searchKey.includes(gpKey))) ||
      gp.partNumber.toUpperCase() === rawKey.toUpperCase()
    );
  });

  // 2. Base price calculation
  let basePrice = 1800;
  let partName = "Автозапчасть";
  let brandName = brand || "OEM";
  let skuName = partNumber || code || "SKU-AUTO";

  if (foundInGarage) {
    basePrice = foundInGarage.purchasePrice || 1800;
    partName = foundInGarage.name;
    brandName = foundInGarage.brand;
    skuName = foundInGarage.partNumber;
  }

  const minPrice = Math.round(basePrice * 0.92);
  const maxPrice = Math.round(basePrice * 1.18);

  const suppliers = [
    {
      supplierName: "Центральный склад (Москва)",
      price: minPrice,
      inStock: 18,
      deliveryDays: 1,
      rating: 4.9,
    },
    {
      supplierName: "Autodoc (Партнер)",
      price: basePrice,
      inStock: 7,
      deliveryDays: 1,
      rating: 4.8,
    },
    {
      supplierName: "Exist.ru Регион",
      price: Math.round(basePrice * 1.05),
      inStock: 12,
      deliveryDays: 2,
      rating: 4.7,
    },
    {
      supplierName: "Emex Опт",
      price: Math.round(basePrice * 0.95),
      inStock: 4,
      deliveryDays: 3,
      rating: 4.6,
    },
  ];

  const totalStock = suppliers.reduce((sum, s) => sum + s.inStock, 0);

  res.json({
    searchedCode: code || partNumber,
    sku: skuName,
    name: partName,
    brand: brandName,
    inGarage: Boolean(foundInGarage),
    garageItem: foundInGarage
      ? {
          id: foundInGarage.id,
          quantity: foundInGarage.quantity,
          location: foundInGarage.location,
          status: foundInGarage.status,
          purchasePrice: foundInGarage.purchasePrice,
          purchaseDate: foundInGarage.purchaseDate,
        }
      : null,
    marketPrice: basePrice,
    marketPriceRange: { min: minPrice, max: maxPrice },
    totalSuppliersStock: totalStock,
    fastestDeliveryDays: 1,
    suppliers,
    dataSource: "demo",
    isLive: false,
    notice: "Цены, остатки и сроки являются демонстрационными и не подтверждают наличие у поставщика.",
    lastCheckedTime: new Date().toLocaleTimeString("ru-RU", {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    }),
  });
});

// ---------------------------------------------------------------------------
// To-Fix Checklist API
// ---------------------------------------------------------------------------

app.get("/api/to-fix", (req, res) => {
  const { vehicleId, status } = req.query;
  let list = dbMemory.toFixTasks;

  if (vehicleId && typeof vehicleId === "string") {
    list = list.filter((t) => t.vehicleId === vehicleId);
  }
  if (status && typeof status === "string") {
    list = list.filter((t) => t.status === status);
  }

  res.json(list);
});

app.post("/api/to-fix", async (req, res) => {
  const body = req.body as Partial<ToFixTask>;
  if (typeof body.vehicleId !== "string" || !body.vehicleId.trim() || typeof body.title !== "string" || !body.title.trim()) {
    return res.status(400).json({ error: "vehicleId и title задачи обязательны" });
  }
  if (!dbMemory.vehicles.some((vehicle) => vehicle.id === body.vehicleId)) {
    return res.status(404).json({ error: "Автомобиль не найден" });
  }
  const estimatedCost = body.estimatedCost === undefined ? 0 : asStrictNonNegativeNumber(body.estimatedCost, 1_000_000_000);
  const targetMileage = body.targetMileage === undefined ? undefined : asStrictNonNegativeNumber(body.targetMileage, 1_000_000_000);
  if (estimatedCost === null || (body.targetMileage !== undefined && targetMileage === null)) {
    return res.status(400).json({ error: "Стоимость и целевой пробег должны быть неотрицательными числами" });
  }
  if (body.dueDate !== undefined && body.dueDate !== "" && !isValidDate(body.dueDate)) {
    return res.status(400).json({ error: "Некорректная дата задачи" });
  }
  const priority = body.priority === "high" || body.priority === "medium" || body.priority === "low" ? body.priority : "medium";
  const status = body.status === "pending" || body.status === "in_progress" || body.status === "completed" ? body.status : "pending";

  const newTask: ToFixTask = {
    id: body.id || `tf-${Date.now()}`,
    vehicleId: body.vehicleId,
    title: body.title.trim(),
    priority,
    estimatedCost,
    targetMileage: targetMileage ?? undefined,
    category: body.category || "ТО и замена жидкостей",
    description: body.description?.trim() || "",
    linkedPartSku: body.linkedPartSku?.trim() || "",
    dueDate: body.dueDate || "",
    createdAt: new Date().toISOString(),
    status,
  };

  dbMemory.toFixTasks.unshift(newTask);
  if (!(await saveDatabase())) return;
  res.status(201).json(newTask);
});

app.put("/api/to-fix/:id", async (req, res) => {
  const index = dbMemory.toFixTasks.findIndex((t) => t.id === req.params.id);
  if (index === -1) {
    return res.status(404).json({ error: "Задача не найдена" });
  }

  // Валидация и белым списком разрешённые поля вместо слепого ...req.body
  const current = dbMemory.toFixTasks[index];
  const body = (req.body || {}) as Partial<ToFixTask>;
  if (body.vehicleId !== undefined && !hasVehicle(body.vehicleId)) {
    return res.status(404).json({ error: "Автомобиль не найден" });
  }
  const estimatedCost = body.estimatedCost === undefined ? current.estimatedCost ?? 0 : asStrictNonNegativeNumber(body.estimatedCost, 1_000_000_000);
  const targetMileage = body.targetMileage === undefined ? current.targetMileage : asStrictNonNegativeNumber(body.targetMileage, 1_000_000_000);
  if (estimatedCost === null || (body.targetMileage !== undefined && targetMileage === null)) {
    return res.status(400).json({ error: "Стоимость и целевой пробег должны быть неотрицательными числами" });
  }
  if (body.dueDate !== undefined && body.dueDate !== "" && !isValidDate(body.dueDate)) {
    return res.status(400).json({ error: "Некорректная дата задачи" });
  }

  dbMemory.toFixTasks[index] = {
    ...current,
    vehicleId: typeof body.vehicleId === "string" && body.vehicleId.trim() ? body.vehicleId : current.vehicleId,
    title: typeof body.title === "string" && body.title.trim() ? body.title.trim() : current.title,
    priority:
      body.priority === "high" || body.priority === "medium" || body.priority === "low"
        ? body.priority
        : current.priority,
    estimatedCost,
    targetMileage: targetMileage ?? undefined,
    category:
      typeof body.category === "string" && body.category.trim()
        ? (body.category as ToFixTask["category"])
        : current.category,
    description: typeof body.description === "string" ? body.description : current.description,
    linkedPartSku: typeof body.linkedPartSku === "string" ? body.linkedPartSku : current.linkedPartSku,
    dueDate: typeof body.dueDate === "string" ? body.dueDate : current.dueDate,
    workHint: typeof body.workHint === "string" ? body.workHint : current.workHint,
    status:
      body.status === "pending" || body.status === "in_progress" || body.status === "completed"
        ? body.status
        : current.status,
    id: req.params.id,
  };

  if (!(await saveDatabase())) return;
  res.json(dbMemory.toFixTasks[index]);
});

app.post("/api/to-fix/:id/complete", async (req, res) => {
  const task = dbMemory.toFixTasks.find((t) => t.id === req.params.id);
  if (!task) {
    return res.status(404).json({ error: "Задача не найдена" });
  }

  task.status = "completed";
  if (!(await saveDatabase())) return;
  res.json({ success: true, task });
});

app.delete("/api/to-fix/:id", async (req, res) => {
  const id = req.params.id;
  const len = dbMemory.toFixTasks.length;
  dbMemory.toFixTasks = dbMemory.toFixTasks.filter((t) => t.id !== id);

  if (dbMemory.toFixTasks.length === len) {
    return res.status(404).json({ error: "Задача не найдена" });
  }

  if (!(await saveDatabase())) return;
  res.json({ success: true, message: "Задача удалена" });
});

// ---------------------------------------------------------------------------
// OEM Schedule API
// ---------------------------------------------------------------------------

app.get("/api/oem-schedule", (req, res) => {
  const { vehicleId } = req.query;
  let list = dbMemory.oemSchedules;
  if (vehicleId && typeof vehicleId === "string") {
    list = list.filter((s) => s.vehicleId === vehicleId);
  }
  res.json(list);
});

app.post("/api/oem-schedule", async (req, res) => {
  const { vehicleId, items } = req.body;
  if (!vehicleId || !Array.isArray(items)) {
    return res.status(400).json({ error: "vehicleId и items обязательны" });
  }
  if (!hasVehicle(vehicleId)) {
    return res.status(404).json({ error: "Автомобиль не найден" });
  }

  const formatted: OemScheduleItem[] = [];
  for (const [index, item] of items.entries()) {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      return res.status(400).json({ error: `Некорректный пункт регламента №${index + 1}` });
    }
    const title = asTrimmedString(item.title, 200);
    const intervalKm = asStrictNonNegativeNumber(item.intervalKm, 1_000_000);
    // Keep the API compatible with older clients that only sent the mileage interval.
    const intervalMonths = item.intervalMonths === undefined ? 12 : asStrictNonNegativeNumber(item.intervalMonths, 240);
    const lastDoneKm = item.lastDoneKm === undefined ? undefined : asStrictNonNegativeNumber(item.lastDoneKm, 1_000_000_000);
    if (!title || intervalKm === null || intervalKm <= 0 || intervalMonths === null || intervalMonths <= 0 || (item.lastDoneKm !== undefined && lastDoneKm === null)) {
      return res.status(400).json({ error: `Некорректные данные пункта регламента №${index + 1}` });
    }
    if (item.lastDoneDate !== undefined && item.lastDoneDate !== "" && !isValidDate(item.lastDoneDate)) {
      return res.status(400).json({ error: `Некорректная дата пункта регламента №${index + 1}` });
    }
    formatted.push({
      id: typeof item.id === "string" && item.id.trim() ? item.id.trim() : `oem-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
      vehicleId,
      title,
      category: asTrimmedString(item.category, 100) || "ТО и замена жидкостей",
      intervalKm,
      intervalMonths,
      lastDoneKm: lastDoneKm ?? undefined,
      lastDoneDate: typeof item.lastDoneDate === "string" && item.lastDoneDate ? item.lastDoneDate : undefined,
      description: asTrimmedString(item.description, 500),
      oemPartHint: asTrimmedString(item.oemPartHint, 200),
      notes: asTrimmedString(item.notes, 1000),
    });
  }

  // Replace existing schedules only after the complete replacement list passes validation.
  dbMemory.oemSchedules = dbMemory.oemSchedules.filter((s) => s.vehicleId !== vehicleId);
  dbMemory.oemSchedules.push(...formatted);
  if (!(await saveDatabase())) return;
  res.status(201).json(formatted);
});

app.put("/api/oem-schedule/:id", async (req, res) => {
  const index = dbMemory.oemSchedules.findIndex((s) => s.id === req.params.id);
  if (index === -1) {
    return res.status(404).json({ error: "Пункт регламента не найден" });
  }

  // Валидация и белым списком разрешённые поля вместо слепого ...req.body
  const current = dbMemory.oemSchedules[index];
  const body = (req.body || {}) as Partial<OemScheduleItem>;
  if (body.vehicleId !== undefined && !hasVehicle(body.vehicleId)) {
    return res.status(404).json({ error: "Автомобиль не найден" });
  }

  const intervalKm = body.intervalKm === undefined ? current.intervalKm : asStrictNonNegativeNumber(body.intervalKm, 1_000_000);
  const intervalMonths = body.intervalMonths === undefined ? current.intervalMonths : asStrictNonNegativeNumber(body.intervalMonths, 240);
  const lastDoneKm = body.lastDoneKm === undefined ? current.lastDoneKm : asStrictNonNegativeNumber(body.lastDoneKm, 1_000_000_000);
  if (intervalKm === null || intervalKm <= 0 || intervalMonths === null || intervalMonths <= 0 || (body.lastDoneKm !== undefined && lastDoneKm === null)) {
    return res.status(400).json({ error: "Интервалы регламента и пробег должны быть корректными положительными числами" });
  }
  if (body.lastDoneDate !== undefined && body.lastDoneDate !== "" && !isValidDate(body.lastDoneDate)) {
    return res.status(400).json({ error: "Некорректная дата последнего обслуживания" });
  }

  dbMemory.oemSchedules[index] = {
    ...current,
    vehicleId: typeof body.vehicleId === "string" && body.vehicleId.trim() ? body.vehicleId : current.vehicleId,
    title: typeof body.title === "string" && body.title.trim() ? body.title.trim() : current.title,
    category: typeof body.category === "string" && body.category.trim() ? body.category : current.category,
    intervalKm,
    intervalMonths,
    lastDoneKm: body.lastDoneKm !== undefined ? lastDoneKm ?? undefined : current.lastDoneKm,
    lastDoneDate: typeof body.lastDoneDate === "string" ? body.lastDoneDate : current.lastDoneDate,
    description: typeof body.description === "string" ? body.description : current.description,
    oemPartHint: typeof body.oemPartHint === "string" ? body.oemPartHint : current.oemPartHint,
    notes: typeof body.notes === "string" ? body.notes : current.notes,
    id: req.params.id,
  };

  if (!(await saveDatabase())) return;
  res.json(dbMemory.oemSchedules[index]);
});

// ---------------------------------------------------------------------------
// Tuning Projects API
// ---------------------------------------------------------------------------

app.get("/api/tuning", (req, res) => {
  const { vehicleId } = req.query;
  let list = dbMemory.tuningStages;
  if (vehicleId && typeof vehicleId === "string") {
    list = list.filter((t) => t.vehicleId === vehicleId);
  }
  res.json(list);
});

app.post("/api/tuning", async (req, res) => {
  const body = req.body as Partial<TuningStage>;
  if (typeof body.vehicleId !== "string" || !body.vehicleId.trim() || typeof body.title !== "string" || !body.title.trim()) {
    return res.status(400).json({ error: "vehicleId и title обязательны" });
  }
  if (!hasVehicle(body.vehicleId)) {
    return res.status(404).json({ error: "Автомобиль не найден" });
  }
  const estimatedBudget = body.estimatedBudget === undefined ? 0 : asStrictNonNegativeNumber(body.estimatedBudget, 1_000_000_000);
  const actualCost = body.actualCost === undefined ? 0 : asStrictNonNegativeNumber(body.actualCost, 1_000_000_000);
  if (estimatedBudget === null || actualCost === null) {
    return res.status(400).json({ error: "Бюджет и фактическая стоимость должны быть неотрицательными числами" });
  }
  const status = body.status === "planned" || body.status === "in_progress" || body.status === "completed" ? body.status : "planned";

  const newStage: TuningStage = {
    id: body.id || `ts-${Date.now()}`,
    vehicleId: body.vehicleId,
    title: body.title.trim(),
    stageName: body.stageName?.trim() || "",
    brand: body.brand?.trim() || "",
    sku: body.sku?.trim() || "",
    description: body.description?.trim() || "",
    status,
    estimatedBudget,
    actualCost,
    parts: Array.isArray(body.parts) ? body.parts : [],
  };

  dbMemory.tuningStages.push(newStage);
  if (!(await saveDatabase())) return;
  res.status(201).json(newStage);
});

app.put("/api/tuning/:id", async (req, res) => {
  const index = dbMemory.tuningStages.findIndex((t) => t.id === req.params.id);
  if (index === -1) {
    return res.status(404).json({ error: "Тюнинг-этап не найден" });
  }

  // Валидация и белым списком разрешённые поля вместо слепого ...req.body
  const current = dbMemory.tuningStages[index];
  const body = (req.body || {}) as Partial<TuningStage>;
  if (body.vehicleId !== undefined && !hasVehicle(body.vehicleId)) {
    return res.status(404).json({ error: "Автомобиль не найден" });
  }
  const estimatedBudget = body.estimatedBudget === undefined ? current.estimatedBudget : asStrictNonNegativeNumber(body.estimatedBudget, 1_000_000_000);
  const actualCost = body.actualCost === undefined ? current.actualCost : asStrictNonNegativeNumber(body.actualCost, 1_000_000_000);
  if (estimatedBudget === null || actualCost === null) {
    return res.status(400).json({ error: "Бюджет и фактическая стоимость должны быть неотрицательными числами" });
  }

  dbMemory.tuningStages[index] = {
    ...current,
    vehicleId: typeof body.vehicleId === "string" && body.vehicleId.trim() ? body.vehicleId : current.vehicleId,
    title: typeof body.title === "string" && body.title.trim() ? body.title.trim() : current.title,
    stageName: typeof body.stageName === "string" ? body.stageName : current.stageName,
    brand: typeof body.brand === "string" ? body.brand : current.brand,
    sku: typeof body.sku === "string" ? body.sku : current.sku,
    description: typeof body.description === "string" ? body.description : current.description,
    status:
      body.status === "planned" || body.status === "in_progress" || body.status === "completed"
        ? body.status
        : current.status,
    estimatedBudget,
    actualCost,
    parts: Array.isArray(body.parts) ? body.parts : current.parts,
    id: req.params.id,
  };

  if (!(await saveDatabase())) return;
  res.json(dbMemory.tuningStages[index]);
});

app.delete("/api/tuning/:id", async (req, res) => {
  const id = req.params.id;
  const len = dbMemory.tuningStages.length;
  dbMemory.tuningStages = dbMemory.tuningStages.filter((t) => t.id !== id);

  if (dbMemory.tuningStages.length === len) {
    return res.status(404).json({ error: "Этап не найден" });
  }

  if (!(await saveDatabase())) return;
  res.json({ success: true, message: "Этап тюнинга удален" });
});

// ---------------------------------------------------------------------------
// Aggregated Statistics & Analytics API
// ---------------------------------------------------------------------------

app.get("/api/stats/:vehicleId", (req, res) => {
  const vId = req.params.vehicleId;
  const vehicle = dbMemory.vehicles.find((v) => v.id === vId);
  if (!vehicle) {
    return res.status(404).json({ error: "Автомобиль не найден" });
  }

  const services = dbMemory.serviceRecords.filter((s) => s.vehicleId === vId);
  const fuel = dbMemory.fuelRecords.filter((f) => f.vehicleId === vId);
  const parts = dbMemory.garageParts.filter((p) => p.vehicleId === vId || p.vehicleId === "all");
  const tasks = dbMemory.toFixTasks.filter((t) => t.vehicleId === vId);
  const schedules = dbMemory.oemSchedules.filter((s) => s.vehicleId === vId);

  const totalServiceCost = services.reduce((sum, s) => sum + (s.totalCost || 0), 0);
  const totalFuelCost = fuel.reduce((sum, f) => sum + (f.totalCost || 0), 0);
  const totalPartsCost = parts.reduce((sum, p) => sum + (p.purchasePrice * p.quantity || 0), 0);
  const totalInvested = totalServiceCost + totalFuelCost + totalPartsCost;

  const totalFuelLiters = fuel.reduce((sum, f) => sum + (f.liters || 0), 0);
  const avgFuelPrice = totalFuelLiters > 0 ? (totalFuelCost / totalFuelLiters).toFixed(2) : "0";

  // Fuel consumption calculation from logged entries with consumption
  const recordedConsumptions = fuel
    .map((f) => f.calculatedConsumption)
    .filter((c): c is number => typeof c === "number" && c > 0);
  const avgConsumption =
    recordedConsumptions.length > 0
      ? (recordedConsumptions.reduce((a, b) => a + b, 0) / recordedConsumptions.length).toFixed(1)
      : null;

  // Upcoming maintenance checklist calculations
  const upcomingAlerts = schedules
    .filter((s) => Number.isFinite(Number(s.intervalKm)) && Number(s.intervalKm) > 0)
    .map((s) => {
      const lastKm = s.lastDoneKm || 0;
      const kmSince = vehicle.currentMileage - lastKm;
      const kmRemaining = s.intervalKm - kmSince;
      return {
        id: s.id,
        title: s.title,
        intervalKm: s.intervalKm,
        kmRemaining,
        isOverdue: kmRemaining < 0,
        isUrgent: kmRemaining <= 1500,
      };
    })
    .sort((a, b) => a.kmRemaining - b.kmRemaining);

  res.json({
    vehicleId: vId,
    currentMileage: vehicle.currentMileage,
    totalInvested,
    totalServiceCost,
    totalFuelCost,
    totalPartsCost,
    totalFuelLiters,
    avgFuelPrice,
    avgConsumption,
    pendingTasksCount: tasks.filter((t) => t.status === "pending").length,
    urgentMaintenanceCount: upcomingAlerts.filter((a) => a.isUrgent).length,
    upcomingAlerts: upcomingAlerts.slice(0, 5),
  });
});

// ---------------------------------------------------------------------------
// User Authentication (server-side sessions, scrypt passwords, CSRF token)
// ---------------------------------------------------------------------------

const AI_RATE_LIMIT = 20;
const AI_RATE_WINDOW_MS = 15 * 60 * 1000;
const LOGIN_LIMIT = 10;
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const REGISTRATION_LIMIT = 5;
const REGISTRATION_WINDOW_MS = 15 * 60 * 1000;
const EMAIL_CODE_LIMIT = 5;
const EMAIL_CODE_WINDOW_MS = 15 * 60 * 1000;
const EMAIL_CODE_TTL_MS = 10 * 60 * 1000;
const EMAIL_VERIFY_LIMIT = 10;
const RATE_LIMIT_CLEANUP_INTERVAL_MS = 15 * 60 * 1000;
const aiRequestWindows = new Map<string, { count: number; startedAt: number }>();
const loginAttempts = new Map<string, { count: number; startedAt: number }>();
const registrationAttempts = new Map<string, { count: number; startedAt: number }>();
const emailCodeAttempts = new Map<string, { count: number; startedAt: number }>();
const sessions = new Map<string, SessionRecord>();
const SESSION_COOKIE = "garagehub_session";

function loadSessions(): void {
  try {
    if (!fs.existsSync(SESSIONS_FILE)) return;
    const parsed = JSON.parse(fs.readFileSync(SESSIONS_FILE, "utf-8"));
    if (!Array.isArray(parsed)) return;
    const now = Date.now();
    for (const value of parsed) {
      if (!value || typeof value !== "object") continue;
      const record = value as Partial<SessionRecord>;
      if (
        typeof record.tokenHash !== "string" ||
        typeof record.csrfSecret !== "string" ||
        typeof record.userId !== "string" ||
        typeof record.createdAt !== "number" ||
        typeof record.expiresAt !== "number" ||
        record.expiresAt <= now
      ) continue;
      sessions.set(record.tokenHash, record as SessionRecord);
    }
  } catch (error) {
    console.error("Session storage initialization failed:", error);
  }
}

async function persistSessions(): Promise<void> {
  if (store instanceof PostgresPersistence) return;
  try {
    fs.mkdirSync(path.dirname(SESSIONS_FILE), { recursive: true });
    const now = Date.now();
    const active = [...sessions.values()].filter(
      (session) => session.expiresAt > now && !session.revokedAt,
    );
    const temporary = `${SESSIONS_FILE}.tmp`;
    fs.writeFileSync(temporary, JSON.stringify(active, null, 2), "utf-8");
    fs.renameSync(temporary, SESSIONS_FILE);
  } catch (error) {
    console.error("Session persistence failed:", error);
  }
}

if (!(store instanceof PostgresPersistence)) loadSessions();

// Периодическая очистка устаревших окон rate-limit, чтобы Map не росла бесконечно
// при работе сервера под нагрузкой с разных IP.
const rateLimitCleanupTimer = setInterval(() => {
  const now = Date.now();
  for (const [key, window] of aiRequestWindows) {
    if (now - window.startedAt >= AI_RATE_WINDOW_MS) {
      aiRequestWindows.delete(key);
    }
  }
  for (const [key, attempt] of loginAttempts) {
    if (now - attempt.startedAt >= LOGIN_WINDOW_MS) {
      loginAttempts.delete(key);
    }
  }
  for (const [key, attempt] of registrationAttempts) {
    if (now - attempt.startedAt >= REGISTRATION_WINDOW_MS) registrationAttempts.delete(key);
  }
  for (const [key, attempt] of emailCodeAttempts) {
    if (now - attempt.startedAt >= EMAIL_CODE_WINDOW_MS) emailCodeAttempts.delete(key);
  }
  if (store instanceof PostgresPersistence) {
    void Promise.all([
      store.deleteExpiredSessions(now),
      store.deleteOldRateLimits(now),
    ]).catch((error) => {
      console.error("PostgreSQL cleanup failed:", error instanceof Error ? error.message : "unknown error");
    });
  } else {
    for (const [key, session] of sessions) {
      if (session.expiresAt <= now || (session.revokedAt && session.revokedAt <= now)) {
        sessions.delete(key);
      }
    }
    void persistSessions();
  }
}, RATE_LIMIT_CLEANUP_INTERVAL_MS);
// Не удерживаем процесс живым только ради очистки таймеров
rateLimitCleanupTimer.unref?.();

function parseCookies(header: string | undefined): Record<string, string> {
  const jar: Record<string, string> = {};
  if (!header) return jar;
  for (const part of header.split(";")) {
    const index = part.indexOf("=");
    if (index === -1) continue;
    const key = part.slice(0, index).trim();
    const value = part.slice(index + 1).trim();
    if (key) {
      try {
        jar[key] = decodeURIComponent(value);
      } catch {
        // Ignore malformed cookie values instead of failing session lookup.
      }
    }
  }
  return jar;
}

function sessionCookie(token: string, maxAgeMs: number): string {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  return `${SESSION_COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${Math.floor(maxAgeMs / 1000)}${secure}`;
}

function clearSessionCookie(): string {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  return `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0${secure}`;
}

async function getSession(req: express.Request): Promise<SessionRecord | null> {
  const token = parseCookies(req.headers.cookie)[SESSION_COOKIE];
  if (!token) return null;
  const tokenHash = hashToken(token);
  const record = store instanceof PostgresPersistence
    ? await store.getSession(tokenHash)
    : sessions.get(tokenHash);
  if (!record || record.revokedAt || record.expiresAt <= Date.now()) return null;
  return record;
}

/**
 * Обязательная аутентификация для всего доступа к данным гаража.
 * GET-запросы не требуют CSRF-токен, изменяющие — требуют.
 */
async function requireAuth(req: express.Request, res: express.Response, next: express.NextFunction) {
  try {
    // Backup routes also declare requireAuth explicitly. Reuse the context created
    // by the global /api middleware rather than acquiring a second lock.
    if (requestContext.getStore()) return next();

    const session = await getSession(req);
    if (!session) return res.status(401).json({ error: "Требуется вход в аккаунт" });
    const user = await store.getUserById(session.userId);
    if (!user) return res.status(401).json({ error: "Аккаунт не найден" });

    if (req.method !== "GET" && req.method !== "HEAD") {
      if (!verifyCsrf(session, req.headers["x-csrf-token"])) {
        return res.status(403).json({ error: "CSRF-токен недействителен" });
      }
    }

    const userId = session.userId;
    const runWithSnapshot = async () => {
      if (store instanceof PostgresPersistence) {
        const snapshot = await store.snapshotForUserWithRevision(userId, true);
        requestContext.run({ userId, garage: snapshot.garage, session, revision: snapshot.revision, response: res }, next);
      } else {
        const garage = await store.snapshotForUser(userId, true);
        requestContext.run({ userId, garage, session, response: res }, next);
      }
    };

    // Process-local serialization is an optimization only; PostgreSQL revision
    // checks remain the cross-instance concurrency boundary on Cloud Run.
    const method = req.method.toUpperCase();
    const pathname = req.originalUrl.split("?")[0];
    const garageWritePrefixes = [
      "/api/vehicles", "/api/reminders", "/api/services", "/api/fuel",
      "/api/inventory", "/api/to-fix", "/api/oem-schedule", "/api/tuning",
      "/api/backup/import", "/api/backup/reset", "/api/auth/account",
    ];
    const isGarageWrite =
      ["POST", "PUT", "PATCH", "DELETE"].includes(method) &&
      garageWritePrefixes.some((prefix) => pathname === prefix || pathname.startsWith(prefix + "/"));

    if (!isGarageWrite) {
      await runWithSnapshot();
      return;
    }

    const previous = pendingUserWrites.get(userId) ?? Promise.resolve();
    let unlockCurrent!: () => void;
    const current = new Promise<void>((resolve) => { unlockCurrent = resolve; });
    const queueEntry = previous.then(() => current);
    pendingUserWrites.set(userId, queueEntry);

    let releasing = false;
    const release = () => {
      if (releasing) return;
      releasing = true;
      void store.flush().catch((error) => {
        console.error("Ошибка ожидания записи перед следующим изменением гаража:", error instanceof Error ? error.message : "unknown error");
      }).finally(() => {
        unlockCurrent();
        if (pendingUserWrites.get(userId) === queueEntry) pendingUserWrites.delete(userId);
      });
    };

    void previous.then(async () => {
      if (res.destroyed || res.writableEnded) {
        release();
        return;
      }
      res.once("finish", release);
      res.once("close", release);
      await runWithSnapshot();
    }).catch((error) => {
      unlockCurrent();
      if (pendingUserWrites.get(userId) === queueEntry) pendingUserWrites.delete(userId);
      next(error);
    });
  } catch (error) {
    next(error);
  }
}

async function enforceAiRateLimit(req: express.Request, res: express.Response, next: express.NextFunction) {
  const userId = requestContext.getStore()?.userId;
  const clientId = userId ? `user:${userId}` : `ip:${req.ip || "unknown"}`;
  const now = Date.now();

  if (store instanceof PostgresPersistence) {
    try {
      const result = await store.consumeRateLimit("ai", hashToken(clientId), AI_RATE_LIMIT, AI_RATE_WINDOW_MS, now);
      if (!result.allowed) {
        res.setHeader("Retry-After", Math.max(1, Math.ceil(result.retryAfterMs / 1000)));
        return res.status(429).json({ error: "Слишком много AI-запросов. Повторите попытку позже." });
      }
      return next();
    } catch (error) {
      console.error("AI rate-limit storage failed:", error instanceof Error ? error.message : "unknown error");
      return res.status(503).json({ error: "AI-сервис временно недоступен." });
    }
  }

  const current = aiRequestWindows.get(clientId);
  const window = !current || now - current.startedAt >= AI_RATE_WINDOW_MS
    ? { count: 0, startedAt: now }
    : current;
  window.count += 1;
  aiRequestWindows.set(clientId, window);
  if (window.count > AI_RATE_LIMIT) {
    res.setHeader("Retry-After", Math.max(1, Math.ceil((window.startedAt + AI_RATE_WINDOW_MS - now) / 1000)));
    return res.status(429).json({ error: "Слишком много AI-запросов. Повторите попытку позже." });
  }
  return next();
}

function requireAiAccess(req: express.Request, res: express.Response, next: express.NextFunction) {
  if (!hasAiConfiguration(process.env)) {
    return res.status(503).json({ error: "AI-функции не настроены на сервере." });
  }
  return enforceAiRateLimit(req, res, next);
}

function requireOcrAccess(req: express.Request, res: express.Response, next: express.NextFunction) {
  if (!hasOcrConfiguration(process.env)) {
    return res.status(503).json({ error: "OCR временно отключён на сервере." });
  }
  return enforceAiRateLimit(req, res, next);
}

function requireGeminiAccess(req: express.Request, res: express.Response, next: express.NextFunction) {
  if (!hasGeminiConfiguration(process.env)) {
    return res.status(503).json({ error: "Для этой AI-функции требуется GEMINI_API_KEY или настройка Vertex AI." });
  }
  return enforceAiRateLimit(req, res, next);
}

function requireTextAiAccess(req: express.Request, res: express.Response, next: express.NextFunction) {
  if (!hasTextAiConfiguration(process.env)) {
    return res.status(503).json({ error: "Для этой AI-функции требуется GEMINI_API_KEY, Vertex AI или OPENROUTER_API_KEY." });
  }
  return enforceAiRateLimit(req, res, next);
}

async function generateAiJsonText(prompt: string, title: string): Promise<string> {
  const openRouterKey = process.env.OPENROUTER_API_KEY?.trim() || "";
  if (hasGeminiConfiguration(process.env)) {
    try {
      const response = await getAi().models.generateContent({
        model: GEMINI_MODEL,
        contents: prompt,
        config: { responseMimeType: "application/json" },
      });
      if (response.text) return response.text;
    } catch (error) {
      if (!openRouterKey) throw error;
      console.warn("Gemini text AI failed, falling back to OpenRouter:", error instanceof Error ? error.message : "unknown");
    }
  }
  if (openRouterKey) {
    const model = process.env.OPENROUTER_TEXT_MODEL?.trim() || OPENROUTER_MODEL;
    const payload = await requestOpenRouter(
      {
        model,
        messages: [{ role: "user", content: prompt }],
        response_format: { type: "json_object" },
      },
      title,
      openRouterKey,
    );
    const content = payload?.choices?.[0]?.message?.content;
    return typeof content === "string" ? content : "";
  }
  throw new Error("No text AI provider configured");
}

// -------------------------------------------------------------------------
// Authentication API: register / login / logout / session
// ---------------------------------------------------------------------------

async function rateLimitedLogin(req: express.Request, res: express.Response): Promise<boolean> {
  const clientId = req.ip || "unknown";
  const now = Date.now();

  if (store instanceof PostgresPersistence) {
    try {
      const result = await store.consumeRateLimit("login", hashToken(clientId), LOGIN_LIMIT, LOGIN_WINDOW_MS, now);
      if (!result.allowed) {
        res.setHeader("Retry-After", Math.max(1, Math.ceil(result.retryAfterMs / 1000)));
        res.status(429).json({ error: "Слишком много попыток входа. Повторите позже." });
        return true;
      }
      return false;
    } catch (error) {
      console.error("Login rate-limit storage failed:", error instanceof Error ? error.message : "unknown error");
      res.status(503).json({ error: "Сервис входа временно недоступен." });
      return true;
    }
  }

  const window = loginAttempts.get(clientId);
  if (window && now - window.startedAt < LOGIN_WINDOW_MS && window.count >= LOGIN_LIMIT) {
    res.setHeader("Retry-After", Math.max(1, Math.ceil((window.startedAt + LOGIN_WINDOW_MS - now) / 1000)));
    res.status(429).json({ error: "Слишком много попыток входа. Повторите позже." });
    return true;
  }
  const current = window && now - window.startedAt < LOGIN_WINDOW_MS ? window : { count: 0, startedAt: now };
  current.count += 1;
  loginAttempts.set(clientId, current);
  return false;
}

async function rateLimitedRegistration(req: express.Request, res: express.Response): Promise<boolean> {
  const clientId = req.ip || "unknown";
  const now = Date.now();
  if (store instanceof PostgresPersistence) {
    try {
      const result = await store.consumeRateLimit("registration", hashToken(clientId), REGISTRATION_LIMIT, REGISTRATION_WINDOW_MS, now);
      if (!result.allowed) {
        res.setHeader("Retry-After", Math.max(1, Math.ceil(result.retryAfterMs / 1000)));
        res.status(429).json({ error: "Слишком много регистраций с этого адреса. Повторите позже." });
        return true;
      }
      return false;
    } catch (error) {
      console.error("Registration rate-limit storage failed:", error instanceof Error ? error.message : "unknown error");
      res.status(503).json({ error: "Сервис регистрации временно недоступен." });
      return true;
    }
  }
  const current = registrationAttempts.get(clientId);
  if (current && now - current.startedAt < REGISTRATION_WINDOW_MS && current.count >= REGISTRATION_LIMIT) {
    res.setHeader("Retry-After", Math.max(1, Math.ceil((current.startedAt + REGISTRATION_WINDOW_MS - now) / 1000)));
    res.status(429).json({ error: "Слишком много регистраций с этого адреса. Повторите позже." });
    return true;
  }
  const window = !current || now - current.startedAt >= REGISTRATION_WINDOW_MS ? { count: 0, startedAt: now } : current;
  window.count += 1;
  registrationAttempts.set(clientId, window);
  return false;
}

async function clearLoginAttempts(clientId: string): Promise<void> {
  if (store instanceof PostgresPersistence) {
    try {
      await store.resetRateLimit("login", hashToken(clientId));
    } catch (error) {
      console.error("Login rate-limit reset failed:", error instanceof Error ? error.message : "unknown error");
    }
    return;
  }
  loginAttempts.delete(clientId);
}




async function establishSession(req: express.Request, res: express.Response, userId: string, username: string, email?: string) {
  const { record, token } = createSession(userId);
  if (store instanceof PostgresPersistence) {
    await store.putSession(record);
  } else {
    sessions.set(record.tokenHash, record);
    await persistSessions();
  }
  res.setHeader("Set-Cookie", sessionCookie(token, SESSION_TTL_MS));
  return { username, email, csrfToken: record.csrfSecret };
}

async function issueEmailChallenge(userId: string, email: string, purpose: "login" | "password_reset" = "login"): Promise<void> {
  const secret = process.env.EMAIL_CODE_SECRET?.trim();
  if (!secret) throw new Error("Email code secret is not configured");
  const id = newId(purpose === "login" ? "email-challenge" : "email-reset");
  const code = generateEmailCode();
  const createdAtMs = Date.now();
  const record: EmailAuthChallengeRecord = { id, userId, codeHash: hashEmailCode(id, code, secret), expiresAtMs: createdAtMs + EMAIL_CODE_TTL_MS, attempts: 0, createdAtMs, purpose };
  await store.createEmailChallenge(record);
  try {
    await sendEmailCode(email, code, purpose);
  } catch (error) {
    await store.consumeEmailChallenge(userId, id, Date.now());
    throw error;
  }
}

app.post("/api/auth/register", async (req, res) => {
  if (await rateLimitedRegistration(req, res)) return;
  const credentials = validateCredentials(req.body);
  if (credentials.error) return res.status(400).json({ error: credentials.error });
  const email = normalizeEmail(req.body?.email);
  if (!email) return res.status(400).json({ error: "Для регистрации нужен корректный email" });
  let createdUserId: string | undefined;
  try {
    // Local development should remain usable without a configured mail provider.
    // Production and test runs still require the normal email challenge flow.
    const localEmailVerificationBypass = process.env.NODE_ENV !== "production"
      && !process.env.EMAIL_CODE_CAPTURE_FILE?.trim()
      && !emailDeliveryConfigured();
    const userId = newId("user");
    const internalUsername = `garage-${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`;
    createdUserId = userId;
    if (store instanceof PostgresPersistence ? await store.getUserByEmail(email) : store.getUserByEmail(email)) {
      res.status(409).json({ error: "Пользователь с таким email уже существует" }); return;
    }
    const created = store instanceof PostgresPersistence
      ? await store.createUserWithEmailState(internalUsername, hashPassword(credentials.password!), userId, email, localEmailVerificationBypass ? new Date().toISOString() : null)
      : await store.createUserWithEmailState(internalUsername, hashPassword(credentials.password!), userId, email, localEmailVerificationBypass ? new Date().toISOString() : null);
    if (localEmailVerificationBypass) {
      return res.status(201).json({ success: true, session: await establishSession(req, res, created.id, created.username, created.email) });
    }
    await issueEmailChallenge(created.id, email);
    return res.status(202).json({ success: true, pendingEmailVerification: true, email, message: "Проверьте email и введите код подтверждения." });
  } catch (error) {
    if (createdUserId) {
      await store.deleteUser(createdUserId).catch(() => undefined);
    }
    if (error instanceof UserAlreadyExistsError) {
      return res.status(409).json({ error: error.message });
    }
    console.error("Registration failed");
    return res.status(503).json({ error: "Не удалось создать аккаунт или отправить код подтверждения" });
  }
});

app.post("/api/auth/login", async (req, res) => {
  if (await rateLimitedLogin(req, res)) return;
  const body = (req.body || {}) as Record<string, unknown>;
  const email = normalizeEmail(body.email ?? body.username);
  const legacyUsername = body.email === undefined && typeof body.username === "string" ? body.username.trim().toLowerCase() : "";
  const password = typeof body.password === "string" ? body.password : "";
  if ((!email && !/^[a-z0-9_.-]{3,32}$/.test(legacyUsername)) || !password) {
    return res.status(400).json({ error: "Введите email и пароль" });
  }
  let user;
  try {
    user = email ? await store.getUserByEmail(email) : await store.getUserByName(legacyUsername);
  } catch (error) {
    console.error("Login lookup failed:", error instanceof Error ? error.message : "unknown error");
    return res.status(503).json({ error: "Сервис входа временно недоступен." });
  }
  if (!user || !verifyPassword(password, user.passwordHash)) {
    return res.status(401).json({ error: "Неверный email или пароль" });
  }
  if (user.email && user.emailVerifiedAt === null) {
    return res.status(403).json({ error: "Подтвердите email кодом из письма перед входом", code: "EMAIL_NOT_VERIFIED" });
  }
  await clearLoginAttempts(req.ip || "unknown");
  try {
    res.json({ success: true, session: await establishSession(req, res, user.id, user.username, user.email) });
  } catch (error) {
    console.error("Session creation failed:", error instanceof Error ? error.message : "unknown error");
    return res.status(503).json({ error: "Не удалось создать сессию. Повторите попытку." });
  }
});

async function consumeEmailCodeLimit(req: express.Request, email: string): Promise<boolean> {
  if (store instanceof PostgresPersistence) {
    try {
      return await store.consumeRateLimitsAtomically([
        { scope: "email-code-ip", bucketKey: hashToken(req.ip || "unknown"), limit: EMAIL_CODE_LIMIT, windowMs: EMAIL_CODE_WINDOW_MS },
        { scope: "email-code-email", bucketKey: hashToken(email), limit: EMAIL_CODE_LIMIT, windowMs: EMAIL_CODE_WINDOW_MS },
      ]);
    } catch {
      return false;
    }
  }
  const now = Date.now();
  const keys = [`ip:${req.ip || "unknown"}`, `email:${email}`];
  for (const key of keys) {
    const current = emailCodeAttempts.get(key);
    if (current && now - current.startedAt < EMAIL_CODE_WINDOW_MS && current.count >= EMAIL_CODE_LIMIT) return false;
  }
  for (const key of keys) {
    const current = emailCodeAttempts.get(key);
    const window = !current || now - current.startedAt >= EMAIL_CODE_WINDOW_MS ? { count: 0, startedAt: now } : current;
    window.count += 1; emailCodeAttempts.set(key, window);
  }
  return true;
}

async function consumeEmailVerifyLimit(req: express.Request, email: string): Promise<boolean> {
  if (store instanceof PostgresPersistence) {
    try {
      return await store.consumeRateLimitsAtomically([
        { scope: "email-verify-ip", bucketKey: hashToken(req.ip || "unknown"), limit: EMAIL_VERIFY_LIMIT, windowMs: EMAIL_CODE_WINDOW_MS },
        { scope: "email-verify-email", bucketKey: hashToken(email), limit: EMAIL_VERIFY_LIMIT, windowMs: EMAIL_CODE_WINDOW_MS },
      ]);
    } catch {
      return false;
    }
  }
  const now = Date.now();
  const keys = [`verify-ip:${req.ip || "unknown"}`, `verify-email:${email}`];
  for (const key of keys) {
    const current = emailCodeAttempts.get(key);
    if (current && now - current.startedAt < EMAIL_CODE_WINDOW_MS && current.count >= EMAIL_VERIFY_LIMIT) return false;
  }
  for (const key of keys) {
    const current = emailCodeAttempts.get(key);
    const window = !current || now - current.startedAt >= EMAIL_CODE_WINDOW_MS ? { count: 0, startedAt: now } : current;
    window.count += 1; emailCodeAttempts.set(key, window);
  }
  return true;
}

async function sendEmailCode(email: string, code: string, purpose: "login" | "password_reset" = "login"): Promise<void> {
  const captureFile = process.env.EMAIL_CODE_CAPTURE_FILE?.trim();
  if (process.env.NODE_ENV === "test" && captureFile) {
    fs.mkdirSync(path.dirname(captureFile), { recursive: true });
    fs.appendFileSync(captureFile, JSON.stringify({ email, code, createdAt: new Date().toISOString() }) + "\n", "utf8");
    return;
  }
  const apiKey = process.env.RESEND_API_KEY?.trim();
  const from = process.env.EMAIL_FROM?.trim();
  if (!apiKey || !from) throw new Error("Email provider is not configured");
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST", headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({ from, to: [email], subject: purpose === "login" ? "Ваш код входа в GarageAI" : "Восстановление пароля GarageAI", text: "Код для " + (purpose === "login" ? "входа" : "сброса пароля") + ": " + code + ". Он действует " + Math.floor(EMAIL_CODE_TTL_MS / 60000) + " минут." }),
  });
  if (!response.ok) throw new Error("Email provider rejected the request");
}

function emailDeliveryConfigured(): boolean {
  return Boolean(process.env.RESEND_API_KEY?.trim() && process.env.EMAIL_FROM?.trim());
}

app.post(["/api/auth/email/request", "/api/auth/email/request-code"], async (req, res) => {
  const email = normalizeEmail(req.body?.email);
  if (!email) return res.status(400).json({ error: "Введите корректный email" });
  if (!(await consumeEmailCodeLimit(req, email))) {
    res.setHeader("Retry-After", "900");
    return res.status(429).json({ error: "Слишком много запросов. Повторите позже." });
  }
  try {
    if (!process.env.RESEND_API_KEY?.trim() || !process.env.EMAIL_FROM?.trim()) {
      return res.status(503).json({ error: "Сервис отправки кода временно недоступен." });
    }
    const user = store instanceof PostgresPersistence ? await store.getUserByEmail(email) : store.getUserByEmail(email);
    if (user) {
      await issueEmailChallenge(user.id, email);
    }
    return res.json({ success: true, message: "Если аккаунт существует, код отправлен на email." });
  } catch (error) {
    console.error("Email code request failed");
    return res.status(503).json({ error: "Сервис отправки кода временно недоступен." });
  }
});

app.post(["/api/auth/email/verify", "/api/auth/email/verify-code"], async (req, res) => {
  const email = normalizeEmail(req.body?.email);
  const code = typeof req.body?.code === "string" ? req.body.code.trim() : "";
  if (!email || !/^\d{6}$/.test(code)) return res.status(400).json({ error: "Введите email и шестизначный код" });
  if (!(await consumeEmailVerifyLimit(req, email))) {
    res.setHeader("Retry-After", "900");
    return res.status(429).json({ error: "Слишком много попыток. Повторите позже." });
  }
  try {
    const user = store instanceof PostgresPersistence ? await store.getUserByEmail(email) : store.getUserByEmail(email);
    if (!user) return res.status(401).json({ error: "Неверный или просроченный код" });
    const secret = process.env.EMAIL_CODE_SECRET?.trim();
    if (!secret) return res.status(503).json({ error: "Сервис входа временно недоступен." });
    const accepted = await store.verifyEmailChallenge(user.id, code, secret);
    if (!accepted) {
      return res.status(401).json({ error: "Неверный или просроченный код" });
    }
    if (user.emailVerifiedAt === null) await store.markEmailVerified(user.id);
    return res.json({ success: true, session: await establishSession(req, res, user.id, user.username, user.email) });
  } catch {
    return res.status(503).json({ error: "Сервис входа временно недоступен." });
  }
});

app.post("/api/auth/password/reset/request", async (req, res) => {
  const email = normalizeEmail(req.body?.email);
  if (!email) return res.status(400).json({ error: "Введите корректный email" });
  if (!(await consumeEmailCodeLimit(req, email))) {
    res.setHeader("Retry-After", "900");
    return res.status(429).json({ error: "Слишком много запросов. Повторите позже." });
  }
  if (!emailDeliveryConfigured() || !process.env.EMAIL_CODE_SECRET?.trim()) {
    return res.status(503).json({ error: "Восстановление пароля временно недоступно." });
  }
  try {
    const user = store instanceof PostgresPersistence ? await store.getUserByEmail(email) : store.getUserByEmail(email);
    if (user) await issueEmailChallenge(user.id, email, "password_reset");
    return res.json({ success: true, message: "Если аккаунт с таким email существует, код восстановления отправлен." });
  } catch {
    console.error("Password reset request failed");
    return res.status(503).json({ error: "Восстановление пароля временно недоступно." });
  }
});

app.post("/api/auth/password/reset/confirm", async (req, res) => {
  const email = normalizeEmail(req.body?.email);
  const code = typeof req.body?.code === "string" ? req.body.code.trim() : "";
  const password = typeof req.body?.password === "string" ? req.body.password : "";
  if (!email || !/^\d{6}$/.test(code)) return res.status(400).json({ error: "Введите email и шестизначный код" });
  if (password.length < 8 || password.length > 200) return res.status(400).json({ error: "Пароль должен содержать от 8 до 200 символов" });
  if (!(await consumeEmailVerifyLimit(req, email))) {
    res.setHeader("Retry-After", "900");
    return res.status(429).json({ error: "Слишком много попыток. Повторите позже." });
  }
  try {
    const user = store instanceof PostgresPersistence ? await store.getUserByEmail(email) : store.getUserByEmail(email);
    if (!user || user.emailVerifiedAt === null) return res.status(400).json({ error: "Неверный или просроченный код" });
    const secret = process.env.EMAIL_CODE_SECRET?.trim();
    if (!secret) return res.status(503).json({ error: "Восстановление пароля временно недоступно." });
    const accepted = store instanceof PostgresPersistence
      ? await store.resetPasswordWithEmailChallenge(user.id, code, secret, hashPassword(password))
      : await store.resetPasswordWithEmailChallenge(user.id, code, secret, hashPassword(password));
    if (!accepted) return res.status(400).json({ error: "Неверный или просроченный код" });
    if (store instanceof PostgresPersistence) {
      // Password, one-time code and active sessions are updated atomically by the repository.
    } else {
      const now = Date.now();
      for (const session of sessions.values()) {
        if (session.userId === user.id && !session.revokedAt) session.revokedAt = now;
      }
      await persistSessions();
    }
    return res.json({ success: true, message: "Пароль изменён. Войдите с новым паролем." });
  } catch {
    return res.status(503).json({ error: "Восстановление пароля временно недоступно." });
  }
});

app.post("/api/auth/logout", async (req, res) => {
  try {
    const session = await getSession(req);
    if (session) {
      if (store instanceof PostgresPersistence) await store.revokeSession(session.tokenHash, Date.now());
      else {
        session.revokedAt = Date.now();
        await persistSessions();
      }
    }
    res.setHeader("Set-Cookie", clearSessionCookie());
    res.json({ success: true });
  } catch (error) {
    console.error("Logout failed:", error instanceof Error ? error.message : "unknown error");
    return res.status(503).json({ error: "Не удалось завершить сессию. Повторите попытку." });
  }
});

/**
 * Deletes only the authenticated owner's account. CSRF and the current password
 * are both required, so a browser session alone cannot trigger irreversible data
 * removal. PostgreSQL cascades the garage/session/challenge rows; JSON mode
 * removes the matching local records and all active process sessions.
 */
app.delete("/api/auth/account", async (req, res) => {
  try {
    const context = currentContext();
    const password = typeof req.body?.password === "string" ? req.body.password : "";
    if (!password) return res.status(400).json({ error: "Введите текущий пароль для удаления аккаунта" });
    const user = await store.getUserById(context.userId);
    if (!user || !verifyPassword(password, user.passwordHash)) {
      return res.status(403).json({ error: "Неверный пароль" });
    }

    const deleted = await store.deleteUser(context.userId);
    if (!deleted) return res.status(404).json({ error: "Аккаунт не найден" });
    if (!(store instanceof PostgresPersistence)) {
      for (const [tokenHash, session] of sessions) {
        if (session.userId === context.userId) sessions.delete(tokenHash);
      }
      await persistSessions();
    }
    res.setHeader("Set-Cookie", clearSessionCookie());
    return res.json({ success: true });
  } catch (error) {
    console.error("Account deletion failed:", error instanceof Error ? error.message : "unknown error");
    return res.status(503).json({ error: "Не удалось удалить аккаунт. Повторите попытку." });
  }
});

app.get("/api/auth/session", async (req, res) => {
  try {
    const session = await getSession(req);
    if (!session) return res.status(401).json({ error: "Сессия не найдена" });
    const user = await store.getUserById(session.userId);
    if (!user) return res.status(401).json({ error: "Аккаунт не найден" });

    // Скользящее продление сессии при активной работе.
    if (session.expiresAt - Date.now() < SESSION_RENEW_THRESHOLD_MS) {
      const token = crypto.randomBytes(32).toString("base64url");
      const previousHash = session.tokenHash;
      session.tokenHash = hashToken(token);
      session.expiresAt = Date.now() + SESSION_TTL_MS;
      session.csrfSecret = crypto.randomBytes(24).toString("base64url");
      if (store instanceof PostgresPersistence) {
        await store.rotateSession(previousHash, session, Date.now());
      } else {
        sessions.delete(previousHash);
        sessions.set(session.tokenHash, session);
        await persistSessions();
      }
      res.setHeader("Set-Cookie", sessionCookie(token, SESSION_TTL_MS));
    }
    return res.json({ username: user.username, email: user.email, csrfToken: session.csrfSecret });
  } catch (error) {
    console.error("Session lookup failed:", error instanceof Error ? error.message : "unknown error");
    return res.status(503).json({ error: "Не удалось проверить сессию. Повторите попытку." });
  }
});

// Backup, Export, and Restore API (только для владельца гаража)
// ---------------------------------------------------------------------------

app.get("/api/backup/export", requireAuth, (req, res) => {
  const requestedVehicleId = req.query.vehicleId;
  const hasArraySelector = Object.keys(req.query).some((key) => key.startsWith("vehicleId["));
  if (hasArraySelector || (requestedVehicleId !== undefined && (
    typeof requestedVehicleId !== "string"
    || !requestedVehicleId.trim()
    || !dbMemory.vehicles.some((vehicle) => vehicle.id === requestedVehicleId)
  ))) {
    return res.status(404).json({ error: "Автомобиль не найден" });
  }
  const vehicleId = requestedVehicleId;
  const exported = vehicleId ? {
    ...dbMemory,
    vehicles: dbMemory.vehicles.filter((vehicle) => vehicle.id === vehicleId),
    reminders: dbMemory.reminders.filter((record) => record.vehicleId === vehicleId),
    serviceRecords: dbMemory.serviceRecords.filter((record) => record.vehicleId === vehicleId),
    fuelRecords: dbMemory.fuelRecords.filter((record) => record.vehicleId === vehicleId),
    oemSchedules: dbMemory.oemSchedules.filter((record) => record.vehicleId === vehicleId),
    garageParts: dbMemory.garageParts.filter((record) => record.vehicleId === vehicleId || record.vehicleId === "all"),
    toFixTasks: dbMemory.toFixTasks.filter((record) => record.vehicleId === vehicleId),
    tuningStages: dbMemory.tuningStages.filter((record) => record.vehicleId === vehicleId),
  } : dbMemory;
  res.setHeader("Content-Disposition", `attachment; filename="Garage AI_backup_${Date.now()}.json"`);
  res.setHeader("Content-Type", "application/json");
  res.json(exported);
});

app.post("/api/backup/import", requireAuth, async (req, res) => {
  try {
    const imported = { ...validateGarageBackup(req.body), lastUpdated: new Date().toISOString() };
    Object.assign(currentContext().garage, imported);

    if (!(await saveDatabase())) return;
    res.json({ success: true, message: "Данные успешно импортированы", counts: {
      vehicles: dbMemory.vehicles.length,
      services: dbMemory.serviceRecords.length,
    }});
  } catch (err: any) {
    res.status(400).json({ error: err.message || "Ошибка импорта" });
  }
});

app.post("/api/backup/reset", requireAuth, async (_req, res) => {
  Object.assign(currentContext().garage, emptyGarage());
  if (!(await saveDatabase())) return;
  res.json({ success: true, message: "Данные текущего гаража очищены", data: dbMemory });
});

// ---------------------------------------------------------------------------
// AI Diagnostic & Gemini Endpoints
// ---------------------------------------------------------------------------

// Private ADK multi-agent orchestration proxy. Global /api auth and CSRF
// middleware protect this endpoint; Cloud Run IAM plus X-Agents-Token protect
// the upstream service.
const ALLOWED_AGENT_NAMES = new Set([
  "architect",
  "developer",
  "qa",
  "ops",
  "argon_reviewer",
  "carbon_reviewer",
  "neon_reviewer",
  "hydrogen_reviewer",
  "orchestrator",
]);
const ALLOWED_AGENT_MODELS = new Set([
  "gemini-pro-orchestrator",
  "gemini-4-carbon",
  "gemini-4-carbon-high",
  "gemini-4-carbon-medium",
  "gemini-4-carbon-low",
  "gemini-4-argon",
  "gemini-4-argon-high",
  "gemini-4-argon-medium",
  "gemini-4-argon-low",
  "gemini-4-neon",
  "gemini-4-neon-xhigh",
  "gemini-4-neon-high",
  "gemini-4-neon-medium",
  "gemini-4-neon-low",
  "gemini-4-hydrogen",
  "gemini-4-hydrogen-high",
  "gemini-4-hydrogen-medium",
  "gemini-4-hydrogen-low",
  "gemini-3.8-flash",
  "gemini-3.8-flash-high",
  "gemini-3.8-flash-medium",
  "gemini-3.8-flash-low",
  "gemini-3.7-flash",
  "gemini-3.7-flash-high",
  "gemini-3.7-flash-medium",
  "gemini-3.7-flash-low",
  "gemini-3.6-flash",
  "gemini-3.6-flash-high",
  "gemini-3.6-flash-medium",
  "gemini-3.6-flash-low",
  "gemini-3.1-pro",
  "gemini-3.1-pro-high",
  "gemini-3.1-pro-low",
  "gemini-2.5-pro",
  "gemini-2.5-flash",
]);
const MAX_AGENTS_PER_RUN = 3;

async function requireAgentServiceAccess(req: express.Request, res: express.Response, next: express.NextFunction) {
  try {
    if (!process.env.AGENTS_SERVICE_URL?.trim() || !process.env.AGENTS_API_TOKEN?.trim()) {
      return res.status(503).json({ error: "AI-агенты не настроены на сервере." });
    }

    const session = await getSession(req);
    const user = session ? await store.getUserById(session.userId) : undefined;
    if (!user) return res.status(401).json({ error: "Требуется вход в аккаунт" });

    const allowlist = (process.env.AGENTS_ALLOWED_USERNAMES || "")
      .split(",")
      .map((username) => username.trim().toLowerCase())
      .filter(Boolean);
    if (process.env.NODE_ENV === "production" && allowlist.length === 0) {
      return res.status(503).json({ error: "Для AI-агентов не настроен allowlist администраторов." });
    }
    const allowedByUsername = allowlist.includes(user.username.trim().toLowerCase());
    const allowedByEmail = Boolean(user.emailVerifiedAt && user.email && allowlist.includes(user.email.trim().toLowerCase()));
    if (allowlist.length > 0 && !allowedByUsername && !allowedByEmail) {
      return res.status(403).json({ error: "Запуск AI-агентов разрешён только администратору проекта." });
    }

    return enforceAiRateLimit(req, res, next);
  } catch (error) {
    console.error("Agent authorization failed:", error instanceof Error ? error.message : "unknown error");
    return res.status(503).json({ error: "Не удалось проверить доступ к AI-агентам." });
  }
}

app.post("/api/agents/run", requireAgentServiceAccess, async (req, res) => {
  const body = req.body && typeof req.body === "object" && !Array.isArray(req.body)
    ? req.body as Record<string, unknown>
    : {};
  const task = typeof body.task === "string" ? body.task.trim() : "";
  if (task.length < 3 || task.length > 8000) {
    return res.status(400).json({ error: "Задача должна содержать от 3 до 8000 символов." });
  }

  let agents: string[] | undefined;
  if (body.agents !== undefined) {
    if (
      !Array.isArray(body.agents) ||
      body.agents.length === 0 ||
      body.agents.length > MAX_AGENTS_PER_RUN ||
      body.agents.some((agent) => typeof agent !== "string" || !ALLOWED_AGENT_NAMES.has(agent)) ||
      new Set(body.agents).size !== body.agents.length
    ) {
      return res.status(400).json({ error: "Список AI-агентов содержит неизвестные или повторяющиеся значения." });
    }
    agents = body.agents as string[];
  }

  let model: string | undefined;
  if (body.model !== undefined && body.model !== null && body.model !== "") {
    if (typeof body.model !== "string" || !ALLOWED_AGENT_MODELS.has(body.model.trim())) {
      return res.status(400).json({ error: "Выбрана неподдерживаемая модель ИИ для агентов." });
    }
    model = body.model.trim();
  }

  try {
    const result = await runAgentService(process.env, { task, agents, ...(model ? { model } : {}) }, fetch, requestContext.getStore()?.userId);
    return res.json(result);
  } catch (error) {
    if (error instanceof AgentServiceClientError) {
      if (error.statusCode === 429) {
        if (error.retryAfter) res.setHeader("Retry-After", error.retryAfter);
        return res.status(429).json({ error: "Слишком много запросов к AI-агентам. Повторите позже." });
      }
      if (error.statusCode === 503) {
        return res.status(503).json({ error: error.message });
      }
      if (error.statusCode === 504) {
        return res.status(504).json({ error: "AI-агенты не успели ответить. Повторите попытку позже." });
      }
    }
    console.error("Agent service request failed:", error instanceof Error ? error.message : "unknown error");
    return res.status(502).json({ error: "AI-агенты временно недоступны." });
  }
});

// 1. Diagnostic Assistant
app.post("/api/ai/diagnose", enforceAiRateLimit, async (req, res) => {
  try {
    const rawProblem = asTrimmedString(
      req.body.problemDescription || req.body.symptoms,
      4_000,
    );
    const detectedObdCodes = extractObdCodes(rawProblem, req.body.obdCodes);
    const conditionTags: string[] = Array.isArray(req.body.conditionTags)
      ? req.body.conditionTags
          .slice(0, 6)
          .map((item: unknown) => asTrimmedString(item, 60))
          .filter(Boolean)
      : [];
    const problemDescription = rawProblem || (detectedObdCodes.length > 0 ? `Коды ошибок OBD-II: ${detectedObdCodes.join(", ")}` : "");
    const rawVehicle: Record<string, unknown> =
      req.body.vehicle && typeof req.body.vehicle === "object" && !Array.isArray(req.body.vehicle)
        ? req.body.vehicle
        : {
            id: req.body.vehicleId,
            make: req.body.make,
            model: req.body.model,
            generation: req.body.generation,
            market: req.body.market,
            year: req.body.year,
            engine: req.body.engine,
            currentMileage: req.body.currentMileage,
            transmission: req.body.transmission,
            fuelType: req.body.fuelType,
            driveType: req.body.driveType,
          };
    const vehicle = rawVehicle;
    const userNotes = asTrimmedString(req.body.userNotes, 2_000);
    const rawRecentHistory = req.body.recentHistory ||
      (Array.isArray(req.body.serviceHistory) ? JSON.stringify(req.body.serviceHistory) : req.body.serviceHistory);
    const recentHistory = asTrimmedString(rawRecentHistory, 8_000);
    const currentMileage = asNonNegativeNumber(vehicle.currentMileage, 1_000_000_000);
    const vehicleMake = asTrimmedString(vehicle.make, 80);
    const vehicleModel = asTrimmedString(vehicle.model, 120);
    const vehicleGeneration = asTrimmedString(vehicle.generation, 120);
    const vehicleMarket = asTrimmedString(vehicle.market, 24);
    const vehicleEngine = asTrimmedString(vehicle.engine, 120);
    const vehicleTransmission = asTrimmedString(vehicle.transmission, 80);
    const vehicleDriveType = asTrimmedString(vehicle.driveType, 80);
    const vehicleYear = isValidYear(vehicle.year) ? String(Number(vehicle.year)) : "";

    if (!problemDescription || typeof problemDescription !== "string") {
      return res
        .status(400)
        .json({ error: "Необходимо описать проблему, симптом или указать код ошибки OBD-II." });
    }

    const obdEntries = lookupObdCodes(detectedObdCodes);
    const enrichedQuery = [
      problemDescription,
      ...conditionTags,
      ...obdEntries.map((entry) => `${entry.code} ${entry.searchKeywords}`),
    ]
      .filter(Boolean)
      .join(" ");

    const confirmedVehicle = resolveConfirmedGroundingVehicle(dbMemory.vehicles, vehicle);
    const confirmedMarket = confirmedVehicle?.market;
    const knowledgeContext = searchKnowledge(enrichedQuery, {
      brand: vehicleMake || undefined,
      model: vehicleModel || undefined,
      generation: vehicleGeneration || undefined,
      market: confirmedMarket,
      yearStart: vehicleYear ? Number(vehicleYear) : undefined,
      yearEnd: vehicleYear ? Number(vehicleYear) : undefined,
      engine: vehicleEngine || undefined,
      transmission: vehicleTransmission || undefined,
      driveType: vehicleDriveType || undefined,
    }, undefined, { matchPolicy: "exact_configuration" }).slice(0, 5);
    const recommendationContext = getVehicleRecommendations({
      make: vehicleMake, model: vehicleModel, generation: vehicleGeneration, market: confirmedMarket,
      year: vehicleYear ? Number(vehicleYear) : undefined, engine: vehicleEngine, transmission: vehicleTransmission,
      fuelType: asTrimmedString(vehicle.fuelType, 80), driveType: vehicleDriveType, currentMileage: currentMileage ?? 0,
    }, enrichedQuery, undefined, { matchPolicy: "exact_configuration" }).slice(0, 5);
    const currentUserId = requestContext.getStore()?.userId ?? null;
    const numericDiagnosticYear = vehicleYear ? Number(vehicleYear) : null;
    const [uploadedManualChunks, nhtsaSafetyContext] = await Promise.all([
      vehicleMake && vehicleModel
        ? searchScopedManualChunks({
            userId: currentUserId,
            make: vehicleMake,
            model: vehicleModel,
            year: numericDiagnosticYear,
            engine: vehicleEngine || undefined,
            transmission: vehicleTransmission || undefined,
            query: enrichedQuery,
            limit: 4,
          }).catch(() => {
            console.warn("Diagnostic manual lookup unavailable");
            return [];
          })
        : Promise.resolve([]),
      vehicleMake && vehicleModel && numericDiagnosticYear && (!vehicleMarket || vehicleMarket.toUpperCase() === "US")
        ? fetchNhtsaSafetySnapshot({
            make: vehicleMake,
            model: vehicleModel,
            year: numericDiagnosticYear,
          })
        : Promise.resolve(null),
    ]);
    const nhtsaSafetyBlock = nhtsaSafetyContext
      ? [
          nhtsaSafetyContext.recallsStatus === "unavailable"
            ? "Отзывные кампании: проверить не удалось; отсутствие кампаний не подтверждено."
            : nhtsaSafetyContext.recallsCount > 0
              ? `Отзывные кампании (${nhtsaSafetyContext.recallsCount}): ${nhtsaSafetyContext.recalls.map((r) => `${r.campaignNumber} [${r.component}]${r.parkIt ? " [STOP/Park It]" : ""}`).join("; ")}`
              : "Отзывных кампаний NHTSA по этой марке, модели и году не найдено.",
          nhtsaSafetyContext.complaintsStatus === "unavailable"
            ? "Жалобы владельцев: проверить не удалось."
            : nhtsaSafetyContext.complaintsCount > 0
              ? `Жалобы владельцев (${nhtsaSafetyContext.complaintsCount}): ${nhtsaSafetyContext.topComplaintComponents.map((c) => `${c.component} (${c.count})`).join("; ")}`
              : "Жалоб владельцев NHTSA по этой марке, модели и году не найдено.",
          "NHTSA: поиск по марке, модели и году; не утверждай применимость к конкретному VIN.",
        ].join("\n")
      : "Данные NHTSA не проверялись: нет пригодных параметров автомобиля.";
    const exactManualRecommendations = recommendationContext.filter((item) =>
      item.evidenceType === "vehicle_document_excerpt" && item.knowledgeLevel === "configuration"
    );
    const knowledgeSources = [
      ...mapManualChunksToKnowledgeSources(uploadedManualChunks, `${vehicleMake} ${vehicleModel}`),
      ...recommendationContext.map((item) => ({
        evidenceType: item.evidenceType || "general_guidance",
        title: item.title,
        documentName: item.citation?.documentName,
        locator: item.citation?.locator,
        sourceUrl: item.citation?.sourceUrl || item.sources[0]?.url,
        applicability: item.applicability,
      })),
    ];
    const retrievedRecommendations = recommendationContext.length
      ? recommendationContext.map((item) => "[" + item.risk + "; " + item.evidenceType + "] " + item.title + ": " + item.text + " (Источники: " + item.sources.map((source) => source.title + " — " + source.url).join("; ") + (item.citation ? "; " + item.citation.locator + "; SHA-256 " + item.citation.documentHash : "") + ")").join("\n")
      : "Подходящих правил для запроса нет.";
    const uploadedManualContext = uploadedManualChunks.map((chunk) =>
      `Загруженное руководство (${chunk.manualTitle}, стр. ${chunk.pageNumber}; полная применимость не подтверждена): ${chunk.content}`
    ).join("\n");
    const exactLines = [
      ...exactManualRecommendations.map((item) => item.text + " (Документ: " + (item.citation?.documentName || item.sources[0]?.title || item.title) + "; " + (item.citation?.locator || "раздел не указан") + ".)"),
    ];
    const exactManualContext = exactLines.length
      ? exactLines.join("\n")
      : "Точной выдержки руководства для всей конфигурации автомобиля в базе нет. Не выдавай общие правила за заводские данные.";
    const retrievedContext = knowledgeContext.length
      ? knowledgeContext.map((item) => `[${item.metadata.category}] ${item.text} (Источник: ${item.metadata.source}${item.citation ? "; " + item.citation.locator + "; SHA-256 " + item.citation.documentHash : ""})`).join("\n")
      : "Подходящих подтверждённых фрагментов локальной базы нет. Не выдавай предположения за факт.";

    const prompt = `Ты — ведущий профессиональный автомеханик и диагност в сервисной системе "Garage AI Rev".
Твоя задача: по профилю автомобиля, пробегу, истории обслуживания и симптомам предложить гипотезы и безопасную последовательность проверок. Это предварительная оценка, не подтверждённый диагноз и не замена осмотру специалиста. Не выдумывай статистическую точность, цены, артикулы или доказательства.

ДАННЫЕ АВТОМОБИЛЯ:
- Марка и модель: ${vehicleMake || "Не указана"} ${vehicleModel} (${vehicleGeneration})
- Рынок спецификации: ${vehicleMarket || "Не указан"}${vehicleMarket && !confirmedMarket ? " (не подтверждён для заводских данных)" : ""}
- Год выпуска: ${vehicleYear || "Не указан"}
- Текущий пробег: ${currentMileage !== null ? currentMileage.toLocaleString("ru-RU") + " км" : "Не указан"}
- Двигатель / КПП: ${vehicleEngine || "Стандарт"} / ${vehicleTransmission || "Стандарт"}
- Тип топлива: ${asTrimmedString(vehicle.fuelType, 80) || "Не указан"}
- Тип привода: ${vehicleDriveType || "Стандарт"}

ИСТОРИЯ ПРЕДЫДУЩИХ ОБСЛУЖИВАНИЙ:
${recentHistory || "Ранее зафиксированных записей нет или стандартное ТО."}

ОПИСАНИЕ СИМПТОМОВ / ЖАЛОБА ВЛАДЕЛЬЦА:
"${problemDescription}"
${detectedObdCodes.length > 0 ? `КОДЫ ОШИБОК OBD-II (DTC): ${obdEntries.map((e) => `${e.code} (${e.meaning})`).join("; ")}` : ""}
${conditionTags.length > 0 ? `УСЛОВИЯ ПРОЯВЛЕНИЯ: ${conditionTags.join(", ")}` : ""}
${userNotes ? `Дополнительные примечания: ${userNotes}` : ""}

РЕЛЕВАНТНЫЙ КОНТЕКСТ KNOWLEDGE BASE (RAG):
${retrievedContext}

ПРАКТИЧЕСКИЕ РЕКОМЕНДАЦИИ ИЗ РЕЕСТРА ПУБЛИЧНЫХ ИСТОЧНИКОВ И ВЫДЕРЖЕК РУКОВОДСТВА:
${retrievedRecommendations}
Если источник имеет тип make_guidance или model_series_guidance, используй его только как низкоуверенную справочную подсказку, не как подтверждённую частоту поломок.

ТОЧНЫЕ ВЫДЕРЖКИ РУКОВОДСТВА ДЛЯ ЭТОЙ КОНФИГУРАЦИИ:
${exactManualContext}

Загруженные материалы для справки, не точное руководство для комплектации:
${uploadedManualContext || "Нет доступных фрагментов."}
Не используй загруженный материал как подтверждение норм, интервалов и совместимости.

ОФИЦИАЛЬНЫЕ ОТЗЫВНЫЕ КАМПАНИИ И ЖАЛОБЫ (NHTSA):
${nhtsaSafetyBlock}

Правила: сведения с evidenceType=vehicle_document_excerpt считаются применимыми только к указанной конфигурации и должны пересказываться с сохранением ссылки на раздел/страницу. Сведения с evidenceType=general_guidance являются общими и не могут выдавать точные объёмы, интервалы, моменты затяжки или совместимость деталей. Отделяй подтверждённые сведения от диагностических гипотез; для тормозов, рулевого управления, перегрева, топлива, двигателя и подушек безопасности явно указывай уровень риска. Если точной выдержки руководства нет, скажи это прямо и направь к официальному руководству или на СТО.

Сформируй ответ в формате JSON строго по следующей схеме:
{
  "primaryDiagnosis": "Краткое название наиболее вероятной неисправности",
  "summary": "краткий профессиональный вывод (1-2 предложения)",
  "urgency": "high" | "medium" | "low",
  "safetyAssessment": "оценка риска для безопасности движения",
  "likelyCauses": [
    { "cause": "проверяемая диагностическая гипотеза" }
  ],
  "possibleCauses": [
    {
      "cause": "название причины",
      "explanation": "подробное объяснение механизма неисправности",
      "checkMethod": "как проверить в гараже или на СТО"
    }
  ],
  "diagnosticSteps": ["шаг 1 проверки", "шаг 2", "шаг 3"],
  "mechanicTip": "совет мастера для владельца именно этого кузова/модели/мотора",
  "proTip": "совет мастера",
  "knowledgeSources": []
}`;

    const fallbackInput = {
      vehicleMake,
      vehicleModel,
      vehicleYear,
      problemDescription,
      obdCodes: detectedObdCodes,
      conditionTags,
      uploadedManualChunks,
      knowledgeSources,
      nhtsaSafetyContext,
    };

    // The user-entered make/description cannot establish an ECU-specific
    // definition. Do not let generation invent one from the code string.
    if (obdEntries.some((entry) => entry.scope === "manufacturer_unverified")) {
      return res.json(buildDiagnosticFallbackResponse({
        ...fallbackInput,
        fallbackReason: "unverified_oem",
      }));
    }

    if (!hasTextAiConfiguration(process.env)) {
      return res.json(buildDiagnosticFallbackResponse({
        ...fallbackInput,
        fallbackReason: "missing_config",
      }));
    }

    try {
      const responseText = await generateAiJsonText(prompt, "GarageAI Diagnostics");
      const parsed = parseJsonSafely(responseText, {});
      if (!validateDiagnosticResult(parsed)) {
        return res.json(buildDiagnosticFallbackResponse({
          ...fallbackInput,
          fallbackReason: "provider_error",
        }));
      }
      return res.json({
        ...applyDiagnosticSafetyFloor(fallbackInput, sanitizeDiagnosticResult(parsed)),
        knowledgeSources,
        ...(nhtsaSafetyContext ? { nhtsaSafetyContext } : {}),
        detectedObdCodes,
        analysisMode: "ai_llm",
      });
    } catch {
      return res.json(buildDiagnosticFallbackResponse({
        ...fallbackInput,
        fallbackReason: "provider_error",
      }));
    }
  } catch (error: any) {
    console.error("Diagnostic AI request failed");
    res.status(500).json({
      error: "Не удалось провести AI-диагностику.",
    });
  }
});

// 2. Receipt OCR Scanner
app.post("/api/ai/scan-receipt", requireOcrAccess, async (req, res) => {
  try {
    const { imageBase64, mimeType, receiptText } = req.body;
    if (typeof receiptText === "string" && receiptText.trim()) {
      if (receiptText.length > 12_000) return res.status(413).json({ error: "Текст чека слишком большой" });
      if (imageBase64 !== "" || mimeType !== "text/plain") return res.status(400).json({ error: "Некорректный текст PDF-чека" });
      const parsed: Record<string, any> = getOpenRouterConfig("receipt").key
        ? await requestOpenRouterReceiptFields(receiptText.slice(0, 12_000)).catch(() => ({}))
        : {};
      if (parsed.notReceipt === true) return res.status(422).json({ error: "Не удалось распознать чек или подтверждение покупки. Загрузите фото чека." });
      const rejection = getReceiptContentRejection(receiptText, parsed);
      if (rejection) return res.status(422).json({ error: rejection === "inappropriate" ? "Документ содержит недопустимое содержимое. Загрузите фото чека." : "Не удалось распознать чек или подтверждение покупки. Загрузите фото чека." });
      const { rawText, ...result } = parseReceiptText(receiptText.slice(0, 12_000), parsed);
      return res.json(result);
    }

    if (typeof imageBase64 !== "string" || !imageBase64) {
      return res.status(400).json({ error: "Изображение чека не предоставлено." });
    }
    if (imageBase64.length > 9_000_000) {
      return res.status(413).json({ error: "Изображение чека слишком большое" });
    }

    // Detect MIME type from data URI if present
    let detectedMime = "image/jpeg";
    const mimeMatch = imageBase64.match(/^data:([a-zA-Z0-9+/.-]+);base64,/);
    if (mimeMatch) {
      detectedMime = mimeMatch[1];
    } else if (mimeType) {
      detectedMime = mimeType;
    }

    // Gemini requires supported image types (jpeg, png, webp, heic)
    let supportedMime = detectedMime;
    if (detectedMime.includes("png")) supportedMime = "image/png";
    else if (detectedMime.includes("webp")) supportedMime = "image/webp";
    else if (detectedMime.includes("svg")) supportedMime = "image/png"; // fallback container
    else supportedMime = "image/jpeg";

    const cleanBase64 = imageBase64
      .replace(/^data:[a-zA-Z0-9+/.-]+;base64,/, "")
      .replace(/^data:image\/\w+;base64,/, "")
      .trim();
    if (!/^[A-Za-z0-9+/]*={0,2}$/.test(cleanBase64) || cleanBase64.length % 4 === 1) {
      return res.status(400).json({ error: "Некорректное base64-изображение" });
    }
    const decodedImage = Buffer.from(cleanBase64, "base64");
    if (decodedImage.length === 0) {
      return res.status(400).json({ error: "Пустое изображение чека" });
    }

    const fiscal = await decodeFiscalReceiptQr(decodedImage).catch(() => null);
    const sendReceipt = (fields: Record<string, unknown>, text = "") => {
      const rejection = getReceiptContentRejection(text, fields);
      if (rejection) {
        return res.status(422).json({ error: rejection === "inappropriate" ? "Документ содержит недопустимое содержимое. Загрузите фото чека." : "Не удалось распознать чек или подтверждение покупки. Загрузите фото чека." });
      }
      const bank = fiscal ? null : parseBankReceiptText(text);
      const result = bank ? { ...fields, ...bank } : fields;
      const refund = fiscal ? fiscal.operation === "refund"
        : result.operation === "refund" || isReceiptRefund(text) ||
          (typeof result.description === "string" && isReceiptRefund(result.description));
      return res.json({
        ...result,
        merchantName: normalizeReceiptMerchant(result.merchantName),
        date: fiscal?.date ?? normalizeReceiptDate(result.date),
        totalAmount: fiscal?.totalAmount ?? normalizeReceiptAmount(result.totalAmount),
        operation: fiscal?.operation ?? (refund ? "refund" : "expense"),
      });
    };
    const localReceipt = async () => {
      const prepared = await prepareDocumentImage(decodedImage);
      const local = await recognizeDocumentImage(prepared[0].image, "sparse");
      const { rawText, ...fields } = parseLocalReceiptText(local.text);
      return sendReceipt(fields, rawText);
    };

    const receiptPrompt = `Проанализируй фото чека, заказ-наряда или документа банка по операции.
Игнорируй кнопки и подписи приложения вокруг документа (например, «Закрыть»). Для документа банка возьми продавца из описания операции и дату из строки операции. Если операция отменена или это возврат, укажи refund. Если изображение не является чеком, заказ-нарядом или подтверждением покупки, верни {"notReceipt": true}. Продукты и бытовые покупки не классифицируй как автозапчасти. Для отсутствующих полей верни null. Не возвращай реквизиты карты, ФИО и банковские реквизиты.
Верни JSON со структурой:
{
  "merchantName": "название СТО, АЗС или магазина" | null,
  "date": "дата в формате YYYY-MM-DD" | null,
  "operation": "expense" | "refund",
  "totalAmount": 12500,
  "category": "repair" | "fuel" | "parts" | "wash" | "tires" | "tuning" | "other",
  "description": "краткое общее описание чека",
  "fuelDetails": { "fuelType": "АИ-95" | "ДТ" | null, "liters": 45.2, "pricePerLiter": 58.4 },
  "works": [{ "description": "Замена масла ДВС", "cost": 1500 }],
  "parts": [{ "name": "Масло моторное 5W-40", "brand": "Motul", "partNumber": "102784", "quantity": 1, "price": 5400 }],
  "notes": "важные примечания"
}`;
    const documentReceiptId = process.env.DOCUMENT_AI_RECEIPT_PROCESSOR_ID;
    if (documentReceiptId && process.env.GOOGLE_CLOUD_PROJECT) {
      try {
        const doc = await processWithDocumentAi(decodedImage, supportedMime, documentReceiptId);
        const entities = (doc?.entities || []) as Array<{ type?: string; mentionText?: string; normalizedValue?: { text?: string; moneyValue?: { currencyCode?: string; units?: string; nanos?: number } } }>;
        const totalEntity = entities.find(item => (item.type || "").toLowerCase().includes("total_amount"));
        const totalText = documentEntityValue(entities, ["total_amount", "total"]);
        const totalAmount = totalEntity?.normalizedValue?.moneyValue?.units
          ? Number(totalEntity.normalizedValue.moneyValue.units) + Number(totalEntity.normalizedValue.moneyValue.nanos || 0) / 1e9
          : totalText ? Number(String(totalText).replace(/[^0-9.,-]/g, "").replace(",", ".")) : null;
        const docText = doc?.text || "";
        const localFields = parseLocalReceiptText(docText);
        const googleResult = {
          merchantName: normalizeReceiptMerchant(documentEntityValue(entities, ["supplier_name", "merchant_name", "supplier"])) ?? localFields.merchantName,
          date: normalizeReceiptDate(documentEntityValue(entities, ["receipt_date", "date"])) ?? localFields.date,
          totalAmount: normalizeReceiptAmount(totalAmount) ?? localFields.totalAmount,
          category: "other",
          description: localFields.description,
          works: localFields.works,
          parts: localFields.parts,
          ...(localFields.vin ? { vin: localFields.vin } : {}),
          ...(localFields.licensePlate ? { licensePlate: localFields.licensePlate } : {}),
          _source: "google-document-ai",
        };
        const initialClassification = classifyReceiptText(docText, googleResult.category);
        const mergedFuelDetails =
          initialClassification.fuelDetails || localFields.fuelDetails
            ? {
                fuelType: initialClassification.fuelDetails?.fuelType ?? localFields.fuelDetails?.fuelType ?? null,
                liters: initialClassification.fuelDetails?.liters ?? localFields.fuelDetails?.liters ?? null,
                pricePerLiter: initialClassification.fuelDetails?.pricePerLiter ?? localFields.fuelDetails?.pricePerLiter ?? null,
              }
            : undefined;
        if (isReceiptRefund(docText) || (!fiscal && parseBankReceiptText(docText))) {
          return sendReceipt(googleResult, docText);
        }
        if (doc?.text && getOpenRouterConfig("receipt").key) {
          try {
            const refined = await requestOpenRouterReceiptFields(doc.text);
            const classification = classifyReceiptText(docText, refined.category || initialClassification.category);
            return sendReceipt({
              ...googleResult,
              merchantName: normalizeReceiptMerchant(refined.merchantName) ?? googleResult.merchantName,
              date: normalizeReceiptDate(refined.date) ?? googleResult.date,
              totalAmount: normalizeReceiptAmount(refined.totalAmount) ?? googleResult.totalAmount,
              ...classification,
              fuelDetails: classification.fuelDetails ?? mergedFuelDetails ?? refined.fuelDetails,
              description: refined.description || googleResult.description,
              notes: refined.notes,
              _source: "google-document-ai+openrouter-text",
            }, docText);
          }
          catch { console.warn("OpenRouter receipt refinement failed; using Google result"); }
        }
        return sendReceipt({
          ...googleResult,
          ...initialClassification,
          ...(mergedFuelDetails ? { fuelDetails: mergedFuelDetails } : {}),
        }, docText);
      } catch { console.warn("Document AI receipt failed, using vision fallback"); }
    }
    const hasReceiptOpenRouter = Boolean(process.env.OPENROUTER_RECEIPT_API_KEY || process.env.OPENROUTER_API_KEY);
    if (!hasReceiptOpenRouter && !hasGeminiConfiguration(process.env) && !documentReceiptId) {
      return await localReceipt();
    }
    let responseText = "";
    try {
      responseText = hasReceiptOpenRouter
        ? await requestOpenRouterVision(cleanBase64, supportedMime, receiptPrompt, "receipt")
        : await Promise.race([
            getAi().models.generateContent({
              model: GEMINI_MODEL,
              contents: { parts: [{ inlineData: { data: cleanBase64, mimeType: supportedMime } }, { text: receiptPrompt }] },
              config: { responseMimeType: "application/json" },
            }).then((result) => result.text || ""),
            new Promise<string>((_, reject) => setTimeout(() => reject(new Error("Receipt vision timeout")), 15_000)),
          ]);
    } catch {
      // A configured provider can still be unavailable for the selected model
      // or region. Keep the basic scanner usable through local OCR and expose
      // only the safe source marker to the client.
      console.warn("Receipt vision provider unavailable; using local OCR fallback");
      return await localReceipt();
    }
    if (!responseText.trim()) {
      return await localReceipt();
    }
    const parsed = parseJsonSafely(responseText, null);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return await localReceipt();
    const parsedRecord = parsed as Record<string, unknown>;
    if (parsedRecord.notReceipt === true) {
      return res.status(422).json({ error: "Не удалось распознать чек или подтверждение покупки. Загрузите фото чека." });
    }
    const classification = classifyReceiptText(
      `${responseText}\n${JSON.stringify(parsed)}`,
      parsedRecord.category,
    );
    sendReceipt({
      ...parsedRecord,
      category: classification.category,
      ...(classification.fuelDetails && !("fuelDetails" in parsedRecord)
        ? { fuelDetails: classification.fuelDetails }
        : {}),
    });
  } catch (error: any) {
    console.error("Receipt OCR failed");
    res.status(500).json({
      error: "Не удалось распознать чек.",
    });
  }
});

// 2a. Structured OCR for Russian vehicle registration and title documents
app.post("/api/ai/scan-vehicle-document", requireOcrAccess, async (req, res) => {
  try {
    const { imageBase64, mimeType } = req.body;
    if (typeof imageBase64 !== "string" || !imageBase64) return res.status(400).json({ error: "Изображение СТС не предоставлено." });
    if (imageBase64.length > 9_000_000) return res.status(413).json({ error: "Изображение СТС слишком большое." });
    const detectedMime = imageBase64.match(/^data:([^;]+);base64,/)?.[1] || mimeType || "image/jpeg";
    const cleanBase64 = imageBase64.replace(/^data:[^;]+;base64,/, "").trim();
    if (!/^[A-Za-z0-9+/]*={0,2}$/.test(cleanBase64) || cleanBase64.length % 4 === 1) return res.status(400).json({ error: "Некорректное изображение СТС." });
    const decodedImage = Buffer.from(cleanBase64, "base64");
    if (decodedImage.length === 0) return res.status(400).json({ error: "Пустое изображение СТС." });

    let docText = "";
    const documentOcrId =
      process.env.DOCUMENT_AI_OCR_PROCESSOR_ID || process.env.DOCUMENT_AI_DOCUMENT_PROCESSOR_ID;
    if (documentOcrId && process.env.GOOGLE_CLOUD_PROJECT) {
      try {
        const doc = await processWithDocumentAi(decodedImage, detectedMime, documentOcrId);
        if (doc?.text) docText = doc.text;
      } catch {
        console.warn("Document AI vehicle OCR failed, falling back to vision/local OCR");
      }
    }

    const docParsed = docText ? parseVehicleDocumentText(docText) : null;
    if (docParsed && (docParsed.vin || docParsed.licensePlate || docParsed.stsNumber)) {
      return res.json(normalizeVehicleDocumentResult({ ...docParsed, _source: "google-document-ai" }, docText));
    }

    const prompt = [
      "Ты высокоточный OCR автомобильных документов России и ЕАЭС.",
      "Сначала определи тип документа: СТС (свидетельство о регистрации), ПТС/ЭПТС (паспорт транспортного средства), ТТС (таможенный документ о транспортном средстве) или VIN без документа. Верни documentType: sts, pts, tts, vin или unknown.",
      "Распознай все видимые данные. Используй только то, что напечатано на фото, ничего не додумывай. Если изображение не относится к транспортному средству и не содержит ни VIN, ни госномера, верни documentType unknown и пустые поля.",
      "Верни только JSON. Для отсутствующих или нечитабельных полей используй null.",
      JSON.stringify({ documentType: "unknown", make: null, model: null, generation: null, year: null, licensePlate: null, vin: null, engine: null, engineDisplacementCc: null, enginePowerKw: null, enginePowerHp: null, fuelType: null, bodyType: null, maxMassKg: null, massKg: null, seats: null, registrationDate: null, stsNumber: null, stsIssueDate: null, confidence: { make: 0, model: 0, year: 0, licensePlate: 0, vin: 0 }, rawText: null }),
      "Для СТС: A — госномер; B и I — даты; D.1 — марка; D.2/D.3 — модель; E — VIN; P.1 — объём двигателя в см³; P.2 — мощность в кВт; P.3 — топливо; F.1/F.2 — допустимая масса; G — масса без нагрузки; S.1 — количество мест. Для ПТС/ЭПТС/ТТС считывай те же значения только по явным подписям/полям документа.",
      "Дату верни в формате YYYY-MM-DD. Мощность в л.с. вычисляй из кВт только если P.2 прочитано уверенно. Не подменяй VIN номером свидетельства."
    ].join("\n");

    const hasDocOpenRouter = Boolean(getOpenRouterConfig("document").key);
    if (hasDocOpenRouter || hasGeminiConfiguration(process.env)) {
      try {
        let responseText = "";
        if (hasDocOpenRouter) {
          responseText = await requestOpenRouterVision(imageBase64, detectedMime, prompt, "document");
        } else {
          const tiles = await prepareVisionDocumentTiles(decodedImage);
          const imageParts = tiles.map((tile) => ({ inlineData: { data: tile.base64, mimeType: tile.mimeType } }));
          responseText = await Promise.race([
            getAi().models.generateContent({
              model: GEMINI_MODEL,
              contents: { parts: [...imageParts, { text: prompt }] },
              config: { responseMimeType: "application/json" },
            }).then((result) => result.text || ""),
            new Promise<string>((_, reject) => setTimeout(() => reject(new Error("Vehicle document vision timeout")), 15_000)),
          ]);
        }
        const parsed = parseJsonSafely<Record<string, unknown> | null>(responseText, null);
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          return res.json(
            normalizeVehicleDocumentResult(
              { ...parsed, _source: hasDocOpenRouter ? "openrouter-vision" : "gemini-vision" },
              docText
            )
          );
        }
      } catch {
        console.warn("Vehicle document vision provider unavailable; falling back to local OCR");
      }
    }

    if (docParsed && (docParsed.make || docParsed.model || docParsed.year || docParsed.engineDisplacementCc)) {
      return res.json(normalizeVehicleDocumentResult({ ...docParsed, _source: "google-document-ai" }, docText));
    }

    // Local Tesseract OCR fallback (runs clean pass, and binary contrast pass if VIN/plate still missing)
    const prepared = await prepareDocumentImage(decodedImage);
    const localClean = await recognizeDocumentImage(prepared[0].image, "sparse");
    let mergedLocalText = mergeOcrText(docText, localClean.text);
    let localParsed = parseVehicleDocumentText(mergedLocalText);
    if ((!localParsed.vin || !localParsed.licensePlate) && prepared[1]) {
      const localBinary = await recognizeDocumentImage(prepared[1].image, "sparse");
      mergedLocalText = mergeOcrText(mergedLocalText, localBinary.text);
      localParsed = parseVehicleDocumentText(mergedLocalText);
    }
    return res.json(normalizeVehicleDocumentResult({ ...localParsed, _source: "local-tesseract" }, mergedLocalText));
  } catch {
    console.error("Vehicle document OCR failed");
    return res.status(500).json({ error: "Не удалось распознать СТС." });
  }
});

// 2b. Full document OCR with image preprocessing and local OCR fallback
app.post("/api/ai/scan-document", requireOcrAccess, async (req, res) => {
  try {
    const { imageBase64, mimeType } = req.body;
    if (typeof imageBase64 !== "string" || !imageBase64) return res.status(400).json({ error: "Изображение документа не предоставлено." });
    if (imageBase64.length > 9_000_000) return res.status(413).json({ error: "Изображение документа слишком большое." });
    const detectedMime = imageBase64.match(/^data:([^;]+);base64,/)?.[1] || mimeType || "image/jpeg";
    const cleanBase64 = imageBase64.replace(/^data:[^;]+;base64,/, "").trim();
    if (!/^[A-Za-z0-9+/]*={0,2}$/.test(cleanBase64) || cleanBase64.length % 4 === 1) return res.status(400).json({ error: "Некорректное base64-изображение." });
    if (Buffer.from(cleanBase64, "base64").length === 0) return res.status(400).json({ error: "Пустое изображение документа." });
    const prepared = await prepareDocumentImage(Buffer.from(cleanBase64, "base64"));
    const documentOcrId =
      process.env.DOCUMENT_AI_OCR_PROCESSOR_ID || process.env.DOCUMENT_AI_DOCUMENT_PROCESSOR_ID;
    if (documentOcrId && process.env.GOOGLE_CLOUD_PROJECT) {
      try {
        const doc = await processWithDocumentAi(Buffer.from(cleanBase64, "base64"), detectedMime, documentOcrId);
        if (doc?.text) {
          let refinedText: string | null = null;
          let refinementWarning: string | null = null;
          if (OPENROUTER_DOCUMENT_REFINEMENT_ENABLED && getOpenRouterConfig("document").key) {
            try { refinedText = await requestOpenRouterDocumentRefinement(doc.text); }
            catch (error: any) { refinementWarning = error?.message || "OpenRouter refinement failed"; }
          }
          const text = mergeOcrText(doc.text, refinedText || "");
          return res.json({ text, sources: { vision: doc.text, local: "", google: doc.text, refined: refinedText }, preprocessing: { variants: ["google-document-ai", ...(refinedText ? ["openrouter-text-refinement"] : [])], mimeType: detectedMime }, warning: refinementWarning });
        }
      } catch (error) { console.warn("Document AI OCR failed, using fallback:", error); }
    }
    const local = await recognizeDocumentImage(prepared[0].image, "sparse");
    let vision = "";
    let visionError: string | null = null;
    if (process.env.OPENROUTER_DOCUMENT_API_KEY || process.env.OPENROUTER_API_KEY) {
      try { vision = await requestOpenRouterDocumentText(prepared[0].image.toString("base64"), "image/png"); } catch (error: any) { visionError = error?.message || "Document vision OCR failed"; }
    }
    const text = mergeOcrText(vision, local.text);
    res.json({ text, sources: { vision: vision || null, local: local.text, confidence: local.confidence }, preprocessing: { variants: prepared.map(item => item.name), mimeType: detectedMime }, warning: visionError });
  } catch (error: any) {
    console.error("Document OCR error:", error);
    res.status(500).json({ error: "Не удалось распознать документ." });
  }
});

// 3. OEM Factory Schedule Generator
app.post("/api/ai/oem-schedule", requireTextAiAccess, async (req, res) => {
  try {
    const { make, model, generation, year, engine, fuelType, transmission } = req.body;
    const safeMake = normalizePartLookupText(make, 80);
    const safeModel = normalizePartLookupText(model, 120);
    const safeGeneration = normalizePartLookupText(generation, 80);
    const numericYear = Number(year);
    if (!safeMake || !safeModel || !Number.isInteger(numericYear) || numericYear < 1900 || numericYear > 2100) {
      return res.status(400).json({ error: "Для OEM-регламента укажите марку, модель и корректный год выпуска." });
    }
    const safeEngine = normalizePartLookupText(engine, 120);
    const safeFuelType = normalizePartLookupText(fuelType, 40);
    const safeTransmission = normalizePartLookupText(transmission, 80);
    const currentUserId = requestContext.getStore()?.userId ?? null;
    const manualChunks = await searchScopedManualChunks({
      userId: currentUserId,
      make: safeMake,
      model: safeModel,
      year: numericYear,
      engine: safeEngine || undefined,
      transmission: safeTransmission || undefined,
      query: safeGeneration ? `${safeGeneration} регламент ТО интервал замена масло фильтр свечи жидкость` : "регламент ТО интервал замена масло фильтр свечи жидкость",
      limit: 5,
    });
    const manualExcerptsText = manualChunks.length > 0
      ? `\nСправочные фрагменты загруженных документов (полная применимость не подтверждена):\n${manualChunks.map((c) => `[${c.manualTitle}, стр. ${c.pageNumber}] ${c.content}`).join("\n")}\n`
      : "";

    const prompt = `Сформируй регламент заводского технического обслуживания (OEM Service Schedule) для автомобиля:
- Марка: ${safeMake}
- Модель: ${safeModel}${safeGeneration ? `\n- Поколение: ${safeGeneration}` : ""}
- Год выпуска: ${numericYear}
- Двигатель / модификация: ${safeEngine || "Стандартный двигатель"}
- Тип топлива: ${safeFuelType || "Бензин"}${safeTransmission ? `\n- КПП: ${safeTransmission}` : ""}
${manualExcerptsText}
Не представляй сгенерированный результат как официальный регламент. Загруженные документы не подтверждают рынок и комплектацию: не выводи из них неподтверждённые интервалы, нормы и спецификации. Сверка с официальным руководством для автомобиля обязательна.
Сформируй JSON со следующими полями:
{
  "recommendationSummary": "общее описание регламента, например 'Интервал ТО: 10 000 км или 12 месяцев'",
  "oilSpec": "рекомендуемая вязкость и допуск масла, например '5W-30 API SP / ILSAC GF-6'",
  "oilVolumeLiters": 4.4,
  "items": [
    {
      "id": "engine-oil",
      "title": "Моторное масло и масляный фильтр",
      "category": "ТО и замена жидкостей",
      "intervalKm": 10000,
      "intervalMonths": 12,
      "description": "краткий совет по регламенту",
      "oemPartHint": "совет по артикулам или характеристикам"
    }
  ],
  "criticalWeakPoints": [
    "1-3 известных слабых места или особенности регламента для этой модели"
  ]
}`;

    const responseText = await generateAiJsonText(prompt, "GarageAI OEM Schedule");
    const parsed = parseJsonSafely(responseText, null);
    const normalized = normalizeOemScheduleResponse(parsed);
    if (!normalized) {
      return res.status(502).json({ error: "Сервис OEM-регламента вернул некорректный ответ." });
    }
    res.json({
      ...normalized,
      confidence: "ai_fallback",
      knowledgeSources: mapManualChunksToKnowledgeSources(manualChunks, `${safeMake} ${safeModel}`),
    });
  } catch (error: any) {
    console.error("OEM schedule error:", error);
    res.status(500).json({
      error: "Не удалось загрузить OEM-регламент.",
    });
  }
});

// 3b. Manual-Grounded AI Recommendations & Q&A
app.post("/api/ai/manual-recommendations", enforceAiRateLimit, async (req, res) => {
  try {
    const body = req.body && typeof req.body === "object" && !Array.isArray(req.body) ? req.body : {};
    const rawVehicle = body.vehicle && typeof body.vehicle === "object" && !Array.isArray(body.vehicle)
      ? (body.vehicle as Record<string, unknown>)
      : null;
    const safeMake = normalizePartLookupText(rawVehicle?.make, 80);
    const safeModel = normalizePartLookupText(rawVehicle?.model, 120);
    if (!safeMake || !safeModel) {
      return res.status(400).json({ error: "Укажите марку и модель автомобиля." });
    }
    const numericYear = Number(rawVehicle?.year);
    const validYear = Number.isInteger(numericYear) && numericYear >= 1900 && numericYear <= 2100 ? numericYear : undefined;
    const drivingConditions = body.drivingConditions === "severe" ? "severe" : "normal";
    const question = normalizePartLookupText(body.question, 400);
    const serviceHistory = Array.isArray(body.serviceHistory)
      ? body.serviceHistory
          .filter((item: unknown) => item && typeof item === "object" && !Array.isArray(item))
          .slice(0, 8)
          .map((item: any) => ({
            date: normalizePartLookupText(item.date, 20),
            mileage: Number(item.mileage) || 0,
            title: normalizePartLookupText(item.title, 120),
            category: normalizePartLookupText(item.category, 60) as any,
          }))
      : [];

    const manuals = await discoverVehicleManuals({
      make: safeMake,
      model: safeModel,
      year: validYear ?? null,
    });
    const currentUserId = requestContext.getStore()?.userId ?? null;
    const uploadedChunks = await searchScopedManualChunks({
      userId: currentUserId,
      make: safeMake,
      model: safeModel,
      year: validYear ?? null,
      engine: normalizePartLookupText(rawVehicle?.engine, 120) || undefined,
      transmission: normalizePartLookupText(rawVehicle?.transmission, 80) || undefined,
      query: question || "ТО масло жидкости интервалы замена свечи",
      limit: 6,
    });

    const { prompt, catalogMatchesCount, catalogContext } = buildManualRecommendationPrompt({
      vehicle: {
        make: safeMake,
        model: safeModel,
        generation: normalizePartLookupText(rawVehicle?.generation, 80) || undefined,
        market: normalizePartLookupText(rawVehicle?.market, 40) || undefined,
        year: validYear,
        engine: normalizePartLookupText(rawVehicle?.engine, 120) || undefined,
        transmission: normalizePartLookupText(rawVehicle?.transmission, 80) || undefined,
        fuelType: normalizePartLookupText(rawVehicle?.fuelType, 40) || undefined,
        currentMileage: Number.isFinite(Number(rawVehicle?.currentMileage)) ? Number(rawVehicle?.currentMileage) : undefined,
      },
      drivingConditions,
      question,
      serviceHistory,
      manuals,
      uploadedChunks,
    });

    if (!hasTextAiConfiguration(process.env)) {
      return res.json(buildManualRecommendationFallback({
        drivingConditions,
        question,
        manuals,
        uploadedChunks,
        catalogContext,
        catalogMatchesCount,
        reason: "missing_config",
      }));
    }

    try {
      const responseText = await generateAiJsonText(prompt, "GarageAI Manual Recommendations");
      const parsed = parseJsonSafely(responseText, null);
      const normalized = normalizeManualRecommendationsResponse(parsed, {
        drivingConditions,
        manuals,
        catalogMatchesCount,
        mode: "ai_grounded",
      });
      if (!normalized) {
        return res.json(buildManualRecommendationFallback({
          drivingConditions,
          question,
          manuals,
          uploadedChunks,
          catalogContext,
          catalogMatchesCount,
          reason: "provider_error",
        }));
      }
      return res.json(normalized);
    } catch (aiError) {
      console.error("Manual recommendations AI fallback:", aiError instanceof Error ? aiError.message : "unknown");
      return res.json(buildManualRecommendationFallback({
        drivingConditions,
        question,
        manuals,
        uploadedChunks,
        catalogContext,
        catalogMatchesCount,
        reason: "provider_error",
      }));
    }
  } catch (error) {
    console.error("Manual recommendations error:", error instanceof Error ? error.message : "unknown");
    return res.status(500).json({ error: "Не удалось сформировать рекомендации по инструкции." });
  }
});

// 3c. Vehicle Manual PDF Ingestion & Management (RAG Corpus)
app.get("/api/manuals", requireAuth, async (req, res) => {
  const userId = requestContext.getStore()?.userId ?? null;
  const make = normalizePartLookupText(req.query.make, 80) || undefined;
  const model = normalizePartLookupText(req.query.model, 120) || undefined;
  const manuals = await listScopedManuals({ userId, make, model });
  return res.json({ manuals });
});

async function ingestManualPagesWithAiSpecs(input: {
  userId: string;
  make: string;
  model: string;
  generation?: string | null;
  year?: number | null;
  engine?: string | null;
  transmission?: string | null;
  title: string;
  fileName?: string | null;
  pages: Array<{ pageNumber: number; text: string }>;
}) {
  let structuredSpecs = emptyManualSpecs();
  if (hasTextAiConfiguration(process.env)) {
    try {
      const previewChunks = chunkManualPages("preview", input.pages).slice(0, 40);
      if (previewChunks.length > 0) {
        const extractPrompt = buildManualSpecsExtractionPrompt({
          make: input.make,
          model: input.model,
          year: input.year ?? null,
          engine: input.engine || undefined,
          chunks: previewChunks,
        });
        const aiText = await generateAiJsonText(extractPrompt, "GarageAI Manual Specs Extract");
        structuredSpecs = normalizeExtractedManualSpecs(parseJsonSafely(aiText, null));
      }
    } catch {
      // Keep empty specs on AI error; chunked RAG still succeeds deterministically.
    }
  }

  return ingestScopedManual({
    userId: input.userId,
    make: input.make,
    model: input.model,
    generation: input.generation || null,
    yearFrom: input.year ? input.year - 3 : null,
    yearTo: input.year ? input.year + 3 : null,
    engine: input.engine || null,
    transmission: input.transmission || null,
    title: input.title,
    fileName: input.fileName || null,
    pages: input.pages,
    structuredSpecs,
  });
}

app.post("/api/manuals/ingest", requireAuth, async (req, res) => {
  try {
    const userId = requestContext.getStore()?.userId;
    if (!userId) return res.status(401).json({ error: "Требуется вход в аккаунт" });
    const body = req.body && typeof req.body === "object" && !Array.isArray(req.body) ? req.body : {};
    const rawVehicle = body.vehicle && typeof body.vehicle === "object" && !Array.isArray(body.vehicle)
      ? (body.vehicle as Record<string, unknown>)
      : {};
    const make = normalizePartLookupText(rawVehicle.make, 80);
    const model = normalizePartLookupText(rawVehicle.model, 120);
    if (!make || !model) {
      return res.status(400).json({ error: "Укажите марку и модель автомобиля." });
    }
    const rawPages = Array.isArray(body.pages) ? body.pages : [];
    const pages = rawPages
      .filter((p: unknown) => p && typeof p === "object" && !Array.isArray(p))
      .slice(0, 300)
      .map((p: any) => ({
        pageNumber: Number(p.pageNumber),
        text: typeof p.text === "string" ? p.text.slice(0, 12_000) : "",
      }))
      .filter((p: { pageNumber: number; text: string }) => Number.isInteger(p.pageNumber) && p.pageNumber >= 1 && p.text.trim().length >= 25);

    if (pages.length === 0) {
      return res.status(400).json({ error: "Не переданы текстовые страницы инструкции." });
    }

    const numericYear = Number(rawVehicle.year);
    const validYear = Number.isInteger(numericYear) && numericYear >= 1950 && numericYear <= 2100 ? numericYear : null;
    const manual = await ingestManualPagesWithAiSpecs({
      userId,
      make,
      model,
      generation: normalizePartLookupText(rawVehicle.generation, 80) || null,
      year: validYear,
      engine: normalizePartLookupText(rawVehicle.engine, 120) || null,
      transmission: normalizePartLookupText(rawVehicle.transmission, 80) || null,
      title: normalizePartLookupText(body.title, 180) || `${make} ${model} Руководство`,
      fileName: normalizePartLookupText(body.fileName, 140) || null,
      pages,
    });

    return res.status(201).json({ manual });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Не удалось проиндексировать инструкцию.";
    return res.status(400).json({ error: message });
  }
});

app.post("/api/manuals/import-archive", requireAuth, enforceAiRateLimit, async (req, res) => {
  try {
    const userId = requestContext.getStore()?.userId;
    if (!userId) return res.status(401).json({ error: "Требуется вход в аккаунт" });
    const body = req.body && typeof req.body === "object" && !Array.isArray(req.body) ? req.body : {};
    const identifier = normalizePartLookupText(body.identifier, 120);
    const rawVehicle = body.vehicle && typeof body.vehicle === "object" && !Array.isArray(body.vehicle)
      ? (body.vehicle as Record<string, unknown>)
      : {};
    const make = normalizePartLookupText(rawVehicle.make, 80);
    const model = normalizePartLookupText(rawVehicle.model, 120);
    if (!identifier || !make || !model) {
      return res.status(400).json({ error: "Укажите идентификатор архива, марку и модель автомобиля." });
    }

    const fetched = await fetchInternetArchiveManualPages(identifier);
    const numericYear = Number(rawVehicle.year);
    const validYear = Number.isInteger(numericYear) && numericYear >= 1950 && numericYear <= 2100 ? numericYear : null;
    const manual = await ingestManualPagesWithAiSpecs({
      userId,
      make,
      model,
      generation: normalizePartLookupText(rawVehicle.generation, 80) || null,
      year: validYear,
      engine: normalizePartLookupText(rawVehicle.engine, 120) || null,
      transmission: normalizePartLookupText(rawVehicle.transmission, 80) || null,
      title: normalizePartLookupText(body.title, 180) || fetched.title || `${make} ${model} (Archive)`,
      fileName: fetched.fileName,
      pages: fetched.pages,
    });

    return res.status(201).json({ manual });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Не удалось импортировать руководство из Internet Archive.";
    return res.status(400).json({ error: message });
  }
});

app.get("/api/manuals/:id/chunks", requireAuth, async (req, res) => {
  const userId = requestContext.getStore()?.userId ?? null;
  const manualId = normalizePartLookupText(req.params.id, 64);
  if (!manualId) {
    return res.status(400).json({ error: "Некорректный идентификатор инструкции" });
  }
  const query = normalizePartLookupText(req.query.q, 160) || undefined;
  const limit = Number(req.query.limit) || 8;
  const chunks = await getScopedManualChunks({ userId, manualId, query, limit });
  if (chunks === null) {
    return res.status(404).json({ error: "Инструкция не найдена" });
  }
  return res.json({ chunks });
});

app.delete("/api/manuals/:id", requireAuth, async (req, res) => {
  const userId = requestContext.getStore()?.userId;
  if (!userId) return res.status(401).json({ error: "Требуется вход в аккаунт" });
  const manualId = normalizePartLookupText(req.params.id, 64);
  if (!manualId || !(await deleteScopedManual(userId, manualId))) {
    return res.status(404).json({ error: "Инструкция не найдена" });
  }
  return res.json({ deleted: true });
});

// 3d. Deep AI Estimate / Work Order Audit (checks OEM specs, manual chunks & service history)
app.post("/api/ai/audit-estimate", enforceAiRateLimit, async (req, res) => {
  try {
    const body = req.body && typeof req.body === "object" && !Array.isArray(req.body) ? req.body : {};
    const rawVehicle = body.vehicle && typeof body.vehicle === "object" && !Array.isArray(body.vehicle)
      ? (body.vehicle as Record<string, unknown>)
      : {};
    const rawEstimate = body.estimate && typeof body.estimate === "object" && !Array.isArray(body.estimate)
      ? (body.estimate as Record<string, unknown>)
      : null;
    if (!rawEstimate) {
      return res.status(400).json({ error: "Данные сметы СТО не переданы." });
    }

    const vehicle = {
      make: normalizePartLookupText(rawVehicle.make, 80),
      model: normalizePartLookupText(rawVehicle.model, 120),
      year: isValidYear(rawVehicle.year) ? Number(rawVehicle.year) : undefined,
      generation: normalizePartLookupText(rawVehicle.generation, 80) || undefined,
      market: normalizePartLookupText(rawVehicle.market, 40) || undefined,
      engine: normalizePartLookupText(rawVehicle.engine, 120) || undefined,
      transmission: normalizePartLookupText(rawVehicle.transmission, 80) || undefined,
      driveType: normalizePartLookupText(rawVehicle.driveType, 80) || undefined,
      fuelType: normalizePartLookupText(rawVehicle.fuelType, 40) || undefined,
      currentMileage: asStrictNonNegativeNumber(rawVehicle.currentMileage) ?? undefined,
    };
    const numberField = (value: unknown) =>
      typeof value === "number" || (typeof value === "string" && value.trim())
        ? asStrictNonNegativeNumber(value) ?? undefined
        : undefined;
    const estimate = {
      title: normalizePartLookupText(rawEstimate.title, 160),
      totalCost: numberField(rawEstimate.totalCost),
      works: Array.isArray(rawEstimate.works) ? rawEstimate.works.slice(0, 20).map((w) => ({
        description: normalizePartLookupText(w?.description, 160),
        cost: numberField(w?.cost),
      })) : [],
      parts: Array.isArray(rawEstimate.parts) ? rawEstimate.parts.slice(0, 20).map((p) => ({
        name: normalizePartLookupText(p?.name, 140),
        brand: normalizePartLookupText(p?.brand, 60),
        partNumber: normalizePartLookupText(p?.partNumber, 40),
        quantity: numberField(p?.quantity),
        unitPrice: numberField(p?.unitPrice ?? p?.price),
      })) : [],
    };
    const searchQuery = [
      estimate.title,
      ...estimate.works.map((w) => w.description),
      ...estimate.parts.map((p) => p.name),
    ].filter(Boolean).join(" ").slice(0, 300);

    const confirmedVehicle = resolveConfirmedGroundingVehicle(dbMemory.vehicles, rawVehicle);
    const evidence = searchQuery && confirmedVehicle ? getVehicleRecommendations(confirmedVehicle, searchQuery, undefined, { matchPolicy: "exact_configuration" })
      .filter((item) => item.evidenceType === "vehicle_document_excerpt" && item.knowledgeLevel === "configuration" && item.citation)
      .slice(0, 5)
      .map((item, index) => ({
        id: `source-${index + 1}`,
        reference: `${item.citation?.documentName || item.title} · ${item.citation?.locator}`,
        content: item.text,
      })) : [];
    // An owner's uploaded file is a reference lead, not verified evidence for an
    // external model. Expose its page in this owner's response but never send it.
    const manualReferenceLeads = vehicle.make && vehicle.model && searchQuery
      ? (await searchScopedManualChunks({
          userId: requestContext.getStore()?.userId ?? null,
          make: vehicle.make,
          model: vehicle.model,
          year: vehicle.year ?? null,
          engine: vehicle.engine,
          transmission: vehicle.transmission,
          query: searchQuery,
          limit: 5,
        }).catch(() => [])).map((c) => `${c.manualTitle} · Стр. ${c.pageNumber}`)
      : [];

    const result = await auditEstimateWithEvidence({ vehicle, estimate, evidence }, {
      manualReferenceLeads,
      ...(hasTextAiConfiguration(process.env) ? {
        generate: async (prompt) => parseJsonSafely(await generateAiJsonText(prompt, "GarageAI Estimate Audit"), null),
      } : {}),
    });
    return res.json(result);
  } catch (error) {
    console.error("Estimate audit failed");
    return res.status(500).json({ error: "Не удалось выполнить AI-аудит сметы." });
  }
});

// 4. Smart Spare Part Cross-Reference & Advisor
app.post("/api/ai/part-lookup", requireTextAiAccess, async (req, res) => {
  try {
    const { partName, vehicle, partNumber } = req.body;
    const safePartName = normalizePartLookupText(partName, 160);
    if (!safePartName || !vehicle || typeof vehicle !== "object" || Array.isArray(vehicle)) {
      return res.status(400).json({ error: "Укажите деталь и автомобиль для подбора." });
    }
    const safeVehicle = vehicle as Record<string, unknown>;
    const safeMake = normalizePartLookupText(safeVehicle.make, 80);
    const safeModel = normalizePartLookupText(safeVehicle.model, 120);
    if (!safeMake || !safeModel) {
      return res.status(400).json({ error: "Для подбора детали нужны марка и модель автомобиля." });
    }
    const safeGeneration = normalizePartLookupText(safeVehicle.generation, 120);
    const safeVehicleYear = Number(safeVehicle.year);
    const safeEngine = normalizePartLookupText(safeVehicle.engine, 120);
    const safePartNumber = normalizePartLookupText(partNumber, 80);

    const prompt = `Ты — эксперт по подбору автозапчастей и кросс-номеров (каталоги TecDoc, EPC).
Автомобиль: ${safeMake} ${safeModel} ${safeGeneration} (${Number.isFinite(safeVehicleYear) ? safeVehicleYear : ""}), двигатель: ${safeEngine}.
Запрос детали: "${safePartName}" ${safePartNumber ? `(Артикул: ${safePartNumber})` : ""}

Предоставь рекомендации по артикулам и производителям в формате JSON:
{
  "standardName": "Точное наименование узла",
  "oemArticle": "Оригинальный каталожный номер (OEM)",
  "recommendedBrands": [
    {
      "tier": "Премиум / Поставщик конвейера",
      "brand": "название бренда (например Lemförder, Mann, Brembo, NGK, Denso)",
      "partNumber": "артикул кросса",
      "approxPriceRub": "ориентировочная цена в рублях",
      "rating": "Оригинальное качество / Лучший выбор"
    },
    {
      "tier": "Качественный дубликат",
      "brand": "название бренда (например CTR, Hi-Q, Filtron, TRW, Kayaba)",
      "partNumber": "артикул кросса",
      "approxPriceRub": "ориентировочная цена в рублях",
      "rating": "Оптимальное соотношение цена/качество"
    }
  ],
  "replacementTip": "Важная техническая тонкость при установке (момент затяжки, замена сопутствующих прокладок/болтов)",
  "intervalsAdvice": "Рекомендуемый интервал проверки/замены"
}`;

    const responseText = await generateAiJsonText(prompt, "GarageAI Part Lookup");
    const parsed = parseJsonSafely(responseText, null);
    const normalized = normalizePartLookupResponse(parsed);
    if (!normalized) {
      return res.status(502).json({ error: "Сервис подбора вернул некорректный ответ." });
    }
    res.json(normalized);
  } catch (error: any) {
    console.error("Part lookup error:", error);
    res.status(500).json({
      error: "Не удалось подобрать запчасть.",
    });
  }
});

// ---------------------------------------------------------------------------
// Server Initialization with Vite Integration
// ---------------------------------------------------------------------------

async function startServer() {
  const knowledgeFile = path.join(DATA_DIR, "knowledge_chunks.json");
  if (fs.existsSync(knowledgeFile)) {
    try {
      const rawKnowledge: unknown = JSON.parse(fs.readFileSync(knowledgeFile, "utf-8"));
      const corpusStatus = loadReviewedKnowledgeChunks(rawKnowledge, ingestedKnowledgeChunks, [...catalogSources, ...publicKnowledgeSources]);
      console.info("Reviewed vehicle knowledge loaded:", corpusStatus.loaded, "accepted,", corpusStatus.rejected, "rejected");
    } catch {
      console.error("Reviewed vehicle knowledge file could not be loaded; no document excerpts enabled");
    }
  }
  if (store instanceof PostgresPersistence) {
    await store.initialize();
    await store.healthCheck();
  }
  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), "dist");
    app.use(express.static(distPath));
    app.get("*", (_req, res) => {
      res.sendFile(path.join(distPath, "index.html"));
    });
  }

  // Keep malformed JSON, oversized payloads and unexpected middleware failures
  // in a stable JSON format; never send parser internals or raw payload fragments.
  app.use((error: unknown, _req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (res.headersSent) return next(error);
    const safe = safeHttpErrorResponse(error);
    if (safe.status >= 500) {
      console.error("Unhandled HTTP middleware error");
    }
    return res.status(safe.status).json({ error: safe.message });
  });

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Garage AI Server running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch(async (error) => {
  console.error("Server startup failed:", error instanceof Error ? error.message : "unknown error");
  if (store instanceof PostgresPersistence) {
    await store.close().catch(() => undefined);
  }
  process.exitCode = 1;
});

