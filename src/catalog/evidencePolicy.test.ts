import { describe, expect, it } from "vitest";
import { catalogSources, modificationEvidence, modifications } from "./database";
import { SOURCE_POLICY, validateEvidenceBatch } from "./evidencePolicy";
import { verifyModification } from "./verification";
import { pilotEvidence } from "./pilotEvidence";

describe("evidence source policy", () => {
  it("classifies legacy source as tier 4 and rejects mismatched tier", () => {
    expect(SOURCE_POLICY.tiers[4].allowed).toContain("legacy_catalog");
    const result = validateEvidenceBatch([{ ...pilotEvidence[0], tier: 1 }], modifications, catalogSources);
    expect(result.accepted).toHaveLength(0);
    expect(result.rejected[0].reason).toContain("tier");
  });
  it("accepts pilot evidence only with exact modification and generation scope", () => {
    const result = validateEvidenceBatch([pilotEvidence[0]], modifications, catalogSources);
    expect(result.accepted).toHaveLength(1);
    const unrelated = { ...pilotEvidence[0], modificationId: modifications[1].id };
    expect(validateEvidenceBatch([unrelated], modifications, catalogSources).accepted).toHaveLength(0);
  });
  it("detects opposing claims as unresolved conflict", () => {
    const pair = [pilotEvidence[0], { ...pilotEvidence[0], id: "pilot-conflict", verificationStatus: "contradicts" as const }];
    const result = validateEvidenceBatch(pair, modifications, catalogSources);
    expect(result.conflicts).toHaveLength(1);
    expect(result.conflicts[0].resolutionStatus).toBe("unresolved");
  });
  it("keeps the other 19 OEM-documented catalog modifications with zero conflicts", () => {
    const batch = validateEvidenceBatch(modificationEvidence, modifications, catalogSources);
    expect(batch.rejected).toHaveLength(0);
    expect(batch.conflicts).toHaveLength(0);
    const verifiedIds = modifications
      .filter((mod) => verifyModification(mod, batch.accepted, catalogSources).status === "verified")
      .map((mod) => mod.id)
      .sort();
    const murano = modifications.find((mod) => mod.id === "mod-generation-nissan-murano-1-1")!;
    expect(verifyModification(murano, batch.accepted, catalogSources).status).toBe("provisional");
    expect(verifiedIds).toEqual([
      "mod-generation-changan-cs55-plus-1-1",
      "mod-generation-changan-uni-k-1-1",
      "mod-generation-chery-arrizo-8-1-1",
      "mod-generation-chery-tiggo-4-pro-1-1",
      "mod-generation-chery-tiggo-7-pro-max-1-1",
      "mod-generation-chery-tiggo-8-pro-max-1-1",
      "mod-generation-geely-coolray-1-1",
      "mod-generation-geely-tugella-1-1",
      "mod-generation-haval-dargo-1-1",
      "mod-generation-mazda-cx-5-2-1",
      "mod-generation-mitsubishi-outlander-1-1",
      "mod-generation-mitsubishi-pajero-sport-1-1",
      "mod-generation-nissan-murano-2-1",
      "mod-generation-nissan-teana-1-1",
      "mod-generation-nissan-x-trail-3-1",
      "mod-generation-nissan-x-trail-4-1",
      "mod-generation-nissan-x-trail-6-1",
      "mod-generation-tank-300-1-1",
      "mod-generation-tank-500-1-1",
    ]);
  });
});
