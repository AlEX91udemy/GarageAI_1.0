export const MAX_VEHICLE_MILEAGE_KM = 9_999_999;

export function parseVehicleMileage(value: unknown): number | undefined {
  const number = typeof value === "number" ? value
    : typeof value === "string" && /^\d+$/.test(value.trim()) ? Number(value.trim()) : NaN;
  return Number.isSafeInteger(number) && number >= 0 && number <= MAX_VEHICLE_MILEAGE_KM ? number : undefined;
}

/** Missing/empty is optional; null denotes a supplied value that is not a standard VIN. */
export function parseOptionalVehicleVin(value: unknown): string | undefined | null {
  if (value === undefined || value === null || (typeof value === "string" && !value.trim())) return undefined;
  if (typeof value !== "string") return null;
  const vin = value.trim().toUpperCase();
  return /^[A-HJ-NPR-Z0-9]{17}$/.test(vin) ? vin : null;
}
