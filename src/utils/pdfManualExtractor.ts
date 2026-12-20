import * as pdfjsLib from "pdfjs-dist";
import pdfWorkerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

export interface ExtractedManualPage {
  pageNumber: number;
  text: string;
}

export const MAX_MANUAL_PDF_BYTES = 30 * 1024 * 1024;
export const MAX_MANUAL_PDF_PAGES = 250;
export const MAX_SCAN_PDF_OCR_PAGES = 10;

async function ocrScannedPdfPages(
  pdf: pdfjsLib.PDFDocumentProxy,
  maxPages: number,
  onProgress?: (status: string) => void,
): Promise<ExtractedManualPage[]> {
  if (typeof document === "undefined") return [];
  const { createWorker } = await import("tesseract.js");
  const pagesToScan = Math.min(pdf.numPages, maxPages);
  const worker = await createWorker("rus+eng");
  const ocrPages: ExtractedManualPage[] = [];
  try {
    for (let pageNumber = 1; pageNumber <= pagesToScan; pageNumber += 1) {
      onProgress?.(`OCR скан-страницы ${pageNumber} из ${pagesToScan}…`);
      const page = await pdf.getPage(pageNumber);
      const base = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: Math.min(2, 1800 / Math.max(base.width, base.height)) });
      const canvas = document.createElement("canvas");
      canvas.width = Math.ceil(viewport.width);
      canvas.height = Math.ceil(viewport.height);
      const context = canvas.getContext("2d");
      if (!context) continue;
      await page.render({ canvasContext: context, viewport }).promise;
      const result = await worker.recognize(canvas);
      const text = result.data.text.trim();
      if (text.length >= 25) {
        ocrPages.push({ pageNumber, text });
      }
    }
  } finally {
    await worker.terminate();
  }
  return ocrPages;
}

export async function extractTextPagesFromPdf(
  file: File,
  onProgress?: (status: string) => void,
  textLayerOnly?: { maxBytes: number; maxPages: number; maxChars: number },
): Promise<{ pages: ExtractedManualPage[]; totalPages: number; truncated: boolean; usedOcr: boolean }> {
  if (textLayerOnly && file.size > textLayerOnly.maxBytes) {
    throw new Error("PDF-выписка слишком большая (максимум 5 МБ). Введите VIN вручную.");
  }
  if (file.size > MAX_MANUAL_PDF_BYTES) {
    throw new Error("PDF-файл слишком большой (максимум 30 МБ).");
  }
  let pdf: pdfjsLib.PDFDocumentProxy;
  try {
    pdf = await pdfjsLib.getDocument({
      data: await file.arrayBuffer(),
      ...(textLayerOnly && { isEvalSupported: false, enableXfa: false, useWorkerFetch: false }),
    }).promise;
  } catch {
    throw new Error(textLayerOnly
      ? "Не удалось открыть PDF-выписку. Если файл защищён паролем или повреждён, введите VIN вручную."
      : "Не удалось открыть PDF-инструкцию. Убедитесь, что файл не защищён паролем.");
  }

  const totalPages = pdf.numPages;
  const pagesToRead = Math.min(totalPages, MAX_MANUAL_PDF_PAGES);
  const pages: ExtractedManualPage[] = [];
  let usedOcr = false;
  let chars = 0;

  try {
    if (textLayerOnly && totalPages > textLayerOnly.maxPages) {
      throw new Error("В PDF-выписке больше 4 страниц. Введите VIN вручную.");
    }
    onProgress?.("Читаем текстовый слой PDF…");
    for (let pageNumber = 1; pageNumber <= pagesToRead; pageNumber += 1) {
      const page = await pdf.getPage(pageNumber);
      const textContent = await page.getTextContent();
      const lines = new Map<number, Array<{ x: number; text: string }>>();
      for (const item of textContent.items) {
        if (!("str" in item) || !item.str.trim()) continue;
        if (textLayerOnly) {
          chars += item.str.length + 1;
          if (chars > textLayerOnly.maxChars) {
            throw new Error("В PDF-выписке слишком много текста. Введите VIN вручную.");
          }
        }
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

    if (pages.length === 0 && !textLayerOnly) {
      usedOcr = true;
      const ocrPages = await ocrScannedPdfPages(pdf, MAX_SCAN_PDF_OCR_PAGES, onProgress);
      pages.push(...ocrPages);
    }
  } finally {
    await pdf.destroy();
  }

  if (pages.length === 0) {
    throw new Error(textLayerOnly
      ? "В PDF нет читаемого текстового слоя. Скан PDF не поддерживается, введите VIN вручную."
      : "Не удалось распознать текст в PDF-инструкции (проверьте качество сканов).");
  }

  return {
    pages,
    totalPages,
    truncated: usedOcr ? totalPages > MAX_SCAN_PDF_OCR_PAGES : totalPages > MAX_MANUAL_PDF_PAGES,
    usedOcr,
  };
}
