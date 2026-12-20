import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { ReceiptScannerModal } from "./ReceiptScannerModal";
import * as api from "../api";
import type { Vehicle } from "../types";

it("keeps both samples local and non-saveable, then allows a genuine upload", async () => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const vehicle: Vehicle = {
    id: "garage-car", make: "Lada", model: "Vesta", year: 2020, engine: "1.6",
    transmission: "MT", currentMileage: 43000, lastMileageUpdate: "2026-12-01",
  };
  const scanned = vi.spyOn(api, "requestReceiptOcr").mockResolvedValue({
    merchantName: "Настоящий сервис", date: "2026-12-01", totalAmount: 917,
    category: "repair", description: "Оплаченное ТО", parts: [], works: [],
  });
  const recommendations = vi.spyOn(api, "fetchVehicleRecommendations").mockResolvedValue({ recommendations: [], sources: [] });
  const audit = vi.spyOn(api, "requestEstimateAuditAi").mockRejectedValue(new Error("sample must not request audit"));
  const onApplyService = vi.fn();
  const onApplyFuel = vi.fn();
  const button = (label: string) => {
    const found = Array.from(container.querySelectorAll("button")).find((item) => item.textContent?.includes(label));
    if (!found) throw new Error("Missing button: " + label);
    return found;
  };
  try {
    await act(async () => {
      root.render(<ReceiptScannerModal vehicle={vehicle} onClose={vi.fn()} onApplyService={onApplyService} onApplyFuel={onApplyFuel} />);
    });
    for (const [sample, save] of [
      ["Заказ-наряд СТО Fit Service", "Перенести в журнал обслуживания"],
      ["Чек АЗС Лукойл", "Записать в журнал заправок"],
    ]) {
      await act(async () => { button(sample).click(); });
      await act(async () => { button("Распознать через AI").click(); });
      expect(container.textContent).toContain("Демонстрация: образец нельзя сохранить");
      expect(button(save).disabled).toBe(true);
      await act(async () => { button(save).click(); });
      if (sample.includes("Fit Service")) {
        expect(button("Углублённый AI-аудит по мануалу").disabled).toBe(true);
        await act(async () => { button("Углублённый AI-аудит по мануалу").click(); });
      }
    }
    expect(scanned).not.toHaveBeenCalled();
    expect(recommendations).not.toHaveBeenCalled();
    expect(audit).not.toHaveBeenCalled();
    expect(onApplyService).not.toHaveBeenCalled();
    expect(onApplyFuel).not.toHaveBeenCalled();

    vi.stubGlobal("FileReader", class {
      result = "data:image/jpeg;base64,AAAA";
      onload?: () => void;
      readAsDataURL() { this.onload?.(); }
    });
    await act(async () => {
      const fileInput = container.querySelector<HTMLInputElement>("input[type=file]")!;
      Object.defineProperty(fileInput, "files", { configurable: true, value: [new File(["doc"], "receipt.jpg", { type: "image/jpeg" })] });
      fileInput.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(scanned).toHaveBeenCalledWith("data:image/jpeg;base64,AAAA", "image/jpeg");
    expect(container.textContent).not.toContain("Демонстрация: образец нельзя сохранить");
    expect(button("Перенести в журнал обслуживания").disabled).toBe(false);
    await act(async () => { button("Перенести в журнал обслуживания").click(); });
    expect(onApplyService).toHaveBeenCalledWith(expect.objectContaining({ totalCost: 917, serviceCenter: "Настоящий сервис" }));
  } finally {
    await act(async () => { root.unmount(); });
    container.remove();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  }
});

