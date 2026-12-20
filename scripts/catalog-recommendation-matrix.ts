import fs from "node:fs";
import { brands, catalogSources, engines, generations, models, modifications, modificationEvidence, transmissions } from "../src/catalog/database";
import { loadReviewedKnowledgeChunks } from "../src/catalog/ingestion";
import { getVehicleRecommendations } from "../src/catalog/recommendations";
import { publicKnowledgeSources } from "../src/catalog/publicSources";
import type { IngestedKnowledgeChunk } from "../src/catalog/types";
import { verifyModification } from "../src/catalog/verification";

const sourceById = new Map(publicKnowledgeSources.map((source) => [source.id, source]));
const modelById = new Map(models.map((model) => [model.id, model]));
const brandById = new Map(brands.map((brand) => [brand.id, brand]));
const generationById = new Map(generations.map((generation) => [generation.id, generation]));
const engineById = new Map(engines.map((engine) => [engine.id, engine]));
const transmissionById = new Map(transmissions.map((transmission) => [transmission.id, transmission]));
const reviewedChunks: IngestedKnowledgeChunk[] = [];
const corpus = JSON.parse(fs.readFileSync("data/knowledge_chunks.json", "utf8")) as unknown;
const corpusStatus = loadReviewedKnowledgeChunks(corpus, reviewedChunks, [...catalogSources, ...publicKnowledgeSources]);
const queries = ["", "тормоза", "масла", "перегрев", "ошибка"] as const;
const evidenceCounts: Record<string, number> = {};
const errors: string[] = [];
let recommendationChecks = 0;
let marketYearChecks = 0;
let referencedSources = 0;
let configurationProfiles = 0;

function checkRecommendations(label: string, vehicle: Parameters<typeof getVehicleRecommendations>[0]): void {
  for (const query of queries) {
    const recommendations = getVehicleRecommendations(vehicle, query, reviewedChunks);
    recommendationChecks += 1;
    const ids = new Set<string>();
    for (const item of recommendations) {
      if (ids.has(item.id)) errors.push(label + "/" + query + ": duplicate recommendation " + item.id);
      ids.add(item.id);
      const evidenceType = item.evidenceType || "missing_evidence_type";
      evidenceCounts[evidenceType] = (evidenceCounts[evidenceType] || 0) + 1;
      if (!["high", "medium", "low"].includes(item.confidence)) errors.push(label + ": invalid confidence on " + item.id);
      if (item.sourceIds.length !== item.sources.length) errors.push(label + ": source resolution mismatch on " + item.id);
      for (const sourceId of item.sourceIds) {
        referencedSources += 1;
        const source = sourceById.get(sourceId);
        if (!source) { errors.push(label + ": unknown public source " + sourceId + " on " + item.id); continue; }
        if (!source.url.startsWith("https://")) errors.push(label + ": non-HTTPS source " + sourceId);
        if (!item.sources.some((resolved) => resolved.id === sourceId)) errors.push(label + ": source " + sourceId + " was not resolved on " + item.id);
      }
      if (item.evidenceType === "vehicle_document_excerpt") {
        if (item.confidence !== "high" || !item.citation) errors.push(label + ": document excerpt lacks high confidence or citation");
        if (!item.citation?.locator || !/^[a-f0-9]{64}$/i.test(item.citation.documentHash)) errors.push(label + ": invalid document citation on " + item.id);
      }
    }
  }
}

for (const model of models) {
  const brand = brandById.get(model.brandId);
  if (!brand) { errors.push(model.id + ": model has no brand"); continue; }
  checkRecommendations("model:" + brand.name + "/" + model.name, { make: brand.name, model: model.name });
}

