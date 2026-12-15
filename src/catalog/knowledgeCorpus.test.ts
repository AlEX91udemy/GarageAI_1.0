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
    expect(result).toEqual({ loaded: 83, rejected: 0 });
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

    // Block 7: Teana L33 TH, Qashqai J12 ZA, Geely Coolray/Tugella/Monjaro RU, Chery Arrizo 8 RU, Haval Dargo/Jolion/F7 RU & DCT isolation
    const teana2018 = getVehicleRecommendations({
      make: "Nissan", model: "Teana", generation: "L33 (2014–2020)", market: "TH", year: 2018, engine: "2.5L QR25DE (173 л.с.)", transmission: "Вариатор Xtronic CVT",
    }, "масла", target);
    expect(teana2018.find((item) => item.id === "kb-nissan-teana-l33-2018-th-engine-oil")?.text).toContain("4.6 л");

    const qashqaiJ12 = getVehicleRecommendations({
      make: "Nissan", model: "Qashqai", generation: "J12", market: "ZA", year: 2021, engine: "1.3T HR13DDT", transmission: "Вариатор Xtronic CVT",
    }, "масла", target);
    expect(qashqaiJ12.find((item) => item.id === "kb-nissan-qashqai-j12-2021-za-engine-oil")?.text).toContain("5.4 л");
    expect(getVehicleRecommendations({
      make: "Nissan", model: "Qashqai", generation: "J11 Рестайлинг (2017–2022)", market: "ZA", year: 2021, engine: "2.0L MR20DD (144 л.с.)", transmission: "Вариатор Xtronic CVT",
    }, "масла", target).some((item) => item.evidenceType === "vehicle_document_excerpt")).toBe(false);

    const coolrayRu = getVehicleRecommendations({
      make: "Geely", model: "Coolray", generation: "New Рестайлинг (2023–н.в.)", market: "RU", year: 2024, engine: "1.5T 4-цил. (BHE15-EFZ) (147 л.с.)", transmission: "РКПП 7DCT",
    }, "7dct", target);
    expect(coolrayRu.find((item) => item.id === "kb-geely-coolray-new-ru-7dct-coolant-brake")?.text).toContain("Shell Spirax High Perf HDCTF");
    expect(getVehicleRecommendations({
      make: "Geely", model: "Coolray", generation: "New Рестайлинг (2023–н.в.)", market: "RU", year: 2024, engine: "1.5T 4-цил. (BHE15-EFZ) (147 л.с.)", transmission: "АКПП 8-ст",
    }, "", target).some((item) => item.evidenceType === "vehicle_document_excerpt")).toBe(false);

    const tugellaRu = getVehicleRecommendations({
      make: "Geely", model: "Tugella", generation: "FY11 (2020–2024)", market: "RU", year: 2022, engine: "2.0T Drive-E (JLH-4G20TDB) (238 л.с.)", transmission: "АКПП 8-ст. (Aisin)",
    }, "масла", target);
    expect(tugellaRu.find((item) => item.id === "kb-geely-tugella-fy11-ru-engine-oil")?.text).toContain("VCC RBS0-2AE");

    const monjaroRuTdb = getVehicleRecommendations({
      make: "Geely", model: "Monjaro", generation: "KX11 (2022–н.в.)", market: "RU", year: 2023, engine: "2.0T JLH-4G20TDB", transmission: "АКПП 8-ст. (Aisin)",
    }, "масла", target);
    expect(monjaroRuTdb.find((item) => item.id === "kb-geely-monjaro-kx11-ru-engine-oil")?.text).toContain("5.6 л");
    expect(getVehicleRecommendations({
      make: "Geely", model: "Monjaro", generation: "KX11 (2022–н.в.)", market: "RU", year: 2023, engine: "2.0T Drive-E (JLH-4G20TDJ) (238 л.с.)", transmission: "АКПП 8-ст. (Aisin)",
    }, "масла", target).some((item) => item.evidenceType === "vehicle_document_excerpt")).toBe(false);

    const arrizoRu = getVehicleRecommendations({
      make: "Chery", model: "Arrizo 8", generation: "I (2022–н.в.)", market: "RU", year: 2024, engine: "1.6 TGDI SQRF4J16C (186 л.с.)", transmission: "Робот 7DCT300",
    }, "7dct", target);
    expect(arrizoRu.find((item) => item.id === "kb-chery-arrizo-8-ru-7dct-fluid")?.text).toContain("Sinopec DCTF-GS");
    expect(getVehicleRecommendations({
      make: "Chery", model: "Arrizo 8", generation: "I (2022–н.в.)", market: "RU", year: 2024, engine: "1.6 TGDI SQRF4J16C (186 л.с.)", transmission: "Вариатор CVT",
    }, "", target).some((item) => item.evidenceType === "vehicle_document_excerpt")).toBe(false);

    const dargoRu = getVehicleRecommendations({
      make: "Haval", model: "Dargo", generation: "I (2022–н.в.)", market: "RU", year: 2023, engine: "2.0T GW4N20 (192 л.с.)", transmission: "РКПП 7DCT",
    }, "7dct", target);
    expect(dargoRu.find((item) => item.id === "kb-haval-dargo-ru-7dct-4wd")?.text).toContain("Shell Spirax S5 DCT 11");
    expect(getVehicleRecommendations({
      make: "Haval", model: "Dargo", generation: "I (2022–н.в.)", market: "RU", year: 2023, engine: "2.0T GW4N20 (192 л.с.)", transmission: "МКПП 6-ст",
    }, "", target).some((item) => item.evidenceType === "vehicle_document_excerpt")).toBe(false);

    const jolion2021Ru = getVehicleRecommendations({
      make: "Haval", model: "Jolion", generation: "I (2021–2024)", market: "RU", year: 2023, engine: "1.5T GW4G15K (143 л.с., 2WD)", transmission: "РКПП 7DCT",
    }, "", target);
    expect(jolion2021Ru.find((item) => item.id === "kb-haval-jolion-2021-ru-engine-oil")?.text).toContain("3.8±0.1 л");

    const jolion2024Ru = getVehicleRecommendations({
      make: "Haval", model: "Jolion", generation: "I Рестайлинг (2024–н.в.)", market: "RU", year: 2025, engine: "1.5T GW4G15K (143 л.с., 2WD)", transmission: "РКПП 7DCT",
    }, "dct", target);
    expect(jolion2024Ru.find((item) => item.id === "kb-haval-jolion-2024-ru-7dct-awd")?.text).toContain("KunLun DCTF-11");

    const f7Ru2022 = getVehicleRecommendations({
      make: "Haval", model: "F7", generation: "I", market: "RU", year: 2022, engine: "1.5T GW4B15A", transmission: "DCT7",
    }, "dct7", target);
    expect(f7Ru2022.find((item) => item.id === "kb-haval-f7-2021-ru-dct7-4wd")?.text).toContain("Shell Spirax S5 DCT11");

    const f7NewRu2025 = getVehicleRecommendations({
      make: "Haval", model: "F7", generation: "II", market: "RU", year: 2025, engine: "1.5T GW4B15L", transmission: "7DCT",
    }, "", target);
    expect(f7NewRu2025.find((item) => item.id === "kb-haval-f7-new-ru-engine-oil")?.text).toContain("HAVAL MOTOR OIL SP 0W-20");
  });
});
