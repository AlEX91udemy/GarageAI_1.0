import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as api from "../api";
import { VehicleModal } from "./VehicleModal";
import type { Vehicle } from "../types";

const vehicle: Vehicle = {
  id: "car-1",
  make: "Toyota",
  model: "Corolla",
  year: 2020,
  engine: "2.0L",
  transmission: "АКПП",
  currentMileage: 10000,
  lastMileageUpdate: "14.11.2026",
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
  vi.restoreAllMocks();
});

function renderModal(overrides: Partial<React.ComponentProps<typeof VehicleModal>> = {}) {
  const props: React.ComponentProps<typeof VehicleModal> = {
    currentVehicle: vehicle,
    allVehicles: [vehicle, { ...vehicle, id: "car-2", model: "Camry" }],
    initialMode: "edit",
    onClose: vi.fn(),
    onSaveVehicle: vi.fn(() => false),
    onAddVehicle: vi.fn(() => false),
    onDeleteVehicle: vi.fn(() => false),
    ...overrides,
  };
  act(() => root.render(<VehicleModal {...props} />));
  return props;
}

describe("VehicleModal confirmation contract", () => {
  it("keeps the edit modal open when saving is declined", () => {
    const props = renderModal();

    act(() => {
      const button = Array.from(container.querySelectorAll("button")).find((item) => item.textContent?.includes("Сохранить параметры"));
      button?.click();
    });

    expect(props.onSaveVehicle).toHaveBeenCalledTimes(1);
    expect(props.onClose).not.toHaveBeenCalled();
    expect(container.querySelector('[role="dialog"]')).not.toBeNull();
  });

  it("keeps the edit modal open when deletion is declined", () => {
    const props = renderModal();

    act(() => {
      const button = Array.from(container.querySelectorAll("button")).find((item) => item.textContent?.includes("Удалить"));
      button?.click();
    });

    expect(props.onDeleteVehicle).toHaveBeenCalledWith(vehicle.id);
    expect(props.onClose).not.toHaveBeenCalled();
    expect(container.querySelector('[role="dialog"]')).not.toBeNull();
  });

  it("displays and updates drivingConditions when saving vehicle parameters", () => {
    const props = renderModal({
      currentVehicle: { ...vehicle, drivingConditions: "normal" },
      onSaveVehicle: vi.fn(() => true),
    });

    const normalBtn = Array.from(container.querySelectorAll("button")).find((item) => item.textContent?.trim() === "Обычные");
    const severeBtn = Array.from(container.querySelectorAll("button")).find((item) => item.textContent?.includes("Тяжёлые"));
    expect(normalBtn?.getAttribute("aria-pressed")).toBe("true");
    expect(severeBtn?.getAttribute("aria-pressed")).toBe("false");

    act(() => {
      severeBtn?.click();
    });
    expect(severeBtn?.getAttribute("aria-pressed")).toBe("true");

    act(() => {
      const saveBtn = Array.from(container.querySelectorAll("button")).find((item) => item.textContent?.includes("Сохранить параметры"));
      saveBtn?.click();
    });

    expect(props.onSaveVehicle).toHaveBeenCalledWith(
      expect.objectContaining({
        id: vehicle.id,
        drivingConditions: "severe",
      }),
    );
  });
});