for (const modification of modifications) {
  configurationProfiles += 1;
  const generation = generationById.get(modification.generationId);
  const model = generation && modelById.get(generation.modelId);
  const brand = model && brandById.get(model.brandId);
  if (!generation || !model || !brand) { errors.push(modification.id + ": broken catalog references"); continue; }
  const engine = modification.engineId ? engineById.get(modification.engineId) : undefined;
  const transmission = modification.transmissionId ? transmissionById.get(modification.transmissionId) : undefined;
  const audit = verifyModification(modification, modificationEvidence, catalogSources);
  if (audit.status === "verified" && audit.missingEvidence.length > 0) errors.push(modification.id + ": verified with missing evidence");
  checkRecommendations("configuration:" + modification.id, {
    make: brand.name, model: model.name, generation: generation.name,
    year: modification.yearStart ?? generation.productionStart ?? undefined,
    engine: engine?.name || undefined,
    transmission: transmission ? (transmission.type + " " + (transmission.model || "")).trim() : undefined,
    fuelType: modification.fuelType || undefined, currentMileage: 0,
  });
  const unscoped = getVehicleRecommendations({
    make: brand.name, model: model.name, generation: generation.name,
    year: modification.yearStart ?? generation.productionStart ?? undefined,
    engine: engine?.name || undefined,
    transmission: transmission ? (transmission.type + " " + (transmission.model || "")).trim() : undefined,
  }, "масла", reviewedChunks);
  if (unscoped.some((item) => item.evidenceType === "vehicle_document_excerpt")) errors.push(modification.id + ": document evidence returned without a confirmed market");

  const candidateYears = new Set<number>();
  const firstYear = modification.yearStart ?? generation.productionStart;
  const lastYear = modification.yearEnd ?? generation.productionEnd ?? 2026;
  if (firstYear !== null && firstYear !== undefined && lastYear >= firstYear) {
    for (let year = firstYear; year <= lastYear; year += 1) candidateYears.add(year);
  } else {
    candidateYears.add(2026);
  }
  const markets = [undefined, "TH", "RU", "US", "EU"] as const;
  for (const year of candidateYears) {
    for (const market of markets) {
      const profile = {
        make: brand.name, model: model.name, generation: generation.name, market, year,
        engine: engine?.name || undefined,
        transmission: transmission ? (transmission.type + " " + (transmission.model || "")).trim() : undefined,
      };
      const excerpts = getVehicleRecommendations(profile, "", reviewedChunks)
        .filter((item) => item.evidenceType === "vehicle_document_excerpt");
      marketYearChecks += 1;
      const shouldMatchNissanManual = brand.name === "Nissan"
        && model.name === "X-Trail"
        && /^T32\b/i.test(generation.name)
        && market === "TH"
        && year === 2014
        && Boolean(engine?.name.includes("MR20DD"))
        && transmission?.type === "CVT";
      const shouldMatchXtrailT32FaceliftEuManual = brand.name === "Nissan"
        && model.name === "X-Trail"
        && /^T32\s+Рестайлинг/i.test(generation.name)
        && market === "EU"
        && year === 2021
        && Boolean(engine?.name.includes("MR20DD"))
        && transmission?.type === "CVT";
      const shouldMatchMazdaKeManual = brand.name === "Mazda"
        && model.name === "CX-5"
        && /^KE\b/i.test(generation.name)
        && market === "US"
        && year === 2016
        && Boolean(engine?.name.includes("2.0L SkyActiv-G"))
        && transmission?.type === "Автомат";
      const shouldMatchMurano2014Manual = brand.name === "Nissan"
        && model.name === "Murano"
        && /^Z51\b/i.test(generation.name)
        && market === "US"
        && year === 2014
        && Boolean(engine?.name.includes("VQ35DE"))
        && transmission?.type === "CVT";
      const shouldMatchMurano2020Manual = brand.name === "Nissan"
        && model.name === "Murano"
        && /^Z52\b/i.test(generation.name)
        && market === "US"
        && year === 2020
        && Boolean(engine?.name.includes("VQ35DE"))
        && transmission?.type === "CVT";
      const shouldMatchMurano2023Manual = brand.name === "Nissan"
        && model.name === "Murano"
        && /^Z52\b/i.test(generation.name)
        && market === "US"
        && year === 2023
        && Boolean(engine?.name.includes("VQ35DE"))
        && transmission?.type === "CVT";
      const shouldMatchTeanaL33ThManual = brand.name === "Nissan"
        && model.name === "Teana"
        && /^L33\b/i.test(generation.name)
        && market === "TH"
        && year === 2018
        && Boolean(engine?.name.includes("QR25DE"))
        && transmission?.type === "CVT";
      const shouldMatchCoolrayNewRuManual = brand.name === "Geely"
        && model.name === "Coolray"
        && /^New\s+Рестайлинг/i.test(generation.name)
        && market === "RU"
        && year >= 2023 && year <= 2026
        && Boolean(engine?.name.includes("BHE15-EFZ"))
        && transmission?.type === "DCT";
      const shouldMatchTugellaFy11RuManual = brand.name === "Geely"
        && model.name === "Tugella"
        && /^FY11\b/i.test(generation.name)
        && market === "RU"
        && year === 2022
        && Boolean(engine?.name.includes("JLH-4G20TDB"))
        && transmission?.type === "Автомат";
      const shouldMatchArrizo8RuManual = brand.name === "Chery"
        && model.name === "Arrizo 8"
        && /^I\b/i.test(generation.name)
        && market === "RU"
        && year >= 2023 && year <= 2026
        && Boolean(engine?.name.includes("SQRF4J16C"))
        && transmission?.type === "DCT";
      const shouldMatchDargoRuManual = brand.name === "Haval"
        && model.name === "Dargo"
        && /^I\b/i.test(generation.name)
        && market === "RU"
        && year >= 2022 && year <= 2025
        && Boolean(engine?.name.includes("GW4N20"))
        && transmission?.type === "DCT";
      const shouldMatchJolion2021RuManual = brand.name === "Haval"
        && model.name === "Jolion"
        && /^I\s+\(2021/i.test(generation.name)
        && market === "RU"
        && year >= 2021 && year <= 2024
        && Boolean(engine?.name.includes("GW4G15K"))
        && transmission?.type === "DCT";
      const shouldMatchJolion2024RuManual = brand.name === "Haval"
        && model.name === "Jolion"
        && /^I\s+Рестайлинг/i.test(generation.name)
        && market === "RU"
        && year >= 2024 && year <= 2026
        && Boolean(engine?.name.includes("GW4G15K"))
        && transmission?.type === "DCT";
      const shouldMatchTank300RuManual = brand.name === "Tank"
        && model.name === "300"
        && /^I\b/i.test(generation.name)
        && market === "RU"
        && year >= 2022 && year <= 2026
        && Boolean(engine?.name.includes("E20CB"))
        && transmission?.type === "Автомат";
      const shouldMatchTank500RuManual = brand.name === "Tank"
        && model.name === "500"
        && /^I\b/i.test(generation.name)
        && market === "RU"
        && year >= 2022 && year <= 2026
        && Boolean(engine?.name.includes("E30Z"))
        && transmission?.type === "Автомат";
      const shouldMatchChanganUniKRuManual = brand.name === "Changan"
        && model.name === "UNI-K"
        && /^I\b/i.test(generation.name)
        && market === "RU"
        && year >= 2021 && year <= 2026
        && Boolean(engine?.name.includes("JL486ZQ5"))
        && transmission?.type === "Автомат";
      const shouldMatchChanganCs55PlusRuManual = brand.name === "Changan"
        && model.name === "CS55 Plus"
        && /^II\b/i.test(generation.name)
        && market === "RU"
        && year >= 2022 && year <= 2026
        && Boolean(engine?.name.includes("JL473ZQ7"))
        && transmission?.type === "DCT";
      const shouldMatchOutlander2019RuManual = brand.name === "Mitsubishi"
        && model.name === "Outlander"
        && /^III\s+Рестайлинг/i.test(generation.name)
        && market === "RU"
        && year === 2019
        && Boolean(engine?.name.includes("4B11"))
        && transmission?.type === "CVT";
      const shouldMatchPajeroSport2021RuManual = brand.name === "Mitsubishi"
        && model.name === "Pajero Sport"
        && /^III\b/i.test(generation.name)
        && market === "RU"
        && year === 2021
        && Boolean(engine?.name.includes("4N15"))
        && transmission?.type === "Автомат";
      const shouldMatchTiggo7ProMaxRuManual = brand.name === "Chery"
        && model.name === "Tiggo 7 Pro Max"
        && /^I\s+Рестайлинг/i.test(generation.name)
        && market === "RU"
        && year >= 2023 && year <= 2024
        && Boolean(engine?.name.includes("SQRF4J16"))
        && transmission?.type === "DCT";
      const shouldMatchTiggo8ProMaxRuManual = brand.name === "Chery"
        && model.name === "Tiggo 8 Pro Max"
        && /^I\b/i.test(generation.name)
        && market === "RU"
        && year >= 2022 && year <= 2024
        && Boolean(engine?.name.includes("SQRF4J20"))
        && transmission?.type === "DCT";
      const shouldMatchTiggo4ProRuManual = brand.name === "Chery"
        && model.name === "Tiggo 4 Pro"
        && /^I\s+Рестайлинг/i.test(generation.name)
        && market === "RU"
        && year >= 2022 && year <= 2025
        && Boolean(engine?.name.includes("SQRE4G15C"))
        && transmission?.type === "CVT";
      const shouldMatchTiggo8ProMaxNewRuManual = brand.name === "Chery"
        && model.name === "Tiggo 8 Pro Max"
        && /^I\b/i.test(generation.name)
        && market === "RU"
        && year >= 2025 && year <= 2026
        && Boolean(engine?.name.includes("SQRF4J20"))
        && transmission?.type === "DCT";
      if (shouldMatchNissanManual && excerpts.length !== 5) {
        errors.push(modification.id + ": exact Nissan positive case expected 5 excerpts, got " + excerpts.length + " for " + market + "/" + year);
      } else if (shouldMatchXtrailT32FaceliftEuManual && excerpts.length !== 3) {
        errors.push(modification.id + ": exact Nissan X-Trail T32 facelift EU positive case expected 3 excerpts, got " + excerpts.length + " for " + market + "/" + year);
      } else if (shouldMatchMazdaKeManual && excerpts.length !== 3) {
        errors.push(modification.id + ": exact Mazda KE positive case expected 3 excerpts, got " + excerpts.length + " for " + market + "/" + year);
      } else if (shouldMatchMurano2014Manual && excerpts.length !== 3) {
        errors.push(modification.id + ": exact Nissan Murano 2014 positive case expected 3 excerpts, got " + excerpts.length + " for " + market + "/" + year);
      } else if (shouldMatchMurano2020Manual && excerpts.length !== 3) {
        errors.push(modification.id + ": exact Nissan Murano 2020 positive case expected 3 excerpts, got " + excerpts.length + " for " + market + "/" + year);
      } else if (shouldMatchMurano2023Manual && excerpts.length !== 3) {
        errors.push(modification.id + ": exact Nissan Murano 2023 positive case expected 3 excerpts, got " + excerpts.length + " for " + market + "/" + year);
      } else if (shouldMatchTeanaL33ThManual && excerpts.length !== 3) {
        errors.push(modification.id + ": exact Nissan Teana L33 TH positive case expected 3 excerpts, got " + excerpts.length + " for " + market + "/" + year);
      } else if (shouldMatchCoolrayNewRuManual && excerpts.length !== 3) {
        errors.push(modification.id + ": exact Geely Coolray New RU positive case expected 3 excerpts, got " + excerpts.length + " for " + market + "/" + year);
      } else if (shouldMatchTugellaFy11RuManual && excerpts.length !== 3) {
        errors.push(modification.id + ": exact Geely Tugella FY11 RU positive case expected 3 excerpts, got " + excerpts.length + " for " + market + "/" + year);
      } else if (shouldMatchArrizo8RuManual && excerpts.length !== 3) {
        errors.push(modification.id + ": exact Chery Arrizo 8 RU positive case expected 3 excerpts, got " + excerpts.length + " for " + market + "/" + year);
      } else if (shouldMatchDargoRuManual && excerpts.length !== 3) {
        errors.push(modification.id + ": exact Haval Dargo RU positive case expected 3 excerpts, got " + excerpts.length + " for " + market + "/" + year);
      } else if (shouldMatchJolion2021RuManual && excerpts.length !== 3) {
        errors.push(modification.id + ": exact Haval Jolion 2021 RU positive case expected 3 excerpts, got " + excerpts.length + " for " + market + "/" + year);
      } else if (shouldMatchJolion2024RuManual && excerpts.length !== 3) {
        errors.push(modification.id + ": exact Haval Jolion 2024 RU positive case expected 3 excerpts, got " + excerpts.length + " for " + market + "/" + year);
      } else if (shouldMatchTank300RuManual && excerpts.length !== 3) {
        errors.push(modification.id + ": exact Tank 300 RU positive case expected 3 excerpts, got " + excerpts.length + " for " + market + "/" + year);
      } else if (shouldMatchTank500RuManual && excerpts.length !== 3) {
        errors.push(modification.id + ": exact Tank 500 RU positive case expected 3 excerpts, got " + excerpts.length + " for " + market + "/" + year);
      } else if (shouldMatchChanganUniKRuManual && excerpts.length !== 3) {
        errors.push(modification.id + ": exact Changan UNI-K RU positive case expected 3 excerpts, got " + excerpts.length + " for " + market + "/" + year);
      } else if (shouldMatchChanganCs55PlusRuManual && excerpts.length !== 3) {
        errors.push(modification.id + ": exact Changan CS55 Plus RU positive case expected 3 excerpts, got " + excerpts.length + " for " + market + "/" + year);
      } else if (shouldMatchOutlander2019RuManual && excerpts.length !== 3) {
        errors.push(modification.id + ": exact Mitsubishi Outlander 2019 RU positive case expected 3 excerpts, got " + excerpts.length + " for " + market + "/" + year);
      } else if (shouldMatchPajeroSport2021RuManual && excerpts.length !== 3) {
        errors.push(modification.id + ": exact Mitsubishi Pajero Sport 2021 RU positive case expected 3 excerpts, got " + excerpts.length + " for " + market + "/" + year);
      } else if (shouldMatchTiggo7ProMaxRuManual && excerpts.length !== 3) {
        errors.push(modification.id + ": exact Chery Tiggo 7 Pro Max RU positive case expected 3 excerpts, got " + excerpts.length + " for " + market + "/" + year);
      } else if (shouldMatchTiggo8ProMaxRuManual && excerpts.length !== 3) {
        errors.push(modification.id + ": exact Chery Tiggo 8 Pro Max RU positive case expected 3 excerpts, got " + excerpts.length + " for " + market + "/" + year);
      } else if (shouldMatchTiggo4ProRuManual && excerpts.length !== 3) {
        errors.push(modification.id + ": exact Chery Tiggo 4 Pro RU positive case expected 3 excerpts, got " + excerpts.length + " for " + market + "/" + year);
      } else if (shouldMatchTiggo8ProMaxNewRuManual && excerpts.length !== 3) {
        errors.push(modification.id + ": exact Chery Tiggo 8 Pro Max New RU positive case expected 3 excerpts, got " + excerpts.length + " for " + market + "/" + year);
      } else if (
        !shouldMatchNissanManual
        && !shouldMatchXtrailT32FaceliftEuManual
        && !shouldMatchMazdaKeManual
        && !shouldMatchMurano2014Manual
        && !shouldMatchMurano2020Manual
        && !shouldMatchMurano2023Manual
        && !shouldMatchTeanaL33ThManual
        && !shouldMatchCoolrayNewRuManual
        && !shouldMatchTugellaFy11RuManual
        && !shouldMatchArrizo8RuManual
        && !shouldMatchDargoRuManual
        && !shouldMatchJolion2021RuManual
        && !shouldMatchJolion2024RuManual
        && !shouldMatchTank300RuManual
        && !shouldMatchTank500RuManual
        && !shouldMatchChanganUniKRuManual
        && !shouldMatchChanganCs55PlusRuManual
        && !shouldMatchOutlander2019RuManual
        && !shouldMatchPajeroSport2021RuManual
        && !shouldMatchTiggo7ProMaxRuManual
        && !shouldMatchTiggo8ProMaxRuManual
        && !shouldMatchTiggo4ProRuManual
        && !shouldMatchTiggo8ProMaxNewRuManual
        && excerpts.length > 0
      ) {
        errors.push(modification.id + ": unexpected document evidence for " + (market || "unknown-market") + "/" + year);
      }
    }
  }
}

const exactNissan = getVehicleRecommendations({
  make: "Nissan", model: "X-Trail", generation: "T32 (2013–2017)", market: "TH", year: 2014,
  engine: "2.0L MR20DD (144 л.с.)", transmission: "Вариатор CVT",
}, "", reviewedChunks).filter((item) => item.evidenceType === "vehicle_document_excerpt");
const exactMazdaKe = getVehicleRecommendations({
  make: "Mazda", model: "CX-5", generation: "KE (2011–2017)", market: "US", year: 2016,
  engine: "2.0L SkyActiv-G (150 л.с.)", transmission: "АКПП 6-ст",
}, "", reviewedChunks).filter((item) => item.evidenceType === "vehicle_document_excerpt");
const exactMazdaKf = getVehicleRecommendations({
  make: "Mazda", model: "CX-5", generation: "KF Рестайлинг (2017–н.в.)", market: "US", year: 2021,
  engine: "2.5L SkyActiv-G (194 л.с.)", transmission: "АКПП 6-ст SkyActiv-Drive",
}, "", reviewedChunks).filter((item) => item.evidenceType === "vehicle_document_excerpt");
const exactNissanT33 = getVehicleRecommendations({
  make: "Nissan", model: "X-Trail", generation: "T33 (2021–н.в.)", market: "EU", year: 2023,
  engine: "1.5 VC-Turbo e-POWER (204 л.с.)", transmission: "Редуктор e-4ORCE",
}, "", reviewedChunks).filter((item) => item.evidenceType === "vehicle_document_excerpt");
const exactHyundaiTucson2022 = getVehicleRecommendations({
  make: "Hyundai", model: "Tucson", generation: "NX4 (2020–н.в.)", market: "US", year: 2022,
  engine: "2.5L Smartstream G4KN (190 л.с.)", transmission: "АКПП 8-ст",
}, "", reviewedChunks).filter((item) => item.evidenceType === "vehicle_document_excerpt");
const exactHyundaiTucson2023 = getVehicleRecommendations({
  make: "Hyundai", model: "Tucson", generation: "NX4 (2020–н.в.)", market: "US", year: 2023,
  engine: "2.5L Smartstream G4KN (190 л.с.)", transmission: "АКПП 8-ст",
}, "", reviewedChunks).filter((item) => item.evidenceType === "vehicle_document_excerpt");
const exactMazda6 = getVehicleRecommendations({
  make: "Mazda", model: "6", generation: "GJ / GL (2012–2024)", market: "US", year: 2021,
  engine: "2.5L SkyActiv-G (194 л.с.)", transmission: "АКПП 6-ст SkyActiv-Drive",
}, "", reviewedChunks).filter((item) => item.evidenceType === "vehicle_document_excerpt");
const exactNissanMurano2020 = getVehicleRecommendations({
  make: "Nissan", model: "Murano", generation: "Z52 (2014–2023)", market: "US", year: 2020,
  engine: "3.5L V6 VQ35DE (249 л.с.)", transmission: "Вариатор Xtronic CVT",
}, "", reviewedChunks).filter((item) => item.evidenceType === "vehicle_document_excerpt");
const exactNissanMurano2023 = getVehicleRecommendations({
  make: "Nissan", model: "Murano", generation: "Z52 (2014–2023)", market: "US", year: 2023,
  engine: "3.5L V6 VQ35DE (249 л.с.)", transmission: "Вариатор Xtronic CVT",
}, "", reviewedChunks).filter((item) => item.evidenceType === "vehicle_document_excerpt");
const exactMazdaCx5Kf2023 = getVehicleRecommendations({
  make: "Mazda", model: "CX-5", generation: "KF Рестайлинг (2017–н.в.)", market: "US", year: 2023,
  engine: "2.5L SkyActiv-G (194 л.с.)", transmission: "АКПП 6-ст SkyActiv-Drive",
}, "", reviewedChunks).filter((item) => item.evidenceType === "vehicle_document_excerpt");
const exactMazda3Bm2016 = getVehicleRecommendations({
  make: "Mazda", model: "3", generation: "BM (2013–2019)", market: "US", year: 2016,
  engine: "2.0L SkyActiv-G (150 л.с.)", transmission: "АКПП 6-ст",
}, "", reviewedChunks).filter((item) => item.evidenceType === "vehicle_document_excerpt");
const exactHyundaiTucsonTl2020 = getVehicleRecommendations({
  make: "Hyundai", model: "Tucson", generation: "TL (2015–2020)", market: "US", year: 2020,
  engine: "2.0L Nu GDI G4NC (161 л.с.)", transmission: "АКПП 6-ст",
}, "", reviewedChunks).filter((item) => item.evidenceType === "vehicle_document_excerpt");
const exactNissanMurano2014 = getVehicleRecommendations({
  make: "Nissan", model: "Murano", generation: "Z51 (2008–2015)", market: "US", year: 2014,
  engine: "3.5L V6 VQ35DE (249 л.с.)", transmission: "Вариатор Xtronic CVT",
}, "", reviewedChunks).filter((item) => item.evidenceType === "vehicle_document_excerpt");
const exactNissanXtrailT32Facelift2021 = getVehicleRecommendations({
  make: "Nissan", model: "X-Trail", generation: "T32 Рестайлинг (2017–2022)", market: "EU", year: 2021,
  engine: "2.0L MR20DD (144 л.с.)", transmission: "Вариатор Xtronic CVT",
}, "", reviewedChunks).filter((item) => item.evidenceType === "vehicle_document_excerpt");
const exactNissanRogueSport2020 = getVehicleRecommendations({
  make: "Nissan", model: "Rogue Sport", generation: "J11", market: "US", year: 2020,
  engine: "2.0L MR20DD", transmission: "Вариатор Xtronic CVT",
}, "", reviewedChunks).filter((item) => item.evidenceType === "vehicle_document_excerpt");
const exactNissanAltima2018 = getVehicleRecommendations({
  make: "Nissan", model: "Altima", generation: "L33", market: "US", year: 2018,
  engine: "2.5L QR25DE", transmission: "Вариатор Xtronic CVT",
}, "", reviewedChunks).filter((item) => item.evidenceType === "vehicle_document_excerpt");
const exactNissanTeanaL332018 = getVehicleRecommendations({
  make: "Nissan", model: "Teana", generation: "L33 (2014–2020)", market: "TH", year: 2018,
  engine: "2.5L QR25DE (173 л.с.)", transmission: "Вариатор Xtronic CVT",
}, "", reviewedChunks).filter((item) => item.evidenceType === "vehicle_document_excerpt");
const exactNissanQashqaiJ122021 = getVehicleRecommendations({
  make: "Nissan", model: "Qashqai", generation: "J12", market: "ZA", year: 2021,
  engine: "1.3T HR13DDT", transmission: "Вариатор Xtronic CVT",
}, "", reviewedChunks).filter((item) => item.evidenceType === "vehicle_document_excerpt");
const exactGeelyCoolrayNew2024 = getVehicleRecommendations({
  make: "Geely", model: "Coolray", generation: "New Рестайлинг (2023–н.в.)", market: "RU", year: 2024,
  engine: "1.5T 4-цил. (BHE15-EFZ) (147 л.с.)", transmission: "РКПП 7DCT",
}, "", reviewedChunks).filter((item) => item.evidenceType === "vehicle_document_excerpt");
const exactGeelyTugella2022 = getVehicleRecommendations({
  make: "Geely", model: "Tugella", generation: "FY11 (2020–2024)", market: "RU", year: 2022,
  engine: "2.0T Drive-E (JLH-4G20TDB) (238 л.с.)", transmission: "АКПП 8-ст. (Aisin)",
}, "", reviewedChunks).filter((item) => item.evidenceType === "vehicle_document_excerpt");
const exactGeelyMonjaro2023 = getVehicleRecommendations({
  make: "Geely", model: "Monjaro", generation: "KX11 (2022–н.в.)", market: "RU", year: 2023,
  engine: "2.0T JLH-4G20TDB", transmission: "АКПП 8-ст. (Aisin)",
}, "", reviewedChunks).filter((item) => item.evidenceType === "vehicle_document_excerpt");
const exactCheryArrizo82024 = getVehicleRecommendations({
  make: "Chery", model: "Arrizo 8", generation: "I (2022–н.в.)", market: "RU", year: 2024,
  engine: "1.6 TGDI SQRF4J16C (186 л.с.)", transmission: "Робот 7DCT300",
}, "", reviewedChunks).filter((item) => item.evidenceType === "vehicle_document_excerpt");
const exactHavalDargo2023 = getVehicleRecommendations({
  make: "Haval", model: "Dargo", generation: "I (2022–н.в.)", market: "RU", year: 2023,
  engine: "2.0T GW4N20 (192 л.с.)", transmission: "РКПП 7DCT",
}, "", reviewedChunks).filter((item) => item.evidenceType === "vehicle_document_excerpt");
const exactHavalJolion2023 = getVehicleRecommendations({
  make: "Haval", model: "Jolion", generation: "I (2021–2024)", market: "RU", year: 2023,
  engine: "1.5T GW4G15K (143 л.с., 2WD)", transmission: "РКПП 7DCT",
}, "", reviewedChunks).filter((item) => item.evidenceType === "vehicle_document_excerpt");
const exactHavalJolion2025 = getVehicleRecommendations({
  make: "Haval", model: "Jolion", generation: "I Рестайлинг (2024–н.в.)", market: "RU", year: 2025,
  engine: "1.5T GW4G15K (143 л.с., 2WD)", transmission: "РКПП 7DCT",
}, "", reviewedChunks).filter((item) => item.evidenceType === "vehicle_document_excerpt");
const exactHavalF72022 = getVehicleRecommendations({
  make: "Haval", model: "F7", generation: "I", market: "RU", year: 2022,
  engine: "1.5T GW4B15A", transmission: "DCT7",
}, "", reviewedChunks).filter((item) => item.evidenceType === "vehicle_document_excerpt");
const exactHavalF7New2025 = getVehicleRecommendations({
  make: "Haval", model: "F7", generation: "II", market: "RU", year: 2025,
  engine: "1.5T GW4B15L", transmission: "7DCT",
}, "", reviewedChunks).filter((item) => item.evidenceType === "vehicle_document_excerpt");
const exactTank3002024 = getVehicleRecommendations({
  make: "Tank", model: "300", generation: "I (2022–н.в.)", market: "RU", year: 2024,
  engine: "2.0T E20CB (220 л.с.)", transmission: "Автомат 8HP50",
}, "", reviewedChunks).filter((item) => item.evidenceType === "vehicle_document_excerpt");
const exactTank5002024 = getVehicleRecommendations({
  make: "Tank", model: "500", generation: "I (2022–н.в.)", market: "RU", year: 2024,
  engine: "3.0 V6 Twin-Turbo E30Z (299 л.с.)", transmission: "Автомат",
}, "", reviewedChunks).filter((item) => item.evidenceType === "vehicle_document_excerpt");
const exactChanganUniK2023 = getVehicleRecommendations({
  make: "Changan", model: "UNI-K", generation: "I (2021–н.в.)", market: "RU", year: 2023,
  engine: "2.0T BlueCore JL486ZQ5 (226 л.с.)", transmission: "АКПП 8-ст. (Aisin)",
}, "", reviewedChunks).filter((item) => item.evidenceType === "vehicle_document_excerpt");
const exactChanganCs55Plus2024 = getVehicleRecommendations({
  make: "Changan", model: "CS55 Plus", generation: "II (2022–н.в.)", market: "RU", year: 2024,
  engine: "1.5T BlueCore JL473ZQ7 (181 л.с.)", transmission: "РКПП 7DCT",
}, "", reviewedChunks).filter((item) => item.evidenceType === "vehicle_document_excerpt");
const exactOutlander2019 = getVehicleRecommendations({
  make: "Mitsubishi", model: "Outlander", generation: "III Рестайлинг (2015–2022)", market: "RU", year: 2019,
  engine: "2.0L 4B11 (146 л.с.)", transmission: "Вариатор CVT",
}, "", reviewedChunks).filter((item) => item.evidenceType === "vehicle_document_excerpt");
const exactPajeroSport2021 = getVehicleRecommendations({
  make: "Mitsubishi", model: "Pajero Sport", generation: "III (2015–н.в.)", market: "RU", year: 2021,
  engine: "2.4d 4N15 (181 л.с.)", transmission: "АКПП 8-ст. (Aisin)",
}, "", reviewedChunks).filter((item) => item.evidenceType === "vehicle_document_excerpt");
const exactTiggo7ProMax2024 = getVehicleRecommendations({
  make: "Chery", model: "Tiggo 7 Pro Max", generation: "I Рестайлинг (2023–н.в.)", market: "RU", year: 2024,
  engine: "1.6 TGDI SQRF4J16 (150 л.с.)", transmission: "РКПП 7DCT300",
}, "", reviewedChunks).filter((item) => item.evidenceType === "vehicle_document_excerpt");
const exactTiggo8ProMax2023 = getVehicleRecommendations({
  make: "Chery", model: "Tiggo 8 Pro Max", generation: "I (2022–н.в.)", market: "RU", year: 2023,
  engine: "2.0 TGDI SQRF4J20 (197 л.с.)", transmission: "РКПП 7DCT380",
}, "", reviewedChunks).filter((item) => item.evidenceType === "vehicle_document_excerpt");
const exactOmodaC5Dct2025 = getVehicleRecommendations({
  make: "Omoda", model: "C5", generation: "I (2022–н.в.)", market: "RU", year: 2025,
  engine: "1.5T SQRE4T15C (147 л.с.)", transmission: "РКПП 7DCT",
}, "", reviewedChunks).filter((item) => item.evidenceType === "vehicle_document_excerpt");
const exactGeelyCoolraySx11A52024 = getVehicleRecommendations({
  make: "Geely", model: "Coolray", generation: "SX11 (2020–2023)", market: "RU", year: 2024,
  engine: "1.5T BHE15-AFZ", transmission: "РКПП 7DCT",
}, "", reviewedChunks).filter((item) => item.evidenceType === "vehicle_document_excerpt");
const exactGeelyMonjaroKx11A32025 = getVehicleRecommendations({
  make: "Geely", model: "Monjaro", generation: "KX11 (2022–н.в.)", market: "RU", year: 2025,
  engine: "2.0T JLH-4G20TDB", transmission: "АКПП 8-ст. (Aisin)",
}, "", reviewedChunks).filter((item) => item.evidenceType === "vehicle_document_excerpt");
const exactCheryTiggo4Pro2024 = getVehicleRecommendations({
  make: "Chery", model: "Tiggo 4 Pro", generation: "I Рестайлинг (2022–н.в.)", market: "RU", year: 2024,
  engine: "1.5L SQRE4G15C (113 л.с.)", transmission: "Вариатор CVT18/CVT25",
}, "", reviewedChunks).filter((item) => item.evidenceType === "vehicle_document_excerpt");
const exactCheryTiggo8ProMaxNew2025 = getVehicleRecommendations({
  make: "Chery", model: "Tiggo 8 Pro Max", generation: "I (2022–н.в.)", market: "RU", year: 2025,
  engine: "2.0 TGDI SQRF4J20 (197 л.с.)", transmission: "РКПП 7DCT380",
}, "", reviewedChunks).filter((item) => item.evidenceType === "vehicle_document_excerpt");
const exactMitsubishiPajero2020 = getVehicleRecommendations({
  make: "Mitsubishi", model: "Pajero", generation: "IV (2018–2021)", market: "RU", year: 2020,
  engine: "3.0L 6G72", transmission: "АКПП 5AT",
}, "", reviewedChunks).filter((item) => item.evidenceType === "vehicle_document_excerpt");
const exactMitsubishiAsx2022 = getVehicleRecommendations({
  make: "Mitsubishi", model: "ASX", generation: "I (2020–2023)", market: "RU", year: 2022,
  engine: "2.0L 4B11", transmission: "Вариатор CVT",
}, "", reviewedChunks).filter((item) => item.evidenceType === "vehicle_document_excerpt");
const exactMitsubishiL2002023 = getVehicleRecommendations({
  make: "Mitsubishi", model: "L200", generation: "V (2019–2024)", market: "RU", year: 2023,
  engine: "2.4d 4N15", transmission: "АКПП",
}, "", reviewedChunks).filter((item) => item.evidenceType === "vehicle_document_excerpt");
const exactMitsubishiLancer2015 = getVehicleRecommendations({
  make: "Mitsubishi", model: "Lancer", generation: "X (2012–2016)", market: "RU", year: 2015,
  engine: "1.8L 4B10", transmission: "Вариатор CVT",
}, "", reviewedChunks).filter((item) => item.evidenceType === "vehicle_document_excerpt");
const exactHyundaiElantra2023 = getVehicleRecommendations({
  make: "Hyundai", model: "Elantra", generation: "CN7 (2021–н.в.)", market: "US", year: 2023,
  engine: "2.0L Smartstream G 2.0", transmission: "IVT",
}, "", reviewedChunks).filter((item) => item.evidenceType === "vehicle_document_excerpt");
const exactHyundaiSantaFe2023 = getVehicleRecommendations({
  make: "Hyundai", model: "Santa Fe", generation: "TM (2021–2023)", market: "US", year: 2023,
  engine: "2.5L Smartstream G2.5 GDI", transmission: "АКПП 8AT",
}, "", reviewedChunks).filter((item) => item.evidenceType === "vehicle_document_excerpt");
const exactHyundaiPalisade2023 = getVehicleRecommendations({
  make: "Hyundai", model: "Palisade", generation: "LX2 (2020–2025)", market: "US", year: 2023,
  engine: "3.8 GDI V6", transmission: "АКПП 8AT",
}, "", reviewedChunks).filter((item) => item.evidenceType === "vehicle_document_excerpt");
const exactMazdaCx302023 = getVehicleRecommendations({
  make: "Mazda", model: "CX-30", generation: "DM (2020–н.в.)", market: "US", year: 2023,
  engine: "SKYACTIV-G 2.5", transmission: "АКПП 6AT",
}, "", reviewedChunks).filter((item) => item.evidenceType === "vehicle_document_excerpt");
const exactMazdaCx92023 = getVehicleRecommendations({
  make: "Mazda", model: "CX-9", generation: "TC (2016–2023)", market: "US", year: 2023,
  engine: "SKYACTIV-G 2.5T", transmission: "АКПП 6AT",
}, "", reviewedChunks).filter((item) => item.evidenceType === "vehicle_document_excerpt");
const exactNissanPathfinder2023 = getVehicleRecommendations({
  make: "Nissan", model: "Pathfinder", generation: "R53 (2022–н.в.)", market: "US", year: 2023,
  engine: "3.5L VQ35DD", transmission: "АКПП 9AT",
}, "", reviewedChunks).filter((item) => item.evidenceType === "vehicle_document_excerpt");
const exactNissanAlmeraN17Za2020 = getVehicleRecommendations({
  make: "Nissan", model: "Almera", generation: "N17 (2013–2024)", market: "ZA", year: 2020,
  engine: "1.5L HR15DE", transmission: "АКПП 4AT",
}, "", reviewedChunks).filter((item) => item.evidenceType === "vehicle_document_excerpt");
const corollaCrossHybridProfiles = [2023, 2024].map((year) => ({
  make: "Toyota", model: "Corolla Cross", generation: "XG10 (2020–н.в.)", market: "US", year,
  engine: "2.0L Dynamic Force Hybrid (196 л.с.)", transmission: "E-CVT",
}));
const exactCorollaCrossHybridCounts = corollaCrossHybridProfiles.map((profile) => {
  const excerpts = getVehicleRecommendations(profile, "", reviewedChunks).filter((item) => item.evidenceType === "vehicle_document_excerpt");
  if (excerpts.length !== 2 || excerpts.some((item) => !item.id.startsWith(`kb-toyota-corolla-cross-hybrid-${profile.year}-us-`))) {
    errors.push(`Exact Toyota Corolla Cross Hybrid US ${profile.year} positive control expected 2 same-year excerpts, got ${excerpts.length}`);
  }
  return excerpts.length;
});
const exactCorollaCrossHybrid = exactCorollaCrossHybridCounts.reduce((sum, count) => sum + count, 0);
if (corpusStatus.loaded !== 159 || corpusStatus.rejected !== 0) errors.push("Reviewed corpus status unexpected: " + corpusStatus.loaded + " loaded, " + corpusStatus.rejected + " rejected");
if (exactNissan.length !== 5) errors.push("Exact Nissan positive control expected 5 excerpts, got " + exactNissan.length);
if (exactMazdaKe.length !== 3) errors.push("Exact Mazda KE positive control expected 3 excerpts, got " + exactMazdaKe.length);
if (exactMazdaKf.length !== 3) errors.push("Exact Mazda KF positive control expected 3 excerpts, got " + exactMazdaKf.length);
if (exactNissanT33.length !== 3) errors.push("Exact Nissan T33 positive control expected 3 excerpts, got " + exactNissanT33.length);
if (exactHyundaiTucson2022.length !== 3) errors.push("Exact Hyundai Tucson 2022 positive control expected 3 excerpts, got " + exactHyundaiTucson2022.length);
if (exactHyundaiTucson2023.length !== 3) errors.push("Exact Hyundai Tucson 2023 positive control expected 3 excerpts, got " + exactHyundaiTucson2023.length);
if (exactMazda6.length !== 3) errors.push("Exact Mazda6 positive control expected 3 excerpts, got " + exactMazda6.length);
if (exactNissanMurano2020.length !== 3) errors.push("Exact Nissan Murano 2020 positive control expected 3 excerpts, got " + exactNissanMurano2020.length);
if (exactNissanMurano2023.length !== 3) errors.push("Exact Nissan Murano 2023 positive control expected 3 excerpts, got " + exactNissanMurano2023.length);
if (exactMazdaCx5Kf2023.length !== 3) errors.push("Exact Mazda CX-5 KF 2023 positive control expected 3 excerpts, got " + exactMazdaCx5Kf2023.length);
if (exactMazda3Bm2016.length !== 3) errors.push("Exact Mazda 3 BM 2016 positive control expected 3 excerpts, got " + exactMazda3Bm2016.length);
if (exactHyundaiTucsonTl2020.length !== 3) errors.push("Exact Hyundai Tucson TL 2020 positive control expected 3 excerpts, got " + exactHyundaiTucsonTl2020.length);
if (exactNissanMurano2014.length !== 3) errors.push("Exact Nissan Murano 2014 positive control expected 3 excerpts, got " + exactNissanMurano2014.length);
if (exactNissanXtrailT32Facelift2021.length !== 3) errors.push("Exact Nissan X-Trail T32 facelift 2021 positive control expected 3 excerpts, got " + exactNissanXtrailT32Facelift2021.length);
if (exactNissanRogueSport2020.length !== 3) errors.push("Exact Nissan Rogue Sport 2020 positive control expected 3 excerpts, got " + exactNissanRogueSport2020.length);
if (exactNissanAltima2018.length !== 3) errors.push("Exact Nissan Altima 2018 positive control expected 3 excerpts, got " + exactNissanAltima2018.length);
if (exactNissanTeanaL332018.length !== 3) errors.push("Exact Nissan Teana L33 2018 positive control expected 3 excerpts, got " + exactNissanTeanaL332018.length);
if (exactNissanQashqaiJ122021.length !== 3) errors.push("Exact Nissan Qashqai J12 2021 positive control expected 3 excerpts, got " + exactNissanQashqaiJ122021.length);
if (exactGeelyCoolrayNew2024.length !== 3) errors.push("Exact Geely Coolray New 2024 positive control expected 3 excerpts, got " + exactGeelyCoolrayNew2024.length);
if (exactGeelyTugella2022.length !== 3) errors.push("Exact Geely Tugella 2022 positive control expected 3 excerpts, got " + exactGeelyTugella2022.length);
if (exactGeelyMonjaro2023.length !== 3) errors.push("Exact Geely Monjaro 2023 positive control expected 3 excerpts, got " + exactGeelyMonjaro2023.length);
if (exactCheryArrizo82024.length !== 3) errors.push("Exact Chery Arrizo 8 2024 positive control expected 3 excerpts, got " + exactCheryArrizo82024.length);
if (exactHavalDargo2023.length !== 3) errors.push("Exact Haval Dargo 2023 positive control expected 3 excerpts, got " + exactHavalDargo2023.length);
if (exactHavalJolion2023.length !== 3) errors.push("Exact Haval Jolion 2023 positive control expected 3 excerpts, got " + exactHavalJolion2023.length);
if (exactHavalJolion2025.length !== 3) errors.push("Exact Haval Jolion 2025 positive control expected 3 excerpts, got " + exactHavalJolion2025.length);
if (exactHavalF72022.length !== 3) errors.push("Exact Haval F7 2022 positive control expected 3 excerpts, got " + exactHavalF72022.length);
if (exactHavalF7New2025.length !== 3) errors.push("Exact Haval F7 II 2025 positive control expected 3 excerpts, got " + exactHavalF7New2025.length);
if (exactTank3002024.length !== 3) errors.push("Exact Tank 300 2024 positive control expected 3 excerpts, got " + exactTank3002024.length);
if (exactTank5002024.length !== 3) errors.push("Exact Tank 500 2024 positive control expected 3 excerpts, got " + exactTank5002024.length);
if (exactChanganUniK2023.length !== 3) errors.push("Exact Changan UNI-K 2023 positive control expected 3 excerpts, got " + exactChanganUniK2023.length);
if (exactChanganCs55Plus2024.length !== 3) errors.push("Exact Changan CS55 Plus 2024 positive control expected 3 excerpts, got " + exactChanganCs55Plus2024.length);
if (exactOutlander2019.length !== 3) errors.push("Exact Mitsubishi Outlander 2019 positive control expected 3 excerpts, got " + exactOutlander2019.length);
if (exactPajeroSport2021.length !== 3) errors.push("Exact Mitsubishi Pajero Sport 2021 positive control expected 3 excerpts, got " + exactPajeroSport2021.length);
if (exactTiggo7ProMax2024.length !== 3) errors.push("Exact Chery Tiggo 7 Pro Max 2024 positive control expected 3 excerpts, got " + exactTiggo7ProMax2024.length);
if (exactTiggo8ProMax2023.length !== 3) errors.push("Exact Chery Tiggo 8 Pro Max 2023 positive control expected 3 excerpts, got " + exactTiggo8ProMax2023.length);
if (exactOmodaC5Dct2025.length !== 3) errors.push("Exact Omoda C5 DCT 2025 positive control expected 3 excerpts, got " + exactOmodaC5Dct2025.length);
if (exactGeelyCoolraySx11A52024.length !== 3) errors.push("Exact Geely Coolray SX11-A5 2024 positive control expected 3 excerpts, got " + exactGeelyCoolraySx11A52024.length);
if (exactGeelyMonjaroKx11A32025.length !== 3) errors.push("Exact Geely Monjaro KX11-A3 2025 positive control expected 3 excerpts, got " + exactGeelyMonjaroKx11A32025.length);
if (exactCheryTiggo4Pro2024.length !== 3) errors.push("Exact Chery Tiggo 4 Pro 2024 positive control expected 3 excerpts, got " + exactCheryTiggo4Pro2024.length);
if (exactCheryTiggo8ProMaxNew2025.length !== 3) errors.push("Exact Chery Tiggo 8 Pro Max New 2025 positive control expected 3 excerpts, got " + exactCheryTiggo8ProMaxNew2025.length);
if (exactMitsubishiPajero2020.length !== 3) errors.push("Exact Mitsubishi Pajero 2020 positive control expected 3 excerpts, got " + exactMitsubishiPajero2020.length);
if (exactMitsubishiAsx2022.length !== 3) errors.push("Exact Mitsubishi ASX 2022 positive control expected 3 excerpts, got " + exactMitsubishiAsx2022.length);
if (exactMitsubishiL2002023.length !== 3) errors.push("Exact Mitsubishi L200 2023 positive control expected 3 excerpts, got " + exactMitsubishiL2002023.length);
if (exactMitsubishiLancer2015.length !== 3) errors.push("Exact Mitsubishi Lancer 2015 positive control expected 3 excerpts, got " + exactMitsubishiLancer2015.length);
if (exactHyundaiElantra2023.length !== 3) errors.push("Exact Hyundai Elantra 2023 positive control expected 3 excerpts, got " + exactHyundaiElantra2023.length);
if (exactHyundaiSantaFe2023.length !== 3) errors.push("Exact Hyundai Santa Fe 2023 positive control expected 3 excerpts, got " + exactHyundaiSantaFe2023.length);
if (exactHyundaiPalisade2023.length !== 3) errors.push("Exact Hyundai Palisade 2023 positive control expected 3 excerpts, got " + exactHyundaiPalisade2023.length);
if (exactMazdaCx302023.length !== 3) errors.push("Exact Mazda CX-30 2023 positive control expected 3 excerpts, got " + exactMazdaCx302023.length);
if (exactMazdaCx92023.length !== 3) errors.push("Exact Mazda CX-9 2023 positive control expected 3 excerpts, got " + exactMazdaCx92023.length);
if (exactNissanPathfinder2023.length !== 3) errors.push("Exact Nissan Pathfinder 2023 positive control expected 3 excerpts, got " + exactNissanPathfinder2023.length);
if (exactNissanAlmeraN17Za2020.length !== 3) errors.push("Exact Nissan Almera N17 ZA 2020 positive control expected 3 excerpts, got " + exactNissanAlmeraN17Za2020.length);

const report = {
  status: errors.length ? "failed" : "passed_with_catalog_evidence_gaps",
  modelsTested: models.length, configurationsTested: configurationProfiles, recommendationChecks, marketYearChecks,
  reviewedManualExcerptsLoaded: corpusStatus.loaded,
  exactConfigurationPositiveControl: exactNissan.length + exactMazdaKe.length + exactMazdaKf.length + exactNissanT33.length + exactHyundaiTucson2022.length + exactHyundaiTucson2023.length + exactMazda6.length + exactNissanMurano2020.length + exactNissanMurano2023.length + exactMazdaCx5Kf2023.length + exactMazda3Bm2016.length + exactHyundaiTucsonTl2020.length + exactNissanMurano2014.length + exactNissanXtrailT32Facelift2021.length + exactNissanRogueSport2020.length + exactNissanAltima2018.length + exactNissanTeanaL332018.length + exactNissanQashqaiJ122021.length + exactGeelyCoolrayNew2024.length + exactGeelyTugella2022.length + exactGeelyMonjaro2023.length + exactCheryArrizo82024.length + exactHavalDargo2023.length + exactHavalJolion2023.length + exactHavalJolion2025.length + exactHavalF72022.length + exactHavalF7New2025.length + exactTank3002024.length + exactTank5002024.length + exactChanganUniK2023.length + exactChanganCs55Plus2024.length + exactOutlander2019.length + exactPajeroSport2021.length + exactTiggo7ProMax2024.length + exactTiggo8ProMax2023.length + exactOmodaC5Dct2025.length + exactGeelyCoolraySx11A52024.length + exactGeelyMonjaroKx11A32025.length + exactCheryTiggo4Pro2024.length + exactCheryTiggo8ProMaxNew2025.length + exactMitsubishiPajero2020.length + exactMitsubishiAsx2022.length + exactMitsubishiL2002023.length + exactMitsubishiLancer2015.length + exactHyundaiElantra2023.length + exactHyundaiSantaFe2023.length + exactHyundaiPalisade2023.length + exactMazdaCx302023.length + exactMazdaCx92023.length + exactNissanPathfinder2023.length + exactNissanAlmeraN17Za2020.length + exactCorollaCrossHybrid,
  referencedSources, recommendationEvidenceTypes: evidenceCounts,
  catalogEvidence: {
    verifiedConfigurations: modifications.filter((item) => verifyModification(item, modificationEvidence, catalogSources).status === "verified").length,
    configurationsWithoutFullEvidence: modifications.filter((item) => verifyModification(item, modificationEvidence, catalogSources).missingEvidence.length > 0).length,
  },
  errors,
};
console.log(JSON.stringify(report, null, 2));
if (errors.length) process.exitCode = 1;
