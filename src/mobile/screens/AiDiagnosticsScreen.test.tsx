// @vitest-environment happy-dom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AiDiagnosticsScreen } from "./AiDiagnosticsScreen";
import * as api from "../../api";
import type { Vehicle } from "../../types";

const mockVehicle: Vehicle = {
  id: "v-forester",
  make: "Subaru",
  model: "Forester",
  year: 2020,
  engine: "2.5L FB25",
  transmission: "CVT",
  fuelType: "Бензин",
  currentMileage: 62000,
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

describe("AiDiagnosticsScreen", () => {
  it.each([false, true])("preserves editing focus on a late response or failure (%s)", async (fails) => {
    const scroll = vi.spyOn(Element.prototype, "scrollIntoView");
    let complete!: (response: Awaited<ReturnType<typeof api.requestAiDiagnosis>>) => void;
    let fail!: (error: Error) => void;
    vi.spyOn(api, "requestAiDiagnosis").mockImplementation(() =>
      new Promise((resolve, reject) => { complete = resolve; fail = reject; }),
    );
    await act(async () => root.render(<AiDiagnosticsScreen vehicle={mockVehicle} serviceRecords={[]}
      fuelRecords={[]} oemSchedules={[]} toFixTasks={[]} onBack={vi.fn()} onAddTask={vi.fn()} />));
    const input = container.querySelector("textarea")!;
    const setValue = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
    const run = [...container.querySelectorAll("button[type='submit']")].find((button) =>
      button.textContent?.includes("Проверить через AI-механика"))! as HTMLButtonElement;
    input.focus();
    await act(async () => {
      setValue.call(input, "Первое описание");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => { run.click(); });
    await act(async () => {
      if (fails) {
        fail(new Error("Синтетическая ошибка диагностики"));
      } else {
        setValue.call(input, "Водитель продолжает ввод");
        input.dispatchEvent(new Event("input", { bubbles: true }));
        complete({ primaryDiagnosis: "Причина не подтверждена", summary: "Предыдущий запрос завершён.",
          urgency: "medium", possibleCauses: [], diagnosticSteps: [], proTip: "" });
      }
    });
    expect(document.activeElement).toBe(input);
    expect(scroll).not.toHaveBeenCalled();
    expect(container.textContent).toContain(fails ? "Синтетическая ошибка диагностики" : "Причина не подтверждена");
  });
  it("shows a neutral maintenance summary when this vehicle has no journal data", async () => {
    const onAddTask = vi.fn();
    const props = {
      vehicle: mockVehicle,
      serviceRecords: [],
      fuelRecords: [],
      oemSchedules: [],
      onBack: vi.fn(),
      onAddTask,
    };
    const task = {
      id: "fixture-task", vehicleId: "another-vehicle", title: "Test service task",
      description: "", priority: "low" as const, status: "pending" as const,
      category: "Другое" as const, createdAt: "2026-12-01",
    };
    await act(async () => {
      root.render(<AiDiagnosticsScreen {...props} toFixTasks={[task]} />);
    });

    expect(container.textContent).toContain("Недостаточно данных");
    expect(container.textContent).toContain("Эта сводка не показывает, безопасно ли продолжать поездку.");
    expect(container.textContent).not.toContain("Риск: НИЗКИЙ");
    const noData = [...container.querySelectorAll("span")].find((item) => item.textContent === "Недостаточно данных");
    expect(noData?.classList.contains("text-emerald-700")).toBe(false);

    await act(async () => {
      root.render(<AiDiagnosticsScreen {...props} toFixTasks={[{ ...task, vehicleId: mockVehicle.id }]} />);
    });
    expect(container.textContent).toContain("Нет срочных отметок");
    expect(container.textContent).toContain("Эта сводка не показывает, безопасно ли продолжать поездку.");
  });
  it("runs symptom diagnosis, reveals the result and allows adding the finding to repair tasks", async () => {
    const scroll = vi.spyOn(Element.prototype, "scrollIntoView");
    const diagSpy = vi.spyOn(api, "requestAiDiagnosis").mockResolvedValue({
      primaryDiagnosis: "Износ переднего ступичного подшипника",
      summary: "Гул на 80 км/ч характерен для подшипника ступицы.",
      urgency: "high",
      safetyAssessment: "Без осмотра нельзя подтвердить безопасность дальнейшей поездки.",
      possibleCauses: [],
      diagnosticSteps: ["Проверить люфт колеса на подъёмнике"],
      proTip: "Проверить оба передних колеса.",
      knowledgeSources: [
        {
          evidenceType: "vehicle_document_excerpt",
          title: "Передняя подвеска",
          documentName: "Forester 2020 Manual",
          locator: "Стр. 388",
          applicability: "Subaru Forester (2020)",
        },
      ],
    });
    const onAddTask = vi.fn().mockResolvedValueOnce("failed").mockResolvedValueOnce("saved");

    await act(async () => {
      root.render(
        <AiDiagnosticsScreen
          vehicle={mockVehicle}
          serviceRecords={[]}
          fuelRecords={[]}
          oemSchedules={[]}
          toFixTasks={[]}
          onBack={vi.fn()}
          onAddTask={onAddTask}
        />,
      );
    });

    const textarea = container.querySelector<HTMLTextAreaElement>("textarea");
    const submitBtn = Array.from(container.querySelectorAll<HTMLButtonElement>("button[type='submit']")).find((b) =>
      b.textContent?.includes("Проверить через AI-механика"),
    );
    expect(textarea).not.toBeNull();
    expect(submitBtn).toBeDefined();

    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set;
      setter?.call(textarea, "Гул спереди на 80 км/ч");
      textarea!.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => {
      submitBtn!.click();
    });

    expect(diagSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        problemDescription: "Гул спереди на 80 км/ч",
      }),
    );
    expect(container.textContent).toContain("Износ переднего ступичного подшипника");
    expect(container.textContent).toContain("Forester 2020 Manual (Стр. 388)");

    expect(container.textContent).toContain("Предварительный разбор:");
    expect(container.textContent).not.toContain("Вероятный диагноз:");
    expect(document.activeElement?.textContent).toBe("Предварительный разбор: Износ переднего ступичного подшипника");
    expect(document.activeElement?.tagName).toBe("H3");
    expect(scroll).toHaveBeenCalledWith({ block: "center", inline: "nearest", behavior: "instant" });
    expect(container.textContent).toContain("Есть выдержка для указанной конфигурации");
    expect(container.querySelector("[role=alert]")?.textContent).toContain("Без осмотра нельзя подтвердить безопасность");

    const addTaskBtn = Array.from(container.querySelectorAll<HTMLButtonElement>("button")).find((b) =>
      b.textContent?.includes("Добавить в список ремонта"),
    );
    expect(addTaskBtn).toBeDefined();
    await act(async () => {
      addTaskBtn!.click();
    });
    expect(onAddTask).toHaveBeenCalledWith(
      expect.objectContaining({
        vehicleId: "v-forester",
        title: "Износ переднего ступичного подшипника",
        id: expect.any(String),
        priority: "high",
        category: "Другое",
        status: "pending",
      }),
    );
    expect(container.textContent).toContain("Задача не сохранена.");
    expect(container.textContent).not.toContain("Добавлено в список ремонта");
    await act(async () => { addTaskBtn!.click(); });
    expect(container.textContent).toContain("Добавлено в список ремонта");
  });

  it("supports OBD-II input and condition chips on mobile diagnostics", async () => {
    const diagSpy = vi.spyOn(api, "requestAiDiagnosis").mockResolvedValue({
      primaryDiagnosis: "P0300: Пропуски воспламенения",
      summary: "Справочник OBD-II",
      urgency: "high",
      possibleCauses: [],
      diagnosticSteps: ["Проверить свечи"],
      detectedObdCodes: ["P0300"],
      analysisMode: "knowledge_fallback",
      knowledgeSources: [],
      nhtsaSafetyContext: { recallsStatus: "unavailable", recallScope: "make_model_year", recallsCount: 0, complaintsCount: 0, recalls: [], topComplaintComponents: [] },
    });

    await act(async () => {
      root.render(
        <AiDiagnosticsScreen
          vehicle={mockVehicle}
          serviceRecords={[]}
          fuelRecords={[]}
          oemSchedules={[]}
          toFixTasks={[]}
          onBack={vi.fn()}
          onAddTask={vi.fn()}
        />,
      );
    });

    const obdInput = container.querySelector<HTMLInputElement>("#mobile-obd-input");
    const coldBtn = Array.from(container.querySelectorAll<HTMLButtonElement>("button")).find((b) =>
      b.textContent?.trim() === "На холодную",
    );
    const submitBtn = Array.from(container.querySelectorAll<HTMLButtonElement>("button[type='submit']")).find((b) =>
      b.textContent?.includes("Проверить через AI-механика"),
    );

    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
      setter?.call(obdInput, "P0300");
      obdInput!.dispatchEvent(new Event("input", { bubbles: true }));
      coldBtn!.click();
    });

    expect(container.textContent).toContain("Зажигание / Цилиндры");

    await act(async () => {
      submitBtn!.click();
    });

    expect(diagSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        obdCodes: ["P0300"],
        conditionTags: ["На холодную"],
      }),
    );
    expect(container.textContent).toContain("Справочный разбор");
    expect(container.textContent).toContain("Предварительный разбор:");
    expect(container.textContent).toContain("Точная выдержка для этой конфигурации не подтверждена");
    expect(container.textContent).toContain("P0300 (указан вами)");
    expect(container.textContent).toContain("Кампании: источник недоступен");
    expect(container.textContent).toContain("Жалобы: статус неизвестен");
    expect(container.textContent).toContain("P0300: Пропуски воспламенения");

    const followUpInput = container.querySelector<HTMLInputElement>("#mobile-followup-input");
    const followUpBtn = container.querySelector<HTMLButtonElement>("#mobile-ai-followup-submit");
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
      setter?.call(followUpInput, "Свечи свежие");
      followUpInput!.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => {
      followUpBtn!.click();
    });

    expect(diagSpy).toHaveBeenCalledTimes(2);
    expect(diagSpy.mock.calls[1]?.[0]?.userNotes).toContain("Свечи свежие");
  });
});
