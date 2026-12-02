import { describe, expect, it } from "vitest";
import {
  buildDiagnosticFallbackResponse,
  extractObdCodes,
  lookupObdCodes,
} from "./diagnosticSupport";

describe("diagnosticSupport OBD-II and fallback", () => {
  it("extracts and deduplicates valid 5-character OBD-II DTC codes from text and explicit input", () => {
    const codes = extractObdCodes(
      "Горит чек: ошибки p0420 и P0304 при разгоне, также P0420 повторялась",
      ["c0035", "INVALID", "u0100"],
    );
    expect(codes).toEqual(["P0420", "P0304", "C0035", "U0100"]);
  });

  it("resolves known codes, cylinder-specific misfires, and generic group fallbacks", () => {
    const resolved = lookupObdCodes(["P0420", "P0302", "P0741", "B1450", "P0016", "P0335", "P0442", "P2135"]);
    expect(resolved[0].system).toContain("Катализатор");
    expect(resolved[0].urgency).toBe("low");

    expect(resolved[1].system).toContain("Цилиндр 2");
    expect(resolved[1].urgency).toBe("high");

    expect(resolved[2].system).toContain("Трансмиссия");
    expect(resolved[2].urgency).toBe("high");

    expect(resolved[3].code).toBe("B1450");
    expect(resolved[3].system).toContain("Кузовная электроника");

    expect(resolved[4].system).toContain("ГРМ");
    expect(resolved[4].urgency).toBe("high");
    expect(resolved[5].system).toContain("ДПКВ");
    expect(resolved[5].urgency).toBe("high");
    expect(resolved[6].system).toContain("EVAP");
    expect(resolved[6].urgency).toBe("low");
    expect(resolved[7].system).toContain("дроссель");
    expect(resolved[7].urgency).toBe("high");
  });

  it("builds a safe structured fallback response grounded in OBD codes and uploaded manuals", () => {
    const result = buildDiagnosticFallbackResponse({
      vehicleMake: "Subaru",
      vehicleModel: "Forester",
      vehicleYear: "2020",
      problemDescription: "Троит на холодную, код P0300",
      obdCodes: ["P0300"],
      conditionTags: ["На холодную"],
      uploadedManualChunks: [
        {
          manualTitle: "Forester 2020 Manual",
          pageNumber: 390,
          sectionTitle: "Зажигание",
          content: "Зазор свечей зажигания 0.8-0.9 мм, проверять каждые 60 000 км.",
        },
      ],
      knowledgeSources: [
        {
          evidenceType: "vehicle_document_excerpt",
          title: "Зажигание",
          documentName: "Forester 2020 Manual",
          locator: "Стр. 390",
          applicability: "Subaru Forester",
        },
      ],
      fallbackReason: "missing_config",
    });

    expect(result.analysisMode).toBe("knowledge_fallback");
    expect(result.urgency).toBe("high");
    expect(result.detectedObdCodes).toEqual(["P0300"]);
    expect(result.primaryDiagnosis).toContain("P0300");
    expect(result.diagnosticSteps.some((step) => step.includes("Стр. 390"))).toBe(true);
    expect(result.knowledgeSources).toHaveLength(1);
  });
});
