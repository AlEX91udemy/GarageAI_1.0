import sharp from "sharp";
import { createWorker, OEM, PSM } from "tesseract.js";

export type PreparedOcrImage = { name: string; image: Buffer };
export type VisionDocumentTile = { label: "full" | "top" | "bottom"; mimeType: "image/jpeg"; base64: string };

const SHARP_OPTIONS = { failOn: "error" as const, limitInputPixels: 40_000_000 };
const MAX_OCR_HEIGHT = 4000;

let workerPromise: ReturnType<typeof createWorker> | undefined;
let workerQueue: Promise<unknown> = Promise.resolve();

const LAT_OR_DIGIT_TO_CYR_DOC_PREFIX: Record<string, string> = {
  A: "А", B: "В", E: "Е", K: "К", M: "М", H: "Н",
  O: "О", P: "Р", C: "С", T: "Т", X: "Х", "3": "З",
};

/**
 * Normalizes mixed-script or Cyrillic-lookalike prefixes in Russian document numbers
 * (e.g. "Номер документа: 3H-0261" -> "ЗН-0261", "AK-0228" -> "АК-0228")
 * when the surrounding text is predominantly Cyrillic.
 */
export function normalizeRussianDocumentNumbers(text: string): string {
  const cyrWords = text.match(/[а-яё]{3,}/gi) ?? [];
  if (cyrWords.length < 3) return text;
  return text.replace(
    /((?:номер\s+документа|документ\s*№|док\.?\s*№|заказ-?наряд\s*№?|акт\s*№?|сч[её]т\s*№?|смета\s*№?|накладная\s*№?)\s*[:.]?\s*)([A-ZА-ЯЁ0-9]{2})(-\d{2,})/gi,
    (full, prefixLabel, series: string, numPart: string) => {
      const upper = series.toUpperCase();
      if (!/[A-ZА-ЯЁ]/.test(upper)) return full;
      let mapped = "";
      for (const ch of upper) {
        if (/[А-ЯЁ]/.test(ch)) {
          mapped += ch;
        } else if (LAT_OR_DIGIT_TO_CYR_DOC_PREFIX[ch]) {
          mapped += LAT_OR_DIGIT_TO_CYR_DOC_PREFIX[ch];
        } else {
          return full;
        }
      }
      return `${prefixLabel}${mapped}${numPart}`;
    }
  );
}

/**
 * Estimates image skew angle in degrees (-15..+15) by maximizing horizontal
 * projection variance of vertical-gradient edges (robust to vertical striations).
 */
export async function estimateDocumentSkewAngle(grayscaleBuffer: Buffer): Promise<number> {
  const { data, info } = await sharp(grayscaleBuffer, SHARP_OPTIONS)
    .grayscale()
    .resize({ width: 320, withoutEnlargement: true })
    .raw()
    .toBuffer({ resolveWithObject: true });

  const w = info.width;
  const h = info.height;
  if (w < 16 || h < 16) return 0;

  const edge = new Float32Array(w * h);
  for (let y = 1; y < h - 1; y++) {
    const rowOff = y * w;
    for (let x = 1; x < w - 1; x++) {
      const gy = Math.abs(
        data[(y + 1) * w + x - 1] + 2 * data[(y + 1) * w + x] + data[(y + 1) * w + x + 1] -
        (data[(y - 1) * w + x - 1] + 2 * data[(y - 1) * w + x] + data[(y - 1) * w + x + 1])
      );
      edge[rowOff + x] = gy > 20 ? gy : 0;
    }
  }

  const cx = w / 2;
  const cy = h / 2;
  const scoreAngle = (deg: number): number => {
    const rad = (deg * Math.PI) / 180;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    const rowSums = new Float64Array(h);
    for (let y = 2; y < h - 2; y += 2) {
      const dy = y - cy;
      for (let x = 2; x < w - 2; x += 2) {
        const val = edge[y * w + x];
        if (!val) continue;
        const ry = Math.round((x - cx) * sin + dy * cos + cy);
        if (ry >= 0 && ry < h) rowSums[ry] += val;
      }
    }
    let sumSq = 0;
    for (let i = 0; i < h; i++) sumSq += rowSums[i] * rowSums[i];
    return sumSq;
  };

  const zeroScore = scoreAngle(0);
  if (zeroScore === 0) return 0;

  let bestAngle = 0;
  let bestScore = zeroScore;
  for (let a = -15; a <= 15; a += 1.5) {
    if (Math.abs(a) < 0.1) continue;
    const s = scoreAngle(a);
    if (s > bestScore) {
      bestScore = s;
      bestAngle = a;
    }
  }

  const center = bestAngle;
  for (let a = center - 1.5; a <= center + 1.5; a += 0.25) {
    const s = scoreAngle(a);
    if (s > bestScore) {
      bestScore = s;
      bestAngle = a;
    }
  }

  if (Math.abs(bestAngle) < 0.75 || bestScore < zeroScore * 1.05) {
    return 0;
  }
  return Math.round(bestAngle * 4) / 4;
}

