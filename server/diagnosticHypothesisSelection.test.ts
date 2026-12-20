import { describe, expect, it } from "vitest";
import { buildDiagnosticSelectionPrompt, buildLocalDiagnosticResponse, buildSelectedDiagnosticResponse, combineDiagnosticComplaint } from "./diagnosticHypothesisSelection";

const source = {
  evidenceType: "vehicle_document_excerpt" as const,
  title: "Заводская таблица",
  sourceUrl: "https://example.test/vehicle-specific",
  applicability: "Точное совпадение конфигурации",
};
const input = {
  vehicleMake: "Test", vehicleModel: "Fixture", vehicleYear: "2020",
  problemDescription: "Вибрация на холостом ходу", obdCodes: ["P0420"], conditionTags: [],
  uploadedManualChunks: [],
  knowledgeSources: [source],
};

describe("local demo diagnostic", () => {
  it.each(["LADA", "Лада", "Toyota", "Chery", "Haval"])("shows only make-level context for %s", (vehicleMake) => {
    const result = buildLocalDiagnosticResponse({ ...input, vehicleMake });
    expect(result.summary).toContain("не инструкция для вашей комплектации");
    expect(result.diagnosticSteps[0]).toContain("вибрация");
    expect(result.knowledgeSources).toHaveLength(1);
    expect(result.knowledgeSources[0].evidenceType).toBe("make_guidance");
    expect(result).not.toHaveProperty("nhtsaSafetyContext");
    expect(result.analysisMode).toBe("knowledge_fallback");
  });

  it("offers a model-series manufacturer link without treating it as exact evidence", () => {
    const vesta = buildLocalDiagnosticResponse({ ...input, vehicleMake: "LADA", vehicleModel: "Vesta" });
    expect(vesta.knowledgeSources).toContainEqual(expect.objectContaining({
      evidenceType: "model_series_guidance",
      sourceUrl: "https://www.lada.ru/manuals/vesta/sedan",
    }));
    expect(vesta.knowledgeSources.every(source => source.evidenceType !== "vehicle_document_excerpt" as string)).toBe(true);
    const granta = buildLocalDiagnosticResponse({ ...input, vehicleMake: "LADA", vehicleModel: "Granta" });
    expect(granta.knowledgeSources).toHaveLength(1);
  });

  it("abstains from invented documentation for an unknown make and ambiguous code", () => {
    const result = buildLocalDiagnosticResponse({ ...input, obdCodes: ["C1201"], problemDescription: "C1201" });
    expect(result.summary).toContain("точная расшифровка не подтверждена");
    expect(result.knowledgeSources).toEqual([]);
    expect(result.likelyCauses[0].cause).toContain("дополнительные наблюдения");
  });

  it("prioritizes the same stop instruction over a general reference", () => {
    const result = buildLocalDiagnosticResponse({ ...input, vehicleMake: "LADA", problemDescription: "руль заклинил" });
    expect(result.urgency).toBe("high");
    expect(result.diagnosticSteps).toEqual([result.safetyAssessment]);
    expect(result.summary).not.toContain("Памятка по марке");
  });
});

