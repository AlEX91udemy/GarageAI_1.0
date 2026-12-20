import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { ProblemDetailScreen } from "./ProblemDetailScreen";
import { buildDiagnosticRepairTask } from "../../utils/diagnosticTasks";
import type { ToFixTask, Vehicle } from "../../types";

const vehicle: Vehicle = { id: "v-1", make: "Lada", model: "Vesta", year: 2020, engine: "", transmission: "", fuelType: "", currentMileage: 43000, lastMileageUpdate: "" };
const render = (task: ToFixTask) => renderToStaticMarkup(<ProblemDetailScreen vehicle={vehicle} task={task} onBack={vi.fn()} onResolve={vi.fn()} onScheduleRepair={vi.fn()} />);

describe("ProblemDetailScreen", () => {
  it("never shows a fabricated code or confirmation for a manual repair task", () => {
    const result = render({ id: "task-1", vehicleId: vehicle.id, title: "Заменить щётки", priority: "low", category: "Другое", status: "pending" });
    expect(result).toContain("Нет сохранённых кодов");
    expect(result).toContain("Описание симптомов не сохранено");
    expect(result).not.toContain("P0171");
    expect(result).not.toContain("OBD-II Verified");
  });

  it("shows a real reported code without claiming it was verified", () => {
    const task = buildDiagnosticRepairTask(vehicle.id, { detectedObdCodes: ["P0171"] }, ["P0300"]);
    const result = render(task);
    expect(result).toContain("P0300");
    expect(result).toContain("Со слов пользователя");
    expect(result).not.toContain("P0171");
    expect(result).not.toContain("OBD-II Verified");
  });
});