export async function prepareDocumentImage(input: Buffer): Promise<PreparedOcrImage[]> {
  const oriented = await sharp(input, SHARP_OPTIONS)
    .rotate()
    .flatten({ background: "#ffffff" })
    .grayscale()
    .toBuffer();

  const [stats, metadata, angle] = await Promise.all([
    sharp(oriented, SHARP_OPTIONS).stats(),
    sharp(oriented, SHARP_OPTIONS).metadata(),
    estimateDocumentSkewAngle(oriented),
  ]);

  const origW = metadata.width || 1800;
  const origH = metadata.height || 1000;
  const minWForHeight = origH < 600 ? Math.round((760 * origW) / Math.max(1, origH)) : 1800;
  const width = Math.max(1800, Math.min(2050, Math.max(origW, minWForHeight)));

  const mean = stats.channels[0]?.mean ?? 200;
  const stdev = stats.channels[0]?.stdev ?? 50;
  const bgVal = mean < 95 ? Math.round(mean) : Math.min(245, Math.max(195, Math.round(mean + 2 * stdev)));

  const base = () => {
    let pipeline = sharp(oriented, SHARP_OPTIONS);
    if (angle !== 0) {
      pipeline = pipeline.rotate(angle, { background: { r: bgVal, g: bgVal, b: bgVal } });
    }
    return pipeline
      .resize({ width, height: MAX_OCR_HEIGHT, fit: "inside", withoutEnlargement: false })
      .median(3)
      .normalize();
  };

  const [clean, binary] = await Promise.all([
    base().png().toBuffer(),
    base().linear(1.3, -28).png().toBuffer(),
  ]);
  return [
    { name: "clean", image: clean },
    { name: "binary", image: binary },
  ];
}

/**
 * Готовит компактные и резкие JPEG (4:4:4, q=88) тайлы для облачного Vision OCR:
 * 1) Полная страница с нормализацией контраста и резкости
 * 2) Увеличенная верхняя половина (0% - 58%)
 * 3) Увеличенная нижняя половина (42% - 100%)
 * Использование JPEG 4:4:4 уменьшает размер base64 в 5-6 раз по сравнению с PNG,
 * исключая сетевые обрывы (fetch failed) при массовых запросах.
 */
export async function prepareVisionDocumentTiles(input: Buffer): Promise<VisionDocumentTile[]> {
  try {
    const orientedBuffer = await sharp(input, SHARP_OPTIONS)
      .rotate()
      .flatten({ background: "#ffffff" })
      .toBuffer();

    const meta = await sharp(orientedBuffer, SHARP_OPTIONS).metadata();
    const origW = meta.width || 1500;
    const origH = meta.height || 1800;
    const targetWidth = Math.max(1500, Math.min(2200, origW));
    const jpegOpts = { quality: 88, chromaSubsampling: "4:4:4" as const, mozjpeg: true };

    const fullBuffer = await sharp(orientedBuffer, SHARP_OPTIONS)
      .resize({ width: targetWidth, height: MAX_OCR_HEIGHT, fit: "inside", withoutEnlargement: false })
      .normalize()
      .sharpen({ sigma: 1.1 })
      .jpeg(jpegOpts)
      .toBuffer();

    const tiles: VisionDocumentTile[] = [
      { label: "full", mimeType: "image/jpeg", base64: fullBuffer.toString("base64") },
    ];

    if (origH >= 500 && origW >= 400) {
      const topHeight = Math.min(origH, Math.round(origH * 0.58));
      const bottomTop = Math.max(0, Math.round(origH * 0.42));
      const bottomHeight = origH - bottomTop;

      const [topBuffer, bottomBuffer] = await Promise.all([
        sharp(orientedBuffer, SHARP_OPTIONS)
          .extract({ left: 0, top: 0, width: origW, height: topHeight })
          .resize({ width: targetWidth, withoutEnlargement: false })
          .normalize()
          .sharpen({ sigma: 1.2 })
          .jpeg(jpegOpts)
          .toBuffer(),
        sharp(orientedBuffer, SHARP_OPTIONS)
          .extract({ left: 0, top: bottomTop, width: origW, height: bottomHeight })
          .resize({ width: targetWidth, withoutEnlargement: false })
          .normalize()
          .sharpen({ sigma: 1.2 })
          .jpeg(jpegOpts)
          .toBuffer(),
      ]);

      tiles.push(
        { label: "top", mimeType: "image/jpeg", base64: topBuffer.toString("base64") },
        { label: "bottom", mimeType: "image/jpeg", base64: bottomBuffer.toString("base64") }
      );
    }

    return tiles;
  } catch {
    return [{ label: "full", mimeType: "image/jpeg", base64: input.toString("base64") }];
  }
}

