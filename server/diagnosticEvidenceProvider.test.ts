import { describe, expect, it, vi } from "vitest";
import { getDiagnosticEvidence, type DiagnosticEvidenceProvider, type DiagnosticEvidenceTopic, type DiagnosticScope, type ProviderEvidence } from "./diagnosticEvidenceProvider";

const scope: DiagnosticScope = { market: "RU", make: "fixture", model: "A", generation: "G2", modelYear: 2023, engine: "E2", transmission: "MT", drive: "FWD", ecu: "ECU X" };
const topic: DiagnosticEvidenceTopic = { kind: "dtc", key: "P1000", manufacturerSpecific: true };
const record: ProviderEvidence = { scope, topic, sourceId: "synthetic-01", revision: "2026-01", locator: "test section", excerpt: "Synthetic only.", permissions: { display: true, ai: false } };
const mock = (changes: Partial<ProviderEvidence> = {}) => ({
  resolve: vi.fn<DiagnosticEvidenceProvider["resolve"]>().mockResolvedValue({ status: "matched", value: { typeId: "synthetic-type", scope } }),
  fetchEvidence: vi.fn<DiagnosticEvidenceProvider["fetchEvidence"]>().mockResolvedValue({ status: "matched", value: { ...record, ...changes } }),
});

describe("diagnostic provider evidence boundary", () => {
  it("allows evidence only with matching scope, topic, provenance and explicit rights", async () => {
    const provider = mock();
    const result = await getDiagnosticEvidence(provider, scope, topic, "display");
    expect(result).toMatchObject({ status: "verified", evidence: { sourceId: "synthetic-01", revision: "2026-01" } });
    expect(result).not.toHaveProperty("evidence.permissions");
    expect(provider.fetchEvidence).toHaveBeenCalledWith("synthetic-type", topic);
    await expect(getDiagnosticEvidence(provider, scope, topic, "ai")).resolves.toEqual({ status: "not_licensed" });
  });

  it.each([{ ecu: undefined }, { market: "unknown" }, { engine: "" }])("does not query an ambiguous identity: %o", async (changes) => {
    const provider = mock();
    await expect(getDiagnosticEvidence(provider, { ...scope, ...changes }, topic, "display")).resolves.toEqual({ status: "ambiguous" });
    expect(provider.resolve).not.toHaveBeenCalled();
  });

  it.each([{ market: "US" }, { modelYear: 2024 }, { ecu: "different ECU" }, { drive: "AWD" }])("rejects mismatched evidence: %o", async (changes) => {
    await expect(getDiagnosticEvidence(mock({ scope: { ...scope, ...changes } }), scope, topic, "display")).resolves.toEqual({ status: "not_found" });
  });

  it("rejects unproven provenance and different DTC", async () => {
    await expect(getDiagnosticEvidence(mock({ revision: "" }), scope, topic, "display")).resolves.toEqual({ status: "not_found" });
    await expect(getDiagnosticEvidence(mock({ topic: { ...topic, key: "P1001" } }), scope, topic, "display")).resolves.toEqual({ status: "not_found" });
  });

  it("does not query evidence for a mismatched provider resolution", async () => {
    const provider = mock();
    provider.resolve.mockResolvedValue({ status: "matched", value: { typeId: "wrong", scope: { ...scope, market: "US" } } });
    await expect(getDiagnosticEvidence(provider, scope, topic, "display")).resolves.toEqual({ status: "ambiguous" });
    expect(provider.fetchEvidence).not.toHaveBeenCalled();
  });

  it("distinguishes outage from missing evidence and discards provider errors", async () => {
    const provider = mock();
    provider.fetchEvidence.mockRejectedValueOnce(new Error("synthetic sensitive provider output"));
    await expect(getDiagnosticEvidence(provider, scope, topic, "display")).resolves.toEqual({ status: "unavailable" });
    provider.fetchEvidence.mockResolvedValueOnce({ status: "not_found" });
    await expect(getDiagnosticEvidence(provider, scope, topic, "display")).resolves.toEqual({ status: "not_found" });
  });
});
