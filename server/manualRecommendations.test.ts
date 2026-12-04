import { describe, expect, it } from "vitest";
import {
  buildManualRecommendationFallback,
  buildManualRecommendationPrompt,
  fetchInternetArchiveManualPages,
  normalizeManualRecommendationsResponse,
  searchInternetArchiveManuals,
} from "./manualRecommendations";

describe("manualRecommendations", () => {
  it("builds prompt without leaking VIN or license plate", () => {
    const { prompt } = buildManualRecommendationPrompt({
      vehicle: {
        make: "Nissan",
        model: "X-Trail",
        year: 2018,
        engine: "2.0L MR20DD",
        transmission: "CVT",
        currentMileage: 112000,
        vin: "JN1TBNT32U0000001",
        licensePlate: "К777ХН196",
      },
      drivingConditions: "severe",
      question: "Какое масло лить в вариатор?",
      serviceHistory: [{ date: "2026-05-01", mileage: 108000, title: "Замена масла ДВС", category: "ТО" }],
      manuals: [
        {
          identifier: "nissan-xtrail-t32-manual",
          title: "Nissan X-Trail T32 Owner Manual",
          year: "2018",
          url: "https://archive.org/details/nissan-xtrail-t32-manual",
          source: "Internet Archive",
        },
      ],
      uploadedChunks: [
        {
          manualId: "man_1",
          manualTitle: "Руководство X-Trail T32",
          documentHash: "abc123",
          pageNumber: 214,
          sectionTitle: "Заправочные объёмы",
          content: "В вариатор заливается Nissan NS-3.",
          score: 5,
          structuredSpecs: {
            engineOil: "5W-30 API SP",
            oilVolumeLiters: 4.4,
            transmissionFluid: "Nissan NS-3",
            coolant: null,
            brakeFluid: null,
            sparkPlugs: null,
            tirePressure: null,
            intervals: [],
          },
        },
      ],
    });

    expect(prompt).toContain("Nissan X-Trail");
    expect(prompt).toContain("112000 км");
    expect(prompt).toContain("тяжёлые");
    expect(prompt).toContain("Какое масло лить в вариатор?");
    expect(prompt).toContain("Руководство X-Trail T32, Стр. 214");
    expect(prompt).toContain("Nissan NS-3");
    expect(prompt).not.toContain("JN1TBNT32U0000001");
    expect(prompt).not.toContain("К777ХН196");
  });

  it("normalizes AI response and clamps invalid fluid volumes", () => {
    const normalized = normalizeManualRecommendationsResponse(
      {
        summary: "Пора проверить масло вариатора и заменить салонный фильтр.",
        oilAndFluids: {
          engineOil: "5W-30 API SP",
          oilVolumeLiters: 4.35,
          transmissionFluid: "Nissan NS-3",
          coolant: "L248",
        },
        recommendations: [
          {
            title: "Жидкость CVT",
            action: "Заменить жидкость вариатора с фильтром тонкой очистки.",
            dueKm: 120000,
            priority: "urgent",
            sourceBasis: "oem_schedule_estimate",
            citation: null,
          },
        ],
        manualAnswer: "Для вариатора JF016E используется допуск Nissan NS-3.",
      },
      { drivingConditions: "normal", manuals: [], catalogMatchesCount: 0, mode: "ai_grounded" },
    );

    expect(normalized).not.toBeNull();
    expect(normalized?.oilAndFluids.oilVolumeLiters).toBe(4.4);
    expect(normalized?.recommendations).toHaveLength(1);
    expect(normalized?.recommendations[0].priority).toBe("urgent");
  });

  it("parses Internet Archive manuals safely and handles failures gracefully", async () => {
    const mockFetch = async () =>
      new Response(
        JSON.stringify({
          response: {
            docs: [
              { identifier: "toyota-camry-2019", title: "Toyota Camry 2019 Owner Manual", year: "2019" },
              { identifier: "invalid id with spaces", title: "Bad", year: "2019" },
            ],
          },
        }),
        { status: 200 },
      );

    const found = await searchInternetArchiveManuals(
      { make: "Toyota", model: "Camry", year: 2019 },
      mockFetch as unknown as typeof fetch,
    );
    expect(found).toHaveLength(1);
    expect(found[0].url).toBe("https://archive.org/details/toyota-camry-2019");

    const failed = await searchInternetArchiveManuals(
      { make: "Toyota", model: "Camry" },
      (async () => {
        throw new Error("network down");
      }) as unknown as typeof fetch,
    );
    expect(failed).toEqual([]);
  });

  it("fetches and splits Internet Archive _djvu.txt pages safely", async () => {
    const mockFetch = async (url: string) => {
      if (url.includes("/metadata/")) {
        return new Response(
          JSON.stringify({
            metadata: { title: "Subaru Forester 2020 Manual" },
            files: [{ name: "forester_2020_djvu.txt", size: "2048" }],
          }),
          { status: 200 },
        );
      }
      return new Response(
        "Оглавление краткое\fМоторное масло 0W-20 API SP, объём 4.8 литра с фильтром.\fДавление в шинах: передняя ось 2.2 бар, задняя ось 2.1 бар.",
        { status: 200 },
      );
    };

    const result = await fetchInternetArchiveManualPages("subaru-forester-2020", mockFetch as unknown as typeof fetch);
    expect(result.title).toBe("Subaru Forester 2020 Manual");
    expect(result.fileName).toBe("forester_2020_djvu.txt");
    expect(result.pages).toHaveLength(2);
    expect(result.pages[0].pageNumber).toBe(2);
    expect(result.pages[0].text).toContain("0W-20");

    await expect(fetchInternetArchiveManualPages("../etc/passwd")).rejects.toThrow("Некорректный идентификатор");
  });

  it("builds a manual-grounded catalog_only fallback response when AI fails", () => {
    const fallback = buildManualRecommendationFallback({
      drivingConditions: "severe",
      question: "Какое масло заливать?",
      manuals: [],
      uploadedChunks: [
        {
          manualId: "man_1",
          manualTitle: "xtrail-manual",
          documentHash: "hash1",
          pageNumber: 1,
          sectionTitle: "Заправочные объёмы",
          content: "Engine oil viscosity SAE 5W-30 API SN ILSAC GF-5, capacity 4.4 L.",
          score: 8,
          structuredSpecs: {
            engineOil: "SAE 5W-30 API SN",
            oilVolumeLiters: 4.4,
            transmissionFluid: "Nissan NS-3",
            coolant: null,
            brakeFluid: null,
            sparkPlugs: null,
            tirePressure: null,
            intervals: [],
          },
        },
      ],
      catalogContext: [],
      catalogMatchesCount: 1,
      reason: "provider_error",
    });

    expect(fallback.mode).toBe("catalog_only");
    expect(fallback.drivingConditions).toBe("severe");
    expect(fallback.oilAndFluids.engineOil).toBe("SAE 5W-30 API SN");
    expect(fallback.oilAndFluids.oilVolumeLiters).toBe(4.4);
    expect(fallback.recommendations).toHaveLength(1);
    expect(fallback.recommendations[0].citation).toContain("xtrail-manual · Стр. 1");
    expect(fallback.manualAnswer).toContain("SAE 5W-30 API SN");
  });
});