describe("diagnostic hypothesis selection", () => {
  it("uses only server-written hypotheses and does not attach model citations or claims", () => {
    const response = buildSelectedDiagnosticResponse(input, {
      risk: "unclear", areaIds: ["engine_running", "noise_vibration", "engine_running"],
      primaryDiagnosis: "Замените деталь 555X", summary: "Подтверждено: 120 Нм",
      diagnosticSteps: ["Выкрутите деталь"], knowledgeSources: [{ sourceUrl: "https://fake.test/" }],
      likelyCauses: [{ cause: "Выдуманная причина" }], estimatedCost: 123, confidence: 99,
      safetyAssessment: "Можно ехать", detectedObdCodes: ["P0999"],
    });
    expect(response?.summary).toContain("не подтверждают");
    expect(response?.likelyCauses).toHaveLength(2);
    expect(response?.likelyCauses[0].cause).toContain("Гипотеза");
    expect(response?.knowledgeSources).toEqual([source]);
    expect(response?.detectedObdCodes).toEqual(["P0420"]);
    expect(JSON.stringify(response)).not.toMatch(/555X|120 Нм|fake\.test|Выдуманная|Можно ехать|P0999|Выкрутите|estimatedCost|confidence/);
  });

  it.each([
    null, [], {}, { areaIds: ["__proto__"], risk: "unclear" },
    { areaIds: ["engine_running", "force_100_Nm"], risk: "unclear" },
    { areaIds: ["engine_running"], risk: "safe_to_drive" },
    { areaIds: ["insufficient_information", "engine_running"], risk: "unclear" },
    { areaIds: ["starting", "cooling", "transmission", "electrical"], risk: "unclear" },
  ])("returns null for nonconforming provider selections: %j", (value) => {
    expect(buildSelectedDiagnosticResponse(input, value)).toBeNull();
  });

  it("asks for measurements or observations instead of guessing when information is insufficient", () => {
    const result = buildSelectedDiagnosticResponse(input, { areaIds: ["insufficient_information"], risk: "unclear" });
    expect(result?.summary).toContain("Не хватает сведений");
    expect(result?.likelyCauses).toEqual([{ cause: "Причина не установлена." }]);
    expect(result?.diagnosticSteps[0]).toContain("название блока");
    expect(result?.safetyAssessment).toContain("нельзя подтвердить");
  });

  it("honors both model escalation and the deterministic high-risk floor", () => {
    const modelHigh = buildSelectedDiagnosticResponse(input, { areaIds: ["engine_running"], risk: "possible_high" });
    expect(modelHigh?.urgency).toBe("high");
    expect(modelHigh?.diagnosticSteps).toEqual([modelHigh?.safetyAssessment]);
    expect(modelHigh?.likelyCauses).toEqual([{ cause: "Причина не установлена." }]);
    const floor = buildSelectedDiagnosticResponse({ ...input, problemDescription: "пахнет бензином" },
      { areaIds: ["engine_running"], risk: "unclear" });
    expect(floor?.urgency).toBe("high");
    expect(floor?.diagnosticSteps[0]).toContain("остановитесь");
    expect(floor?.knowledgeSources).toEqual([source]);
  });

  it("keeps the driver clarification but ignores the previous verdict when assessing risk", () => {
    const problemDescription = combineDiagnosticComplaint("Вибрация", "Предыдущий вывод: устаревшие сведения. Уточнение водителя: пахнет бензином");
    expect(problemDescription).toContain("пахнет бензином");
    expect(problemDescription).not.toContain("устаревшие сведения");
    const result = buildSelectedDiagnosticResponse({ ...input, problemDescription }, { areaIds: ["engine_running"], risk: "unclear" });
    expect(result?.urgency).toBe("high");
  });

  it("does not mark isolated routine pad service high by itself", () => {
    const result = buildSelectedDiagnosticResponse({
      ...input, problemDescription: "Плановая замена тормозных колодок", obdCodes: [],
    }, { areaIds: ["insufficient_information"], risk: "unclear" });
    expect(result?.urgency).not.toBe("high");
  });

  it("masks ordinary VIN and e-mail in classification text without suppressing a reported code", () => {
    const prompt = buildDiagnosticSelectionPrompt("Вибрация, VIN 1M8GDM9AXKP042788", ["P0420"], ["fixture.person@example.test"]);
    expect(prompt).not.toContain("1M8GDM9AXKP042788");
    expect(prompt).not.toContain("fixture.person@example.test");
    expect(prompt).toContain("P0420");
    expect(prompt).toContain("[VIN удалён]");
  });

  it("constructs a restricted classifier prompt", () => {
    const prompt = buildDiagnosticSelectionPrompt("Вибрация", ["P0420"], ["На холодную"]);
    expect(prompt).toContain("engine_running");
    expect(prompt).toContain("Вибрация");
    expect(prompt).toContain("не указывай неисправные детали");
    expect(prompt).not.toContain(source.sourceUrl);
  });
});
