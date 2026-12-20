import { describe, expect, it } from "vitest";
import {
  ManualLibraryStore,
  classifyManualVehicleScope,
  prepareManualVehicleScope,
  chunkManualPages,
  normalizeExtractedManualSpecs,
} from "./manualLibrary";

describe("ManualLibraryStore & PDF chunking", () => {
  it("chunks manual pages preserving page numbers and section headings", () => {
    const chunks = chunkManualPages("man_test", [
      { pageNumber: 1, text: "Оглавление\nКратко" }, // too short (<30 chars), skipped
      {
        pageNumber: 42,
        text: "Замена моторного масла\nРекомендуемое моторное масло для двигателя MR20DD: SAE 5W-30 API SP / ILSAC GF-6. Объём с заменой масляного фильтра составляет 4.4 литра. Интервал замены — каждые 10 000 км в тяжёлых условиях.",
      },
    ]);

    expect(chunks.length).toBe(1);
    expect(chunks[0].pageNumber).toBe(42);
    expect(chunks[0].sectionTitle).toBe("Замена моторного масла");
    expect(chunks[0].keywords).toContain("mr20dd");
  });

  it("enforces strict tenant isolation and vehicle pre-filtering on RAG search", () => {
    const store = new ManualLibraryStore(null);

    store.ingestManual({
      userId: "user-a",
      make: "Nissan",
      model: "X-Trail",
      yearFrom: 2015,
      yearTo: 2021,
      engine: "MR20DD",
      title: "Nissan X-Trail T32 Owner Manual",
      pages: [
        {
          pageNumber: 105,
          text: "Технические жидкости и объёмы\nВ вариатор CVT заливается исключительно оригинальная жидкость Nissan NS-3. Объём при частичной замене около 4.2 литра.",
        },
      ],
    });

    store.ingestManual({
      userId: "user-b",
      make: "Toyota",
      model: "Camry",
      title: "Toyota Camry Secret Manual",
      pages: [
        {
          pageNumber: 12,
          text: "Регламент двигателя: масло двигателя 0W-20 API SP, объём 4.5 литра, замена каждые 10 000 км.",
        },
      ],
    });

    // User A finds their Nissan manual
    const hitsA = store.searchRelevantChunks({
      userId: "user-a",
      make: "Nissan",
      model: "X-Trail",
      year: 2018,
      engine: "2.0L MR20DD",
      query: "какая жидкость в вариатор",
    });
    expect(hitsA.length).toBe(1);
    expect(hitsA[0].pageNumber).toBe(105);
    expect(hitsA[0].content).toContain("Nissan NS-3");

    // User A CANNOT see User B's Toyota manual
    const crossTenant = store.searchRelevantChunks({
      userId: "user-a",
      make: "Toyota",
      model: "Camry",
      query: "масло",
    });
    expect(crossTenant).toEqual([]);

    // Year mismatch (2010 < 2015) is strictly pre-filtered out
    const wrongYear = store.searchRelevantChunks({
      userId: "user-a",
      make: "Nissan",
      model: "X-Trail",
      year: 2010,
      query: "вариатор",
    });
    expect(wrongYear).toEqual([]);

    // Delete checks ownership
    const userAManuals = store.listManuals({ userId: "user-a" });
    expect(userAManuals).toHaveLength(1);
    expect(store.deleteManual("user-b", userAManuals[0].id)).toBe(false);
    expect(store.deleteManual("user-a", userAManuals[0].id)).toBe(true);
  });


  it("uses only relevant, compatible chunks and makes incomplete scope explicit", () => {
    const store = new ManualLibraryStore(null);
    const add = (title: string, extra: {
      userId?: string | null; yearFrom?: number; yearTo?: number; engine?: string; transmission?: string;
    } = {}, topic = "Coolant capacity and the reference fluid used for this application.") =>
      store.ingestManual({
        userId: "owner", make: "Nissan", model: "X-Trail",
        yearFrom: 2018, yearTo: 2020, engine: "MR20DD", transmission: "CVT",
        ...extra, title, pages: [{ pageNumber: 1, text: `${topic}\nReference document: ${title}.` }],
      });

    add("matched");
    add("other-engine", { engine: "MR20DDX" });
    add("other-gearbox", { transmission: "6AT" });
    add("other-year", { yearFrom: 2021, yearTo: 2023 });
    add("other-owner", { userId: "other" });
    add("global-without-engine", { userId: null, engine: undefined });
    add("without-gearbox", { transmission: "not specified" });
    add("without-year-bound", { yearTo: undefined });
    add("unrelated", {}, "Rear window wiper removal instructions and blade reference.");
    const search = { userId: "owner", make: "Nissan", model: "X-Trail", year: 2019, engine: "2.0L MR20DD", transmission: "cvt", query: "coolant" };
    const hits = store.searchRelevantChunks(search);
    expect(hits[0]).toMatchObject({ manualTitle: "matched", applicability: "matched_dimensions" });
    expect(hits.slice(1).map(({ manualTitle, applicability }) => [manualTitle, applicability])).toEqual([
      ["global-without-engine", "unknown"], ["without-gearbox", "unknown"], ["without-year-bound", "unknown"],
    ]);
    expect(store.searchRelevantChunks({ ...search, query: "???" })).toEqual([]);
    expect(store.searchRelevantChunks({ ...search, query: "sunroof" })).toEqual([]);
    expect(store.searchRelevantChunks({ ...search, userId: null }).map(({ manualTitle }) => manualTitle)).toEqual(["global-without-engine"]);
    expect(store.searchRelevantChunks({ ...search, transmission: undefined }).every(({ applicability }) => applicability === "unknown")).toBe(true);
  });

  it("rejects known mismatches, does not extrapolate one-sided years, and does not infer gearbox aliases", () => {
    const scope = prepareManualVehicleScope({ year: 2019, engine: "MR20DD", transmission: "6AT" });
    const manual = { yearFrom: 2019, yearTo: 2019, engineNorm: "2.0 L MR20DD", transmissionNorm: "6AT" };
    expect(classifyManualVehicleScope(manual, scope)).toBe("matched_dimensions");
    expect(classifyManualVehicleScope({ ...manual, yearFrom: null }, scope)).toBe("unknown");
    expect(classifyManualVehicleScope({ ...manual, yearTo: 2018 }, scope)).toBeNull();
    expect(classifyManualVehicleScope({ ...manual, engineNorm: "MR20DDX" }, scope)).toBeNull();
    expect(classifyManualVehicleScope({ ...manual, transmissionNorm: "AT" }, scope)).toBeNull();
    expect(classifyManualVehicleScope({ ...manual, engineNorm: "2.5L MR20DD" }, prepareManualVehicleScope({
      year: 2019, engine: "2.0L MR20DD", transmission: "6AT",
    }))).toBeNull();
  });

  it("normalizes extracted manual specs safely", () => {
    const specs = normalizeExtractedManualSpecs({
      engineOil: "5W-30 API SP",
      oilVolumeLiters: 4.35,
      transmissionFluid: "Nissan NS-3",
      intervals: [{ title: "Масло ДВС", intervalKm: 10000, intervalMonths: 12 }],
    });

    expect(specs.engineOil).toBe("5W-30 API SP");
    expect(specs.oilVolumeLiters).toBe(4.4);
    expect(specs.intervals).toHaveLength(1);
  });

  it("matches English manual sections for Russian driver queries via bilingual expansion", () => {
    const store = new ManualLibraryStore(null);
    store.ingestManual({
      userId: "user-ru",
      make: "Subaru",
      model: "Forester",
      yearFrom: 2018,
      yearTo: 2022,
      title: "2020 Subaru Forester Owner Manual (EN)",
      pages: [
        {
          pageNumber: 388,
          text: "Engine Oil Capacity & Viscosity\nRecommended SAE 0W-20 synthetic motor oil API SP, capacity 4.8 L with filter. Brake fluid DOT 4.",
        },
        {
          pageNumber: 412,
          text: "Exterior Light Bulbs\nLow beam headlight bulb type H11 55W replacement procedure.",
        },
      ],
    });

    const oilHits = store.searchRelevantChunks({
      userId: "user-ru",
      make: "Subaru",
      model: "Forester",
      year: 2020,
      query: "какое масло и объем в двигатель",
    });

    expect(oilHits.length).toBeGreaterThanOrEqual(1);
    expect(oilHits[0].pageNumber).toBe(388);
    expect(oilHits[0].content).toContain("0W-20");

    const bulbHits = store.searchRelevantChunks({
      userId: "user-ru",
      make: "Subaru",
      model: "Forester",
      year: 2020,
      query: "какая лампа в фаре",
    });
    expect(bulbHits[0]?.pageNumber).toBe(412);

    const userManualId = store.listManuals({ userId: "user-ru" })[0].id;
    const filteredChunks = store.getManualChunks({
      userId: "user-ru",
      manualId: userManualId,
      query: "лампа",
    });
    expect(filteredChunks).toHaveLength(1);
    expect(filteredChunks?.[0].pageNumber).toBe(412);
    expect(store.getManualChunks({ userId: "other-user", manualId: userManualId })).toBeNull();
  });
});
