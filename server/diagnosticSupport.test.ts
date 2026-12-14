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

  it("includes NHTSA recall warning and escalates urgency when parkIt recall is present", () => {
    const safetyContext = {
      recallsCount: 2,
      recalls: [
        {
          campaignNumber: "24V999000",
          component: "AIR BAGS",
          summary: "Takata inflator may rupture.",
          parkIt: true,
        },
        {
          campaignNumber: "24V111000",
          component: "FUEL SYSTEM",
          summary: "Pump check.",
          parkIt: false,
        },
      ],
      complaintsCount: 14,
      topComplaintComponents: [
        { component: "AIR BAGS", count: 8, sampleSummary: "Airbag warning light stays on." },
      ],
    };

    const result = buildDiagnosticFallbackResponse({
      vehicleMake: "Honda",
      vehicleModel: "Civic",
      vehicleYear: "2012",
      problemDescription: "Незначительный скрип в салоне",
      obdCodes: [],
      conditionTags: [],
      uploadedManualChunks: [],
      knowledgeSources: [],
      nhtsaSafetyContext: safetyContext,
      fallbackReason: "provider_error",
    });

    expect(result.urgency).toBe("high");
    expect(result.diagnosticSteps[0]).toContain("[STOP / Park It]");
    expect(result.diagnosticSteps[0]).toContain("24V999000");
    expect(result.diagnosticSteps[0]).toContain("AIR BAGS");
    expect(result.safetyAssessment).toContain("[STOP / Park It]");
    expect(result.safetyAssessment).toContain("24V999000");
    expect(result.nhtsaSafetyContext).toEqual(safetyContext);
  });

  it("attaches nhtsaSafetyContext without escalating urgency when no parkIt recall is present", () => {
    const nonParkItContext = {
      recallsCount: 1,
      recalls: [
        {
          campaignNumber: "23V050000",
          component: "EXTERIOR LIGHTING",
          summary: "Tail lamp moisture ingress.",
          parkIt: false,
        },
      ],
      complaintsCount: 3,
      topComplaintComponents: [],
    };

    const result = buildDiagnosticFallbackResponse({
      vehicleMake: "Toyota",
      vehicleModel: "Corolla",
      vehicleYear: "2021",
      problemDescription: "Слабо светит задний фонарь",
      obdCodes: [],
      conditionTags: [],
      uploadedManualChunks: [],
      knowledgeSources: [],
      nhtsaSafetyContext: nonParkItContext,
      fallbackReason: "missing_config",
    });

    expect(result.urgency).toBe("low");
    expect(result.diagnosticSteps[0]).toContain("23V050000");
    expect(result.diagnosticSteps[0]).not.toContain("[STOP / Park It]");
    expect(result.safetyAssessment).toContain("EXTERIOR LIGHTING");
    expect(result.nhtsaSafetyContext).toEqual(nonParkItContext);
  });
});
