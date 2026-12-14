import { describe, expect, it } from "vitest";
import {
  extractRussianPlateFromText,
  extractStsNumberFromText,
  extractVinFromText,
  normalizeVehicleDocumentResult,
  parseVehicleDocumentText,
} from "./vehicleDocumentOcr";

describe("vehicleDocumentOcr", () => {
  it("extracts VIN, Russian plate, STS number, make, model, engine specs from STS OCR text", () => {
    const ocrText = [
      "СВИДЕТЕЛЬСТВО О РЕГИСТРАЦИИ ТC",
      "A A123BC777",
      "E VIN: JN1TBNT31U0048123",
      "D.1 NISSAN",
      "D.2 X-TRAIL",
      "2018 B 15.05.2018",
      "P.1 1997 см3 P.2 106 кВт (144 л.с.)",
      "CTC 99 12 345678",
    ].join("\n");

    const parsed = parseVehicleDocumentText(ocrText);
    expect(parsed.documentType).toBe("sts");
    expect(parsed.vin).toBe("JN1TBNT31U0048123");
    expect(parsed.licensePlate).toBe("А123ВС777");
    expect(parsed.stsNumber).toBe("99 12 345678");
    expect(parsed.make).toBe("NISSAN");
    expect(parsed.model).toBe("X-TRAIL");
    expect(parsed.year).toBe(2018);
    expect(parsed.engineDisplacementCc).toBe(1997);
    expect(parsed.enginePowerKw).toBe(106);
    expect(parsed.enginePowerHp).toBe(144);
    expect(parsed.registrationDate).toBe("2018-05-15");
  });

  it("extracts VIN even with Cyrillic lookalikes, inside STO order lines, and ignores pure numeric barcodes or concatenated plates", () => {
    expect(extractVinFromText("VIN: JН1TВNТ31U0048123")).toBe("JH1TBNT31U0048123");
    expect(extractVinFromText("Автомобиль: Nissan X-Trail VIN: JN1TBNT31U0048123 Госномер: А123ВС777")).toBe("JN1TBNT31U0048123");
    expect(extractVinFromText("ФП: 12345678901234567")).toBeNull();
    expect(extractVinFromText("Κ777ΧΗ 196\nΚ777ΧΗ 196")).toBeNull();
  });

  it("extracts Russian license plates with Cyrillic/Latin/Greek OCR variants and spaces", () => {
    expect(extractRussianPlateFromText("Госномер: A 123 BC 196")).toBe("А123ВС196");
    expect(extractRussianPlateFromText("А О001ОО77")).toBe("О001ОО77");
    expect(extractRussianPlateFromText("Κ777ΧΗ 196")).toBe("К777ХН196");
    expect(extractStsNumberFromText("СТС 77 УЕ 654321")).toBe("77 УЕ 654321");
  });

  it("normalizes LLM outputs using canonical VIN and plate formatters and backfills from rawText", () => {
    const normalized = normalizeVehicleDocumentResult(
      {
        documentType: "sts",
        licensePlate: "A777AA77",
        vin: "JН4TB2H26CC000000",
        enginePowerKw: 110,
      },
      "D.1 TOYOTA\nD.2 CAMRY\nСТС 99 11 223344",
    );

    expect(normalized.licensePlate).toBe("А777АА77");
    expect(normalized.vin).toBe("JH4TB2H26CC000000");
    expect(normalized.enginePowerHp).toBe(150);
    expect(normalized.make).toBe("TOYOTA");
    expect(normalized.model).toBe("CAMRY");
    expect(normalized.stsNumber).toBe("99 11 223344");
  });

  it("extracts СТС fields with OCR homoglyphs and intermediate Russian labels", () => {
    const rawText = [
      "0.1 Марка: KIA",
      "D.2 Модель: RIO",
      "Р.1 Объём: 1591 см3",
      "F.1 Macca макс.: 1565 кг",
      "G Macca без нагрузки: 1150 кг",
      "5.1 Мест: 5",
    ].join("\n");

    const normalized = normalizeVehicleDocumentResult({ documentType: "sts" }, rawText);

    expect(normalized.make).toBe("KIA");
    expect(normalized.model).toBe("RIO");
    expect(normalized.engineDisplacementCc).toBe(1591);
    expect(normalized.maxMassKg).toBe(1565);
    expect(normalized.massKg).toBe(1150);
    expect(normalized.seats).toBe(5);
  });

  it("extracts stsIssueDate across OCR line-splits in the day digits", () => {
    const normalized = normalizeVehicleDocumentResult(
      { documentType: "sts" },
      "СВИДЕТЕЛЬСТВО О РЕГИСТРАЦИИ ТС\nI Дата выдачи: 1\n\n2.05.2025\nНомер СТС: 00 00 900009",
    );

    expect(normalized.stsIssueDate).toBe("2025-05-12");
  });
});
