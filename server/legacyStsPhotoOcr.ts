import { parseDocumentManufactureYear } from "../src/utils/vehicleYear";
import sharp from "sharp";
import { recognizeDocumentImage } from "./documentOcr";

type Read = { text: string; confidence: number };
type Pair = readonly [Read, Read];
type Box = readonly [number, number, number, number];

// Fractions refer ONLY to the full, upright technical face of the older portrait
// form; these coordinates cannot identify a form. Actual labels must match too.
const boxes = {
  title: [.035, .10, .95, .115],
  makeLabel: [.05, .323, .414, .056],
  yearLabel: [.05, .435, .428, .052],
  original: [.450, .321, .209, .029],
  transliteration: [.450, .352, .209, .029],
  year: [.480, .443, .127, .039],
} satisfies Record<string, Box>;

export function hasLegacyStsLabels(title: string, make: string, year: string) {
  return /свидетельство\s+о\s+регистрации|certificat\s+d['’\s]*immatriculation/iu.test(title)
    && /марка\s*[,;:.]?\s*модель/iu.test(make)
    && /выпуска\s+[тt][сc]/iu.test(year);
}

// Do not reconstruct unseen data from a VIN, infer a year or accept a lone model
// number. This limited reader only supports numeric domestic model designations.
export function resolveLegacyStsFields(ru: Pair, repeated: Pair, years: Pair) {
  const values = ru.map(({ text, confidence }) => {
    if (confidence < 70) return null;
    return /^(ГАЗ|УАЗ|ВАЗ|ЗАЗ|ЛАДА|ИЖ|АЗЛК|КАМАЗ|МАЗ)[ -]+([0-9]{3,5})$/u.exec(text.trim().toUpperCase());
  });
  const a = values[0], b = values[1];
  if (!a || !b || a[1] !== b[1] || a[2] !== b[2]) return null;
  if (!repeated.every(({ text, confidence }) => {
    const tokens = text.trim().toUpperCase().split(/[\s-]+/u).filter((t) => /^\d{3,5}$/.test(t));
    return confidence >= 50 && tokens.length === 1 && tokens[0] === a[2];
  })) return null;
  const [y, yy] = years;
  const value = y.text.trim();
  if (y.confidence < 70 || yy.confidence < 70 || value !== yy.text.trim() || !/^(?:19|20)\d{2}$/.test(value)) return null;
  const year = parseDocumentManufactureYear(value);
  if (year === undefined) return null;
  return { documentType: "sts" as const, make: a[1], model: a[2], year };
}

export async function recoverLegacyStsPhotoFields(input: Buffer) {
  const options = { limitInputPixels: 40_000_000, failOn: "error" as const };
  const meta = await sharp(input, options).metadata();
  // Never apply fixed coordinates to rotated/mirrored, landscape, partial or tiny images.
  if ((meta.orientation ?? 1) !== 1 || !meta.width || !meta.height || meta.width < 430 ||
      meta.width / meta.height < .62 || meta.width / meta.height > .77) return null;
  const width = meta.width, height = meta.height;
  const crop = (box: Box) => {
    const [x,y,w,h] = box;
    return sharp(input, options).extract({ left: Math.floor(x*width), top: Math.floor(y*height),
      width: Math.floor(w*width), height: Math.floor(h*height) });
  };
  const heading = await crop(boxes.title).extractChannel(0).resize({width:1300}).normalize().png().toBuffer();
  const title = await recognizeDocumentImage(heading, "block");
  if (!/свидетельство|certificat/iu.test(title.text)) return null;
  const field = async (box: Box, threshold: number, whitelist = "") => {
    // Median/red channel reduces the colored guilloche; threshold before scaling
    // so interpolation doesn't merge light, thin characters with the background.
    const mono = await crop(box).median(3).extractChannel(0).threshold(threshold).png().toBuffer();
    const tile = await sharp(mono, options).resize({height:85}).extend({top:12,bottom:12,left:15,right:15,background:"white"}).png().toBuffer();
    return recognizeDocumentImage(tile, "line", whitelist);
  };
  const makeLabel = await field(boxes.makeLabel, 120);
  const yearLabel = await field(boxes.yearLabel, 165);
  if (!hasLegacyStsLabels(title.text, makeLabel.text, yearLabel.text)) return null;
  const readPair = async (box: Box, t1: number, t2: number, alphabet: string): Promise<Pair> =>
    [await field(box, t1, alphabet), await field(box, t2, alphabet)];
  const ru = await readPair(boxes.original, 155, 165, "АБВГДЕЁЖЗИЙКЛМНОПРСТУФХЦЧШЩЪЫЬЭЮЯ0123456789- ");
  const repeated = await readPair(boxes.transliteration, 160, 180, "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789- ");
  const year = await readPair(boxes.year, 115, 135, "0123456789");
  return resolveLegacyStsFields(ru, repeated, year);
}
