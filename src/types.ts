export const MAINTENANCE_CATEGORIES = [
  "ТО и замена жидкостей",
  "Двигатель",
  "Система охлаждения",
  "Ходовая часть",
  "Климатическая система",
  "Трансмиссия",
  "Трансмиссия и сцепление",
  "Подвеска и рулевое",
  "Тормозная система",
  "Электрика и датчики",
  "Выхлопная система",
  "Кузов и стекла",
  "Шины и диски",
  "Другое",
] as const;

export type MaintenanceCategory = typeof MAINTENANCE_CATEGORIES[number];

export type ExpenseCategory =
  | "repair"
  | "fuel"
  | "parts"
  | "wash"
  | "tires"
  | "insurance"
  | "tuning"
  | "parking"
  | "other";

export interface PartItem {
  id: string;
  name: string;
  brand: string;
  partNumber: string; // SKU / артикул
  quantity: number;
  unitPrice: number;
}

export interface ServiceRecord {
  id: string;
  vehicleId: string;
  date: string; // YYYY-MM-DD
  mileage: number;
  category: MaintenanceCategory;
  title: string;
  description: string;
  laborCost: number;
  parts: PartItem[];
  totalCost: number;
  serviceCenter?: string;
  receiptImages?: string[]; // base64 or sample photo URLs
  notes?: string;
}

export interface FuelRecord {
  id: string;
  vehicleId: string;
  date: string;
  mileage: number;
  liters: number;
  pricePerLiter: number;
  totalCost: number;
  fuelType: string;
  isFullTank: boolean;
  station?: string;
  calculatedConsumption?: number; // L / 100 km
}

export interface OemScheduleItem {
  id: string;
  vehicleId: string;
  title: string;
  category: string;
  intervalKm: number;
  intervalMonths: number;
  lastDoneKm?: number;
  lastDoneDate?: string;
  description?: string;
  notes?: string;
  oemPartHint?: string;
}

export interface GaragePart {
  id: string;
  vehicleId: string; // or "all"
  name: string;
  brand: string;
  partNumber: string;
  quantity: number;
  purchasePrice: number;
  purchaseDate: string;
  location?: string; // e.g. "Полка А3", "Багажник"
  status: "in_stock" | "installed" | "ordered";
  category?: MaintenanceCategory;
}

export interface ToFixTask {
  id: string;
  vehicleId: string;
  title: string;
  priority: "high" | "medium" | "low";
  estimatedCost?: number;
  targetMileage?: number;
  category: MaintenanceCategory;
  description?: string;
  linkedPartSku?: string;
  dueDate?: string;
  createdAt?: string;
  status: "pending" | "in_progress" | "completed";
  workHint?: string;
}

export type ReminderKind = "osago" | "kasko" | "tax";

export interface ReminderRecord {
  id: string;
  vehicleId: string;
  kind: ReminderKind;
  startDate: string;
  durationMonths?: number;
  price?: number;
  notes?: string;
}

export interface VehicleRegistrationData {
  engineDisplacementCc?: number;
  enginePowerKw?: number;
  enginePowerHp?: number;
  maxMassKg?: number;
  massKg?: number;
  seats?: number;
  registrationDate?: string;
  stsNumber?: string;
  stsIssueDate?: string;
}

export type ConfirmedVehicleMarket = "RU" | "EU" | "US" | "CA" | "JP" | "TH" | "ZA";

export interface Vehicle {
  id: string;
  make: string;
  model: string;
  generation?: string;
  /** Country/market the vehicle was originally specified for, e.g. RU, EU, US. */
  market?: string;
  /** Owner explicitly selected this exact market; absent on legacy/unknown profiles. */
  confirmedMarket?: ConfirmedVehicleMarket;
  year: number;
  licensePlate?: string;
  vin?: string;
  engine: string;
  fuelType?: string;
  transmission: string;
  driveType?: string;
  drivingConditions?: "normal" | "severe";
  currentMileage: number;
  lastMileageUpdate: string;
  colorHex?: string;
  bodyType?:
    | "suv" | "sedan" | "hatchback" | "coupe"
    | "wagon" | "convertible" | "minivan" | "pickup"
    | "van" | "minibus" | "liftback" | "crossover-coupe";
  photoUrl?: string;
  model3dUrl?: string; // Optional URL or base64 to custom 3D model (.glb)
  registrationData?: VehicleRegistrationData;
}

export interface TuningStage {
  id: string;
  vehicleId: string;
  title: string;
  /** Категория проекта / этап (например "Подвеска и клиренс") */
  stageName?: string;
  brand?: string;
  sku?: string;
  description: string;
  status: "planned" | "in_progress" | "completed";
  estimatedBudget: number;
  actualCost: number;
  parts: PartItem[];
}

export type SafetyDataStatus = "available" | "unavailable";

/**
 * Схема ответа POST /api/ai/diagnose (см. промпт в server.ts).
 * Клиент допускает отсутствующие поля для совместимости с сохранёнными ответами.
 */
export interface DiagnosticResult {
  primaryDiagnosis?: string;
  summary?: string;
  urgency?: "high" | "medium" | "low";
  safetyAssessment?: string;
  likelyCauses?: Array<{
    cause: string;
  }>;
  possibleCauses?: Array<{
    cause: string;
    explanation: string;
    checkMethod: string;
  }>;
  diagnosticSteps?: string[];
  estimatedCostRange?: string;
  estimatedCost?: string;
  recommendedParts?: Array<{
    name: string;
    partNumber?: string;
    brand?: string;
  }>;
  mechanicTip?: string;
  proTip?: string;
  /** Server-attached provenance for the knowledge actually supplied to the model. */
  knowledgeSources?: Array<{
    evidenceType: "vehicle_document_excerpt" | "make_guidance" | "model_series_guidance" | "general_guidance";
    title: string;
    documentName?: string;
    locator?: string;
    sourceUrl?: string;
    applicability: string;
  }>;
  detectedObdCodes?: string[];
  analysisMode?: "ai_llm" | "knowledge_fallback";
  nhtsaSafetyContext?: {
    recallsStatus?: SafetyDataStatus;
    complaintsStatus?: SafetyDataStatus;
    recallScope?: "make_model_year";
    recallsCount: number;
    recalls: Array<{
      campaignNumber: string;
      reportDate?: string;
      component: string;
      summary: string;
      consequence?: string;
      remedy?: string;
      parkIt: boolean;
    }>;
    complaintsCount: number;
    topComplaintComponents: Array<{
      component: string;
      count: number;
      sampleSummary: string;
    }>;
  } | null;
}

export const CAR_PAINT_PRESETS = [
  { name: "Красный металлик", hex: "#dc2626" },
  { name: "Глубокий синий", hex: "#1e40af" },
  { name: "Черный обсидиан", hex: "#171717" },
  { name: "Белый перламутр", hex: "#f1f5f9" },
  { name: "Серый нардо", hex: "#64748b" },
  { name: "Серебристый металлик", hex: "#94a3b8" },
  { name: "Изумрудный British", hex: "#166534" },
  { name: "Золотой шампань", hex: "#ca8a04" },
];
