import type { ManualChunkSearchHit } from "./manualLibrary";
import type { Vehicle } from "../src/types";

export interface EstimateAuditAiFinding {
  title: string;
  severity: "warning" | "info";
  reason: string;
  potentialSavingRub: number | null;
  sourceBasis: "manual_excerpt" | "service_history" | "oem_estimate";
}

export interface EstimateAuditAiResult {
  verdict: string;
  riskLevel: "low" | "medium" | "high";
  potentialSavingsRub: number;
  findings: EstimateAuditAiFinding[];
  questionsForAdvisor: string[];
  manualReferences: string[];
  mode: "ai_grounded" | "catalog_only";
}

function sanitizeText(value: unknown, maxLen: number): string {
  if (typeof value !== "string") return "";
  return value.replace(/[\r\n\t]+/g, " ").replace(/\s+/g, " ").trim().slice(0, maxLen);
}

export function buildEstimateAuditPrompt(input: {
  vehicle: Partial<Vehicle>;
  estimate: {
    title?: string;
    serviceCenter?: string;
    totalCost?: number;
    works?: Array<{ description?: string; cost?: number }>;
    parts?: Array<{ name?: string; brand?: string; partNumber?: string; quantity?: number; unitPrice?: number }>;
  };
  serviceHistory?: Array<{ date?: string; mileage?: number; title?: string }>;
  manualChunks: ManualChunkSearchHit[];
}): string {
  const safeMake = sanitizeText(input.vehicle.make, 80);
  const safeModel = sanitizeText(input.vehicle.model, 120);
  const safeEngine = sanitizeText(input.vehicle.engine, 120);
  const safeTransmission = sanitizeText(input.vehicle.transmission, 80);
  const mileage =
    typeof input.vehicle.currentMileage === "number" && Number.isFinite(input.vehicle.currentMileage)
      ? Math.max(0, Math.round(input.vehicle.currentMileage))
      : null;

  const worksLines = (input.estimate.works || [])
    .slice(0, 20)
    .map((w, idx) => `${idx + 1}. ${sanitizeText(w.description, 160)} — ${Number.isFinite(Number(w.cost)) ? Number(w.cost) : 0} ₽`);

  const partsLines = (input.estimate.parts || [])
    .slice(0, 20)
    .map((p, idx) => {
      const name = sanitizeText(p.name, 140);
      const brand = sanitizeText(p.brand, 60);
      const sku = sanitizeText(p.partNumber, 40);
      const qty = Number.isFinite(Number(p.quantity)) && Number(p.quantity) > 0 ? Number(p.quantity) : 1;
      const price = Number.isFinite(Number(p.unitPrice)) ? Number(p.unitPrice) : 0;
      return `${idx + 1}. ${name}${brand ? ` (${brand})` : ""}${sku ? ` [${sku}]` : ""} × ${qty} по ${price} ₽`;
    });

  const historyLines = (input.serviceHistory || [])
    .slice(0, 8)
    .map((h) => `- ${sanitizeText(h.date, 20)} (${Number.isFinite(Number(h.mileage)) ? Number(h.mileage) : "?"} км): ${sanitizeText(h.title, 120)}`);

  const manualLines = input.manualChunks
    .slice(0, 5)
    .map((c) => `[${c.manualTitle}, Стр. ${c.pageNumber}${c.sectionTitle ? `, ${c.sectionTitle}` : ""}] ${c.content}`);

  const specs = input.manualChunks.find((c) => c.structuredSpecs)?.structuredSpecs;
  const specsHint = specs
    ? `Спецификации из загруженного мануала: масло=${specs.engineOil || "н/д"}, объём=${specs.oilVolumeLiters ?? "н/д"} л, КПП=${specs.transmissionFluid || "н/д"}, свечи=${specs.sparkPlugs || "н/д"}.`
    : "";

  return `Ты — независимый автоэксперт GarageAI. Проверь заказ-наряд / смету СТО для владельца автомобиля на навязанные работы, преждевременную замену, несоответствие допускам мануала и дублирование недавних работ.

Автомобиль (без персональных данных):
- ${safeMake || "Не указано"} ${safeModel} (${input.vehicle.year || "год н/д"}), ДВС: ${safeEngine || "н/д"}, КПП: ${safeTransmission || "н/д"}
- Текущий пробег: ${mileage !== null ? `${mileage} км` : "не указан"}

Смета СТО (${sanitizeText(input.estimate.serviceCenter, 100) || "Сервис"}, заявленный итог: ${Number(input.estimate.totalCost) || 0} ₽):
Работы:
${worksLines.length > 0 ? worksLines.join("\n") : sanitizeText(input.estimate.title, 160) || "Список работ не распознан"}

Запчасти и расходники:
${partsLines.length > 0 ? partsLines.join("\n") : "Список запчастей не указан"}

Недавняя история обслуживания владельца:
${historyLines.length > 0 ? historyLines.join("\n") : "История не передана"}

Фрагменты из инструкции автомобиля:
${manualLines.length > 0 ? manualLines.join("\n") : "Загруженного мануала нет — опирайся на заводские регламенты OEM с пометкой oem_estimate."}
${specsHint}

Правила:
1. Не придумывай артикулы и не утверждай точные рыночные цены, если их нет в смете — оценивай потенциальную экономию только по конкретным спорным/дублирующим позициям из сметы.
2. Обязательно проверь вязкость масла и объёмы, если они указаны в смете и известны из мануала.
3. Верни ТОЛЬКО валидный JSON:
{
  "verdict": "краткий итог аудита (1-2 предложения)",
  "riskLevel": "low|medium|high",
  "potentialSavingsRub": 0,
  "findings": [
    {
      "title": "короткий заголовок замечания",
      "severity": "warning|info",
      "reason": "почему это требует уточнения у мастера",
      "potentialSavingRub": 1500,
      "sourceBasis": "manual_excerpt|service_history|oem_estimate"
    }
  ],
  "questionsForAdvisor": ["конкретный вопрос мастеру-приёмщику"]
}`;
}

