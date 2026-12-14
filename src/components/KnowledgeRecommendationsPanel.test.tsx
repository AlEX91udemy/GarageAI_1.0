// @vitest-environment happy-dom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AiEstimateAuditResult } from "./AiEstimateAuditResult";
import { KnowledgeRecommendationsPanel } from "./KnowledgeRecommendationsPanel";
import * as api from "../api";
import type { Vehicle } from "../types";

const mockVehicle: Vehicle = {
  id: "v-nissan",
  make: "Nissan",
  model: "X-Trail",
  generation: "T32",
  year: 2018,
  engine: "2.0L MR20DD",
  transmission: "CVT",
  fuelType: "Бензин",
  currentMileage: 112000,
  lastMileageUpdate: "2026-11-20",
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

describe("AiEstimateAuditResult", () => {
  it("renders error state and grounded savings findings", () => {
    act(() => root.render(<AiEstimateAuditResult data={null} error="Требуется вход в аккаунт" />));
    expect(container.querySelector("[role='alert']")?.textContent).toContain("Требуется вход в аккаунт");

    act(() =>
      root.render(
        <AiEstimateAuditResult
          error={null}
          data={{
            verdict: "Обнаружена навязанная промывка инжектора.",
            riskLevel: "high",
            potentialSavingsRub: 4500,
            findings: [
              {
                title: "Промывка инжектора без симптомов",
                severity: "warning",
                reason: "Проводилась 5 000 км назад.",
                potentialSavingRub: 4500,
                sourceBasis: "service_history",
              },
            ],
            questionsForAdvisor: ["Какие коррекции по смеси?"],
            manualReferences: ["X-Trail Manual · Стр. 210"],
            mode: "ai_grounded",
          }}
        />,
      ),
    );

    expect(container.textContent).toContain("Экономия до 4");
    expect(container.textContent).toContain("Промывка инжектора без симптомов");
    expect(container.textContent).toContain("X-Trail Manual · Стр. 210");
  });
});

describe("KnowledgeRecommendationsPanel", () => {
  it("requests manual-grounded AI recommendations with driving conditions and service history", async () => {
    vi.spyOn(api, "fetchVehicleRecommendations").mockResolvedValue({ recommendations: [], sources: [] });
    vi.spyOn(api, "fetchIngestedManuals").mockResolvedValue([
      {
        id: "man_1",
        make: "Nissan",
        model: "X-Trail",
        title: "Руководство X-Trail T32",
        fileName: "xtrail.pdf",
        pageCount: 320,
        chunkCount: 450,
        createdAt: "2026-11-29T10:00:00Z",
        structuredSpecs: {
          engineOil: "5W-30 API SP",
          oilVolumeLiters: 4.4,
          transmissionFluid: "Nissan NS-3",
          coolant: null,
          brakeFluid: null,
          sparkPlugs: null,
          tirePressure: null,
        },
      },
    ]);
    const aiSpy = vi.spyOn(api, "requestManualRecommendationsAi").mockResolvedValue({
      summary: "Для тяжёлых условий замените масло ДВС (4.4 л 5W-30).",
      drivingConditions: "severe",
      oilAndFluids: {
        engineOil: "5W-30 API SP",
        oilVolumeLiters: 4.4,
        transmissionFluid: "Nissan NS-3",
        coolant: null,
      },
      recommendations: [
        {
          title: "Жидкость CVT",
          action: "Проверить уровень и состояние Nissan NS-3.",
          dueKm: 120000,
          priority: "urgent",
          sourceBasis: "manual_excerpt",
          citation: "Руководство X-Trail T32 · Стр. 214",
        },
      ],
      manualAnswer: "Для вариатора используется Nissan NS-3.",
      manuals: [
        {
          identifier: "nissan-xtrail-t32-archive",
          title: "X-Trail T32 Archive Manual",
          year: "2018",
          url: "https://archive.org/details/nissan-xtrail-t32-archive",
          source: "Internet Archive",
        },
      ],
      catalogMatchesCount: 1,
      mode: "ai_grounded",
    });
    const archiveSpy = vi.spyOn(api, "importArchiveManual").mockResolvedValue({
      id: "man_archive_1",
      make: "Nissan",
      model: "X-Trail",
      title: "X-Trail T32 Archive Manual",
      fileName: "xtrail_djvu.txt",
      pageCount: 180,
      chunkCount: 240,
      createdAt: "2026-12-02T08:00:00Z",
      structuredSpecs: {
        engineOil: "5W-30 API SP",
        oilVolumeLiters: 4.4,
        transmissionFluid: "Nissan NS-3",
        coolant: null,
        brakeFluid: null,
        sparkPlugs: null,
        tirePressure: null,
      },
    });
    const chunksSpy = vi.spyOn(api, "fetchManualChunks").mockResolvedValue([
      {
        id: "man_archive_1-c1",
        manualId: "man_archive_1",
        pageNumber: 318,
        sectionTitle: "Жидкость вариатора",
        content: "Используйте исключительно оригинальную жидкость Nissan NS-3.",
        keywords: ["nissan", "ns", "3"],
      },
    ]);

    const onUpdateDrivingConditions = vi.fn();

    await act(async () => {
      root.render(
        <KnowledgeRecommendationsPanel
          vehicle={mockVehicle}
          onUpdateDrivingConditions={onUpdateDrivingConditions}
          serviceRecords={[
            {
              id: "srv-1",
              vehicleId: "v-nissan",
              date: "2026-10-01",
              mileage: 110000,
              title: "Замена салонного фильтра",
              category: "ТО и замена жидкостей",
              totalCost: 1500,
              laborCost: 500,
              description: "",
              parts: [],
            },
          ]}
        />,
      );
    });

    expect(container.textContent).toContain("Руководство X-Trail T32");

    const severeBtn = Array.from(container.querySelectorAll<HTMLButtonElement>("button")).find((b) =>
      b.textContent?.includes("Тяжёлые"),
    );
    const input = container.querySelector<HTMLInputElement>("input[type='text']");
    const submitBtn = Array.from(container.querySelectorAll<HTMLButtonElement>("button[type='submit']")).find((b) =>
      b.textContent?.includes("Подобрать"),
    );

    expect(severeBtn).toBeDefined();
    expect(input).not.toBeNull();
    expect(submitBtn).toBeDefined();

    await act(async () => {
      severeBtn!.click();
    });
    expect(onUpdateDrivingConditions).toHaveBeenCalledWith("severe");
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
      setter?.call(input, "Какое масло в вариатор?");
      input!.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => {
      submitBtn!.click();
    });

    expect(aiSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        drivingConditions: "severe",
        question: "Какое масло в вариатор?",
        serviceHistory: [
          expect.objectContaining({ title: "Замена салонного фильтра", mileage: 110000 }),
        ],
      }),
    );
    expect(container.textContent).toContain("Для вариатора используется Nissan NS-3.");
    expect(container.textContent).toContain("5W-30 API SP (4.4 л)");

    const importBtn = Array.from(container.querySelectorAll<HTMLButtonElement>("button")).find((b) =>
      b.textContent?.includes("Подключить к AI"),
    );
    expect(importBtn).toBeDefined();
    await act(async () => {
      importBtn!.click();
    });
    expect(archiveSpy).toHaveBeenCalledWith(
      expect.objectContaining({ identifier: "nissan-xtrail-t32-archive", title: "X-Trail T32 Archive Manual" }),
    );
    expect(container.textContent).toContain("X-Trail T32 Archive Manual");

    const openManualBtn = Array.from(container.querySelectorAll<HTMLButtonElement>("button")).find((b) =>
      b.textContent?.includes("X-Trail T32 Archive Manual"),
    );
    expect(openManualBtn).toBeDefined();
    await act(async () => {
      openManualBtn!.click();
    });
    expect(chunksSpy).toHaveBeenCalledWith("man_archive_1", "", 6);
    expect(container.textContent).toContain("Стр. 318");
    expect(container.textContent).toContain("Nissan NS-3");

    const askChunkBtn = Array.from(container.querySelectorAll<HTMLButtonElement>("button")).find((b) =>
      b.textContent?.includes("Спросить по фрагменту"),
    );
    expect(askChunkBtn).toBeDefined();
    act(() => {
      askChunkBtn!.click();
    });
    expect(input!.value).toContain("стр. 318");
  });

  it("skips server manual fetches in guest mode when allowServerManuals=false", async () => {
    vi.spyOn(api, "fetchVehicleRecommendations").mockResolvedValue({ recommendations: [], sources: [] });
    const manualsSpy = vi.spyOn(api, "fetchIngestedManuals").mockResolvedValue([]);

    await act(async () => {
      root.render(
        <KnowledgeRecommendationsPanel
          vehicle={mockVehicle}
          allowServerManuals={false}
        />,
      );
    });

    expect(manualsSpy).not.toHaveBeenCalled();
    expect(container.textContent).toContain("Войдите в аккаунт для сохранения своих PDF");
  });

  it("hides 'Подключить к AI' button for non-importable official manuals while keeping link clickable", async () => {
    vi.spyOn(api, "fetchVehicleRecommendations").mockResolvedValue({ recommendations: [], sources: [] });
    vi.spyOn(api, "fetchIngestedManuals").mockResolvedValue([]);
    vi.spyOn(api, "requestManualRecommendationsAi").mockResolvedValue({
      summary: "Справочные рекомендации по Toyota Camry.",
      drivingConditions: "normal",
      oilAndFluids: {
        engineOil: "0W-16",
        oilVolumeLiters: 4.5,
        transmissionFluid: null,
        coolant: null,
      },
      recommendations: [],
      manualAnswer: null,
      manuals: [
        {
          identifier: "toyota-OM06194U",
          title: "2019 Camry Owner's Manual (Official)",
          year: "2019",
          url: "https://assets.sipb.toyota.com/om/OM06194U.pdf",
          source: "Toyota Official",
          importable: false,
        },
        {
          identifier: "toyota-camry-2019-ia",
          title: "Toyota Camry 2019 Archive Manual",
          year: "2019",
          url: "https://archive.org/details/toyota-camry-2019-ia",
          source: "Internet Archive",
          importable: true,
        },
      ],
      catalogMatchesCount: 1,
      mode: "ai_grounded",
    });

    await act(async () => {
      root.render(
        <KnowledgeRecommendationsPanel
          vehicle={{ ...mockVehicle, make: "Toyota", model: "Camry", year: 2019 }}
        />,
      );
    });

    const submitBtn = Array.from(container.querySelectorAll<HTMLButtonElement>("button[type='submit']")).find((b) =>
      b.textContent?.includes("Подобрать"),
    );
    expect(submitBtn).toBeDefined();

    await act(async () => {
      submitBtn!.click();
    });

    expect(container.textContent).toContain("Открытые и официальные мануалы:");

    const officialLink = container.querySelector<HTMLAnchorElement>(
      'a[href="https://assets.sipb.toyota.com/om/OM06194U.pdf"]',
    );
    expect(officialLink).not.toBeNull();
    expect(officialLink!.textContent).toContain("2019 Camry Owner's Manual (Official)");
    expect(officialLink!.getAttribute("target")).toBe("_blank");

    const archiveLink = container.querySelector<HTMLAnchorElement>(
      'a[href="https://archive.org/details/toyota-camry-2019-ia"]',
    );
    expect(archiveLink).not.toBeNull();

    const importButtons = Array.from(container.querySelectorAll<HTMLButtonElement>("button")).filter((b) =>
      b.textContent?.includes("Подключить к AI"),
    );
    expect(importButtons).toHaveLength(1);
    expect(officialLink!.parentElement?.querySelector("button")).toBeNull();
    expect(archiveLink!.parentElement?.querySelector("button")?.textContent).toContain("Подключить к AI");
  });
});
