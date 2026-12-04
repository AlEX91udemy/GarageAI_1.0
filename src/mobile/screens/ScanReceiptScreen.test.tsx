// @vitest-environment happy-dom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ScanReceiptScreen } from "./ScanReceiptScreen";
import * as api from "../../api";
import type { ServiceRecord, Vehicle } from "../../types";

const mockVehicle: Vehicle = {
  id: "v-forester",
  make: "Subaru",
  model: "Forester",
  year: 2020,
  engine: "2.5L FB25",
  transmission: "CVT",
  fuelType: "Бензин",
  currentMileage: 64000,
  lastMileageUpdate: "2026-12-01",
};

const mockRecords: ServiceRecord[] = [
  {
    id: "rec-mine",
    vehicleId: "v-forester",
    date: "2026-10-15",
    mileage: 60000,
    category: "ТО и замена жидкостей",
    title: "Замена масла ДВС",
    description: "",
    laborCost: 1500,
    parts: [],
    totalCost: 6500,
  },
  {
    id: "rec-other",
    vehicleId: "v-other",
    date: "2026-11-01",
    mileage: 120000,
    category: "Тормозная система",
    title: "Замена тормозных колодок",
    description: "",
    laborCost: 2000,
    parts: [],
    totalCost: 8000,
  },
];

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.restoreAllMocks();
});

async function flushUi() {
  await act(async () => {
    await Promise.resolve();
  });
}

describe("ScanReceiptScreen", () => {
  it("loads demo estimate, filters service history to current vehicle, and renders deep AI audit", async () => {
    const auditSpy = vi.spyOn(api, "requestEstimateAuditAi").mockResolvedValue({
      verdict: "Есть необязательные позиции по сравнению с регламентом.",
      riskLevel: "medium",
      potentialSavingsRub: 4500,
      findings: [
        {
          title: "Промывка инжектора и дроссельной заслонки",
          severity: "warning",
          reason: "На 64 000 км при отсутствии симптомов операция не обязательна.",
          potentialSavingRub: 4500,
          sourceBasis: "manual_excerpt",
        },
      ],
      questionsForAdvisor: ["Покажите предписание производителя по промывке на данном пробеге."],
      manualReferences: ["Forester 2020 Manual · Стр. 388"],
      mode: "ai_grounded",
    });

    act(() => {
      root.render(
        <ScanReceiptScreen
          vehicle={mockVehicle}
          serviceRecords={mockRecords}
          onBack={vi.fn()}
          onConfirmRecord={vi.fn()}
        />,
      );
    });

    const demoBtn = container.querySelector<HTMLButtonElement>("#scan-demo-upsell-btn");
    expect(demoBtn).not.toBeNull();

    await act(async () => {
      demoBtn!.click();
    });

    const deepAuditBtn = container.querySelector<HTMLButtonElement>("#deep-ai-estimate-audit-btn");
    expect(deepAuditBtn).not.toBeNull();

    await act(async () => {
      deepAuditBtn!.click();
    });
    await flushUi();

    expect(auditSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        vehicle: expect.objectContaining({ make: "Subaru", model: "Forester" }),
        serviceHistory: [
          expect.objectContaining({ title: "Замена масла ДВС", mileage: 60000 }),
        ],
      }),
    );

    const text = container.textContent ?? "";
    expect(text).toContain("Есть необязательные позиции по сравнению с регламентом.");
    expect(text).toContain("Forester 2020 Manual · Стр. 388");
  });
});
