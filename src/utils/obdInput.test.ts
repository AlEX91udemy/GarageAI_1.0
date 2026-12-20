import { describe, expect, it } from "vitest";
import {
  DIAGNOSTIC_CONDITION_CHIPS,
  extractObdCodes,
  lookupObdCodes,
  parseObdCodesFromInput,
} from "./obdInput";

const EXPECTED_DETAILED_CODES = [
  // Original 28 entries
  "P0101", "P0115", "P0118", "P0128", "P0171", "P0172", "P0300", "P0420",
  "P0500", "P0700", "C0035", "U0100", "P0011", "P0014", "P0016", "P0130",
  "P0135", "P0141", "P0174", "P0325", "P0335", "P0340", "P0401", "P0442",
  "P0455", "P0505", "P0507", "P2135",
  // Timing / VVT
  "P0010", "P0012", "P0013", "P0015", "P0017", "P0018", "P0019", "P0020", "P0021", "P0022",
  // Fuel rail / Injectors / Mixture
  "P0087", "P0088", "P0089", "P0175", "P0190", "P0191", "P0201", "P0202", "P0203", "P0204",
  // Intake / MAF / MAP / IAT / TPS / Turbo
  "P0100", "P0102", "P0103", "P0106", "P0107", "P0108", "P0113", "P0121", "P0122", "P0123", "P0234", "P0299",
  // Cooling / Idle / Battery / ECM / ETC
  "P0117", "P0506", "P0562", "P0563", "P0606", "P2101", "P2111", "P2138",
  // Oxygen / Catalyst / EGR / DPF
  "P0131", "P0133", "P0134", "P0136", "P0138", "P0140", "P0150", "P0155",
  "P0400", "P0402", "P0404", "P0430", "P2002", "P2452", "P2463",
  // Ignition / Cam / Crank / EVAP
  "P0341", "P0345", "P0351", "P0352", "P0353", "P0354", "P0440", "P0441", "P0443", "P0446", "P0456",
  // Transmission / CVT
  "P0715", "P0720", "P0730", "P0740", "P0741", "P0750", "P0755", "P0868",
  // Chassis / ABS / Body / CAN
  "C0037", "C0040", "C0045", "C0051", "B0001", "U0001", "U0101", "U0121", "U0140", "U0155",
] as const;

