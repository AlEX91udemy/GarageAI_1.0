import { afterEach, describe, expect, it, vi } from "vitest";
import { EPTS_PDF_MAX_BYTES, parseVehicleEptsText, readVehicleEptsPdf } from "./vehicleEptsPdf";

const vin = "XTA00000Z00000001";
const title = "Выписка из электронного паспорта транспортного средства";
const lines = [title, "Номер ЭПТС: 123456789012345", "VIN: " + vin, "Год изготовления: 2020", "Собственник: OWNER_SENTINEL"];
const reading = lines.join("\n");

afterEach(() => vi.unstubAllGlobals());

/** Tiny, entirely fictional PDF with an embedded ToUnicode map so PDF.js sees Cyrillic. */
function syntheticPdf(rows: string[], pageCount = 1): File {
  const chars = Array.from(new Set(rows.join("")));
  const byte = (value: number) => value.toString(16).padStart(2, "0");
  const x = rows.map((row) => row.split("").map((char) => byte(chars.indexOf(char) + 40)).join(""));
  const map = [
    "/CIDInit /ProcSet findresource begin", "12 dict begin", "begincmap",
    "/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def",
    "/CMapName /Synthetic def", "/CMapType 2 def", "1 begincodespacerange",
    "<00> <FF>", "endcodespacerange", chars.length + " beginbfchar",
    ...chars.map((char, index) => "<" + byte(index + 40) + "> <" + char.charCodeAt(0).toString(16).padStart(4, "0") + ">"),
    "endbfchar", "endcmap", "CMapName currentdict /CMap defineresource pop", "end", "end",
  ].join("\n");
  const content = "BT /F1 10 Tf 14 TL 12 800 Td " + x.map((row) => "<" + row + "> Tj T*").join(" ") + " ET";
  const stream = (text: string) => "<< /Length " + text.length + " >>\nstream\n" + text + "\nendstream";
  const kids = Array.from({ length: pageCount }, (_, index) => (index + 6) + " 0 R").join(" ");
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>", "<< /Type /Pages /Count " + pageCount + " /Kids [" + kids + "] >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding /ToUnicode 4 0 R >>",
    stream(map), stream(content),
    ...Array.from({ length: pageCount }, () => "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R >> >> /Contents 5 0 R >>"),
  ];
  let pdf = "%PDF-1.4\n";
  const offsets = objects.map((object, index) => {
    const offset = pdf.length;
    pdf += (index + 1) + " 0 obj\n" + object + "\nendobj\n";
    return offset;
  });
  const start = pdf.length;
  pdf += "xref\n0 " + (objects.length + 1) + "\n0000000000 65535 f \n";
  pdf += offsets.map((offset) => String(offset).padStart(10, "0") + " 00000 n \n").join("");
  pdf += "trailer\n<< /Size " + (objects.length + 1) + " /Root 1 0 R >>\nstartxref\n" + start + "\n%%EOF\n";
  return new File([pdf], "synthetic.pdf", { type: "application/pdf" });
}

async function setupRealWorker() {
  const workerModule = "pdfjs-dist/build/pdf.worker.mjs";
  const { WorkerMessageHandler } = await import(/* @vite-ignore */ workerModule);
  vi.stubGlobal("pdfjsWorker", { WorkerMessageHandler });
  const fetchSpy = vi.fn(() => Promise.reject(new Error("network is disabled")));
  vi.stubGlobal("fetch", fetchSpy);
  return fetchSpy;
}

describe("local EPTS extract reader", () => {
  it("only returns explicitly labeled technical values, not the document number or owner", () => {
    expect(parseVehicleEptsText(reading)).toEqual({ documentType: "epts", vin, year: 2020 });
  });

  it("rejects other docs, an unidentified VIN, a mislabeled passport number and conflicting VINs", () => {
    expect(parseVehicleEptsText("Паспорт транспортного средства\nVIN: " + vin)).toBeNull();
    expect(parseVehicleEptsText(title + "\n" + vin)).toBeNull();
    expect(parseVehicleEptsText(title + "\nНомер ЭПТС: " + vin)).toBeNull();
    expect(parseVehicleEptsText(reading + "\nVIN: XTA00000Z00000002")).toBeNull();
    expect(parseVehicleEptsText(title + "\nVIN: XTA00000I00000001")).toBeNull();
  });

  it("accepts an explicitly labeled next-line VIN in a numbered expanded extract", () => {
    expect(parseVehicleEptsText("Госуслуга\nРасширенная " + title.toLowerCase() + "\n1. Идентификационный номер (VIN):\n" + vin + "\n2. Год изготовления: 2020")).toEqual({ documentType: "epts", vin, year: 2020 });
    expect(parseVehicleEptsText(title + "\n1. VIN:\nНомер ЭПТС: " + vin)).toBeNull();
  });

  it("drops conflicting years rather than picking one", () => {
    expect(parseVehicleEptsText(reading + "\nГод выпуска: 2021")).toEqual({ documentType: "epts", vin });
    expect(parseVehicleEptsText(reading.replace("2020", "2031"))).toEqual({ documentType: "epts", vin });
  });

  it("handles separate PDF table baselines without guessing between adjacent years", () => {
    const prefix = title + "\nVIN: " + vin + "\n";
    expect(parseVehicleEptsText(prefix + "2020\nГод изготовления")).toEqual({ documentType: "epts", vin, year: 2020 });
    expect(parseVehicleEptsText(prefix + "Год изготовления\n2020")).toEqual({ documentType: "epts", vin, year: 2020 });
    expect(parseVehicleEptsText(prefix + "2020\nГод изготовления\n2021")).toEqual({ documentType: "epts", vin });
    expect(parseVehicleEptsText(prefix + "Дата создания 2020\nГод изготовления")).toEqual({ documentType: "epts", vin });
  });

  it("extracts a draft from real PDF bytes in memory without fetch", async () => {
    const fetchSpy = await setupRealWorker();
    await expect(readVehicleEptsPdf(syntheticPdf(lines))).resolves.toEqual({ documentType: "epts", vin, year: 2020 });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("rejects an empty text layer, invalid bytes and excessive size or pages without fetch", async () => {
    const fetchSpy = await setupRealWorker();
    await expect(readVehicleEptsPdf(syntheticPdf([""]))).rejects.toThrow("нет читаемого текстового слоя");
    await expect(readVehicleEptsPdf(new File(["not a PDF"], "bad.pdf"))).rejects.toThrow("Не удалось открыть PDF-выписку");
    await expect(readVehicleEptsPdf(syntheticPdf(lines, 5))).rejects.toThrow("больше 4 страниц");
    const large = new File([new Uint8Array(EPTS_PDF_MAX_BYTES + 1)], "large.pdf");
    await expect(readVehicleEptsPdf(large)).rejects.toThrow("слишком большая");
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
