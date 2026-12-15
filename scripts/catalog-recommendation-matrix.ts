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
      } else if (
        !shouldMatchNissanManual
        && !shouldMatchXtrailT32FaceliftEuManual
        && !shouldMatchMazdaKeManual
        && !shouldMatchMurano2014Manual
        && !shouldMatchMurano2020Manual
        && !shouldMatchMurano2023Manual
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
if (corpusStatus.loaded !== 50 || corpusStatus.rejected !== 0) errors.push("Reviewed corpus status unexpected: " + corpusStatus.loaded + " loaded, " + corpusStatus.rejected + " rejected");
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

const report = {
  status: errors.length ? "failed" : "passed_with_catalog_evidence_gaps",
  modelsTested: models.length, configurationsTested: configurationProfiles, recommendationChecks, marketYearChecks,
  reviewedManualExcerptsLoaded: corpusStatus.loaded,
  exactConfigurationPositiveControl: exactNissan.length + exactMazdaKe.length + exactMazdaKf.length + exactNissanT33.length + exactHyundaiTucson2022.length + exactHyundaiTucson2023.length + exactMazda6.length + exactNissanMurano2020.length + exactNissanMurano2023.length + exactMazdaCx5Kf2023.length + exactMazda3Bm2016.length + exactHyundaiTucsonTl2020.length + exactNissanMurano2014.length + exactNissanXtrailT32Facelift2021.length + exactNissanRogueSport2020.length + exactNissanAltima2018.length,
  referencedSources, recommendationEvidenceTypes: evidenceCounts,
  catalogEvidence: {
    verifiedConfigurations: modifications.filter((item) => verifyModification(item, modificationEvidence, catalogSources).status === "verified").length,
    configurationsWithoutFullEvidence: modifications.filter((item) => verifyModification(item, modificationEvidence, catalogSources).missingEvidence.length > 0).length,
  },
  errors,
};
console.log(JSON.stringify(report, null, 2));
if (errors.length) process.exitCode = 1;
