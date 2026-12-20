import { describe, expect, it, vi } from "vitest";
import { buildDiagnosticRepairTask, getRepairTaskDetails, persistRepairTask } from "./diagnosticTasks";
import type { ToFixTask } from "../types";

describe("diagnostic task persistence", () => {
  it("retains urgent priority and uses the persisted record instead of inserting the draft", async () => {
    const task = buildDiagnosticRepairTask("v-42", { urgency: "high", primaryDiagnosis: "Проверка зажигания", detectedObdCodes: ["P0171"] }, ["P0300"]);
    let resolve!: (task: ToFixTask) => void;
    const save = vi.fn(() => new Promise<ToFixTask>((handler) => { resolve = handler; }));
    const apply = vi.fn();
    const pending = persistRepairTask(task, save, apply, () => true);
    expect(save).toHaveBeenCalledWith(expect.objectContaining({ priority: "high", status: "pending", vehicleId: "v-42" }));
    expect(apply).not.toHaveBeenCalled();
    const normalized = { ...task, id: "stored-id", createdAt: "2026-12-20T14:00:00.000Z" };
    resolve(normalized);
    await expect(pending).resolves.toBe("saved");
    expect(apply).toHaveBeenCalledWith(normalized);
    expect(getRepairTaskDetails(normalized.description).reportedCodes).toEqual(["P0300"]);
    expect(normalized.description).not.toContain("P0171");
  });

  it("does not commit failed, invalid, or cross-session saves", async () => {
    const task = buildDiagnosticRepairTask("v-42", { urgency: "high" }, []);
    const apply = vi.fn();
    await expect(persistRepairTask(task, vi.fn().mockRejectedValue(new Error("network")), apply, () => true)).rejects.toThrow("network");
    await expect(persistRepairTask(task, vi.fn().mockResolvedValue({ ...task, vehicleId: "other" }), apply, () => true)).rejects.toThrow("не подтвердил");
    await expect(persistRepairTask(task, vi.fn().mockResolvedValue(task), apply, () => false)).resolves.toBe("cancelled");
    expect(apply).not.toHaveBeenCalled();
  });
});
