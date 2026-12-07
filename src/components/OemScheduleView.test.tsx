// @vitest-environment happy-dom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { OemScheduleView } from "./OemScheduleView";
import * as api from "../api";
import type { OemScheduleItem, Vehicle } from "../types";

const mockVehicle: Vehicle = {
  id: "v-forester",
  make: "Subaru",
  model: "Forester",
  generation: "SK",
  year: 2020,
  engine: "2.5L FB25",
  transmission: "CVT Lineartronic",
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

async function flushUi() {
  await act(async () => {
    await Promise.resolve();
  });
}

describe("OemScheduleView", () => {
  it("displays manual grounding badge, oil specs, weak points, and item hints after AI schedule generation", async () => {
    const oemSpy = vi.spyOn(api, "requestOemScheduleAi").mockResolvedValue({
      recommendationSummary: "Интервал ТО по мануалу: 10 000 км или 12 мес.",
      oilSpec: "0W-20 API SP / ILSAC GF-6A",
      oilVolumeLiters: 4.8,
      confidence: "manual_grounded",
      criticalWeakPoints: ["Следить за состоянием жидкости Lineartronic каждые 45 000 км"],
      knowledgeSources: [
        {
          evidenceType: "vehicle_document_excerpt",
          title: "Регламентное обслуживание",
          documentName: "Forester 2020 Manual",
          locator: "Стр. 388",
          applicability: "Subaru Forester",
        },
      ],
      items: [
        {
          title: "Замена моторного масла",
          category: "ТО и замена жидкостей",
          intervalKm: 10000,
          intervalMonths: 12,
          description: "Заменять каждые 10 000 км с масляным фильтром.",
          oemPartHint: "15208AA160 / 0W-20",
        },
      ],
    });

    const Harness = () => {
      const [schedules, setSchedules] = React.useState<OemScheduleItem[]>([]);
      return (
        <OemScheduleView
          vehicle={mockVehicle}
          schedules={schedules}
          onMarkDone={vi.fn()}
          onAddScheduleItem={vi.fn()}
          onUpdateSchedules={setSchedules}
        />
      );
    };

    act(() => {
      root.render(<Harness />);
    });

    const btn = Array.from(container.querySelectorAll("button")).find((el) =>
      el.textContent?.includes("AI-генератор регламента"),
    );
    expect(btn).toBeTruthy();

    await act(async () => {
      btn?.click();
    });
    await flushUi();

    expect(oemSpy).toHaveBeenCalledWith({
      make: "Subaru",
      model: "Forester",
      generation: "SK",
      year: 2020,
      engine: "2.5L FB25",
      fuelType: "Бензин",
      transmission: "CVT Lineartronic",
    });

    const text = container.textContent ?? "";
    expect(text).toContain("По инструкции OEM");
    expect(text).toContain("0W-20 API SP / ILSAC GF-6A");
    expect(text).toContain("4.8 л");
    expect(text).toContain("Forester 2020 Manual · Стр. 388");
    expect(text).toContain("Lineartronic каждые 45 000 км");
    expect(text).toContain("Заменять каждые 10 000 км с масляным фильтром.");
    expect(text).toContain("OEM / допуск: 15208AA160 / 0W-20");
  });

  it("shows AI fallback badge when no uploaded manual matches", async () => {
    vi.spyOn(api, "requestOemScheduleAi").mockResolvedValue({
      confidence: "ai_fallback",
      items: [
        {
          title: "Тормозная жидкость",
          category: "Тормозная система",
          intervalKm: 30000,
          intervalMonths: 24,
          description: "Полная прокачка контура DOT 4.",
        },
      ],
    });

    const Harness = () => {
      const [schedules, setSchedules] = React.useState<OemScheduleItem[]>([]);
      return (
        <OemScheduleView
          vehicle={mockVehicle}
          schedules={schedules}
          onMarkDone={vi.fn()}
          onAddScheduleItem={vi.fn()}
          onUpdateSchedules={setSchedules}
        />
      );
    };

    act(() => {
      root.render(<Harness />);
    });

    const btn = Array.from(container.querySelectorAll("button")).find((el) =>
      el.textContent?.includes("AI-генератор регламента"),
    );

    await act(async () => {
      btn?.click();
    });
    await flushUi();

    const text = container.textContent ?? "";
    expect(text).toContain("Общая оценка AI");
    expect(text).toContain("Полная прокачка контура DOT 4.");
  });
});
