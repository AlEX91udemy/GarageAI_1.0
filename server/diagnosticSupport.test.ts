import { describe, expect, it } from "vitest";
import {
  applyDiagnosticSafetyFloor,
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
    expect(resolved[3].scope).toBe("manufacturer_unverified");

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
    expect(result.diagnosticSteps).toEqual([result.safetyAssessment]);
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

  it("keeps an OEM code unresolved across known and unknown makes, without losing other alerts", () => {
    const input = {
      vehicleMake: "Ford", vehicleModel: "Fixture", vehicleYear: "2020",
      problemDescription: "C1201", obdCodes: ["C1201"], conditionTags: [],
      uploadedManualChunks: [], knowledgeSources: [], fallbackReason: "unverified_oem" as const,
    };
    for (const vehicleMake of ["Ford", "Toyota", ""]) {
      const result = buildDiagnosticFallbackResponse({ ...input, vehicleMake });
      expect(result.primaryDiagnosis).toContain("зависит от производителя");
      expect(result.summary).toContain("Код производителя");
      expect(JSON.stringify(result)).not.toMatch(/Toyota\/Lexus|ABS\/VSC\/TRC/);
      expect(result.urgency).toBe("medium");
    }
    const mixed = buildDiagnosticFallbackResponse({
      ...input, problemDescription: "C1201 P0300", obdCodes: ["C1201", "P0300"],
    });
    expect(mixed.urgency).toBe("high");
    expect(mixed.safetyAssessment).toContain("остановитесь в безопасном месте");
    expect(mixed.likelyCauses.some(({ cause }) => cause.startsWith("[P0300]"))).toBe(true);
    const stopRecall = buildDiagnosticFallbackResponse({
      ...input,
      nhtsaSafetyContext: {
        recallScope: "make_model_year",
        recallsStatus: "available",
        complaintsStatus: "unavailable",
        recallsCount: 1,
        recalls: [{ campaignNumber: "fixture-stop", component: "AIR BAGS", summary: "", parkIt: true }],
        complaintsCount: 0,
        topComplaintComponents: [],
      },
    });
    expect(stopRecall.urgency).toBe("high");
    expect(stopRecall.safetyAssessment).toContain("[STOP / Park It]");
  });

  it("uses the highest known safety risk even when the first code has a low-risk note", () => {
    const input = {
      vehicleMake: "Test", vehicleModel: "Fixture", vehicleYear: "2020",
      problemDescription: "P0420 P0300", obdCodes: ["P0420", "P0300"], conditionTags: [],
      uploadedManualChunks: [], knowledgeSources: [], fallbackReason: "missing_config" as const,
    };
    const fallback = buildDiagnosticFallbackResponse(input);
    const ai = applyDiagnosticSafetyFloor(input, {
      urgency: "low", safetyAssessment: "Можно ехать", diagnosticSteps: ["road test"],
    });
    expect(fallback.urgency).toBe("high");
    expect(ai.urgency).toBe("high");
    expect(ai.safetyAssessment).toBe(fallback.safetyAssessment);
    expect(fallback.safetyAssessment).toContain("остановитесь в безопасном месте");
    expect(fallback.safetyAssessment).not.toContain("Срочной угрозы");
    expect(ai.diagnosticSteps).toEqual(fallback.diagnosticSteps);
    expect(ai.diagnosticSteps).not.toContain("road test");
  });

  it("overrides a reassuring AI response for a model-year STOP campaign without claiming VIN applicability", () => {
    const input = {
      problemDescription: "шум", obdCodes: [], conditionTags: [],
      nhtsaSafetyContext: {
        recallScope: "make_model_year" as const,
        recallsStatus: "available" as const,
        complaintsStatus: "unavailable" as const,
        recallsCount: 1,
        recalls: [{ campaignNumber: "fixture-stop", component: "AIR BAGS", summary: "", parkIt: true }],
        complaintsCount: 0,
        topComplaintComponents: [],
      },
    };
    const ai = applyDiagnosticSafetyFloor(input, { urgency: "low", safetyAssessment: "Можно ехать" });
    expect(ai.urgency).toBe("high");
    expect(ai.safetyAssessment).toContain("fixture-stop");
    expect(ai.safetyAssessment).toContain("Это не подтверждает применимость");
    expect(ai.safetyAssessment).toContain("VIN");
  });

  it.each([
    "педаль провалилась в пол", "руль заклинил", "заклинило руль", "пахнет бензином",
    "после заправки запах топлива", "плановая замена тормозных колодок, но руль заклинил",
    "загорелась красная маслёнка", "стрелка температуры ушла в красную зону", "руль перестал поворачиваться",
    "brake pedal sinks to the floor", "steering locked",
  ])("blocks unsafe free-text results when a driver reports %s", (problemDescription) => {
    const input = { problemDescription, obdCodes: [], conditionTags: [] };
    const generated = {
      urgency: "low", safetyAssessment: "UNCHECKED", diagnosticSteps: ["UNCHECKED"],
      primaryDiagnosis: "UNCHECKED", summary: "UNCHECKED", likelyCauses: [{ cause: "UNCHECKED" }],
      possibleCauses: [{ cause: "UNCHECKED" }], mechanicTip: "UNCHECKED", proTip: "UNCHECKED",
    };
    const ai = applyDiagnosticSafetyFloor(input, generated);
    expect(ai.urgency).toBe("high");
    expect(JSON.stringify(ai)).not.toContain("UNCHECKED");
    const fallback = buildDiagnosticFallbackResponse({ ...input, vehicleMake: "", vehicleModel: "",
      vehicleYear: "", uploadedManualChunks: [], knowledgeSources: [], fallbackReason: "missing_config" });
    expect(fallback.safetyAssessment).toBe(ai.safetyAssessment);
    expect(fallback.primaryDiagnosis).toContain("не подтверждена");
  });

  it.each(["Плановая замена масла", "Где проверить уровень масла?", "Как выглядит красная маслёнка на схеме?", "Стрелка температуры в норме", "Не горит красная маслёнка", "Не загорелась красная маслёнка"])("does not turn routine or reference questions into active warning reports: %s", (problemDescription) => {
    expect(applyDiagnosticSafetyFloor({ problemDescription, obdCodes: [], conditionTags: [] }, { urgency: "low" }).urgency).toBe("low");
  });

  it("does not mistake an isolated planned pad service for active braking failure", () => {
    const input = { problemDescription: "Плановая замена тормозных колодок.", obdCodes: [], conditionTags: [] };
    expect(applyDiagnosticSafetyFloor(input, { urgency: "low" }).urgency).toBe("low");
    expect(applyDiagnosticSafetyFloor({ ...input, obdCodes: ["P0300"] }, { urgency: "low" }).urgency).toBe("high");
    expect(applyDiagnosticSafetyFloor({ ...input, conditionTags: ["пахнет бензином"] }, { urgency: "low" }).urgency).toBe("high");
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
