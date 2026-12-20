import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { catalogSources } from "./database";
import { loadReviewedKnowledgeChunks } from "./ingestion";
import { publicKnowledgeSources } from "./publicSources";
import { getVehicleRecommendations } from "./recommendations";
import type { IngestedKnowledgeChunk } from "./types";
import { getVerifiedPowertrainOptions, verifiedPowertrainProfiles } from "./verifiedPowertrainProfiles";

describe("verified powertrain choices", () => {
  const nissan = { make: "Nissan", model: "Murano", generation: "Z52 (2014–2023)", market: "US", year: 2020 };
  const toyota = { make: "Toyota", model: "Corolla Cross", generation: "XG10 (2020–н.в.)", market: "US", year: 2023 };

  it("adds only the exact engine/transmission choices for the verified US model years", () => {
    for (const year of [2020, 2023]) expect(getVerifiedPowertrainOptions({ ...nissan, year })).toEqual({
      engines: ["3.5L V6 VQ35DE (260 hp)"], transmissions: ["Xtronic CVT"],
    });
    for (const year of [2023, 2024]) expect(getVerifiedPowertrainOptions({ ...toyota, generation: " XG10 ", market: "us", year })).toEqual({
      engines: ["2.0L Dynamic Force Hybrid (196 hp)"], transmissions: ["E-CVT"],
    });
  });

  it("adds nothing on unknown or different markets, generations, models, and years", () => {
    const none = { engines: [], transmissions: [] };
    for (const override of [
      { make: "Toyota" }, { model: "Rogue" }, { model: "Murano CrossCabriolet" }, { generation: "Z51" },
      { generation: "Z52 facelift" }, { generation: undefined }, { market: undefined }, { market: "RU" },
      { market: "EU" }, { market: "CA" }, { market: "OTHER" }, { year: undefined }, { year: 2019 }, { year: 2021 }, { year: 2024 },
    ]) expect(getVerifiedPowertrainOptions({ ...nissan, ...override })).toEqual(none);
    for (const override of [
      { model: "Corolla" }, { generation: "E210" }, { year: 2022 }, { year: 2025 }, { market: "RU" },
    ]) expect(getVerifiedPowertrainOptions({ ...toyota, ...override })).toEqual(none);
  });

  it("pairs every selectable profile with a matching reviewed OEM source", () => {
    const chunks: IngestedKnowledgeChunk[] = [];
    const raw = JSON.parse(readFileSync("data/knowledge_chunks.json", "utf8")) as unknown;
    expect(loadReviewedKnowledgeChunks(raw, chunks, [...catalogSources, ...publicKnowledgeSources]).rejected).toBe(0);
    const tugella = { make: "Geely", model: "Tugella", generation: "FY11 (2020–2023)", year: 2022,
      engine: "2.0L Drive-E JLH-4G20TDB (238 л.с.)", transmission: "АКПП 8-ст Aisin" };
    const domestic = (market?: string) => getVehicleRecommendations({ ...tugella, market }, "", chunks)
      .filter((item) => item.evidenceType === "vehicle_document_excerpt");
    expect(domestic("RU").some((item) => item.sourceIds.includes("source-geely-tugella-fy11-ru-2022"))).toBe(true);
    for (const market of ["CA", "OTHER", "EAEU", undefined]) expect(domestic(market)).toEqual([]);
    for (const { modelYears, driveTypes, ...profile } of verifiedPowertrainProfiles) {
      for (const { year, sourceId } of modelYears) {
        expect(publicKnowledgeSources.find((source) => source.id === sourceId)).toMatchObject({
          sourceType: "official_spec", documentStatus: "document_verified", marketCode: profile.market,
        });
        expect(chunks.some(({ metadata }) => metadata.sourceId === sourceId
          && metadata.yearStart === year && metadata.yearEnd === year)).toBe(true);
        for (const driveType of driveTypes) expect(getVehicleRecommendations(
          { ...profile, generation: profile.catalogGeneration, year, driveType }, "", chunks, { matchPolicy: "exact_configuration" },
        ).some((item) => item.knowledgeLevel === "configuration" && item.sourceIds.includes(sourceId))).toBe(true);
      }
    }
  });
});
