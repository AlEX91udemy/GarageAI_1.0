import * as pdfjsLib from "pdfjs-dist";
import pdfWorkerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

export interface ExtractedManualPage {
  pageNumber: number;
  text: string;
}

export const MAX_MANUAL_PDF_BYTES = 30 * 1024 * 1024;
export const MAX_MANUAL_PDF_PAGES = 250;

export async function extractTextPagesFromPdf(
  file: File,
): Promise<{ pages: ExtractedManualPage[]; totalPages: number; truncated: boolean }> {
  if (file.size > MAX_MANUAL_PDF_BYTES) {
    throw new Error("PDF-файл слишком большой (максимум 30 МБ).");
  }
  let pdf: pdfjsLib.PDFDocumentProxy;
  try {
    pdf = await pdfjsLib.getDocument({ data: await file.arrayBuffer() }).promise;
  } catch {
    throw new Error("Не удалось открыть PDF-инструкцию. Убедитесь, что файл не защищён паролем.");
  }

  const totalPages = pdf.numPages;
  const pagesToRead = Math.min(totalPages, MAX_MANUAL_PDF_PAGES);
  const pages: ExtractedManualPage[] = [];

  try {
    for (let pageNumber = 1; pageNumber <= pagesToRead; pageNumber += 1) {
      const page = await pdf.getPage(pageNumber);
      const textContent = await page.getTextContent();
      const lines = new Map<number, Array<{ x: number; text: string }>>();
      for (const item of textContent.items) {
        if (!("str" in item) || !item.str.trim()) continue;
        const y = Math.round(item.transform[5]);
        const row = lines.get(y) ?? [];
        row.push({ x: item.transform[4], text: item.str });
        lines.set(y, row);
      }
      const text = [...lines.entries()]
        .sort(([left], [right]) => right - left)
        .map(([, row]) =>
          row
            .sort((left, right) => left.x - right.x)
            .map((part) => part.text)
            .join(" "),
        )
        .join("\n")
        .trim();
      if (text.length >= 25) {
        pages.push({ pageNumber, text });
      }
    }
  } finally {
    await pdf.destroy();
  }

  if (pages.length === 0) {
    throw new Error("В PDF не обнаружен текстовый слой (файл состоит только из сканов без OCR).");
  }

  return {
    pages,
    totalPages,
    truncated: totalPages > MAX_MANUAL_PDF_PAGES,
  };
}
