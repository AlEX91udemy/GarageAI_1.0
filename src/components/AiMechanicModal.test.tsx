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
    const onAddTaskToFix = vi.fn().mockResolvedValue("saved");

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
    expect(text).toContain("Справочный разбор");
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
    await act(async () => {
      addTaskBtn!.click();
    });
    expect(onAddTaskToFix).toHaveBeenCalledWith(
      expect.objectContaining({
        vehicleId: "v-forester",
        title: "P0420: Низкая эффективность катализатора",
      }),
    );
  });

  it("renders nhtsaSafetyContext recalls, STOP / Park It warning, and top-3 owner complaint components", async () => {
    vi.spyOn(api, "authenticatedFetch").mockImplementation(async () =>
      new Response(
        JSON.stringify({
          primaryDiagnosis: "Утечка топлива в магистрали",
          summary: "Обнаружены отзывные кампании и жалобы владельцев.",
          urgency: "high",
          safetyAssessment: "Немедленно прекратить эксплуатацию при запахе топлива.",
          likelyCauses: [{ cause: "Трещина топливной трубки" }],
          diagnosticSteps: ["Проверить давление в рампе"],
          knowledgeSources: [],
          nhtsaSafetyContext: {
            recallsStatus: "available",
            complaintsStatus: "available",
            recallScope: "make_model_year",
            recallsCount: 3,
            recalls: [
              {
                campaignNumber: "24V001",
                component: "FUEL SYSTEM, GASOLINE",
                summary: "Fuel leak risk",
                parkIt: true,
              },
              {
                campaignNumber: "23V999",
                component: "AIR BAGS",
                summary: "Sensor fault",
                parkIt: false,
              },
              {
                campaignNumber: "22V555",
                component: "VISIBILITY",
                summary: "Wiper motor",
                parkIt: false,
              },
            ],
            complaintsCount: 25,
            topComplaintComponents: [
              { component: "ENGINE", count: 10, sampleSummary: "Stalling" },
              { component: "ELECTRICAL SYSTEM", count: 8, sampleSummary: "Battery" },
              { component: "SERVICE BRAKES", count: 5, sampleSummary: "Noise" },
              { component: "STEERING", count: 2, sampleSummary: "Vibration" },
            ],
          },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      ),
    );

    act(() => {
      root.render(
        <AiMechanicModal
          vehicle={vehicle}
          serviceRecords={[]}
          onClose={vi.fn()}
          onAddTaskToFix={vi.fn()}
        />,
      );
    });

    const symptomInput = container.querySelector<HTMLTextAreaElement>("textarea");
    const submitBtn = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Провести диагностику"),
    );
    expect(symptomInput).not.toBeNull();
    expect(submitBtn).toBeDefined();

    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set;
      setter?.call(symptomInput, "Запах бензина под капотом");
      symptomInput!.dispatchEvent(new Event("input", { bubbles: true }));
    });

    await act(async () => {
      submitBtn!.click();
    });

    const text = container.textContent ?? "";
    expect(text).toContain("NHTSA: данные по марке, модели и году, не подтверждение применимости по VIN");
    expect(text).toContain("Отзывные кампании: 3");
    expect(text).toContain("[STOP / Park It]");
    expect(text).toContain("24V001");
    expect(text).toContain("FUEL SYSTEM, GASOLINE");
    expect(text).toContain("23V999");
    expect(text).toContain("AIR BAGS");
    expect(text).not.toContain("22V555");
    expect(text).toContain("Жалобы владельцев: 25");
    expect(text).toContain("ENGINE (10)");
    expect(text).toContain("ELECTRICAL SYSTEM (8)");
    expect(text).toContain("SERVICE BRAKES (5)");
    expect(text).not.toContain("STEERING (2)");
  });
});
