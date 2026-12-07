import { describe, expect, it } from "vitest";
import { buildEstimateAuditPrompt, normalizeEstimateAuditAiResponse } from "./estimateAuditAi";

describe("estimateAuditAi", () => {
  it("builds audit prompt without VIN or license plate and includes manual chunks", () => {
    const prompt = buildEstimateAuditPrompt({
      vehicle: {
        make: "Nissan",
        model: "X-Trail",
        year: 2019,
        engine: "2.0L MR20DD",
        currentMileage: 62000,
        vin: "JN1TBNT32U0000001",
        licensePlate: "А111АА77",
      },
      estimate: {
        serviceCenter: "СТО Плюс",
        totalCost: 24500,
        works: [{ description: "Промывка инжектора", cost: 4500 }],
        parts: [{ name: "Масло 5W-40", brand: "Shell", partNumber: "SH-540", quantity: 1, unitPrice: 5200 }],
      },
      serviceHistory: [{ date: "2026-06-01", mileage: 59000, title: "Замена масла ДВС" }],
      manualChunks: [
        {
          manualId: "man_1",
          manualTitle: "X-Trail Manual",
          documentHash: "abc",
          pageNumber: 310,
          sectionTitle: "Моторное масло",
          content: "Рекомендуется SAE 5W-30 API SP, объём 4.4 л.",
          score: 5,
          structuredSpecs: {
            engineOil: "5W-30 API SP",
            oilVolumeLiters: 4.4,
            transmissionFluid: "Nissan NS-3",
            coolant: null,
            brakeFluid: null,
            sparkPlugs: null,
            tirePressure: null,
            intervals: [],
          },
        },
      ],
    });

    expect(prompt).toContain("Nissan X-Trail");
    expect(prompt).toContain("Промывка инжектора");
    expect(prompt).toContain("X-Trail Manual, Стр. 310");
    expect(prompt).toContain("5W-30 API SP");
    expect(prompt).not.toContain("JN1TBNT32U0000001");
    expect(prompt).not.toContain("А111АА77");
  });

  it("normalizes AI audit response cleanly", () => {
    const normalized = normalizeEstimateAuditAiResponse(
      {
        verdict: "Обнаружена лишняя промывка и завышенная вязкость масла.",
        riskLevel: "high",
        potentialSavingsRub: 4500.4,
        findings: [
          {
            title: "Несоответствие вязкости масла",
            severity: "warning",
            reason: "В смете 5W-40 вместо 5W-30 по мануалу.",
            potentialSavingRub: 0,
            sourceBasis: "manual_excerpt",
          },
        ],
        questionsForAdvisor: ["Почему выбрана вязкость 5W-40 вместо 5W-30?"],
      },
      { manualReferences: ["X-Trail Manual · Стр. 310"], mode: "ai_grounded" },
    );

    expect(normalized).not.toBeNull();
    expect(normalized?.riskLevel).toBe("high");
    expect(normalized?.potentialSavingsRub).toBe(4500);
    expect(normalized?.findings[0].sourceBasis).toBe("manual_excerpt");
    expect(normalized?.manualReferences).toEqual(["X-Trail Manual · Стр. 310"]);
  });
});
