import type { Vehicle } from "../types";
import type { PublicKnowledgeSource, VehicleRecommendation } from "./types";

// Only the cited driver-facing sections are reviewed, not the whole manual.
const rows = [
  {model:"Jolion",years:[2025],edition:"24-05.24-04-R",file:"JOLION_16423845261441749620.pdf",pdf:136,printed:135,topic:"tpms",text:"При предупреждении TPMS в пути плавно снизьте скорость, безопасно остановитесь и обратитесь в сервис. Цвет метки колеса указывает, какое колесо проверить, но не причину."},
  {model:"Dargo",years:[2023,2024],edition:"22-06.09-08-R",file:"DARGO_RUS%20upd_5028341148074959824.pdf",pdf:103,printed:102,topic:"tpms",text:"Если TPMS предупредила в движении, избегайте резких манёвров, плавно снизьте скорость и безопасно остановитесь. Обратитесь в сервис. Отсутствие сигнала не заменяет плановую проверку давления."},
  {model:"M6",years:[2024],edition:"M6-23-05.24-05-R",file:"M6_225943268777817917.pdf",pdf:91,printed:90,topic:"tpms",text:"При сигнале TPMS в пути плавно замедлитесь, безопасно остановитесь и осмотрите шины. Для проверки давления пользуйтесь табличкой на средней стойке именно своего автомобиля."},
  {model:"M6",years:[2024],edition:"M6-23-05.24-05-R",file:"M6_225943268777817917.pdf",pdf:108,printed:107,topic:"overheat",text:"При горящем индикаторе перегрева охлаждающей жидкости безопасно остановите автомобиль. Продолжение движения может повредить двигатель. Индикатор не устанавливает причину перегрева."},
];
const norm = (v?:string) => (v??"").trim().toLowerCase();
const key = (r:typeof rows[number]) => "import-owner-haval-"+r.model.toLowerCase()+"-"+r.topic;
function source(r:typeof rows[number]):PublicKnowledgeSource {
  return {id:"source-"+key(r), title:`HAVAL ${r.model}, РЭ ${r.edition}, с. ${r.printed} (PDF ${r.pdf})`, publisher:"HAVAL Россия",
    url:`https://haval.ru/${r.file}#page=${r.pdf}`, sourceType:"official_manual",scope:"market",marketCode:"RU",language:"ru",retrievedAt:"2026-12-20",verificationStatus:"reference_only",notes:"Сверена конкретная страница, не комплектация или причина неисправности."};
}
export const importOwnerSources = rows.map(source);
export function importOwnerRecommendations(v:Partial<Vehicle>, query:string):VehicleRecommendation[] {
  if(norm(v.make)!=="haval" || norm(v.market)!=="ru" || !v.year) return [];
  const q = norm(query);
  return rows.filter(r=> norm(r.model)===norm(v.model) && r.years.includes(v.year!) && (r.topic==="tpms" ? /\btpms\b|давлени[а-я]*\s+(?:в\s+)?шин/.test(q) : /перегрев|температур[а-я]*\s+охлаждающ/.test(q))).map(r=>{
    const ref=source(r);
    return {id:key(r), title:`HAVAL ${r.model}: ${r.topic==="tpms"?"система контроля давления в шинах":"индикатор перегрева"}`,text:r.text,category:"safety",risk:"safety",confidence:"low",applicability:`Справка для российской серии. Сверьте редакцию ${r.edition} с руководством своего автомобиля; оборудование может отличаться.`,evidenceType:"model_series_guidance",knowledgeLevel:"model",sourceIds:[ref.id],sources:[ref]};
  });
}
