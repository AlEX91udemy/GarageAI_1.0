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
    expect(result).toEqual({ loaded: 163, rejected: 0 });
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
      make: "Nissan", model: "Murano", generation: "Z52 (2014–2023)", market: "US", year: 2020, engine: "3.5L V6 VQ35DE (260 hp)", transmission: "Вариатор Xtronic CVT", driveType: "AWD",
    }, "масла", target);
    expect(murano2020.find((item) => item.id === "kb-nissan-murano-z52-2020-us-engine-oil")?.text).toContain("4.8 L");
    expect(getVehicleRecommendations({
      make: "Nissan", model: "Murano", generation: "Z52 (2014–2023)", market: "RU", year: 2020, engine: "3.5L V6 VQ35DE (260 hp)", transmission: "Вариатор Xtronic CVT", driveType: "AWD",
    }, "масла", target).some((item) => item.evidenceType === "vehicle_document_excerpt")).toBe(false);
    expect(getVehicleRecommendations({
      make: "Nissan", model: "Murano", generation: "Z51 (2008–2015)", market: "US", year: 2012, engine: "3.5L V6 VQ35DE (249 л.с.)", transmission: "Вариатор Xtronic CVT",
    }, "масла", target).some((item) => item.evidenceType === "vehicle_document_excerpt")).toBe(false);

    const murano2023 = getVehicleRecommendations({
      make: "Nissan", model: "Murano", generation: "Z52 (2014–2023)", market: "US", year: 2023, engine: "3.5L V6 VQ35DE (260 hp)", transmission: "Вариатор Xtronic CVT", driveType: "AWD",
    }, "масла", target);
    expect(murano2023.find((item) => item.id === "kb-nissan-murano-z52-2023-us-engine-oil")?.text).toContain("0W-20 SP");
    expect(getVehicleRecommendations({
      make: "Nissan", model: "Murano", generation: "Z52 (2014–2023)", market: "US", year: 2022, engine: "3.5L V6 VQ35DE (260 hp)", transmission: "Вариатор Xtronic CVT", driveType: "AWD",
    }, "масла", target).some((item) => item.evidenceType === "vehicle_document_excerpt")).toBe(false);
    expect(getVehicleRecommendations({
      make: "Nissan", model: "Murano", generation: "Z52 (2014–2023)", market: "US", year: 2023, engine: "3.5L V6 VQ35DE (260 hp)", transmission: "e-CVT", driveType: "AWD",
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

    // Block 9: Tank 300/500, Changan UNI-K/CS55 Plus, Mitsubishi Outlander/Pajero Sport, Chery Tiggo 7/8 Pro Max, Omoda C5 DCT, Geely Coolray SX11-A5/Monjaro KX11-A3 & CVT25 vs e-CVT isolation
    const tank300Ru = getVehicleRecommendations({
      make: "Tank", model: "300", generation: "I (2022–н.в.)", market: "RU", year: 2024, engine: "2.0T E20CB (220 л.с.)", transmission: "Автомат 8HP50",
    }, "масло", target);
    expect(tank300Ru.find((item) => item.id === "kb-tank-300-ru-engine-oil-maintenance")?.text).toContain("TANK MOTOR OIL C2 0W-30");

    const tank500Ru = getVehicleRecommendations({
      make: "Tank", model: "500", generation: "I (2022–н.в.)", market: "RU", year: 2024, engine: "3.0 V6 Twin-Turbo E30Z (299 л.с.)", transmission: "Автомат 9AT",
    }, "9at", target);
    expect(tank500Ru.find((item) => item.id === "kb-tank-500-ru-9at-transfer-diff")?.text).toContain("SEID ATF 9");

    const uniKRu = getVehicleRecommendations({
      make: "Changan", model: "UNI-K", generation: "I (2021–н.в.)", market: "RU", year: 2023, engine: "2.0T BlueCore JL486ZQ5 (226 л.с.)", transmission: "АКПП 8-ст. Aisin",
    }, "акпп", target);
    expect(uniKRu.find((item) => item.id === "kb-changan-uni-k-ru-8at-awd-schedule")?.text).toContain("AW-1");

    const cs55PlusRu = getVehicleRecommendations({
      make: "Changan", model: "CS55 Plus", generation: "II (2022–н.в.)", market: "RU", year: 2024, engine: "1.5T BlueCore JL473ZQ7 (181 л.с.)", transmission: "РКПП 7DCT",
    }, "tm047fdb", target);
    expect(cs55PlusRu.find((item) => item.id === "kb-changan-cs55-plus-ru-7dct-fluid")?.text).toContain("Castrol BOT 351 C4");

    const outlanderRu = getVehicleRecommendations({
      make: "Mitsubishi", model: "Outlander", generation: "III Рестайлинг (2015–2022)", market: "RU", year: 2019, engine: "2.0L 4B11 (146 л.с.)", transmission: "Вариатор CVT (Jatco)",
    }, "cvtf", target);
    expect(outlanderRu.find((item) => item.id === "kb-mitsubishi-outlander-2019-ru-cvt-awd")?.text).toContain("CVTF J4");

    const pajeroSportRu = getVehicleRecommendations({
      make: "Mitsubishi", model: "Pajero Sport", generation: "III (2015–н.в.)", market: "RU", year: 2021, engine: "2.4d 4N15 (181 л.с.)", transmission: "АКПП 8-ст. Aisin",
    }, "atf-ma1", target);
    expect(pajeroSportRu.find((item) => item.id === "kb-mitsubishi-pajero-sport-2021-ru-8at-super-select")?.text).toContain("12.8 л");

    const tiggo7Ru = getVehicleRecommendations({
      make: "Chery", model: "Tiggo 7 Pro Max", generation: "I Рестайлинг (2023–н.в.)", market: "RU", year: 2024, engine: "1.6 TGDI SQRF4J16 (150 л.с.)", transmission: "РКПП 7DCT300",
    }, "sinopec", target);
    expect(tiggo7Ru.find((item) => item.id === "kb-chery-tiggo-7-pro-max-ru-7dct-awd")?.text).toContain("4.25±0.2 л");

    const tiggo8Ru = getVehicleRecommendations({
      make: "Chery", model: "Tiggo 8 Pro Max", generation: "I (2022–н.в.)", market: "RU", year: 2023, engine: "2.0 TGDI SQRF4J20 (197 л.с.)", transmission: "РКПП 7DCT380",
    }, "kunlun", target);
    expect(tiggo8Ru.find((item) => item.id === "kb-chery-tiggo-8-pro-max-ru-7dct380-awd")?.text).toContain("6.5±0.1 л");

    const omodaC5DctRu = getVehicleRecommendations({
      make: "Omoda", model: "C5", generation: "I (2022–н.в.)", market: "RU", year: 2025, engine: "1.5T SQRE4T15C (147 л.с.)", transmission: "РКПП 7DCT",
    }, "626dha", target);
    expect(omodaC5DctRu.find((item) => item.id === "kb-omoda-c5-dct-ru-transmission-awd")?.text).toContain("Sinopec DCTF-GS");
    expect(getVehicleRecommendations({
      make: "Omoda", model: "C5", generation: "I (2022–н.в.)", market: "RU", year: 2025, engine: "1.5T SQRE4T15C (147 л.с.)", transmission: "Вариатор CVT25",
    }, "", target).some((item) => item.evidenceType === "vehicle_document_excerpt")).toBe(false);

    const coolraySx11A5Ru = getVehicleRecommendations({
      make: "Geely", model: "Coolray", generation: "SX11 (2020–2023)", market: "RU", year: 2024, engine: "1.5T BHE15-AFZ", transmission: "РКПП 7DCT",
    }, "bhe15-afz", target);
    expect(coolraySx11A5Ru.find((item) => item.id === "kb-geely-coolray-sx11-a5-ru-engine-oil")?.text).toContain("API SP SAE 0W-20");
    expect(getVehicleRecommendations({
      make: "Geely", model: "Coolray", generation: "SX11 (2020–2023)", market: "RU", year: 2022, engine: "1.5T 3-цил JLH-3G15TD (150 л.с.)", transmission: "РКПП 7DCT",
    }, "", target).some((item) => item.evidenceType === "vehicle_document_excerpt")).toBe(false);

    const monjaroKx11A3Ru = getVehicleRecommendations({
      make: "Geely", model: "Monjaro", generation: "KX11 (2022–н.в.)", market: "RU", year: 2025, engine: "2.0T JLH-4G20TDB", transmission: "АКПП 8-ст. (Aisin)",
    }, "shell", target);
    expect(monjaroKx11A3Ru.find((item) => item.id === "kb-geely-monjaro-kx11-a3-ru-engine-oil")?.text).toContain("6.5 л");

    // Verify CVT25/CVT18 numbered CVT matching accepts Outlander CVT while rejecting e-CVT
    expect(getVehicleRecommendations({
      make: "Mitsubishi", model: "Outlander", generation: "III Рестайлинг (2015–2022)", market: "RU", year: 2019, engine: "2.0L 4B11 (146 л.с.)", transmission: "Вариатор CVT25",
    }, "cvtf", target).some((item) => item.id === "kb-mitsubishi-outlander-2019-ru-cvt-awd")).toBe(true);
    expect(getVehicleRecommendations({
      make: "Mitsubishi", model: "Outlander", generation: "III Рестайлинг (2015–2022)", market: "RU", year: 2019, engine: "2.0L 4B11 (146 л.с.)", transmission: "Вариатор e-CVT",
    }, "", target).some((item) => item.evidenceType === "vehicle_document_excerpt")).toBe(false);

    // Block 10: Chery Tiggo 4 Pro / Tiggo 8 Pro Max New (2025-2026 vs 2022-2024), Mitsubishi Pajero/ASX/L200/Lancer, Hyundai Elantra/Santa Fe/Palisade, Mazda CX-30/CX-9, Nissan Pathfinder/Almera N17 ZA
    const tiggo4ProRu = getVehicleRecommendations({
      make: "Chery", model: "Tiggo 4 Pro", generation: "I Рестайлинг (2022–н.в.)", market: "RU", year: 2024, engine: "1.5L SQRE4G15C (113 л.с.)", transmission: "Вариатор CVT18/CVT25",
    }, "wcf-1", target);
    expect(tiggo4ProRu.find((item) => item.id === "kb-chery-tiggo-4-pro-ru-cvt-transmission")?.text).toContain("CVTF WCF-1");

    const tiggo8NewRu = getVehicleRecommendations({
      make: "Chery", model: "Tiggo 8 Pro Max", generation: "I (2022–н.в.)", market: "RU", year: 2025, engine: "2.0 TGDI SQRF4J20 (197 л.с.)", transmission: "РКПП 7DCT380",
    }, "", target);
    expect(tiggo8NewRu.filter((item) => item.evidenceType === "vehicle_document_excerpt")).toHaveLength(3);
    expect(tiggo8NewRu.find((item) => item.id === "kb-chery-tiggo-8-pro-max-new-ru-7dct380-4x4")?.text).toContain("6.5±0.2 л");
    expect(tiggo8Ru.filter((item) => item.evidenceType === "vehicle_document_excerpt").some((item) => item.id.startsWith("kb-chery-tiggo-8-pro-max-new-"))).toBe(false);

    const pajeroRu = getVehicleRecommendations({
      make: "Mitsubishi", model: "Pajero", generation: "IV (2018–2021)", market: "RU", year: 2020, engine: "3.0L 6G72", transmission: "АКПП 5AT",
    }, "spiii", target);
    expect(pajeroRu.find((item) => item.id === "kb-mitsubishi-pajero-2020-ru-at-4wd")?.text).toContain("ATF SPIII");

    const asxRu = getVehicleRecommendations({
      make: "Mitsubishi", model: "ASX", generation: "I (2020–2023)", market: "RU", year: 2022, engine: "2.0L 4B11", transmission: "Вариатор CVT",
    }, "cvtf", target);
    expect(asxRu.find((item) => item.id === "kb-mitsubishi-asx-2022-ru-cvt-diff")?.text).toContain("CVTF-J4");

    const l200Ru = getVehicleRecommendations({
      make: "Mitsubishi", model: "L200", generation: "V (2019–2024)", market: "RU", year: 2023, engine: "2.4d 4N15", transmission: "АКПП",
    }, "adblue", target);
    expect(l200Ru.find((item) => item.id === "kb-mitsubishi-l200-2023-ru-coolant-tires-adblue")?.text).toContain("AdBlue");

    const lancerRu = getVehicleRecommendations({
      make: "Mitsubishi", model: "Lancer", generation: "X (2012–2016)", market: "RU", year: 2015, engine: "1.8L 4B10", transmission: "Вариатор CVT",
    }, "cvtf", target);
    expect(lancerRu.find((item) => item.id === "kb-mitsubishi-lancer-2015-ru-transmissions")?.text).toContain("CVTF-J4");

    const elantraUs = getVehicleRecommendations({
      make: "Hyundai", model: "Elantra", generation: "CN7 (2021–н.в.)", market: "US", year: 2023, engine: "2.0L Smartstream G 2.0", transmission: "IVT",
    }, "sp-cvt1", target);
    expect(elantraUs.find((item) => item.id === "kb-hyundai-elantra-2023-us-transmissions")?.text).toContain("SP-CVT1");

    const santaFeUs = getVehicleRecommendations({
      make: "Hyundai", model: "Santa Fe", generation: "TM (2021–2023)", market: "US", year: 2023, engine: "2.5L Smartstream G2.5 GDI", transmission: "АКПП 8AT",
    }, "wdctf", target);
    expect(santaFeUs.find((item) => item.id === "kb-hyundai-santa-fe-2023-us-transmissions-awd")?.text).toContain("ATF SP-IV");

    const palisadeUs = getVehicleRecommendations({
      make: "Hyundai", model: "Palisade", generation: "LX2 (2020–2025)", market: "US", year: 2023, engine: "3.8 GDI V6", transmission: "АКПП 8AT",
    }, "acea", target);
    expect(palisadeUs.find((item) => item.id === "kb-hyundai-palisade-2023-us-engine-oil")?.text).toContain("ACEA A5");

    const cx30Us = getVehicleRecommendations({
      make: "Mazda", model: "CX-30", generation: "DM (2020–н.в.)", market: "US", year: 2023, engine: "SKYACTIV-G 2.5", transmission: "АКПП 6AT",
    }, "atf", target);
    expect(cx30Us.find((item) => item.id === "kb-mazda-cx30-2023-us-transmissions-awd")?.text).toContain("ATF FZ");

    const cx9Us = getVehicleRecommendations({
      make: "Mazda", model: "CX-9", generation: "TC (2016–2023)", market: "US", year: 2023, engine: "SKYACTIV-G 2.5T", transmission: "АКПП 6AT",
    }, "fl-22", target);
    expect(cx9Us.find((item) => item.id === "kb-mazda-cx9-2023-us-coolant-plugs-tires")?.text).toContain("FL-22");

    const pathfinderUs = getVehicleRecommendations({
      make: "Nissan", model: "Pathfinder", generation: "R53 (2022–н.в.)", market: "US", year: 2023, engine: "3.5L VQ35DD", transmission: "АКПП 9AT",
    }, "matic r", target);
    expect(pathfinderUs.find((item) => item.id === "kb-nissan-pathfinder-2023-us-9at-awd")?.text).toContain("Matic R");

    const almeraZa = getVehicleRecommendations({
      make: "Nissan", model: "Almera", generation: "N17 (2013–2024)", market: "ZA", year: 2020, engine: "1.5L HR15DE", transmission: "АКПП 4AT",
    }, "hr15de", target);
    expect(almeraZa.find((item) => item.id === "kb-nissan-almera-n17-za-engine-oil")?.text).toContain("10W-30");
    // Almera N17 ZA must stay strictly isolated from RU catalog configurations (G15 K4M, B10 QG16DE, N16 QG15DE)
    for (const ruProfile of [
      { make: "Nissan", model: "Almera", generation: "G15 (2012–2018)", market: "RU", year: 2015, engine: "1.6L K4M (102 л.с.)", transmission: "АКПП 4-ст DP2" },
      { make: "Nissan", model: "Almera", generation: "Classic B10 (2006–2013)", market: "RU", year: 2010, engine: "1.6L QG16DE (107 л.с.)", transmission: "АКПП 4-ст" },
      { make: "Nissan", model: "Almera", generation: "N16 (2000–2006)", market: "RU", year: 2004, engine: "1.5L QG15DE (98 л.с.)", transmission: "АКПП 4-ст" },
    ]) {
      expect(getVehicleRecommendations(ruProfile, "", target).some((item) => item.evidenceType === "vehicle_document_excerpt")).toBe(false);
    }
  });

  it("isolates Toyota Corolla Cross Hybrid OEM specifications by model year and exact configuration", () => {
    const target: IngestedKnowledgeChunk[] = [];
    const raw = JSON.parse(readFileSync("data/knowledge_chunks.json", "utf8")) as unknown;
    expect(loadReviewedKnowledgeChunks(raw, target, [...catalogSources, ...publicKnowledgeSources])).toEqual({ loaded: 163, rejected: 0 });
    const exact = {
      make: "Toyota", model: "Corolla Cross", generation: "XG10 (2020–н.в.)", market: "US", year: 2023,
      engine: "2.0L Dynamic Force Hybrid (196 л.с.)", transmission: "E-CVT", driveType: "Полный привод AWD-i",
    };
    const excerpts = (vehicle: Parameters<typeof getVehicleRecommendations>[0]) =>
      getVehicleRecommendations(vehicle, "", target).filter((item) => item.evidenceType === "vehicle_document_excerpt");
    expect(excerpts({ ...exact, market: "us", engine: "2.0L Dynamic Force Hybrid (196 hp)" })).toHaveLength(2);
    for (const year of [2023, 2024]) {
      const prefix = `kb-toyota-corolla-cross-hybrid-${year}-us-`;
      const items = excerpts({ ...exact, year });
      expect(items.map((item) => item.id)).toEqual([`${prefix}powertrain`, `${prefix}fuel-tank`]);
      expect(items[1].text).toContain("10,6 галлона США");
      expect(items.every((item) => item.knowledgeLevel === "configuration")).toBe(true);
      expect(items[1].citation?.sourceUrl).toContain(`/pdf/${year}/`);
    }
    for (const wrong of [
      { year: 2022 }, { year: 2025 }, { market: "RU" }, { market: undefined }, { generation: "E210" },
      { engine: "2.0L M20A-FKS (169 л.с.)" }, { engine: "1.8L Hybrid 2ZR-FXE (140 л.с.)" },
      { transmission: "Вариатор Direct Shift-CVT" }, { transmission: "CVT" },
      { driveType: "FWD" }, { driveType: undefined }, { engine: "20L Dynamic Force Hybrid (196 л.с.)" },
    ]) {
      expect(excerpts({ ...exact, ...wrong })).toEqual([]);
    }
  });

  it("matches Nissan Z52 US by model year and excludes AWD procedures from FWD", () => {
    const target: IngestedKnowledgeChunk[] = [];
    const raw = JSON.parse(readFileSync("data/knowledge_chunks.json", "utf8")) as unknown;
    expect(loadReviewedKnowledgeChunks(raw, target, [...catalogSources, ...publicKnowledgeSources])).toEqual({ loaded: 163, rejected: 0 });
    const options = { matchPolicy: "exact_configuration" } as const;
    const exact = { make: "Nissan", model: "Murano", generation: "Z52", market: "US", year: 2020,
      engine: "3.5L V6 VQ35DE (260 hp)", transmission: "Xtronic CVT", driveType: "AWD" };
    const hits = (vehicle: Parameters<typeof getVehicleRecommendations>[0]) =>
      getVehicleRecommendations(vehicle, "", target, options).filter((item) => item.evidenceType === "vehicle_document_excerpt");
    for (const year of [2020, 2023]) {
      const prefix = "kb-nissan-murano-z52-" + year + "-us-";
      const awd = hits({ ...exact, year });
      expect(awd).toHaveLength(5);
      expect(awd.every((item) => item.id.startsWith(prefix) && item.knowledgeLevel === "configuration")).toBe(true);
      expect(awd.find((item) => item.id === prefix + "powertrain")?.text).toContain("260 hp");
      expect(hits({ ...exact, year, driveType: "Передний привод FWD" }).map((item) => item.id)).toEqual(
        awd.filter((item) => item.id !== prefix + "awd-fluids").map((item) => item.id));
      expect(awd.find((item) => item.id === prefix + "engine-oil")?.text).toContain(year === 2020 ? "0W-20 SN" : "0W-20 SP");
    }
    expect(hits({ ...exact, engine: "VQ35DE", transmission: "Вариатор Xtronic CVT" })).toHaveLength(5);
    for (const wrong of [
      { market: "RU" }, { market: undefined }, { model: "Rogue" }, { generation: "Z51" }, { year: 2019 }, { year: 2021 }, { year: 2022 }, { year: 2024 },
      { year: 2020.5 }, { engine: "3.5L V6 VQ35DE (249 л.с.)" }, { engine: "3.5L V6 VQ35DD" },
      { transmission: "e-CVT" }, { transmission: "CVT" }, { driveType: "4WD" }, { driveType: undefined },
    ]) expect(hits({ ...exact, ...wrong })).toEqual([]);
    const searchFilters = { brand: "Nissan", model: exact.model, yearStart: exact.year, yearEnd: exact.year,
      generation: exact.generation, market: "us", engine: exact.engine, transmission: exact.transmission };
    expect(searchKnowledge("", { ...searchFilters, driveType: "AWD" }, target, options).some((item) => item.id.endsWith("awd-fluids"))).toBe(true);
    expect(searchKnowledge("", { ...searchFilters, driveType: "FWD" }, target, options).some((item) => item.id.endsWith("awd-fluids"))).toBe(false);
    expect(searchKnowledge("", searchFilters, target, options).some((item) => item.metadata.sourceType === "official_manual")).toBe(false);
    expect(hits({ make: "Nissan", model: "Murano", generation: "Z51", year: 2014, market: "US",
      engine: "VQ35DE", transmission: "CVT", driveType: "AWD" })).toEqual([]);
  });
});
