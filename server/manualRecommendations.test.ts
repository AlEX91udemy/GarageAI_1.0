import { describe, expect, it } from "vitest";
import {
  buildManualRecommendationFallback,
  buildManualRecommendationPrompt,
  discoverVehicleManuals,
  fetchInternetArchiveManualPages,
  normalizeManualRecommendationsResponse,
  searchInternetArchiveManuals,
  searchToyotaOfficialManuals,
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

  it("constructs strict title: query, falls back when primary has 0 docs, and filters noisy IA items", async () => {
    const requestedUrls: string[] = [];
    const mockFetch = async (url: string) => {
      requestedUrls.push(url);
      if (requestedUrls.length === 1) {
        return new Response(JSON.stringify({ response: { docs: [] } }), { status: 200 });
      }
      return new Response(
        JSON.stringify({
          response: {
            docs: [
              { identifier: "cia-readingroom-camry", title: "CIA Readingroom Document", year: "2019" },
              { identifier: "valid-doc-1", title: "Extrasensory Perception Study", year: "2019" },
              { identifier: "valid-doc-2", title: "Paranormal Phenomena Manual", year: "2019" },
              { identifier: "toyota-camry-2019-owners", title: "Toyota Camry 2019 Owner's Manual", year: "2019" },
              { identifier: "camry-service-2019", title: "Toyota Camry 2019 Service Manual", year: "2019" },
              { identifier: "camry-workshop-2019", title: "Toyota Camry 2019 Workshop Guide", year: "2019" },
              { identifier: "camry-extra-2019", title: "Toyota Camry 2019 Extra Manual", year: "2019" },
            ],
          },
        }),
        { status: 200 },
      );
    };

    const found = await searchInternetArchiveManuals(
      { make: "Toyota", model: "Camry", year: 2019 },
      mockFetch as unknown as typeof fetch,
    );

    expect(requestedUrls).toHaveLength(2);
    const primaryQuery = new URL(requestedUrls[0]).searchParams.get("q") ?? "";
    const fallbackQuery = new URL(requestedUrls[1]).searchParams.get("q") ?? "";
    expect(primaryQuery).toContain('title:("Toyota" AND "Camry" 2019)');
    expect(primaryQuery).toContain("collection:manuals_automotive");
    expect(fallbackQuery).toBe('title:("Toyota" AND "Camry") AND mediatype:texts AND (manual OR owners OR service)');

    expect(found).toHaveLength(3);
    expect(found.map((m) => m.identifier)).toEqual([
      "toyota-camry-2019-owners",
      "camry-service-2019",
      "camry-workshop-2019",
    ]);
    for (const item of found) {
      expect(item.source).toBe("Internet Archive");
      expect(item.importable).toBe(true);
    }
  });

  it("parses Toyota Official TCOM manuals JSON and marks them non-importable", async () => {
    const captured: Array<{ url: string; accept: string | null }> = [];
    const mockFetch = async (url: string, init?: RequestInit) => {
      const headers = new Headers(init?.headers);
      captured.push({ url, accept: headers.get("Accept") });
      return new Response(
        JSON.stringify({
          ownerManuals: [
            {
              pubTitle: "2019 Camry Owner's Manual",
              pubNumber: "OM06194U",
              documents: [{ contentLink: "https://assets.sipb.toyota.com/om/OM06194U.pdf" }],
            },
            {
              pubTitle: "Invalid Insecure Link",
              pubNumber: "OM_HTTP",
              documents: [{ contentLink: "http://assets.sipb.toyota.com/om/insecure.pdf" }],
            },
          ],
          warrantyGuides: [
            {
              pubTitle: "2019 Camry Warranty & Maintenance Guide",
              pubNumber: "WMG0619U",
              documents: [{ contentLink: "https://assets.sipb.toyota.com/wmg/WMG0619U.pdf" }],
            },
            {
              pubTitle: "Extra Third Guide",
              pubNumber: "EXTRA3",
              documents: [{ contentLink: "https://assets.sipb.toyota.com/wmg/EXTRA3.pdf" }],
            },
          ],
        }),
        { status: 200 },
      );
    };

    const results = await searchToyotaOfficialManuals(
      { make: "Toyota", model: "Camry", year: 2019 },
      mockFetch as unknown as typeof fetch,
    );

    expect(captured).toEqual([
      {
        url: "https://www.toyota.com/service/tcom/cs/manuals/downloads/CAMRY/2019",
        accept: "application/json",
      },
    ]);
    expect(results).toEqual([
      {
        identifier: "toyota-OM06194U",
        title: "2019 Camry Owner's Manual",
        year: "2019",
        url: "https://assets.sipb.toyota.com/om/OM06194U.pdf",
        source: "Toyota Official",
        importable: false,
      },
      {
        identifier: "toyota-WMG0619U",
        title: "2019 Camry Warranty & Maintenance Guide",
        year: "2019",
        url: "https://assets.sipb.toyota.com/wmg/WMG0619U.pdf",
        source: "Toyota Official",
        importable: false,
      },
    ]);

    expect(await searchToyotaOfficialManuals({ make: "Nissan", model: "X-Trail", year: 2019 })).toEqual([]);
    expect(await searchToyotaOfficialManuals({ make: "Toyota", model: "Camry", year: 1999 })).toEqual([]);
    expect(await searchToyotaOfficialManuals({ make: "Toyota", model: "UnknownModel", year: 2020 })).toEqual([]);
  });

  it("discoverVehicleManuals prioritizes Toyota Official, deduplicates, and caps at 4", async () => {
    const mockFetch = async (url: string) => {
      if (url.includes("toyota.com/service/tcom/")) {
        return new Response(
          JSON.stringify({
            ownerManuals: [
              {
                pubTitle: "2020 RAV4 Owner's Manual",
                pubNumber: "OM42B10U",
                documents: [{ contentLink: "https://assets.sipb.toyota.com/om/OM42B10U.pdf" }],
              },
              {
                pubTitle: "2020 RAV4 Warranty Guide",
                pubNumber: "WMG42B",
                documents: [{ contentLink: "https://assets.sipb.toyota.com/wmg/WMG42B.pdf" }],
              },
            ],
          }),
          { status: 200 },
        );
      }
      return new Response(
        JSON.stringify({
          response: {
            docs: [
              { identifier: "toyota-OM42B10U", title: "Duplicate ID", year: "2020" },
              { identifier: "rav4-2020-manual-1", title: "Toyota RAV4 2020 Manual 1", year: "2020" },
              { identifier: "rav4-2020-manual-2", title: "Toyota RAV4 2020 Manual 2", year: "2020" },
              { identifier: "rav4-2020-manual-3", title: "Toyota RAV4 2020 Manual 3", year: "2020" },
            ],
          },
        }),
        { status: 200 },
      );
    };

    const manuals = await discoverVehicleManuals(
      { make: "Toyota", model: "RAV 4", year: 2020 },
      mockFetch as unknown as typeof fetch,
    );

    expect(manuals).toHaveLength(4);
    expect(manuals[0].source).toBe("Toyota Official");
    expect(manuals[0].importable).toBe(false);
    expect(manuals[1].source).toBe("Toyota Official");
    expect(manuals[2].identifier).toBe("rav4-2020-manual-1");
    expect(manuals[2].source).toBe("Internet Archive");
    expect(manuals[2].importable).toBe(true);
    expect(manuals[3].identifier).toBe("rav4-2020-manual-2");
  });
});
