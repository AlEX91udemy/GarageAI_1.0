import { describe, expect, it } from "vitest";
import { buildOwnershipSummary } from "./ownershipSummaryCard";
import type { FuelRecord, GaragePart, ServiceRecord, Vehicle } from "../types";

const sampleVehicle: Vehicle = {
  id: "car-1",
  make: "Nissan",
  model: "X-Trail",
  year: 2018,
  engine: "2.0",
  transmission: "CVT",
  currentMileage: 120000,
  lastMileageUpdate: "2026-11-01",
};

const sampleServices: ServiceRecord[] = [
  {
    id: "srv-1",
    vehicleId: "car-1",
    date: "2026-06-01",
    mileage: 110000,
    category: "ТО и замена жидкостей",
    title: "Плановое ТО",
    description: "Замена масла и фильтров",
    laborCost: 2500,
    parts: [],
    totalCost: 12500,
  },
];

const sampleFuel: FuelRecord[] = [
  {
    id: "fuel-1",
    vehicleId: "car-1",
    date: "2026-07-01",
    mileage: 115000,
    liters: 50,
    pricePerLiter: 60,
    totalCost: 3000,
    fuelType: "АИ-95",
    isFullTank: true,
    calculatedConsumption: 9.4,
  },
  {
    id: "fuel-2",
    vehicleId: "car-1",
    date: "2026-08-01",
    mileage: 120000,
    liters: 50,
    pricePerLiter: 60,
    totalCost: 3000,
    fuelType: "АИ-95",
    isFullTank: true,
    calculatedConsumption: 9.8,
  },
];

const sampleParts: GaragePart[] = [
  {
    id: "prt-1",
    vehicleId: "car-1",
    name: "Фильтр воздушный",
    brand: "Mann",
    partNumber: "C25012",
    category: "ТО и замена жидкостей",
    quantity: 1,
    purchasePrice: 1500,
    purchaseDate: "2026-09-01",
    status: "in_stock",
  },
];

describe("buildOwnershipSummary", () => {
  it("computes cost per km, category totals, and shareable viral summary text", () => {
    const report = buildOwnershipSummary({
      vehicle: sampleVehicle,
      serviceRecords: sampleServices,
      fuelRecords: sampleFuel,
      garageParts: sampleParts,
    });

    expect(report.trackedMileage).toBe(10000);
    expect(report.grandTotal).toBe(20000);
    expect(report.costPerKm).toBe(2);
    expect(report.costPer1000Km).toBe(2000);
    expect(report.avgConsumption).toBe(9.6);
    expect(report.topCategoryLabel).toBe("ТО и ремонт");
    expect(report.topCategoryPercent).toBe(63);
    expect(report.shareText).toContain("Nissan X-Trail (2018)");
    expect(report.shareText).toContain("2.00 ₽/км");
    expect(report.shareText).toContain("9.6 л/100 км");
  });
});