describe("explicit vehicle profile facts", () => {
  function choose(field: string, match: RegExp) {
    const trigger = container.querySelector<HTMLButtonElement>(`[role="combobox"][aria-labelledby="car-cascade-${field}-label"]`)!;
    act(() => trigger.click());
    const option = Array.from(container.querySelectorAll<HTMLButtonElement>('[role="option"]')).find(el => match.test(el.textContent ?? ""));
    expect(option).toBeDefined();
    act(() => option!.click());
  }
  function change(input: HTMLInputElement, value: string) {
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
      input.dispatchEvent(new Event("input", { bubbles: true }));
      input.dispatchEvent(new Event("change", { bubbles: true }));
    });
  }
  function selectYear(select: HTMLSelectElement, value: string) {
    act(() => { select.value = value; select.dispatchEvent(new Event("change", { bubbles: true })); });
  }
  function submit() { act(() => { container.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); }); }

  it("does not make up a year, mileage, model or powertrain in a fresh form or on choosing catalog entries", () => {
    const p = renderModal({ initialMode: "add", currentVehicle: undefined, allVehicles: [] });
    const year = container.querySelector<HTMLSelectElement>("select.vehicle-year-field")!;
    const mileage = container.querySelector<HTMLInputElement>('input[type="number"][min="0"]')!;
    expect(year.value).toBe(""); expect(mileage.value).toBe("");
    choose("make", /Nissan/i);
    const model = container.querySelector<HTMLButtonElement>('[role="combobox"][aria-labelledby="car-cascade-model-label"]')!;
    expect(model.textContent).toContain("Выберите");
    choose("model", /X-Trail/i);
    choose("generation", /T31/i);
    expect(year.value).toBe(""); expect(mileage.value).toBe("");
    expect(container.querySelector("#vehiclemodal-field-engine")?.textContent).toContain("Выберите");
    expect(container.querySelector("#vehiclemodal-field-1")?.textContent).toContain("Выберите");
    expect(container.querySelector("#vehiclemodal-field-2")?.textContent).toContain("Выберите");
    expect(container.querySelector("#vehiclemodal-field-3")?.textContent).toContain("Выберите");
    expect(container.querySelector('[role=radio][aria-checked=true]')).toBeNull();

    change(mileage, "0"); submit();
    expect(p.onAddVehicle).not.toHaveBeenCalled();
    const options = Array.from(year.options, option => option.value);
    expect(options).toContain("2011");
    expect(options).not.toContain("1800");
    expect(options).not.toContain("2001");
    selectYear(year, "1800"); submit();
    expect(p.onAddVehicle).not.toHaveBeenCalled();
    selectYear(year, "other");
    expect(Array.from(year.options, option => option.value)).toContain("2001");
    expect(Array.from(year.options, option => option.value)).not.toContain(String(new Date().getUTCFullYear() + 1));
    selectYear(year, "catalog");
    selectYear(year, "2011"); submit();
    expect(p.onAddVehicle).toHaveBeenCalledWith(expect.objectContaining({ make: "Nissan", model: "X-Trail", year: 2011, currentMileage: 0, engine: "", transmission: "", driveType: "", fuelType: "", bodyType: undefined }));
  });
  it("preserves a stored year, accepts an explicit year suggestion, and clears both numeric fields on a fresh card", () => {
    renderModal({ currentVehicle: { ...vehicle, make: "Nissan", model: "X-Trail", generation: "T31 Рестайлинг (2011–2015)", year: 2014 } });
    const year = container.querySelector<HTMLSelectElement>("select.vehicle-year-field")!;
    expect(year.value).toBe("2014");
    const chip = container.querySelector<HTMLButtonElement>('button[title^="Установить рекомендованный год"]')!;
    expect(chip).not.toBeNull();
    act(() => chip.click());
    expect(chip.textContent).toContain(year.value);
    const add = Array.from(container.querySelectorAll("button")).find(b => b.textContent?.includes("+ Добавить авто"))!;
    act(() => add.click());
    expect(year.value).toBe("");
    expect(container.querySelector<HTMLInputElement>('input[type="number"][min="0"]')?.value).toBe("");
    const preset = Array.from(container.querySelectorAll("button")).find(b => b.textContent?.includes("Nissan") && b.textContent?.includes("2008"))!;
    act(() => preset.click());
    expect(year.value).toBe("2008");
  });

  it("labels the registration and issue dates separately and transfers the accepted document year only to a draft", async () => {
    const ocr = vi.spyOn(api, "requestVehicleDocumentOcr").mockResolvedValue({
      documentType: "sts", make: "LADA", model: "Vesta", year: 2017,
      registrationDate: "2017-09-11", stsIssueDate: "2021-06-05",
    });
    const p = renderModal({ initialMode: "add", initialOpenStsScanner: true, allVehicles: [], currentVehicle: undefined });
    const input = container.querySelector<HTMLInputElement>('input[type="file"][accept*="application/pdf"]')!;
    Object.defineProperty(input, "files", { configurable: true, value: [new File(["mock"], "component-test.png", { type: "image/png" })] });
    await act(async () => { input.dispatchEvent(new Event("change", { bubbles: true })); await new Promise(resolve => setTimeout(resolve, 25)); });
    const scan = Array.from(container.querySelectorAll("button")).find(b => b.textContent?.includes("Распознать и заполнить данные"))!;
    await act(async () => { scan.click(); });
    expect(ocr).toHaveBeenCalledOnce();
    expect(document.activeElement?.textContent).toBe("Данные распознаны");
    function valueNextTo(label: string) { return Array.from(container.querySelectorAll("div")).find(el => el.textContent === label)?.nextElementSibling?.textContent; }
    expect(valueNextTo("Дата регистрации")).toBe("2017-09-11");
    expect(valueNextTo("Дата выдачи СТС")).toBe("2021-06-05");
    act(() => Array.from(container.querySelectorAll("button")).find(b => b.textContent === "Заполнить автомобиль")!.click());
    expect(container.querySelector<HTMLSelectElement>("select.vehicle-year-field")?.value).toBe("2017");
    expect(p.onAddVehicle).not.toHaveBeenCalled();
  });
});

describe("scanner accessibility", () => {
  function markControlsVisible() {
    vi.spyOn(HTMLElement.prototype, "getClientRects").mockImplementation(function (this: HTMLElement) {
      return { length: this.classList.contains("hidden") ? 0 : 1 } as DOMRectList;
    });
  }

  it("traps keyboard focus in the scanner and restores it without closing the outer dialog", async () => {
    markControlsVisible();
    const props = renderModal();
    const trigger = container.querySelector<HTMLButtonElement>('[data-modal-trigger="vehicle-sts"]')!;
    act(() => { trigger.focus(); trigger.click(); });
    const scanner = container.querySelector<HTMLElement>('[aria-labelledby="vehicle-document-scanner-title"]')!;
    expect(scanner.getAttribute("role")).toBe("dialog");
    expect(scanner.previousElementSibling).toHaveProperty("inert", true);
    expect(document.activeElement?.textContent).toContain("Назад");
    const keys = (element: Element, key: string, shiftKey = false) => {
      element.dispatchEvent(new KeyboardEvent("keydown", { key, shiftKey, bubbles: true, cancelable: true }));
    };
    act(() => keys(document.activeElement!, "Tab", true));
    expect(document.activeElement?.textContent).toBe("Проверить");
    act(() => keys(document.activeElement!, "Tab"));
    expect(document.activeElement?.textContent).toContain("Назад");
    await act(async () => keys(document.activeElement!, "Escape"));
    expect(props.onClose).not.toHaveBeenCalled();
    expect(container.querySelector('[aria-labelledby="vehicle-document-scanner-title"]')).toBeNull();
    expect(trigger.closest("[inert]")).toBeNull();
    expect(document.activeElement).toBe(trigger);
    expect(document.body.style.overflow).toBe("hidden");
  });
});