const GREEK_HOMOGLYPH_MAP: Record<string, string> = {
  "\u0391": "A", // Α
  "\u0392": "B", // Β
  "\u0395": "E", // Ε
  "\u0396": "Z", // Ζ
  "\u0397": "H", // Η
  "\u0399": "I", // Ι
  "\u039A": "K", // Κ
  "\u039C": "M", // Μ
  "\u039D": "N", // Ν
  "\u039F": "O", // Ο
  "\u03A1": "P", // Ρ
  "\u03A4": "T", // Τ
  "\u03A5": "Y", // Υ
  "\u03A7": "X", // Χ
};

export function normalizeOcrHomoglyphs(input: string): string {
  return input
    .toUpperCase()
    .split("")
    .map((ch) => GREEK_HOMOGLYPH_MAP[ch] || ch)
    .join("");
}

const CYR_TO_LAT_VIN_MAP: Record<string, string> = {
  А: "A", В: "B", Е: "E", К: "K", М: "M", Н: "H",
  О: "0", Р: "P", С: "C", Т: "T", У: "Y", Х: "X",
  З: "3", Ч: "4", Б: "6", I: "1", O: "0", Q: "0",
};

const LAT_TO_CYR_PLATE_MAP: Record<string, string> = {
  A: "А", B: "В", E: "Е", K: "К", M: "М", H: "Н",
  O: "О", P: "Р", C: "С", T: "Т", Y: "У", X: "Х", "0": "О",
};

export function normalizeExtractedVin(raw: string | null | undefined): string | null {
  if (!raw || typeof raw !== "string") return null;
  const withoutLabel = normalizeOcrHomoglyphs(raw).replace(/\bVIN\b\s*[:#-]?/gi, " ");
  const cleaned = withoutLabel
    .replace(/[^0-9A-ZА-ЯЁ]/g, "")
    .split("")
    .map((ch) => CYR_TO_LAT_VIN_MAP[ch] || ch)
    .join("");
  const match = cleaned.match(/[A-HJ-NPR-Z0-9]{17}/);
  if (!match) return null;
  const candidate = match[0];
  return /[IOQ]/.test(candidate) ? null : candidate;
}

export function normalizeRussianPlate(raw: string | null | undefined): string | null {
  if (!raw || typeof raw !== "string") return null;
  const cleaned = normalizeOcrHomoglyphs(raw).replace(/[\s\-]+/g, "");
  const match = cleaned.match(/([A-ZАВЕКМНОРСТУХ0])(\d{3})([A-ZАВЕКМНОРСТУХ0]{2})(\d{2,3})/);
  if (!match) return null;
  const l1 = LAT_TO_CYR_PLATE_MAP[match[1]] || match[1];
  const digits = match[2].replace(/[ОO]/g, "0");
  const l23 = match[3]
    .split("")
    .map((ch) => LAT_TO_CYR_PLATE_MAP[ch] || ch)
    .join("");
  const region = match[4].replace(/[ОO]/g, "0");
  const result = `${l1}${digits}${l23}${region}`;
  return /^[АВЕКМНОРСТУХ]\d{3}[АВЕКМНОРСТУХ]{2}\d{2,3}$/.test(result) ? result : null;
}

async function getWorker() {
  if (!workerPromise) {
    const languages = process.env.OCR_LANGUAGES || "rus+eng";
    workerPromise = createWorker(languages, OEM.LSTM_ONLY, { logger: () => undefined });
  }
  try {
    return await workerPromise;
  } catch (error) {
    workerPromise = undefined;
    throw error;
  }
}

export async function recognizeDocumentImage(image: Buffer, pageSegmentation: "block" | "sparse" | "line" = "sparse", whitelist = "") {
  const task = workerQueue.then(async () => {
    const worker = await getWorker();
    await worker.setParameters({
      tessedit_pageseg_mode: pageSegmentation === "line" ? PSM.SINGLE_LINE : pageSegmentation === "block" ? PSM.SINGLE_BLOCK : PSM.AUTO,
      tessedit_char_whitelist: whitelist,
      preserve_interword_spaces: "1",
      user_defined_dpi: "300",
    });
    const result = await worker.recognize(image);
    return { text: normalizeRussianDocumentNumbers(result.data.text.trim()), confidence: result.data.confidence };
  });
  workerQueue = task.then(
    () => undefined,
    () => undefined
  );
  return task;
}

export async function terminateDocumentOcrWorker() {
  const worker = await workerPromise?.catch(() => undefined);
  workerPromise = undefined;
  if (worker) await worker.terminate();
}
