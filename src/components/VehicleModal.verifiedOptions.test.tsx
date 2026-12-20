import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Vehicle } from "../types";
import { VehicleModal } from "./VehicleModal";

const murano: Vehicle = {
  id: "us-murano", make: "Nissan", model: "Murano", generation: "Z52 (2014–2023)", market: "US", confirmedMarket: "US", year: 2020,
  engine: "3.5L V6 VQ35DE (249 л.с.)", transmission: "Вариатор Xtronic CVT", driveType: "Полный привод AWD",
  currentMileage: 36_000, lastMileageUpdate: "2026-12-20",
};

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

function mount(vehicle: Vehicle) {
  const onSaveVehicle = vi.fn(() => false);
  act(() => root.render(<VehicleModal currentVehicle={vehicle} allVehicles={[vehicle]} onClose={vi.fn()}
    onSaveVehicle={onSaveVehicle} onAddVehicle={vi.fn()} onDeleteVehicle={vi.fn()} />));
  return onSaveVehicle;
}

const engineId = "vehiclemodal-field-engine";
const transmissionId = "vehiclemodal-field-1";

function openOptions(id: string) {
  const button = container.querySelector<HTMLButtonElement>("#" + id);
  expect(button).not.toBeNull();
  act(() => button!.click());
  const options = container.querySelectorAll<HTMLButtonElement>('[role="listbox"][aria-labelledby="' + id + '"] [role="option"]');
  return Array.from(options);
}

function select(options: HTMLButtonElement[], label: string) {
  const item = options.find((option) => option.textContent === label);
  expect(item).toBeDefined();
  expect(item!.getAttribute("aria-selected")).toBe("false");
  act(() => item!.click());
}

describe("VehicleModal reviewed powertrain options", () => {
  it("lets a US Murano owner explicitly select both OEM values without overriding saved fields", () => {
    const save = mount(murano);
    expect(container.querySelector("#" + engineId)?.textContent).toBe(murano.engine);
    expect(container.querySelector("#" + transmissionId)?.textContent).toBe(murano.transmission);
    select(openOptions(engineId), "3.5L V6 VQ35DE (260 hp)");
    select(openOptions(transmissionId), "Xtronic CVT");
    expect(save).not.toHaveBeenCalled();
    const saveButton = Array.from(container.querySelectorAll("button")).find((button) => button.textContent === "Сохранить параметры");
    expect(saveButton).toBeDefined();
    act(() => saveButton!.click());
    expect(save).toHaveBeenCalledWith(expect.objectContaining({
      market: "US", confirmedMarket: "US", engine: "3.5L V6 VQ35DE (260 hp)", transmission: "Xtronic CVT", driveType: murano.driveType,
    }));
  });

  it.each([{ market: "RU" }, { market: "CA" }, { market: "OTHER" }, { market: undefined }, { year: 2021 }, { generation: "Z51 (2008–2015)" }])(
    "keeps the previous choices for an unsupported profile: %j", (change) => {
      mount({ ...murano, ...change });
      expect(openOptions(engineId).map((option) => option.textContent)).not.toContain("3.5L V6 VQ35DE (260 hp)");
      expect(openOptions(transmissionId).map((option) => option.textContent)).not.toContain("Xtronic CVT");
      expect(container.querySelector("#" + engineId)?.textContent).toBe(murano.engine);
    },
  );

  it.each([["Канада", "CA"], ["Другой рынок (в том числе ЕАЭС вне России)", "OTHER"], ["Не указан", undefined]])(
    "selects %s without treating it as USA or Russia", (label, market) => {
      const save = mount(murano);
      const selector = container.querySelector<HTMLButtonElement>("#vehiclemodal-market")!;
      expect(selector.textContent).toBe("США");
      act(() => selector.click());
      const choices = Array.from(container.querySelectorAll<HTMLButtonElement>('[role="listbox"] [role="option"]'));
      expect(choices.map((option) => option.textContent)).toEqual(expect.arrayContaining(["Россия", "США", "Канада"]));
      expect(choices.map((option) => option.textContent)).not.toContain("Россия / ЕАЭС");
      expect(choices.map((option) => option.textContent)).not.toContain("США / Канада");
      select(choices, label);
      expect(openOptions(engineId).map((option) => option.textContent)).not.toContain("3.5L V6 VQ35DE (260 hp)");
      expect(save).not.toHaveBeenCalled();
      const saveButton = Array.from(container.querySelectorAll("button")).find((button) => button.textContent === "Сохранить параметры");
      act(() => saveButton?.click());
      expect(save).toHaveBeenCalledWith(expect.objectContaining({ market: market ?? "", confirmedMarket: market === "CA" ? "CA" : undefined, engine: murano.engine, transmission: murano.transmission }));
    },
  );

  it("requires a legacy owner to reselect even the same market, without saving automatically", () => {
    const save = mount({ ...murano, confirmedMarket: undefined });
    expect(openOptions(engineId).map((option) => option.textContent)).not.toContain("3.5L V6 VQ35DE (260 hp)");
    act(() => container.querySelector<HTMLButtonElement>("#" + engineId)?.click());
    expect(container.textContent).toContain("выберите его заново");
    const button = container.querySelector<HTMLButtonElement>("#vehiclemodal-market")!;
    expect(button.textContent).toBe("США");
    act(() => button.click());
    const sameMarket = Array.from(container.querySelectorAll<HTMLButtonElement>('[role="listbox"] [role="option"]'))
      .find((option) => option.textContent === "США");
    expect(sameMarket?.getAttribute("aria-selected")).toBe("true");
    act(() => sameMarket!.click());
    expect(openOptions(engineId).map((option) => option.textContent)).toContain("3.5L V6 VQ35DE (260 hp)");
    expect(save).not.toHaveBeenCalled();
    const saveButton = Array.from(container.querySelectorAll("button")).find((item) => item.textContent === "Сохранить параметры");
    act(() => saveButton?.click());
    expect(save).toHaveBeenCalledWith(expect.objectContaining({ market: "US", confirmedMarket: "US", engine: murano.engine }));
  });

  it("adds the Toyota US hybrid label without duplicating E-CVT or choosing it automatically", () => {
    mount({ ...murano, make: "Toyota", model: "Corolla Cross", generation: "XG10 (2020–н.в.)", year: 2024,
      engine: "2.0L M20A-FKS (169 л.с.)", transmission: "Вариатор Direct Shift-CVT" });
    const hybrid = openOptions(engineId).find((option) => option.textContent === "2.0L Dynamic Force Hybrid (196 hp)");
    expect(hybrid?.getAttribute("aria-selected")).toBe("false");
    const eCvt = openOptions(transmissionId).filter((option) => option.textContent === "E-CVT");
    expect(eCvt).toHaveLength(1);
    expect(eCvt[0].getAttribute("aria-selected")).toBe("false");
  });
});
