// @vitest-environment happy-dom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AiMechanicModal } from "./AiMechanicModal";
import * as api from "../api";
import type { Vehicle } from "../types";

const vehicle: Vehicle = {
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

describe("AiMechanicModal", () => {
  it("submits OBD-II code and condition tag and renders knowledge_fallback result cleanly", async () => {
    const fetchSpy = vi.spyOn(api, "authenticatedFetch").mockImplementation(async () =>
      new Response(
        JSON.stringify({
          primaryDiagnosis: "P0420: Низкая эффективность катализатора",
          summary: "Разбор по справочнику OBD-II и мануалу.",
          urgency: "low",
          safetyAssessment: "Срочной угрозы нет.",
          likelyCauses: [{ cause: "[P0420] Старение катализатора или задний лямбда-зонд" }],
          diagnosticSteps: ["Сравнить осциллограммы датчиков кислорода"],
          mechanicTip: "Проверьте герметичность выхлопа.",
          knowledgeSources: [],
          detectedObdCodes: ["P0420"],
          analysisMode: "knowledge_fallback",
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      ),
    );
    const onAddTaskToFix = vi.fn();

    act(() => {
      root.render(
        <AiMechanicModal
          vehicle={vehicle}
          serviceRecords={[]}
          onClose={vi.fn()}
          onAddTaskToFix={onAddTaskToFix}
        />,
      );
    });

    const obdInput = container.querySelector<HTMLInputElement>("#ai-obd-input");
    const coldChip = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.trim() === "На холодную",
    );
    const submitBtn = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Провести диагностику"),
    );
    expect(obdInput).not.toBeNull();
    expect(coldChip).toBeDefined();
    expect(submitBtn).toBeDefined();

    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
      setter?.call(obdInput, "p0420");
      obdInput!.dispatchEvent(new Event("input", { bubbles: true }));
      coldChip!.click();
    });

    expect(container.textContent).toContain("Выхлоп / Катализатор");
    expect(container.textContent).toContain("Низкая эффективность каталитического нейтрализатора");

    await act(async () => {
      submitBtn!.click();
    });

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const body = JSON.parse(String(fetchSpy.mock.calls[0]?.[1]?.body || "{}"));
    expect(body.obdCodes).toEqual(["P0420"]);
    expect(body.conditionTags).toEqual(["На холодную"]);

    const text = container.textContent ?? "";
    expect(text).toContain("Справочник OBD-II + Мануал");
    expect(text).toContain("P0420: Низкая эффективность катализатора");

    const followUpInput = container.querySelector<HTMLInputElement>("#ai-followup-input");
    const followUpBtn = container.querySelector<HTMLButtonElement>("#ai-followup-submit");
    expect(followUpInput).not.toBeNull();
    expect(followUpBtn).not.toBeNull();

    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
      setter?.call(followUpInput, "Катализатор меняли 15 000 км назад");
      followUpInput!.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => {
      followUpBtn!.click();
    });

    expect(fetchSpy).toHaveBeenCalledTimes(2);
    const followUpBody = JSON.parse(String(fetchSpy.mock.calls[1]?.[1]?.body || "{}"));
    expect(followUpBody.userNotes).toContain("Катализатор меняли 15 000 км назад");

    const addTaskBtn = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Добавить в задачи To-Fix"),
    );
    expect(addTaskBtn).toBeDefined();
    act(() => {
      addTaskBtn!.click();
    });
    expect(onAddTaskToFix).toHaveBeenCalledWith(
      expect.objectContaining({
        vehicleId: "v-forester",
        title: "P0420: Низкая эффективность катализатора",
      }),
    );
  });
});