describe("obdInput", () => {
  it("exposes diagnostic condition chips and extracts deduplicated OBD-II codes", () => {
    expect(DIAGNOSTIC_CONDITION_CHIPS.length).toBeGreaterThanOrEqual(6);

    const parsed = parseObdCodesFromInput(
      "Пропала тяга: p0299 и P0087, повторно P0299, игнор P123 и Z9999",
      "u0101 c0040 P2002",
    );
    expect(parsed).toEqual(["P0299", "P0087", "U0101", "C0040", "P2002"]);

    const extracted = extractObdCodes(
      "P0010 P0011 P0012 P0013",
      ["p0014", "P0015", "P0016", "P0017", "P0018", "P0019"],
    );
    expect(extracted).toHaveLength(8);
    expect(extracted).toEqual(["P0010", "P0011", "P0012", "P0013", "P0014", "P0015", "P0016", "P0017"]);
  });

  it("contains >= 80 detailed dictionary codes without generic fallback phrasing", () => {
    const entries = lookupObdCodes([...EXPECTED_DETAILED_CODES]);
    expect(entries.length).toBeGreaterThanOrEqual(80);
    expect(entries).toHaveLength(112);

    for (const entry of entries) {
      expect(entry.system.trim().length).toBeGreaterThan(0);
      expect(entry.meaning.trim().length).toBeGreaterThan(0);
      expect(["high", "medium", "low"]).toContain(entry.urgency);
      expect(entry.safetyNote.trim().length).toBeGreaterThan(0);
      expect(entry.causes).toHaveLength(2);
      expect(entry.checks).toHaveLength(2);
      expect(entry.searchKeywords.trim().length).toBeGreaterThan(0);

      // Must resolve from OBD_DICTIONARY rather than dynamic fallback handlers
      expect(entry.meaning).not.toContain(`Код неисправности ${entry.code}`);
      expect(entry.meaning).not.toContain(`Код неисправности трансмиссии / гидроблока ${entry.code}`);
      expect(entry.checks.join(" ")).not.toContain(`Сверить точную расшифровку ${entry.code}`);
      expect(entry.system).not.toBe("Трансмиссия (P07xx/P27xx)");
    }
  });

  it("resolves key diagnostic families accurately", () => {
    const [turbo, rail, cvt, dpf, abs, canTcm] = lookupObdCodes([
      "p0299",
      "P0087",
      "P0868",
      "P2002",
      "C0040",
      "U0101",
    ]);

    expect(turbo.code).toBe("P0299");
    expect(turbo.system).toContain("Турбина");
    expect(turbo.meaning.toLowerCase()).toContain("недодув");
    expect(turbo.urgency).toBe("medium");
    expect(turbo.searchKeywords).toContain("turbo");

    expect(rail.code).toBe("P0087");
    expect(rail.system).toContain("Топливная");
    expect(rail.meaning.toLowerCase()).toContain("низкое давление");
    expect(rail.urgency).toBe("high");
    expect(rail.searchKeywords).toContain("fuel");

    expect(cvt.code).toBe("P0868");
    expect(cvt.system).toContain("Трансмиссия");
    expect(cvt.system).toContain("CVT");
    expect(cvt.meaning.toLowerCase()).toContain("давление");
    expect(cvt.urgency).toBe("high");
    expect(cvt.searchKeywords).toContain("cvt");

    expect(dpf.code).toBe("P2002");
    expect(dpf.system).toContain("DPF");
    expect(dpf.meaning.toLowerCase()).toContain("сажевого фильтра");
    expect(dpf.urgency).toBe("medium");
    expect(dpf.searchKeywords).toContain("dpf");

    expect(abs.code).toBe("C0040");
    expect(abs.system).toContain("ABS");
    expect(abs.meaning.toLowerCase()).toContain("переднего правого");
    expect(abs.urgency).toBe("high");
    expect(abs.searchKeywords).toContain("abs");

    expect(canTcm.code).toBe("U0101");
    expect(canTcm.system).toContain("CAN-шина");
    expect(canTcm.meaning).toContain("TCM");
    expect(canTcm.urgency).toBe("high");
    expect(canTcm.searchKeywords).toContain("tcm");
  });

  it("resolves representative VVT, injector, battery/ECM, and airbag codes", () => {
    const [vvt, inj, volt, srs] = lookupObdCodes([
      "P0017",
      "P0203",
      "P0562",
      "B0001",
    ]);

    expect(vvt.system).toContain("ГРМ");
    expect(vvt.urgency).toBe("high");

    expect(inj.system).toContain("Форсунка 3");
    expect(inj.urgency).toBe("high");

    expect(volt.system).toContain("АКБ");
    expect(volt.urgency).toBe("high");

    expect(srs.system).toContain("Airbag");
    expect(srs.urgency).toBe("high");

  });

  it("leaves manufacturer-controlled codes unresolved instead of guessing a make or controller", () => {
    const [chassis, cvt, body, generic] = lookupObdCodes(["c1201", "P1778", "B1000", "P0300"]);
    for (const entry of [chassis, cvt, body]) {
      expect(entry.scope).toBe("manufacturer_unverified");
      expect(entry.meaning).toContain("зависит от производителя, блока управления");
      expect(entry.causes).toEqual([]);
      expect(entry.searchKeywords).toBe("");
      expect(entry.checks[0]).toContain("включая суффикс");
      expect(JSON.stringify(entry)).not.toMatch(/Toyota|Lexus|Nissan|VSC\/TRC|Jatco/);
    }
    expect(generic.scope).toBeUndefined();
    expect(generic.meaning.toLowerCase()).toContain("пропуски");
  });

  it("maps only the OEM-documented decimal cylinder-specific DTCs", () => {
    for (let cylinder = 1; cylinder <= 12; cylinder += 1) {
      const code = "P03" + String(cylinder).padStart(2, "0");
      expect(lookupObdCodes([code])[0].meaning).toBe("Пропуски воспламенения в цилиндре " + cylinder);
    }
    for (const entry of lookupObdCodes(["P030A", "P030B", "P030C", "P0313", "P0300"])) {
      expect(entry.meaning).not.toMatch(/в цилиндре (?:[A-C]|\d+)/i);
    }
  });

  it("preserves dynamic fallback handlers for supported decimal DTCs, P07xx/P08xx/P27xx, and P/C/B/U prefixes", () => {
    const [misfire4, misfireA, transGeneric, canGeneric, bodyGeneric, chassisGeneric, powertrainGeneric] = lookupObdCodes([
      "P0304",
      "P030A",
      "P0799",
      "U0999",
      "B1450",
      "C0999",
      "P0999",
    ]);

    expect(misfire4.system).toBe("Зажигание / Цилиндр 4");
    expect(misfire4.meaning).toBe("Пропуски воспламенения в цилиндре 4");
    expect(misfire4.urgency).toBe("high");

    expect(misfireA.meaning).not.toContain("цилиндр");
    expect(misfireA.meaning).toContain("P030A");

    expect(transGeneric.system).toBe("Трансмиссия (P07xx/P27xx)");
    expect(transGeneric.meaning).toBe("Код неисправности трансмиссии / гидроблока P0799");
    expect(transGeneric.urgency).toBe("high");

    expect(canGeneric.system).toBe("Сетевая шина CAN / Связь блоков");
    expect(canGeneric.meaning).toContain("Код неисправности U0999");
    expect(canGeneric.urgency).toBe("high");

    expect(bodyGeneric.scope).toBe("manufacturer_unverified");
    expect(bodyGeneric.urgency).toBe("medium");

    expect(chassisGeneric.system).toBe("Шасси (ABS / ESP / Рулевое)");
    expect(chassisGeneric.urgency).toBe("high");

    expect(powertrainGeneric.system).toBe("Силовой агрегат (Двигатель / КПП)");
    expect(powertrainGeneric.urgency).toBe("medium");
  });
});
