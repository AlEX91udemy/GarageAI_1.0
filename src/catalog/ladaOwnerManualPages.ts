import type { Vehicle } from "../types";
import type { PublicKnowledgeSource, VehicleRecommendation } from "./types";

type Topic = "oil-pressure" | "oil-level" | "cold-tires";
type Page = { ruleIdSuffix: string; model: string; aliases: string[]; edition: string; year: number; file: string; pdf: number; printed: number; topic: Topic };
const pages: Page[] = [
  { ruleIdSuffix: "granta-2024-pressure", model: "Granta", aliases: ["granta", "гранта"], edition: "24.06.2024", year: 2024, file: "files/manuals/lada_granta_re_24_06_24.pdf", pdf: 55, printed: 53, topic: "oil-pressure" },
  { ruleIdSuffix: "granta-2024-level", model: "Granta", aliases: ["granta", "гранта"], edition: "24.06.2024", year: 2024, file: "files/manuals/lada_granta_re_24_06_24.pdf", pdf: 119, printed: 117, topic: "oil-level" },
  { ruleIdSuffix: "niva-travel-2024-pressure", model: "Niva Travel", aliases: ["niva travel", "нива тревел", "нива трэвел"], edition: "29.02.2024", year: 2024, file: "files/manuals/lada_niva_travel_re_29_02_24.pdf", pdf: 35, printed: 33, topic: "oil-pressure" },
  { ruleIdSuffix: "vesta-2025-pressure", model: "Vesta", aliases: ["vesta", "веста"], edition: "15.01.2025", year: 2025, file: "files/manuals/lada_vesta_re_15_01_2025.pdf", pdf: 60, printed: 58, topic: "oil-pressure" },
  { ruleIdSuffix: "largus-2020-tires", model: "Largus", aliases: ["largus", "ларгус"], edition: "27.11.2020", year: 2020, file: "files/manuals/lada_largus_re_27_11_2020.pdf", pdf: 100, printed: 98, topic: "cold-tires" },
  { ruleIdSuffix: "vesta-2020-tires", model: "Vesta", aliases: ["vesta", "веста"], edition: "25.03.2020", year: 2020, file: "vaz/files/exp_manual/lada_vesta_re_25_03_2020.pdf", pdf: 141, printed: 139, topic: "cold-tires" },
];

function sourceFor(p: Page): PublicKnowledgeSource {
  return { id: "source-lada-owner-" + p.ruleIdSuffix, title: `LADA ${p.model}, РЭ от ${p.edition}, с. ${p.printed} (PDF ${p.pdf})`, publisher: "АВТОВАЗ",
    url: `https://static.lada.ru/${p.file}#page=${p.pdf}`, sourceType: "official_manual", scope: "market", language: "ru",
    marketCode: "RU", retrievedAt: "2026-12-20", verificationStatus: "reference_only",
    notes: "Сверено содержание указанной страницы руководства владельца. Точное исполнение автомобиля, причины неисправности и ремонт не подтверждены." };
}
export const ladaOwnerSources = pages.map(sourceFor);

const messages = {
  "oil-pressure": { title: "индикатор давления масла", category: "safety", risk: "safety", text: "Если индикатор давления масла горит при работающем двигателе, безопасно остановитесь с соблюдением ПДД, выключите двигатель и обратитесь к дилеру. Один индикатор не определяет причину." },
  "oil-level": { title: "как проверить уровень масла", category: "maintenance", risk: "routine", text: "В этой редакции руководства уровень проверяют на ровной площадке при холодном выключенном двигателе. Вид меток на щупе зависит от двигателя; на странице показаны оба варианта." },
  "cold-tires": { title: "проверка давления в шинах", category: "tires", risk: "routine", text: "Проверяйте давление на холодных шинах. После поездки не стравливайте воздух из нагретой шины, чтобы довести давление до холодной нормы. Целевое значение уточняйте для своего автомобиля." },
} as const;
const clean = (s?: string) => s?.trim().toLowerCase().replace(/ё/g, "е") ?? "";
function requestedTopics(query: string): Topic[] {
  const q = clean(query);
  const pressure = /давлен[а-я]*\s+(?:моторн[а-я]*\s+)?масл[а-я]*|масленк[а-я]*|маслян[а-я]*\s+давлен[а-я]*/.test(q);
  const level = /уров[а-я]*\s+(?:моторн[а-я]*\s+)?масл[а-я]*|маслян[а-я]*\s+щуп|щуп[а-я]*\s+(?:для\s+)?масл/.test(q);
  const tires = /давлен[а-я]*\s+(?:(?:воздуха|в|на|холодн[а-я]*)\s+){0,4}(?:шин|колес)/.test(q);
  const topics: Topic[] = [];
  if (pressure) topics.push("oil-pressure");
  else if (level) topics.push("oil-level"); // A pressure warning is not a request just to top up.
  if (tires) topics.push("cold-tires");
  return topics;
}

export function ladaOwnerRecommendations(vehicle: Partial<Vehicle>, query: string): VehicleRecommendation[] {
  if (!["lada","ваз","автоваз","лада"].includes(clean(vehicle.make)) || clean(vehicle.market) !== "ru") return [];
  const topics = requestedTopics(query);
  return pages.filter(p => p.aliases.includes(clean(vehicle.model)) && p.year === vehicle.year && topics.includes(p.topic)).map(p => {
    const source = sourceFor(p);
    const { title, ...content } = messages[p.topic];
    return { id: "lada-owner-" + p.ruleIdSuffix, title: `LADA ${p.model}: ${title}`, ...content, confidence: "low",
      applicability: `Руководство владельца LADA ${p.model}, российское издание от ${p.edition}, печатная с. ${p.printed}. Справка по серии: совпадение года не подтверждает комплектацию, сверьтесь с руководством своего автомобиля.`,
      evidenceType: "model_series_guidance", knowledgeLevel: "model", sourceIds: [source.id], sources: [source] };
  });
}
