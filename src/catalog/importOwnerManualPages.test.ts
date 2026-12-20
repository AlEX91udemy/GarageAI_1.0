import { expect, it } from "vitest";
import { getVehicleRecommendations } from "./recommendations";
import { publicKnowledgeSources } from "./publicSources";
const base = {make:"HAVAL", model:"Jolion", market:"RU", year:2025};
function run(v:Partial<typeof base>,q="загорелся TPMS"){ return getVehicleRecommendations({...base,...v},q).filter(r=>r.id.startsWith("import-owner-")); }
it.each([["Jolion",2025,136],["Dargo",2024,103],["M6",2024,91]] as const)("returns only the reviewed tyre page for %s",(model,year,p)=>{
 const a=run({model,year}); expect(a).toHaveLength(1); expect(a[0]).toMatchObject({confidence:"low", evidenceType:"model_series_guidance", knowledgeLevel:"model"});
 expect(a[0].sources[0].url.endsWith("#page="+p)).toBe(true);expect(publicKnowledgeSources).toContainEqual(a[0].sources[0]);
});
it("separates topics and rejects mismatched scope",()=>{
 expect(run({model:"M6",year:2024},"перегрев двигателя")[0].sources[0].url).toMatch(/#page=108$/);
 for(const wrong of [{make:"Kia"},{market:"KZ"},{market:""},{model:"Dargo X"},{year:2026},{year:undefined}]) expect(run(wrong)).toEqual([]);
 expect(run({},"индикатор давления масла")).toEqual([]);
});
