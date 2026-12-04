import { FuelRecord, GaragePart, ServiceRecord, Vehicle } from "../types";

export interface OwnershipSummaryInput {
  vehicle: Vehicle;
  serviceRecords: ServiceRecord[];
  fuelRecords: FuelRecord[];
  garageParts?: GaragePart[];
  currencyFormatter?: (amount: number) => string;
}

export interface OwnershipSummaryReport {
  vehicleLabel: string;
  fuelTotal: number;
  serviceTotal: number;
  partsTotal: number;
  grandTotal: number;
  totalLiters: number;
  serviceCount: number;
  fuelCount: number;
  trackedMileage: number;
  costPerKm: number;
  costPer1000Km: number;
  fuelCostPerKm: number;
  avgConsumption: number | null;
  topCategoryLabel: string;
  topCategoryPercent: number;
  shareText: string;
}

function finiteAmount(value: unknown): number {
  const num = Number(value);
  return Number.isFinite(num) && num >= 0 ? num : 0;
}

function finiteMileage(value: unknown): number | null {
  const num = Number(value);
  return Number.isFinite(num) && num > 0 ? num : null;
}

export function buildOwnershipSummary({
  vehicle,
  serviceRecords,
  fuelRecords,
  garageParts = [],
  currencyFormatter = (n) => `${Math.round(n).toLocaleString("ru-RU")} ₽`,
}: OwnershipSummaryInput): OwnershipSummaryReport {
  const vehicleFuel = fuelRecords.filter((f) => f.vehicleId === vehicle.id);
  const vehicleServices = serviceRecords.filter((s) => s.vehicleId === vehicle.id);
  const vehicleParts = garageParts.filter(
    (p) => p.vehicleId === vehicle.id || p.vehicleId === "all",
  );

  const fuelTotal = vehicleFuel.reduce((sum, r) => sum + finiteAmount(r.totalCost), 0);
  const serviceTotal = vehicleServices.reduce((sum, r) => sum + finiteAmount(r.totalCost), 0);
  const partsTotal = vehicleParts.reduce(
    (sum, p) => sum + finiteAmount(p.purchasePrice) * Math.max(0, Number(p.quantity) || 0),
    0,
  );
  const grandTotal = fuelTotal + serviceTotal + partsTotal;

  const totalLiters = vehicleFuel.reduce((sum, r) => sum + finiteAmount(r.liters), 0);
  const validConsumption = vehicleFuel.filter(
    (f) => typeof f.calculatedConsumption === "number" && Number.isFinite(f.calculatedConsumption) && f.calculatedConsumption > 0,
  );
  const avgConsumption =
    validConsumption.length > 0
      ? Number(
          (
            validConsumption.reduce((sum, f) => sum + (f.calculatedConsumption || 0), 0) /
            validConsumption.length
          ).toFixed(1),
        )
      : null;

  const mileagePoints = [
    ...vehicleServices.map((r) => r.mileage),
    ...vehicleFuel.map((r) => r.mileage),
  ]
    .map(finiteMileage)
    .filter((m): m is number => m !== null);

  const currentMileage = finiteMileage(vehicle.currentMileage) || 0;
  const startMileage =
    mileagePoints.length > 0
      ? Math.min(...mileagePoints)
      : Math.max(0, currentMileage - 30_000);
  const trackedMileage = Math.max(1, currentMileage - startMileage);

  const costPerKm = grandTotal > 0 ? Number((grandTotal / trackedMileage).toFixed(2)) : 0;
  const fuelCostPerKm = fuelTotal > 0 ? Number((fuelTotal / trackedMileage).toFixed(2)) : 0;
  const costPer1000Km = Math.round(costPerKm * 1000);

  const buckets = [
    { label: "Топливо", amount: fuelTotal },
    { label: "ТО и ремонт", amount: serviceTotal },
    { label: "Запчасти", amount: partsTotal },
  ].sort((a, b) => b.amount - a.amount);

  const topBucket = buckets[0];
  const topCategoryLabel = grandTotal > 0 ? topBucket.label : "Нет расходов";
  const topCategoryPercent = grandTotal > 0 ? Math.round((topBucket.amount / grandTotal) * 100) : 0;

  const vehicleLabel = [vehicle.make, vehicle.model, vehicle.year ? `(${vehicle.year})` : ""]
    .filter(Boolean)
    .join(" ")
    .trim() || "Мой автомобиль";

  const shareLines = [
    `🚗 Сколько реально обходится ${vehicleLabel}`,
    `📍 Пробег под наблюдением: ${trackedMileage.toLocaleString("ru-RU")} км (одометр: ${currentMileage.toLocaleString("ru-RU")} км)`,
    `💸 Всего потрачено: ${currencyFormatter(grandTotal)}`,
    `   • Топливо: ${currencyFormatter(fuelTotal)} (${totalLiters.toFixed(0)} л, ${vehicleFuel.length} заправок)`,
    `   • ТО и ремонт: ${currencyFormatter(serviceTotal)} (${vehicleServices.length} записей)`,
    ...(partsTotal > 0 ? [`   • Запчасти на складе: ${currencyFormatter(partsTotal)}`] : []),
    `⚡ Цена 1 км: ${costPerKm.toFixed(2)} ₽/км (каждые 1 000 км ≈ ${currencyFormatter(costPer1000Km)})`,
    ...(avgConsumption !== null ? [`⛽ Средний расход: ${avgConsumption.toFixed(1)} л/100 км`] : []),
    `📊 Главная статья расходов: ${topCategoryLabel}${grandTotal > 0 ? ` (${topCategoryPercent}%)` : ""}`,
    `Посчитано в GarageAI`,
  ];

  return {
    vehicleLabel,
    fuelTotal,
    serviceTotal,
    partsTotal,
    grandTotal,
    totalLiters,
    serviceCount: vehicleServices.length,
    fuelCount: vehicleFuel.length,
    trackedMileage,
    costPerKm,
    costPer1000Km,
    fuelCostPerKm,
    avgConsumption,
    topCategoryLabel,
    topCategoryPercent,
    shareText: shareLines.join("\n"),
  };
}
