import { parseDocumentManufactureYear } from "./vehicleYear";
import type { VehicleDocumentOcrResult } from "../api";
import { extractTextPagesFromPdf } from "./pdfManualExtractor";

export const EPTS_PDF_MAX_BYTES = 5 * 1024 * 1024;
const EPTS_PDF_LIMITS = { maxBytes: EPTS_PDF_MAX_BYTES, maxPages: 4, maxChars: 64 * 1024 };
const UNSUPPORTED_EPTS = "Не удалось подтвердить, что это выписка ЭПТС с читаемым VIN. Введите VIN вручную.";

function unique<T extends string | number>(values: Iterable<T>): T | undefined {
  const distinct = new Set(values);
  return distinct.size === 1 ? distinct.values().next().value : undefined;
}

/** Narrow draft contract: explicit extract header, VIN and optional year; no raw text. */
export function parseVehicleEptsText(text: string): VehicleDocumentOcrResult | null {
  const content = text.replace(/\u00a0/g, " ");
  const lines = content.split(/\r?\n/).map((line) => line.trim());
  const hasTitle = lines.slice(0, 8).some((_, index) =>
    /^(?:расширенная\s+)?выписка\s+из\s+(?:ЭПТС|электронного\s+паспорта\s+транспортного\s+средства)(?:\s|$)/i.test(lines.slice(index, 8).join(" ")),
  );
  if (!hasTitle) return null;

  const vins: string[] = [];
  const years: number[] = [];
  for (const [index, rawLine] of lines.entries()) {
    const line = rawLine.replace(/^[1-9]\d?[.)]\s+/, "");
    const vinField = /^(?:идентификационный\s+номер\s*\(\s*VIN\s*\)|VIN)\s*[:–—-]?\s*(.*?)$/i.exec(line);
    const candidate = vinField ? (vinField[1] || lines[index + 1] || "").toUpperCase() : "";
    const vin = /^[A-HJ-NPR-Z0-9]{17}$/.test(candidate) ? candidate : undefined;
    if (vin && /[A-Z]/.test(vin) && /\d/.test(vin)) vins.push(vin);

    const yearField = /^год\s+(?:изготовления|выпуска)(?:\s+транспортного\s+средства)?\s*[:–—-]?\s*(.*?)$/i.exec(line);
    if (yearField) {
      // PDF table cells can have slightly different baselines, so an adjacent
      // value may precede its label. Only accept an isolated, unambiguous year.
      const candidates = yearField[1] ? [yearField[1]] : [lines[index - 1], lines[index + 1]];
      for (const candidate of candidates) {
        const year = parseDocumentManufactureYear(candidate);
        if (year !== undefined) years.push(year);
      }
    }
  }

  const vin = unique(vins);
  if (!vin) return null;
  const year = unique(years);
  return { documentType: "epts", vin, ...(year === undefined ? {} : { year }) };
}

export async function readVehicleEptsPdf(file: File): Promise<VehicleDocumentOcrResult> {
  const { pages } = await extractTextPagesFromPdf(file, undefined, EPTS_PDF_LIMITS);
  const draft = parseVehicleEptsText(pages.map((page) => page.text).join("\n"));
  if (!draft) throw new Error(UNSUPPORTED_EPTS);
  return draft;
}
