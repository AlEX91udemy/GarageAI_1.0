import type { Vehicle } from "../types";
import type { PublicKnowledgeSource, VehicleRecommendation } from "./types";

const models = [
  { model: "Murano", edition: "OM23EA 0Z52U1", wear: 439, printed: "8-37", pressure: 521 },
  { model: "Pathfinder", edition: "OM23EA 0R53U2", wear: 591, printed: "8-40", pressure: 667 },
] as const;
const rows = models.flatMap(m => (["wear", "pressure"] as const).map(topic => ({ ...m, topic })));
type Row = typeof rows[number];
const normalize = (s?: string) => (s ?? "").trim().toLowerCase();
const id = (r: Row) => `na-owner-us-nissan-${normalize(r.model)}-2023-${r.topic}`;
function source(r: Row): PublicKnowledgeSource {
  const page = r[r.topic], slug = normalize(r.model);
  const section = r.topic === "wear" ? `Tire wear and damage, ${r.printed}` : "Gas Station Information: Cold Tire Pressure";
  return { id: "source-" + id(r), title: `Nissan ${r.model} 2023 · ${section} (PDF ${page})`,
    publisher: "Nissan USA", url: `https://www.nissanusa.com/content/dam/Nissan/us/manuals-and-guides/${slug}/2023/2023-nissan-${slug}-owner-manual.pdf#page=${page}`,
    sourceType: "official_manual", scope: "market", marketCode: "US", language: "en", retrievedAt: "2026-12-20",
    verificationStatus: "reference_only", notes: `Редакция ${r.edition}. Проверен только указанный раздел для рынка США.` };
}
export const naOwnerSources = rows.map(source);
export function naOwnerRecommendations(v: Partial<Vehicle>, query: string): VehicleRecommendation[] {
  if (normalize(v.make) !== "nissan" || normalize(v.market) !== "us" || v.year !== 2023) return [];
  const q = normalize(query);
  const tire = /шин|резин|покрыш|протектор|кол[её]с|tires?\b|tyres?\b/i.test(q);
  if (!tire) return [];
  return rows.filter(r => normalize(r.model) === normalize(v.model) && (r.topic === "wear"
    ? /износ|трещин|грыж|вздути|порез|wear|bulg|crack/i.test(q) : /давлен|накача|pressure|inflation/i.test(q))).map(r => {
    const ref = source(r), wear = r.topic === "wear";
    return { id: id(r), title: `Nissan ${r.model}: ${wear ? "износ и повреждения шин" : "где уточнить давление в шинах"}`,
      text: wear ? "Nissan указывает, что при чрезмерном износе, трещинах, вздутиях или глубоких порезах шина подлежит замене. По описанию нельзя подтвердить состояние конкретной шины."
        : "Рекомендованное давление для холодных шин указано на табличке Tire and Loading Information. Ищите её на центральной стойке со стороны водителя или на водительской двери.",
      category: "safety", risk: wear ? "safety" : "routine", confidence: "low", applicability: "Только серия для рынка США, модельный год 2023. Не результат осмотра автомобиля.",
      evidenceType: "model_series_guidance", knowledgeLevel: "model", sourceIds: [ref.id], sources: [ref] };
  });
}
