export const FIRST_VEHICLE_MANUFACTURE_YEAR = 1886;

export function currentVehicleManufactureYear(): number {
  return new Date().getUTCFullYear();
}

/** Accept only actual calendar years, not VIN-derived next model years or coercible values. */
export function parseVehicleManufactureYear(
  value: unknown,
  currentYear = currentVehicleManufactureYear(),
): number | undefined {
  const year = typeof value === "number"
    ? value
    : typeof value === "string" && /^\d{4}$/.test(value.trim()) ? Number(value.trim()) : NaN;
  return Number.isInteger(year) && year >= FIRST_VEHICLE_MANUFACTURE_YEAR && year <= currentYear ? year : undefined;
}

/** Current OCR templates are intentionally narrower than manual vehicle entry. */
export function parseDocumentManufactureYear(value: unknown): number | undefined {
  const year = parseVehicleManufactureYear(value);
  return year !== undefined && year >= 1970 ? year : undefined;
}

export function vehicleManufactureYears(currentYear = currentVehicleManufactureYear()): number[] {
  return Array.from({ length: Math.max(0, currentYear - FIRST_VEHICLE_MANUFACTURE_YEAR + 1) }, (_, index) => currentYear - index);
}
