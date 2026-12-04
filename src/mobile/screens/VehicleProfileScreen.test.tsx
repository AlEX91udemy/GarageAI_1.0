// @vitest-environment happy-dom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { VehicleProfileScreen } from "./VehicleProfileScreen";
import * as api from "../../api";
import type { Vehicle } from "../../types";

vi.mock("../../components/VehicleModelRenderer", () => ({
  VehicleModelRenderer: () => <div data-testid="vehicle-model-stub" />,
  getVehicleModelSpec: () => null,
}));

const sampleVehicle: Vehicle = {
  id: "v-1",
  make: "Subaru",
  model: "Forester",
  year: 2020,
  engine: "2.5L FB25",
  transmission: "CVT",
  driveType: "AWD",
  bodyType: "suv",
  drivingConditions: "normal",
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
  vi.spyOn(api, "fetchVehicleRecommendations").mockResolvedValue({ recommendations: [], sources: [] });
  vi.spyOn(api, "fetchIngestedManuals").mockResolvedValue([]);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.restoreAllMocks();
});

describe("VehicleProfileScreen", () => {
  it("renders overview details, toggles drivingConditions, and forwards allowServerManuals=false", async () => {
    const onUpdateDrivingConditions = vi.fn();

    await act(async () => {
      root.render(
        <VehicleProfileScreen
          vehicle={sampleVehicle}
          onBack={vi.fn()}
          serviceRecords={[]}
          fuelRecords={[]}
          oemSchedules={[]}
          toFixTasks={[]}
          garageParts={[]}
          onNavigate={vi.fn()}
          onOpenAddEvent={vi.fn()}
          onEditVehicle={vi.fn()}
          onUpdateDrivingConditions={onUpdateDrivingConditions}
          allowServerManuals={false}
          initialTab="overview"
        />,
      );
    });

    expect(api.fetchIngestedManuals).not.toHaveBeenCalled();
    expect(container.textContent).toContain("Условия эксплуатации");
    expect(container.textContent).toContain("Обычные");

    const toggleBtn = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Отметить тяжёлые"),
    );
    expect(toggleBtn).toBeDefined();
    act(() => {
      toggleBtn!.click();
    });

    expect(onUpdateDrivingConditions).toHaveBeenCalledWith("severe");
  });
});