export function normalizeEstimateAuditAiResponse(
  raw: unknown,
  extras: { manualReferences: string[]; mode: "ai_grounded" | "catalog_only" },
): EstimateAuditAiResult | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const verdict = sanitizeText(obj.verdict, 500);
  if (!verdict) return null;

  const riskLevel =
    obj.riskLevel === "high" || obj.riskLevel === "medium" || obj.riskLevel === "low" ? obj.riskLevel : "medium";
  const savingsRaw = Number(obj.potentialSavingsRub);
  const potentialSavingsRub = Number.isFinite(savingsRaw) && savingsRaw > 0 ? Math.round(savingsRaw) : 0;

  const findingsRaw = Array.isArray(obj.findings) ? obj.findings : [];
  const findings: EstimateAuditAiFinding[] = [];
  for (const item of findingsRaw.slice(0, 8)) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const row = item as Record<string, unknown>;
    const title = sanitizeText(row.title, 160);
    const reason = sanitizeText(row.reason, 450);
    if (!title || !reason) continue;
    const saving = Number(row.potentialSavingRub);
    const sourceBasis =
      row.sourceBasis === "manual_excerpt" || row.sourceBasis === "service_history" || row.sourceBasis === "oem_estimate"
        ? row.sourceBasis
        : "oem_estimate";
    findings.push({
      title,
      severity: row.severity === "warning" ? "warning" : "info",
      reason,
      potentialSavingRub: Number.isFinite(saving) && saving > 0 ? Math.round(saving) : null,
      sourceBasis,
    });
  }

  const questionsForAdvisor = (Array.isArray(obj.questionsForAdvisor) ? obj.questionsForAdvisor : [])
    .map((q) => sanitizeText(q, 240))
    .filter(Boolean)
    .slice(0, 6);

  return {
    verdict,
    riskLevel,
    potentialSavingsRub,
    findings,
    questionsForAdvisor,
    manualReferences: extras.manualReferences,
    mode: extras.mode,
  };
}
