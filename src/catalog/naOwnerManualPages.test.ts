import { describe, expect, it } from "vitest";
import { naOwnerRecommendations as get, naOwnerSources } from "./naOwnerManualPages";
describe("US Nissan driver handbook sections", () => {
  for (const [model, wear, pressure] of [["Murano",439,521],["Pathfinder",591,667]] as const) {
    const v = { make:"Nissan", model, market:"US" as const, year:2023 };
    it(model+" cites the correct pages and does not invent pressure", () => {
      expect(get(v,"износ шин")[0]?.sources?.[0].url).toMatch("#page="+wear);
      const ref = get(v,"давление в шинах")[0];
      expect(ref?.sources?.[0].url).toMatch("#page="+pressure);
      expect(ref?.text).not.toMatch(/\d/);
      expect(get(v,"давление масла")).toEqual([]);
      expect(get({...v, market:"RU"},"износ шин")).toEqual([]);
      expect(get({...v, year:2024},"износ шин")).toEqual([]);
      expect(get({...v, market:undefined},"износ шин")).toEqual([]);
    });
  }
  it("uses unique stable section ids", () => expect(new Set(naOwnerSources.map(s=>s.id)).size).toBe(4));
});
