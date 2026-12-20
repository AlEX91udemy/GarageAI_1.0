import { expect, it } from "vitest";
import { getVehicleRecommendations } from "./recommendations";
import { publicKnowledgeSources } from "./publicSources";

const ids = (v: Parameters<typeof getVehicleRecommendations>[0], q: string) => getVehicleRecommendations(v, q).filter(x=>x.id.startsWith("lada-owner-"));
const granta = { make:"Лада", model:"Гранта", market:"RU", year:2024 };
it.each([["Granta",2024,55],["Vesta",2025,60],["Niva Travel",2024,35]] as const)("returns a reviewed model page for %s but never exact configuration evidence",(model,year,pdf)=>{
  const items = ids({...granta,model,year},"горит лампа давления масла");
  expect(items).toHaveLength(1);
  expect(items[0]).toMatchObject({ confidence:"low", evidenceType:"model_series_guidance", risk:"safety", knowledgeLevel:"model" });
  expect(items[0].sources[0].url).toMatch(new RegExp("#page="+pdf+"$"));
  expect(publicKnowledgeSources.some(s=>s.id===items[0].sources[0].id)).toBe(true);
});
it("separates oil level from oil pressure",()=>{
  expect(ids(granta,"как проверить уровень масла")[0].sources[0].url).toMatch(/#page=119$/);
  expect(ids(granta,"давление масла и уровень масла").map(x=>x.risk)).toEqual(["safety"]);
});
it("rejects uncertain market, wrong editions, other models, blank query and unrelated complaints",()=>{
  for (const patch of [{market:undefined},{market:"US"},{year:2023},{model:"Granta Sport"},{model:"Niva Legend"},{make:"Toyota"}])
    expect(ids({...granta,...patch},"горит лампа давления масла")).toEqual([]);
  expect(ids(granta,"тормоза")).toEqual([]);
  expect(ids(granta,"")).toEqual([]);
});
it("keeps tire pressure separate from oil pressure even in a mixed question",()=>{
  const largus = {...granta,model:"Largus",year:2020};
  expect(ids(largus,"давление в холодных шинах и замена масла").map(x=>x.id)).toEqual(["lada-owner-largus-2020-tires"]);
  expect(ids(granta,"давление в шинах и замена масла")).toEqual([]);
  expect(ids({...granta,model:"Веста",year:2020},"давление воздуха в шинах")[0].sources[0].url).toMatch(/#page=141$/);
});
