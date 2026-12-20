import { hasLegacyStsLabels, resolveLegacyStsFields } from "./legacyStsPhotoOcr";
import { describe, expect, it } from "vitest";
import {
  extractRussianPlateFromText,
  extractStsNumberFromText,
  extractVinFromText,
  normalizeVehicleDocumentResult,
  parseVehicleDocumentText,
} from "./vehicleDocumentOcr";

describe("vehicleDocumentOcr", () => {
  it("splits a combined STS field without inventing fields on a blank or unrelated document", () => {
    const title = "Свидетельство о регистрации ТС";
    for (const [label, make, model] of [["Марка, модель: ГАЗ 3110", "ГАЗ", "3110"], ["Марка. модель\nVOLKSWAGEN POLO", "VOLKSWAGEN", "POLO"], ["Марка, модель LAND ROVER RANGE ROVER", "LAND ROVER", "RANGE ROVER"]]) {
      expect(parseVehicleDocumentText(title + "\n" + label)).toMatchObject({ make, model });
    }
    expect(parseVehicleDocumentText(title + "\nМарка, модель\nТип ТС: седан").model).toBeNull();
  });

  it("rejects a damaged combined make and the engine-model label as vehicle identity", () => {
    const parsed = parseVehicleDocumentText("Свидетельство о регистрации ТС\nМарка, модель: yo KSWAGEN POLO\nМодель двигателя");
    expect(parsed.make).toBeNull();
    expect(parsed.model).toBeNull();
  });

  it("does not mistake mass or engine size for a missing year", () => {
    const title = "Свидетельство о регистрации ТС\nМарка, модель: ГАЗ 3110\n";
    expect(parseVehicleDocumentText(title + "Масса без нагрузки\n2001").year).toBeNull();
    expect(parseVehicleDocumentText("СТС\nМарка, модель: PEUGEOT 2008").year).toBeNull();
    expect(parseVehicleDocumentText(title + "Масса без нагрузки 2001 кг\nОбъём двигателя 1998 см3").year).toBeNull();
    expect(parseVehicleDocumentText(title + "Масса без нагрузки 2001 кг\nГод выпуска ТС: 1998").year).toBe(1998);
  });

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

  it("uses OCR text internally without returning any raw provider or fallback text", () => {
    const rawProviderText = "D.1 TOYOTA\nOWNER_PROVIDER_SENTINEL";
    const rawFallbackText = "D.2 CAMRY\nOWNER_FALLBACK_SENTINEL";
    const result = normalizeVehicleDocumentResult(
      { documentType: "sts", rawText: rawProviderText, _source: "gemini-vision" },
      rawFallbackText,
    );

    expect(result).toMatchObject({ make: "TOYOTA", model: "CAMRY", _source: "gemini-vision" });
    expect(result).not.toHaveProperty("rawText");
    expect(JSON.stringify(result)).not.toContain("OWNER_");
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

  it("does not mistake issue date or an unrelated date for registration", () => {
    expect(parseVehicleDocumentText("СТС\nДата выдачи: 05.03.2020")).toMatchObject({ registrationDate: null, stsIssueDate: "2020-03-05" });
    expect(parseVehicleDocumentText("СТС\nДата: 04.03.2020").registrationDate).toBeNull();
    expect(parseVehicleDocumentText("СТС\nДата регистрации: 02.03.2020\nДата выдачи: 05.03.2020")).toMatchObject({ registrationDate: "2020-03-02", stsIssueDate: "2020-03-05" });
  });

  it("extracts stsIssueDate across OCR line-splits in the day digits", () => {
    const normalized = normalizeVehicleDocumentResult(
      { documentType: "sts" },
      "СВИДЕТЕЛЬСТВО О РЕГИСТРАЦИИ ТС\nI Дата выдачи: 1\n\n2.05.2025\nНомер СТС: 00 00 900009",
    );

    expect(normalized.stsIssueDate).toBe("2025-05-12");
  });

  it("separates two-column STS rows, avoids matching 51 inside VIN as seats, and keeps plain Бензин accurate", () => {
    const ocrText = [
      "СВИДЕТЕЛЬСТВО О РЕГИСТРАЦИИ ТС",
      "B Первая регистрация: 14.03.2022     A Госномер: А555АА196",
      "D.1 Марка: TOYOTA                    Р.1 Объём: 2494 см3",
      "D.2 Модель: RAV 4                    Р.2 Мощность: 146 кВт",
      "E VIN: JTMB1RFV005112345             P.3 Топливо: Бензин",
      "Е.1 Масса макс..: 2100 кг",
      "С Масса без нагрузки: 1580 кг",
      "S.1   Мест: 7",
    ].join("\n");

    const parsed = parseVehicleDocumentText(ocrText);
    expect(parsed.make).toBe("TOYOTA");
    expect(parsed.model).toBe("RAV 4");
    expect(parsed.fuelType).toBe("Бензин");
    expect(parsed.seats).toBe(7);
    expect(parsed.maxMassKg).toBe(2100);
    expect(parsed.massKg).toBe(1580);
    expect(parsed.registrationDate).toBe("2022-03-14");
  });

  it("extracts line-wrapped VINs and keeps explicit octane when stated", () => {
    const parsed = parseVehicleDocumentText("E VIN: JTMB1R\nFV00D001234\nP.3 Топливо: Бензин АИ-95");
    expect(parsed.vin).toBe("JTMB1RFV00D001234");
    expect(parsed.fuelType).toBe("Бензин (АИ-95)");
  });
});

describe("older portrait STS field reader", () => {
  const pair = (text: string, other = text, confidence = 85) =>
    [{ text, confidence }, { text: other, confidence }] as const;
  it("requires the field labels, not just the proportions or a VIN", () => {
    expect(hasLegacyStsLabels("CERTIFICAT D'IMMATRICULATION", "Марка, модель", "Год выпуска ТС")).toBe(true);
    expect(hasLegacyStsLabels("VIN", "Марка, модель", "Год выпуска ТС")).toBe(false);
    expect(hasLegacyStsLabels("Свидетельство о регистрации", "Модель двигателя", "Год выпуска ТС")).toBe(false);
    expect(hasLegacyStsLabels("Свидетельство о регистрации", "Марка, модель", "Дата выдачи")).toBe(false);
  });
  it("requires matching make/model rows, a repeated model and an independently repeated year", () => {
    const ru = pair("УАЗ 3151"), en = pair("UAZ 3151"), y = pair("1998");
    expect(resolveLegacyStsFields(ru, en, y)).toEqual({ documentType: "sts", make: "УАЗ", model: "3151", year: 1998 });
    expect(resolveLegacyStsFields(pair("УАЗ 3151", "УАЗ 3157"), en, y)).toBeNull();
    expect(resolveLegacyStsFields(ru, pair("UAZ 3157"), y)).toBeNull();
    expect(resolveLegacyStsFields(ru, pair("UAZ 3151 3152"), y)).toBeNull();
    expect(resolveLegacyStsFields(ru, en, pair("1998", "1999"))).toBeNull();
    expect(resolveLegacyStsFields(ru, en, pair("1998", "1998", 45))).toBeNull();
    expect(resolveLegacyStsFields(ru, en, pair("2099"))).toBeNull();
    expect(resolveLegacyStsFields(pair(""), pair(""), pair(""))).toBeNull();
  });
});
