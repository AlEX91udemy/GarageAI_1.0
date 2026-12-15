import { describe, expect, it } from "vitest";
import sharp from "sharp";
import {
  estimateDocumentSkewAngle,
  normalizeExtractedVin,
  normalizeRussianDocumentNumbers,
  normalizeRussianPlate,
  prepareDocumentImage,
  prepareVisionDocumentTiles,
} from "./documentOcr";

describe("document OCR preprocessing and field normalization", () => {
  it("normalizes OCR confusions and extracts a valid VIN", () => {
    expect(normalizeExtractedVin("VIN: JN1TBNT31U0048123")).toBe("JN1TBNT31U0048123");
    expect(normalizeExtractedVin("jn1 tbnt31u0048123")).toBe("JN1TBNT31U0048123");
    expect(normalizeExtractedVin("VIN: JН4TB2Н26CC000000")).toBe("JH4TB2H26CC000000");
    expect(normalizeExtractedVin("JN1TBNT31U004812")).toBeNull();
    expect(normalizeExtractedVin("короткий текст")).toBeNull();
  });

  it("normalizes Russian plates from Latin/Cyrillic OCR variants", () => {
    expect(normalizeRussianPlate("A123BC 196")).toBe("А123ВС196");
    expect(normalizeRussianPlate("а123вс96")).toBe("А123ВС96");
    expect(normalizeRussianPlate("123ABC")).toBeNull();
  });

  it("creates two local OCR variants for a valid image", async () => {
    const input = await sharp({
      create: { width: 800, height: 1100, channels: 3, background: "white" },
    }).png().toBuffer();

    const variants = await prepareDocumentImage(input);
    expect(variants.map((item) => item.name)).toEqual(["clean", "binary"]);
    expect(variants.every((item) => item.image.length > 0)).toBe(true);
    await expect(sharp(variants[0].image).metadata()).resolves.toMatchObject({ format: "png" });
  });

  it("returns full and cropped vision tiles for a document-sized image", async () => {
    const input = await sharp({
      create: { width: 1000, height: 1800, channels: 3, background: "#eeeeee" },
    }).png().toBuffer();

    const tiles = await prepareVisionDocumentTiles(input);
    expect(tiles.map((tile) => tile.label)).toEqual(["full", "top", "bottom"]);
    expect(tiles.every((tile) => tile.mimeType === "image/jpeg" && tile.base64.length > 100)).toBe(true);
  });

  it("falls back to the original bytes when image preprocessing fails", async () => {
    const input = Buffer.from("not-an-image");
    const tiles = await prepareVisionDocumentTiles(input);
    expect(tiles).toEqual([{ label: "full", mimeType: "image/jpeg", base64: input.toString("base64") }]);
  });

  it("estimates skew angle on tilted line layouts and returns 0 on aligned images", async () => {
    const svgRows = `
      <svg width="800" height="400" xmlns="http://www.w3.org/2000/svg">
        <rect width="800" height="400" fill="#ffffff"/>
        <rect x="100" y="90" width="600" height="18" fill="#111111"/>
        <rect x="100" y="150" width="520" height="18" fill="#111111"/>
        <rect x="100" y="210" width="580" height="18" fill="#111111"/>
        <rect x="100" y="270" width="460" height="18" fill="#111111"/>
      </svg>
    `;
    const aligned = await sharp(Buffer.from(svgRows)).grayscale().png().toBuffer();
    const tilted = await sharp(Buffer.from(svgRows)).rotate(6, { background: "#ffffff" }).grayscale().png().toBuffer();

    expect(await estimateDocumentSkewAngle(aligned)).toBe(0);
    const correction = await estimateDocumentSkewAngle(tilted);
    expect(correction).toBeLessThan(-3);
    expect(correction).toBeGreaterThan(-9);
  });

  it("normalizes Cyrillic-homoglyph prefixes in Russian document numbers while preserving non-Cyrillic codes", () => {
    const text = [
      "Заказ-наряд",
      "Работы по ремонту",
      "Мастерская",
      "Номер документа: 3H-0991",
      "Акт № AK-0102",
      "Накладная № TH-0450",
    ].join("\n");
    const normalized = normalizeRussianDocumentNumbers(text);
    expect(normalized).toContain("Номер документа: ЗН-0991");
    expect(normalized).toContain("Акт № АК-0102");
    expect(normalized).toContain("Накладная № ТН-0450");

    const preserved = "Заказ-наряд на ремонт автомобиля\nНомер документа: OEM-555\nНомер документа: 30-1234";
    expect(normalizeRussianDocumentNumbers(preserved)).toBe(preserved);
  });
});
