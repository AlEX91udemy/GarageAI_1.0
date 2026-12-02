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
    setMockHandler(() => [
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
    ]);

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
    expect(hits[0].structuredSpecs.engineOil).toBe("0W-20 API SP");
    const searchQuery = queries[0];
    expect(searchQuery.sql).toContain("websearch_to_tsquery('simple'");
    expect(searchQuery.sql).toContain("ILIKE");
    expect(searchQuery.values.some((v) => typeof v === "string" && v.includes("oil"))).toBe(true);
    expect(searchQuery.values).toContain("u1");
    expect(searchQuery.values).toContain("subaru");
    expect(searchQuery.values).toContain("forester");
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
          keywords: ["0w", "20", "масло"],
        },
      ];
    });
    const chunks = await repo.getVehicleManualChunks({ userId: "u1", manualId: "man_1", query: "масло" });
    expect(chunks).toHaveLength(1);
    expect(chunks?.[0].pageNumber).toBe(12);
  });
});
