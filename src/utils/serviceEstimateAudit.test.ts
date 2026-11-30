import { describe, expect, it } from "vitest";
import { auditServiceEstimate, buildRecentServiceHistory } from "./serviceEstimateAudit";

describe("auditServiceEstimate", () => {
  it("flags common upsold services, duplicate works, missing SKUs, and arithmetic mismatches", () => {
    const report = auditServiceEstimate({
      serviceCenter: "АвтоСпецСервис",
      totalCost: 22500,
      works: [
        { description: "Замена масла ДВС", cost: 1500 },
        { description: "Замена масла ДВС", cost: 1500 },
        { description: "Промывка инжектора и дроссельной заслонки", cost: 4500 },
        { description: "Смазка петель и замков дверей", cost: 900 },
      ],
      parts: [
        { name: "Масло моторное 5W-40", brand: "Lukoil", partNumber: "", quantity: 1, unitPrice: 4200 },
        { name: "Присадка в двигатель защитная", brand: "Suprotec", partNumber: "SUP-01", quantity: 1, unitPrice: 2400 },
      ],
    });

    expect(report.status).toBe("attention");
    expect(report.calculatedItemsTotal).toBe(15000);
    expect(report.unexplainedDiffRub).toBe(7500);
    expect(report.flaggedUpsellRub).toBe(7800);
    expect(report.findings.map((f) => f.id)).toEqual(
      expect.arrayContaining([
        "upsell-injector-flush",
        "upsell-hinges-grease",
        "upsell-additives",
        "arithmetic-mismatch",
        "missing-part-numbers",
      ])
    );
    expect(report.questionsForAdvisor.length).toBeGreaterThanOrEqual(4);
    expect(report.summaryText).toContain("АвтоСпецСервис");
  });

  it("returns clean status for transparent estimate with matching total and SKUs", () => {
    const report = auditServiceEstimate({
      serviceCenter: "Fit Service",
      totalCost: 14900,
      works: [
        { description: "Замена масла ДВС + фильтр", cost: 1800 },
        { description: "Замена передних колодок", cost: 2200 },
      ],
      parts: [
        { name: "Моторное масло 5W-40", brand: "Motul", partNumber: "102784", quantity: 1, unitPrice: 6200 },
        { name: "Фильтр масляный", brand: "Mann", partNumber: "W67/1", quantity: 1, unitPrice: 750 },
        { name: "Колодки передние", brand: "Brembo", partNumber: "P56062", quantity: 1, unitPrice: 3950 },
      ],
    });

    expect(report.status).toBe("clean");
    expect(report.unexplainedDiffRub).toBe(0);
    expect(report.flaggedUpsellRub).toBe(0);
    expect(report.findings).toHaveLength(0);
  });

  it("extracts newest service history entries scoped to the vehicle", () => {
    const history = buildRecentServiceHistory(
      [
        { vehicleId: "v1", date: "2026-01-10", mileage: 50000, title: "Замена свечей", category: "ТО" },
        { vehicleId: "v2", date: "2026-09-10", mileage: 90000, title: "Чужая запись" },
        { vehicleId: "v1", date: "2026-06-15", mileage: 55000, title: "Замена масла ДВС", category: "ТО" },
      ],
      "v1",
    );

    expect(history).toEqual([
      { date: "2026-06-15", mileage: 55000, title: "Замена масла ДВС", category: "ТО" },
      { date: "2026-01-10", mileage: 50000, title: "Замена свечей", category: "ТО" },
    ]);
  });
});
