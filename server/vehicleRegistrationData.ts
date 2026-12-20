import type { VehicleRegistrationData } from "../src/types";

const numericFields = {
  engineDisplacementCc: [400, 12_000],
  enginePowerKw: [10, 1_500],
  enginePowerHp: [10, 2_000],
  maxMassKg: [300, 50_000],
  massKg: [300, 40_000],
  seats: [1, 60],
} as const;

/** Only the fields shown on the accepted draft, never OCR text or owner details. */
export function sanitizeVehicleRegistrationData(value: unknown): VehicleRegistrationData | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const input = value as Record<string, unknown>;
  const result: VehicleRegistrationData = {};
  for (const key of Object.keys(numericFields) as (keyof typeof numericFields)[]) {
    const n = input[key];
    const [min, max] = numericFields[key];
    if (typeof n === "number" && Number.isFinite(n) && n >= min && n <= max &&
        (key !== "seats" || Number.isInteger(n))) result[key] = n;
  }
  for (const key of ["registrationDate", "stsIssueDate"] as const) {
    const date = input[key];
    if (typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
    const when = new Date(date);
    if (!Number.isNaN(+when) && when.toISOString().slice(0, 10) === date) result[key] = date;
  }
  if (typeof input.stsNumber === "string" && input.stsNumber.length <= 32) {
    const number = input.stsNumber.trim().toUpperCase();
    if (/^\d{2}\s*(?:\d{2}|[A-ZА-ЯЁ]{2})\s*(?:№\s*)?\d{6}$/.test(number)) result.stsNumber = number;
  }
  return Object.keys(result).length ? result : undefined;
}
