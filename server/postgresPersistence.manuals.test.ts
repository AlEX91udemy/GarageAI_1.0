import { describe, expect, it } from "vitest";
import { PostgresPersistence } from "./postgresPersistence";

/**
 * Unit tests for PostgresPersistence vehicle-manual RAG methods using an
 * in-process SQL tag stub (verifies queries, parameters, deduplication, and fail-soft checks).
 */
describe("PostgresPersistence vehicle manual methods", () => {
  function createStubbedPersistence() {
    const repo = new PostgresPersistence({
      connectionString: "postgres://user:pass@localhost:5432/garageai_test",
      runMigrations: false,
    });
    const queries: Array<{ sql: string; values: unknown[] }> = [];
    let mockHandler: (sql: string, values: unknown[]) => unknown[] = () => [];

    const sqlTag = Object.assign(
      async (strings: TemplateStringsArray, ...values: unknown[]) => {
        const sql = strings.join("?").replace(/\s+/g, " ").trim();
        queries.push({ sql, values });
        return mockHandler(sql, values);
      },
      {
        begin: async (fn: (tx: typeof sqlTag) => Promise<unknown>) => fn(sqlTag),
        end: async () => undefined,
      },
    );

    (repo as unknown as { sql: typeof sqlTag; initialized: boolean }).sql = sqlTag;
    (repo as unknown as { initialized: boolean }).initialized = true;

    return {
      repo,
      queries,
      setMockHandler(handler: (sql: string, values: unknown[]) => unknown[]) {
        mockHandler = handler;
      },
    };
  }

  it("checks whether migration 004 tables exist fail-softly", async () => {
    const { repo, setMockHandler } = createStubbedPersistence();
    setMockHandler(() => [{ manuals_table: null, chunks_table: null }]);
    expect(await repo.hasVehicleManualTables()).toBe(false);

    setMockHandler(() => [{ manuals_table: "garageai_vehicle_manuals", chunks_table: "garageai_vehicle_manual_chunks" }]);
    expect(await repo.hasVehicleManualTables()).toBe(true);

    setMockHandler(() => {
      throw new Error("permission denied");
    });
    expect(await repo.hasVehicleManualTables()).toBe(false);
  });

  it("ingests manual + chunks in a transaction and deduplicates existing document hashes", async () => {
    const { repo, queries, setMockHandler } = createStubbedPersistence();
    setMockHandler((sql) => {
      if (sql.includes("FROM garageai_vehicle_manuals WHERE user_id =")) return [];
      return [];
    });

    const created = await repo.ingestVehicleManual({
      userId: "u1",
      make: "Subaru",
      model: "Forester",
      yearFrom: 2018,
      yearTo: 2022,
      title: "Forester Manual",
      pages: [
        {
          pageNumber: 55,
          text: "Моторное масло 0W-20 API SP, заправочный объём 4.8 л с фильтром.",
        },
      ],
    });

    expect(created.makeNorm).toBe("subaru");
    expect(created.modelNorm).toBe("forester");
    expect(created.chunkCount).toBe(1);
    expect(queries.some((q) => q.sql.includes("INSERT INTO garageai_vehicle_manuals"))).toBe(true);
    expect(queries.some((q) => q.sql.includes("INSERT INTO garageai_vehicle_manual_chunks"))).toBe(true);

    // Deduplicate on second call
    setMockHandler((sql) => {
      if (sql.includes("FROM garageai_vehicle_manuals WHERE user_id =")) {
        return [
          {
            id: created.id,
            user_id: "u1",
            make_norm: "subaru",
            model_norm: "forester",
            generation_norm: null,
            year_from: 2018,
            year_to: 2022,
            engine_norm: null,
            transmission_norm: null,
            title: "Forester Manual",
            file_name: null,
            document_hash: created.documentHash,
            page_count: 1,
            structured_specs: {},
            created_at: "2026-12-02T09:00:00.000Z",
          },
        ];
      }
      if (sql.includes("count(*)::int AS cnt")) return [{ cnt: 1 }];
      return [];
    });

    const deduped = await repo.ingestVehicleManual({
      userId: "u1",
      make: "Subaru",
      model: "Forester",
      title: "Forester Manual",
      pages: [
        {
          pageNumber: 55,
          text: "Моторное масло 0W-20 API SP, заправочный объём 4.8 л с фильтром.",
        },
      ],
    });
    expect(deduped.id).toBe(created.id);
  });

  it("queries searchVehicleManualChunks with bilingual tsvector + ILIKE boost and tenant filtering", async () => {
    const { repo, queries, setMockHandler } = createStubbedPersistence();
    setMockHandler((sql) => sql.includes("WITH ranked") ? [
      {
        manual_id: "man_1",
        manual_title: "Forester Manual",
        document_hash: "abc",
        page_number: 55,
        section_title: "Жидкости",
        content: "Масло 0W-20 API SP",
        structured_specs: { engineOil: "0W-20 API SP", oilVolumeLiters: 4.8 },
        rank: 0.75,
      },
    ] : [{ id: "man_1", year_from: 2018, year_to: 2022 }]);

    const hits = await repo.searchVehicleManualChunks({
      userId: "u1",
      make: "Subaru",
      model: "Forester",
      year: 2020,
      query: "масло в двигатель",
      limit: 4,
    });

    expect(hits).toHaveLength(1);
    expect(hits[0].pageNumber).toBe(55);
    expect(hits[0].applicability).toBe("unknown");
    expect(hits[0].structuredSpecs.engineOil).toBe("0W-20 API SP");
    const searchQuery = queries[1];
    expect(searchQuery.sql).toContain("websearch_to_tsquery('simple'");
    expect(searchQuery.sql).toContain("ILIKE");
    expect(searchQuery.values.some((v) => typeof v === "string" && v.includes("oil"))).toBe(true);
    expect(searchQuery.values).toContain("u1");
    expect(searchQuery.values).toContain("subaru");
    expect(searchQuery.values).toContain("forester");
  });


  it("filters competing scopes before PostgreSQL ranking and never turns zero rank into evidence", async () => {
    const { repo, queries, setMockHandler } = createStubbedPersistence();
    const meta = { year_from: 2018, year_to: 2020, engine_norm: "mr20dd", transmission_norm: "cvt" };
    setMockHandler((sql) => sql.includes("WITH ranked") ? [
      { manual_id: "ok", page_number: 8, rank: 0.9 },
      { manual_id: "ok", page_number: 9, rank: 0 },
      { manual_id: "ok", page_number: 10, rank: "bad" },
      { manual_id: "unknown", page_number: 3, rank: 0.6 },
      { manual_id: "other-engine", page_number: 1, rank: 1.0 },
    ] : [
      { id: "ok", ...meta },
      { id: "unknown", ...meta, transmission_norm: null },
      { id: "other-engine", ...meta, engine_norm: "mr20ddx" },
      { id: "other-transmission", ...meta, transmission_norm: "6at" },
      { id: "other-year", ...meta, year_from: 2021, year_to: 2022 },
    ]);
    const results = await repo.searchVehicleManualChunks({
      userId: "owner", make: "Nissan", model: "X-Trail", year: 2019, engine: "2.0L MR20DD", transmission: "CVT", query: "coolant",
    });
    expect(results.map(({ manualId, pageNumber, applicability }) => ({ manualId, pageNumber, applicability }))).toEqual([
      { manualId: "ok", pageNumber: 8, applicability: "matched_dimensions" },
      { manualId: "unknown", pageNumber: 3, applicability: "unknown" },
    ]);
    for (const q of queries) {
      expect(q.sql).toContain("user_id IS NULL OR");
      expect(q.values).toContain("owner");
    }
    expect(queries[1].values).toContain(JSON.stringify(["ok", "unknown"]));
    expect(queries[1].values).toContain(JSON.stringify(["ok"]));
    expect(queries[1].sql).toContain("WHERE rank > 0 ORDER BY");
  });

  it("does not fetch ranked chunks if no manual scope matches or the search is empty", async () => {
    const { repo, queries, setMockHandler } = createStubbedPersistence();
    setMockHandler(() => [{ id: "other-engine", engine_norm: "mr20ddx" }]);
    const search = { userId: "owner", make: "Nissan", model: "X-Trail", engine: "MR20DD", query: "oil" };
    expect(await repo.searchVehicleManualChunks({ ...search, query: "???" })).toEqual([]);
    expect(queries).toHaveLength(0);
    expect(await repo.searchVehicleManualChunks(search)).toEqual([]);
    expect(queries).toHaveLength(1);
  });

  it("omits zero-rank results in the specific-manual search, retaining unqueried browsing", async () => {
    const { repo, queries, setMockHandler } = createStubbedPersistence();
    setMockHandler((sql) => sql.includes("garageai_vehicle_manual_chunks")
      ? [{ id: "page", manual_id: "man_1", page_number: 2, rank: 0 }]
      : [{ id: "man_1" }]);
    expect(await repo.getVehicleManualChunks({ userId: "owner", manualId: "man_1", query: "oil" })).toEqual([]);
    expect(queries[1].sql).toContain("WHERE rank > 0 ORDER BY");
    expect(await repo.getVehicleManualChunks({ userId: "owner", manualId: "man_1" })).toHaveLength(1);
  });

  it("enforces manual ownership in getVehicleManualChunks", async () => {
    const { repo, setMockHandler } = createStubbedPersistence();
    setMockHandler(() => []);
    expect(await repo.getVehicleManualChunks({ userId: "other", manualId: "man_1" })).toBeNull();

    setMockHandler((sql) => {
      if (sql.includes("FROM garageai_vehicle_manuals")) return [{ id: "man_1" }];
      return [
        {
          id: "man_1-c1",
          manual_id: "man_1",
          page_number: 12,
          section_title: "Масло",
          content: "SAE 0W-20 API SP",
          rank: 0.75,
          keywords: ["0w", "20", "масло"],
        },
      ];
    });
    const chunks = await repo.getVehicleManualChunks({ userId: "u1", manualId: "man_1", query: "масло" });
    expect(chunks).toHaveLength(1);
    expect(chunks?.[0].pageNumber).toBe(12);
  });
});
