// @vitest-environment happy-dom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HomeScreen } from "./HomeScreen";
import type { Vehicle } from "../../types";

vi.mock("../../components/VehicleModelRenderer", () => ({
  VehicleModelRenderer: () => <div data-testid="vehicle-model-stub" />,
  getVehicleModelSpec: () => null,
}));

const sampleVehicle: Vehicle = {
  id: "car-1",
  make: "Subaru",
  model: "Forester",
  year: 2020,
  engine: "2.5L FB25",
  fuelType: "Бензин",
  transmission: "CVT",
  driveType: "AWD",
  drivingConditions: "severe",
  currentMileage: 64000,
  lastMileageUpdate: "2026-12-01",
};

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
});

describe("HomeScreen", () => {
  it("shows severe driving conditions indicator and triggers onOpenAiMechanic via manual shortcut", () => {
    const onOpenAiMechanic = vi.fn();
    const onOpenScanVehicleDocument = vi.fn();

    act(() => {
      root.render(
        <HomeScreen
          currentVehicle={sampleVehicle}
          allVehicles={[sampleVehicle]}
          onSelectVehicle={vi.fn()}
          serviceRecords={[]}
          fuelRecords={[]}
          oemSchedules={[]}
          toFixTasks={[]}
          garageParts={[]}
          onNavigate={vi.fn()}
          onOpenQuickAction={vi.fn()}
          onOpenNotifications={vi.fn()}
          onOpenProfile={vi.fn()}
          onUpdateMileage={vi.fn()}
          onOpenScanReceipt={vi.fn()}
          onOpenScanVehicleDocument={onOpenScanVehicleDocument}
          onOpenAiMechanic={onOpenAiMechanic}
        />,
      );
    });

    expect(container.textContent).toContain("Тяжёлые условия");

    const manualAiBtn = container.querySelector<HTMLButtonElement>("#home-btn-manual-ai");
    expect(manualAiBtn).not.toBeNull();

    act(() => {
      manualAiBtn!.click();
    });

    expect(onOpenAiMechanic).toHaveBeenCalledOnce();

    const documentShortcut = container.querySelector<HTMLButtonElement>("#home-btn-scan-vehicle-document");
    expect(documentShortcut?.textContent?.trim()).toBe("Сканировать СТС / ПТС");
    act(() => documentShortcut!.click());
    expect(onOpenScanVehicleDocument).toHaveBeenCalledOnce();
  });
});
