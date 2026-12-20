import type { DiagnosticResult, SafetyDataStatus, ToFixTask } from "../types";
import { parseObdCodesFromInput } from "./obdInput";

export type RepairTaskSaveOutcome = "saved" | "cancelled" | "failed";
const reportedCodesLabel = "Указанные пользователем коды OBD-II (не подтверждены): ";

export function hasExactDiagnosticEvidence(result: DiagnosticResult): boolean {
  return result.knowledgeSources?.some((source) => source.evidenceType === "vehicle_document_excerpt" && Boolean(source.locator?.trim())) ?? false;
}

export function nhtsaCountLabel(status: SafetyDataStatus | undefined, count: number): string {
  if (status === "unavailable") return "источник недоступен";
  if (status !== "available") return "статус неизвестен";
  return Number.isSafeInteger(count) && count >= 0 ? String(count) : "статус неизвестен";
}

/** Use only the codes the person actually entered, not model guesses. */
export function buildDiagnosticRepairTask(vehicleId: string, result: DiagnosticResult, userCodes: string[]): ToFixTask {
  const codes = parseObdCodesFromInput(userCodes.join(", "));
  const summary = result.summary?.trim().split("\n")
    .filter((line) => !line.trim().startsWith(reportedCodesLabel)).join("\n");
  const description = ["Предварительный результат, требуется проверка.", summary, result.safetyAssessment?.trim() ? "Безопасность: " + result.safetyAssessment.trim() : null,
    result.diagnosticSteps?.[0]?.trim() ? "Первый шаг: " + result.diagnosticSteps[0].trim() : null,
    codes.length > 0 ? reportedCodesLabel + codes.join(", ") : null]
    .filter(Boolean).join("\n\n");
  return {
    id: "tf-" + globalThis.crypto.randomUUID(),
    vehicleId,
    title: result.primaryDiagnosis?.trim() || "Проверка по результатам диагностики",
    description,
    priority: result.urgency === "high" ? "high" : result.urgency === "low" ? "low" : "medium",
    category: "Другое",
    createdAt: new Date().toISOString(),
    status: "pending",
  };
}

/** The current API stores this as an attributed note, not proof of an ECU reading. */
export function getRepairTaskDetails(description = ""): { description: string; reportedCodes: string[] } {
  const lines = description.trim().split("\n");
  const lastLine = lines[lines.length - 1];
  if (lastLine?.startsWith(reportedCodesLabel)) {
    const codes = parseObdCodesFromInput(lastLine.slice(reportedCodesLabel.length));
    if (codes.length > 0) return { description: lines.slice(0, -1).join("\n").trim(), reportedCodes: codes };
  }
  return { description, reportedCodes: [] };
}

export async function persistRepairTask(
  task: ToFixTask,
  save: (task: ToFixTask) => Promise<ToFixTask>,
  apply: (task: ToFixTask) => void,
  isCurrent: () => boolean,
): Promise<RepairTaskSaveOutcome> {
  const saved = await save(task);
  if (!isCurrent()) return "cancelled";
  if (!saved || typeof saved.id !== "string" || !saved.id.trim() || saved.vehicleId !== task.vehicleId
    || typeof saved.title !== "string" || !saved.title.trim() || !saved.category
    || !["high", "medium", "low"].includes(saved.priority) || !["pending", "in_progress", "completed"].includes(saved.status)) {
    throw new Error("Сервер не подтвердил сохранение задачи");
  }
  apply(saved);
  return "saved";
}
