import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { catalogSources } from "./database";
import { publicKnowledgeSources } from "./publicSources";
import { loadReviewedKnowledgeChunks } from "./ingestion";
import { getVehicleRecommendations } from "./recommendations";
import { searchKnowledge } from "./knowledge";
import type { IngestedKnowledgeChunk } from "./types";

describe("reviewed vehicle knowledge corpus", () => {
  it("loads the reviewed Nissan, Mazda, and Hyundai configurations and produces cited advice", () => {
    const target: IngestedKnowledgeChunk[] = [];
    const raw = JSON.parse(readFileSync("data/knowledge_chunks.json", "utf8")) as unknown;
    const result = loadReviewedKnowledgeChunks(raw, target, [...catalogSources, ...publicKnowledgeSources]);
    expect(result).toEqual({ loaded: 23, rejected: 0 });
    const recommendations = getVehicleRecommendations({
      make: "Nissan", model: "X-Trail", generation: "T32 (2013–2017)", market: "TH", year: 2014, engine: "2.0L MR20DD (144 л.с.)", transmission: "Вариатор CVT",
    }, "масла", target);
    expect(recommendations.some((item) => item.evidenceType === "vehicle_document_excerpt" && item.confidence === "high")).toBe(true);
    expect(recommendations.find((item) => item.id === "kb-nissan-xtrail-t32-th-engine-oil-spec")?.text).toContain("3.8 л");
    expect(searchKnowledge("масла", {
      brand: "Nissan", model: "X-Trail", generation: "T32 (2013–2017)", market: "TH", yearStart: 2014, yearEnd: 2014, engine: "2.0L MR20DD (144 л.с.)", transmission: "Вариатор CVT",
    }, target).some((item) => item.id === "kb-nissan-xtrail-t32-th-engine-oil-check")).toBe(true);
    expect(getVehicleRecommendations({
      make: "Nissan", model: "X-Trail", generation: "T32 (2013–2017)", market: "TH", year: 2014, engine: "MR20DD", transmission: "e-CVT",
    }, "масла", target).some((item) => item.evidenceType === "vehicle_document_excerpt")).toBe(false);
    expect(getVehicleRecommendations({
      make: "Nissan", model: "X-Trail", generation: "T32 (2013–2017)", market: "TH", year: 2015, engine: "MR20DD", transmission: "CVT",
    }, "масла", target).some((item) => item.evidenceType === "vehicle_document_excerpt")).toBe(false);
    expect(getVehicleRecommendations({
      make: "Nissan", model: "X-Trail", generation: "T31", market: "RU", year: 2008, engine: "MR20DE", transmission: "CVT",
    }, "масла", target).some((item) => item.evidenceType === "vehicle_document_excerpt")).toBe(false);

    const cx5Ke = getVehicleRecommendations({
      make: "Mazda", model: "CX-5", generation: "KE (2011–2017)", market: "US", year: 2016, engine: "2.0L SkyActiv-G (150 л.с.)", transmission: "АКПП 6-ст",
    }, "масла", target);
    expect(cx5Ke.find((item) => item.id === "kb-mazda-cx5-ke-us-engine-oil")?.text).toContain("4.2 л");
    expect(getVehicleRecommendations({
      make: "Mazda", model: "CX-5", generation: "KE (2011–2017)", market: "US", year: 2016, engine: "2.0L SkyActiv-G (150 л.с.)", transmission: "МКПП 6-ст",
    }, "масла", target).some((item) => item.evidenceType === "vehicle_document_excerpt")).toBe(false);

    const cx5Kf = getVehicleRecommendations({
      make: "Mazda", model: "CX-5", generation: "KF Рестайлинг (2017–н.в.)", market: "US", year: 2021, engine: "2.5L SkyActiv-G (194 л.с.)", transmission: "АКПП 6-ст SkyActiv-Drive",
    }, "масла", target);
    expect(cx5Kf.find((item) => item.id === "kb-mazda-cx5-kf-us-engine-oil")?.text).toContain("4.5 л");
    expect(getVehicleRecommendations({
      make: "Mazda", model: "CX-5", generation: "KF Рестайлинг (2017–н.в.)", market: "RU", year: 2021, engine: "2.5L SkyActiv-G (194 л.с.)", transmission: "АКПП 6-ст SkyActiv-Drive",
    }, "масла", target).some((item) => item.evidenceType === "vehicle_document_excerpt")).toBe(false);

    const t33Epower = getVehicleRecommendations({
      make: "Nissan", model: "X-Trail", generation: "T33 (2021–н.в.)", market: "EU", year: 2023, engine: "1.5 VC-Turbo e-POWER (204 л.с.)", transmission: "Редуктор e-4ORCE",
    }, "масла", target);
    expect(t33Epower.find((item) => item.id === "kb-nissan-xtrail-ht33-eu-engine-oil")?.text).toContain("5.1 л");
    expect(getVehicleRecommendations({
      make: "Nissan", model: "X-Trail", generation: "T33 (2021–н.в.)", market: "EU", year: 2023, engine: "2.5L PR25DD (184 л.с.)", transmission: "Вариатор Xtronic",
    }, "масла", target).some((item) => item.evidenceType === "vehicle_document_excerpt")).toBe(false);

    const tucson2022 = getVehicleRecommendations({
      make: "Hyundai", model: "Tucson", generation: "NX4 (2020–н.в.)", market: "US", year: 2022, engine: "2.5L Smartstream G4KN (190 л.с.)", transmission: "АКПП 8-ст",
    }, "масла", target);
    expect(tucson2022.find((item) => item.id === "kb-hyundai-tucson-nx4-2022-us-engine-oil")?.text).toContain("6.13 US qt");
    expect(getVehicleRecommendations({
      make: "Hyundai", model: "Tucson", generation: "NX4 (2020–н.в.)", market: "US", year: 2022, engine: "2.0L Smartstream G4NL (150 л.с.)", transmission: "АКПП 6-ст",
    }, "масла", target).some((item) => item.evidenceType === "vehicle_document_excerpt")).toBe(false);

    const tucson2023 = getVehicleRecommendations({
      make: "Hyundai", model: "Tucson", generation: "NX4 (2020–н.в.)", market: "US", year: 2023, engine: "2.5L Smartstream G4KN (190 л.с.)", transmission: "АКПП 8-ст",
    }, "масла", target);
    expect(tucson2023.find((item) => item.id === "kb-hyundai-tucson-nx4-2023-us-engine-oil")?.text).toContain("6.13 US qt");
    expect(getVehicleRecommendations({
      make: "Hyundai", model: "Tucson", generation: "NX4 (2020–н.в.)", market: "RU", year: 2023, engine: "2.5L Smartstream G4KN (190 л.с.)", transmission: "АКПП 8-ст",
    }, "масла", target).some((item) => item.evidenceType === "vehicle_document_excerpt")).toBe(false);

    const mazda6 = getVehicleRecommendations({
      make: "Mazda", model: "6", generation: "GJ / GL (2012–2024)", market: "US", year: 2021, engine: "2.5L SkyActiv-G (194 л.с.)", transmission: "АКПП 6-ст SkyActiv-Drive",
    }, "масла", target);
    expect(mazda6.find((item) => item.id === "kb-mazda-6-gl-2021-us-engine-oil")?.text).toContain("4.5 л");
    expect(getVehicleRecommendations({
      make: "Mazda", model: "6", generation: "GJ / GL (2012–2024)", market: "US", year: 2021, engine: "2.5T Turbo (231 л.с.)", transmission: "АКПП 6-ст SkyActiv-Drive",
    }, "масла", target).some((item) => item.evidenceType === "vehicle_document_excerpt")).toBe(false);
  });
});
