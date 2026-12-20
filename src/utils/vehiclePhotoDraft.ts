import { parseDocumentManufactureYear } from "./vehicleYear";
import type { VehicleDocumentOcrResult } from "../api";

type PhotoDraft =
  | { ok: true; draft: VehicleDocumentOcrResult }
  | { ok: false; reason: "unreadable" | "vin" | "year" };

const canonicalVin = (vin?: string) => vin?.trim().toUpperCase() ?? "";

/** Photo OCR is an editable suggestion, not a way to assign a VIN. */
export function prepareVehiclePhotoDraft(
  result: VehicleDocumentOcrResult,
  existing: { vin?: string; year?: number } = {},
): PhotoDraft {
  if (result.documentType !== "sts" && result.documentType !== "pts" && result.documentType !== "tts") {
    return { ok: false, reason: "unreadable" };
  }

  const existingVin = canonicalVin(existing.vin);
  if (existingVin && canonicalVin(result.vin) !== existingVin) {
    return { ok: false, reason: "vin" };
  }
  if (existing.year && result.year && existing.year !== result.year) {
    return { ok: false, reason: "year" };
  }

  // Ignore labels and partial guesses on blank, degraded, or cropped cards.
  if (!result.make?.trim() || !result.model?.trim() || parseDocumentManufactureYear(result.year) === undefined ||
      result.make.trim().toUpperCase() === result.model.trim().toUpperCase()) {
    return { ok: false, reason: "unreadable" };
  }

  const { documentType } = result;
  // Explicit allowlist: don't forward fields from the API that aren't used by the preview.
  const draft: VehicleDocumentOcrResult = { documentType };
  const displayFields = {
    make: result.make, model: result.model, year: result.year, licensePlate: result.licensePlate,
    engine: result.engine, engineDisplacementCc: result.engineDisplacementCc,
    enginePowerKw: result.enginePowerKw, enginePowerHp: result.enginePowerHp,
    fuelType: result.fuelType, massKg: result.massKg, registrationDate: result.registrationDate,
    stsNumber: result.stsNumber, stsIssueDate: result.stsIssueDate,
  };
  if (!Object.values(displayFields).some((value) =>
    typeof value === "number" ? Number.isFinite(value) && value > 0 : typeof value === "string" && value.trim(),
  )) {
    return { ok: false, reason: "unreadable" };
  }

  return { ok: true, draft: { ...draft, ...displayFields } };
}
