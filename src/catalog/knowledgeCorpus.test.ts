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
    expect(result).toEqual({ loaded: 50, rejected: 0 });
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

    const murano2020 = getVehicleRecommendations({
      make: "Nissan", model: "Murano", generation: "Z52 (2014–2023)", market: "US", year: 2020, engine: "3.5L V6 VQ35DE (249 л.с.)", transmission: "Вариатор Xtronic CVT",
    }, "масла", target);
    expect(murano2020.find((item) => item.id === "kb-nissan-murano-z52-2020-us-engine-oil")?.text).toContain("4.8 L");
    expect(getVehicleRecommendations({
      make: "Nissan", model: "Murano", generation: "Z52 (2014–2023)", market: "RU", year: 2020, engine: "3.5L V6 VQ35DE (249 л.с.)", transmission: "Вариатор Xtronic CVT",
    }, "масла", target).some((item) => item.evidenceType === "vehicle_document_excerpt")).toBe(false);
    expect(getVehicleRecommendations({
      make: "Nissan", model: "Murano", generation: "Z51 (2008–2015)", market: "US", year: 2012, engine: "3.5L V6 VQ35DE (249 л.с.)", transmission: "Вариатор Xtronic CVT",
    }, "масла", target).some((item) => item.evidenceType === "vehicle_document_excerpt")).toBe(false);

    const murano2023 = getVehicleRecommendations({
      make: "Nissan", model: "Murano", generation: "Z52 (2014–2023)", market: "US", year: 2023, engine: "3.5L V6 VQ35DE (249 л.с.)", transmission: "Вариатор Xtronic CVT",
    }, "масла", target);
    expect(murano2023.find((item) => item.id === "kb-nissan-murano-z52-2023-us-engine-oil")?.text).toContain("0W-20 SP");
    expect(getVehicleRecommendations({
      make: "Nissan", model: "Murano", generation: "Z52 (2014–2023)", market: "US", year: 2022, engine: "3.5L V6 VQ35DE (249 л.с.)", transmission: "Вариатор Xtronic CVT",
    }, "масла", target).some((item) => item.evidenceType === "vehicle_document_excerpt")).toBe(false);
    expect(getVehicleRecommendations({
      make: "Nissan", model: "Murano", generation: "Z52 (2014–2023)", market: "US", year: 2023, engine: "3.5L V6 VQ35DE (249 л.с.)", transmission: "e-CVT",
    }, "масла", target).some((item) => item.evidenceType === "vehicle_document_excerpt")).toBe(false);

    const cx5Kf2023 = getVehicleRecommendations({
      make: "Mazda", model: "CX-5", generation: "KF Рестайлинг (2017–н.в.)", market: "US", year: 2023, engine: "2.5L SkyActiv-G (194 л.с.)", transmission: "АКПП 6-ст SkyActiv-Drive",
    }, "масла", target);
    expect(cx5Kf2023.find((item) => item.id === "kb-mazda-cx5-kf-2023-us-engine-oil")?.text).toContain("4.5 L");
    expect(getVehicleRecommendations({
      make: "Mazda", model: "CX-5", generation: "KF Рестайлинг (2017–н.в.)", market: "US", year: 2023, engine: "2.0L SkyActiv-G (150 л.с.)", transmission: "АКПП 6-ст SkyActiv-Drive",
    }, "масла", target).some((item) => item.evidenceType === "vehicle_document_excerpt")).toBe(false);
    expect(getVehicleRecommendations({
      make: "Mazda", model: "CX-5", generation: "KF Рестайлинг (2017–н.в.)", market: "RU", year: 2023, engine: "2.5L SkyActiv-G (194 л.с.)", transmission: "АКПП 6-ст SkyActiv-Drive",
    }, "масла", target).some((item) => item.evidenceType === "vehicle_document_excerpt")).toBe(false);

    const mazda3Bm = getVehicleRecommendations({
      make: "Mazda", model: "3", generation: "BM (2013–2019)", market: "US", year: 2016, engine: "2.0L SkyActiv-G (150 л.с.)", transmission: "АКПП 6-ст",
    }, "масла", target);
    expect(mazda3Bm.find((item) => item.id === "kb-mazda-3-bm-2016-us-engine-oil")?.text).toContain("4.2 L");
    expect(getVehicleRecommendations({
      make: "Mazda", model: "3", generation: "BM (2013–2019)", market: "US", year: 2016, engine: "1.6L MZR (105 л.с.)", transmission: "АКПП 4/6-ст",
    }, "масла", target).some((item) => item.evidenceType === "vehicle_document_excerpt")).toBe(false);
    expect(getVehicleRecommendations({
      make: "Mazda", model: "3", generation: "BM (2013–2019)", market: "US", year: 2016, engine: "2.0L SkyActiv-G (150 л.с.)", transmission: "МКПП 6-ст",
    }, "масла", target).some((item) => item.evidenceType === "vehicle_document_excerpt")).toBe(false);
    expect(getVehicleRecommendations({
      make: "Mazda", model: "3", generation: "BM (2013–2019)", market: "RU", year: 2016, engine: "2.0L SkyActiv-G (150 л.с.)", transmission: "АКПП 6-ст",
    }, "масла", target).some((item) => item.evidenceType === "vehicle_document_excerpt")).toBe(false);

    const tucsonTl2020 = getVehicleRecommendations({
      make: "Hyundai", model: "Tucson", generation: "TL (2015–2020)", market: "US", year: 2020, engine: "2.0L Nu GDI G4NC (161 л.с.)", transmission: "АКПП 6-ст",
    }, "масла", target);
    expect(tucsonTl2020.find((item) => item.id === "kb-hyundai-tucson-tl-2020-us-engine-oil")?.text).toContain("4.23 US qt");
    expect(getVehicleRecommendations({
      make: "Hyundai", model: "Tucson", generation: "TL (2015–2020)", market: "US", year: 2020, engine: "2.0L G4NA (150 л.с.)", transmission: "АКПП 6-ст",
    }, "масла", target).some((item) => item.evidenceType === "vehicle_document_excerpt")).toBe(false);
    expect(getVehicleRecommendations({
      make: "Hyundai", model: "Tucson", generation: "TL (2015–2020)", market: "RU", year: 2020, engine: "2.0L Nu GDI G4NC (161 л.с.)", transmission: "АКПП 6-ст",
    }, "масла", target).some((item) => item.evidenceType === "vehicle_document_excerpt")).toBe(false);
    expect(getVehicleRecommendations({
      make: "Hyundai", model: "Tucson", generation: "TL (2015–2020)", market: "US", year: 2019, engine: "2.0L Nu GDI G4NC (161 л.с.)", transmission: "АКПП 6-ст",
    }, "масла", target).some((item) => item.evidenceType === "vehicle_document_excerpt")).toBe(false);
    expect(getVehicleRecommendations({
      make: "Hyundai", model: "Tucson", generation: "NX4 (2020–н.в.)", market: "US", year: 2020, engine: "2.0L Nu GDI G4NC (161 л.с.)", transmission: "АКПП 6-ст",
    }, "масла", target).some((item) => item.evidenceType === "vehicle_document_excerpt")).toBe(false);

    const murano2014 = getVehicleRecommendations({
      make: "Nissan", model: "Murano", generation: "Z51 (2008–2015)", market: "US", year: 2014, engine: "3.5L V6 VQ35DE (249 л.с.)", transmission: "Вариатор Xtronic CVT",
    }, "масла", target);
    expect(murano2014.find((item) => item.id === "kb-nissan-murano-z51-2014-us-engine-oil")?.text).toContain("4.6 л");
    expect(getVehicleRecommendations({
      make: "Nissan", model: "Murano", generation: "Z51 (2008–2015)", market: "RU", year: 2014, engine: "3.5L V6 VQ35DE (249 л.с.)", transmission: "Вариатор Xtronic CVT",
    }, "масла", target).some((item) => item.evidenceType === "vehicle_document_excerpt")).toBe(false);

    const xtrailT32Facelift2021 = getVehicleRecommendations({
      make: "Nissan", model: "X-Trail", generation: "T32 Рестайлинг (2017–2022)", market: "EU", year: 2021, engine: "2.0L MR20DD (144 л.с.)", transmission: "Вариатор Xtronic CVT",
    }, "масла", target);
    expect(xtrailT32Facelift2021.find((item) => item.id === "kb-nissan-xtrail-t32-facelift-eu-engine-oil")?.text).toContain("3.8 л");
    expect(getVehicleRecommendations({
      make: "Nissan", model: "X-Trail", generation: "T32 (2013–2017)", market: "EU", year: 2021, engine: "2.0L MR20DD (144 л.с.)", transmission: "Вариатор Xtronic CVT",
    }, "масла", target).some((item) => item.evidenceType === "vehicle_document_excerpt")).toBe(false);

    const rogueSport2020 = getVehicleRecommendations({
      make: "Nissan", model: "Rogue Sport", generation: "J11", market: "US", year: 2020, engine: "2.0L MR20DD", transmission: "Вариатор Xtronic CVT",
    }, "масла", target);
    expect(rogueSport2020.find((item) => item.id === "kb-nissan-rogue-sport-j11-2020-us-engine-oil")?.text).toContain("0W-20 SN");
    expect(getVehicleRecommendations({
      make: "Nissan", model: "Qashqai", generation: "J11 Рестайлинг (2017–2022)", market: "US", year: 2020, engine: "2.0L MR20DD (144 л.с.)", transmission: "Вариатор Xtronic CVT",
    }, "масла", target).some((item) => item.evidenceType === "vehicle_document_excerpt")).toBe(false);

    const altima2018 = getVehicleRecommendations({
      make: "Nissan", model: "Altima", generation: "L33", market: "US", year: 2018, engine: "2.5L QR25DE", transmission: "Вариатор Xtronic CVT",
    }, "масла", target);
    expect(altima2018.find((item) => item.id === "kb-nissan-altima-l33-2018-us-engine-oil")?.text).toContain("4.6 л");
    expect(getVehicleRecommendations({
      make: "Nissan", model: "Teana", generation: "L33 (2014–2020)", market: "US", year: 2018, engine: "2.5L QR25DE (173 л.с.)", transmission: "Вариатор Xtronic CVT",
    }, "масла", target).some((item) => item.evidenceType === "vehicle_document_excerpt")).toBe(false);
  });
});
