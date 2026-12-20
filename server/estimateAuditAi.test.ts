import { describe, expect, it, vi } from "vitest";
import { auditEstimateWithEvidence, buildEstimateAuditPrompt, normalizeEstimateAuditAiResponse } from "./estimateAuditAi";

const evidence = [{
  id: "source-1",
  reference: "Fixture-released manual · p. 310",
  content: "Check the workshop's oil grade against the maintenance chart.",
}];
const vehicle = {
  make: "Synthetic",
  model: "Fixture",
  year: 2019,
  engine: "Fixture 2.0",
  currentMileage: 62000,
  vin: "PRIVATE_VIN_FIXTURE",
  licensePlate: "PRIVATE_PLATE_FIXTURE",
};
const estimate = {
  serviceCenter: "PRIVATE_CENTER_FIXTURE",
  totalCost: 24500,
  works: [{ description: "Oil and filter change", cost: 4500 }],
  parts: [{ name: "Oil", brand: "Fixture", partNumber: "FIX-540", quantity: 1, unitPrice: 5200 }],
};
const grounded = {
  title: "Check oil grade",
  reason: "Compare quoted oil with the maintenance chart.",
  severity: "warning",
  sourceId: "source-1",
  sourceBasis: "oem_estimate",
  potentialSavingRub: 14000,
};

describe("estimate audit grounding", () => {
  it("uses only technical fields and reviewed evidence content without changing numeric input rows", () => {
    const prompt = buildEstimateAuditPrompt({ vehicle, estimate, evidence });
    expect(prompt).toContain('"sourceId":"source-1"');
    expect(prompt).toContain(evidence[0].content);
    expect(prompt).toContain('"rub":"4500"');
    expect(prompt).toContain('"unitPriceRub":"5200"');
    expect(prompt).toContain('"totalRub":"24500"');
    expect(prompt).not.toContain("PRIVATE_");
    expect(prompt).not.toContain(evidence[0].reference);
  });

  it("skips the provider when there is no usable evidence, even if an uploaded reference exists", async () => {
    const generate = vi.fn().mockResolvedValue({ findings: [grounded] });
    const result = await auditEstimateWithEvidence({ vehicle, estimate, evidence: [] }, {
      generate,
      manualReferenceLeads: ["Owner-only manual lead · p. 2"],
    });
    expect(generate).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      mode: "catalog_only", findings: [], potentialSavingsRub: 0,
      manualReferences: ["Owner-only manual lead · p. 2"],
    });
  });

  it("does not claim to be grounded for invented, missing or mismatched response citations", async () => {
    const generate = vi.fn().mockResolvedValue({
      findings: [
        { ...grounded, sourceId: "unknown-source" },
        { ...grounded, sourceId: undefined, sourceBasis: "service_history" },
      ],
      manualReferences: ["invented source"],
    });
    const result = await auditEstimateWithEvidence({ vehicle, estimate, evidence }, { generate });
    expect(result).toMatchObject({ mode: "catalog_only", findings: [], manualReferences: [] });
  });

  it("derives provenance from known citations, not from claims, prices or source labels supplied by the model", () => {
    const result = normalizeEstimateAuditAiResponse({
      verdict: "Guaranteed market savings",
      riskLevel: "high",
      potentialSavingsRub: 15000,
      findings: [{ ...grounded, sourceId: "unknown-source" }, grounded],
      manualReferences: ["invented source"],
    }, evidence);
    expect(result).toMatchObject({
      mode: "ai_grounded",
      riskLevel: "medium",
      potentialSavingsRub: 0,
      findings: [{
        sourceId: "source-1",
        sourceBasis: "manual_excerpt",
        potentialSavingRub: null,
      }],
      manualReferences: [evidence[0].reference],
    });
    expect(result?.verdict).not.toContain("Guaranteed market savings");
  });

  it("falls back safely without leaking provider exception details or treating the estimate as correct", async () => {
    const generate = vi.fn().mockRejectedValue(new Error("PRIVATE_PROVIDER_ERROR_FIXTURE"));
    const result = await auditEstimateWithEvidence({ vehicle, estimate, evidence }, { generate });
    expect(generate).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({ mode: "catalog_only", findings: [], potentialSavingsRub: 0 });
    expect(JSON.stringify(result)).not.toContain("PRIVATE_");
    expect(result.verdict).toContain("не подтверждены");
  });
});
