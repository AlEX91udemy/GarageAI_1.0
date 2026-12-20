import { describe, expect, it } from "vitest";
import { prepareVehiclePhotoDraft } from "./vehiclePhotoDraft";

const testVin = "XTA00000Z00000001";
const wrongVin = "XTA00000Z00000002";

describe("vehicle photo OCR draft", () => {
  it("does not treat a plausible VIN and guessed year as a recognized document", () => {
    expect(prepareVehiclePhotoDraft({ documentType: "vin", vin: wrongVin, year: 2001 })).toEqual({ ok: false, reason: "unreadable" });
    expect(prepareVehiclePhotoDraft({ documentType: "unknown", make: "GAZ" })).toEqual({ ok: false, reason: "unreadable" });
  });

  it("does not show an empty preview even when the heading and a VIN candidate are recognized", () => {
    expect(prepareVehiclePhotoDraft({ documentType: "sts", vin: wrongVin })).toEqual({ ok: false, reason: "unreadable" });
    expect(prepareVehiclePhotoDraft({ documentType: "sts", registrationDate: "2020-01-01", fuelType: "Бензин" })).toEqual({ ok: false, reason: "unreadable" });
    expect(prepareVehiclePhotoDraft({ documentType: "sts", make: "GAZ", model: "3110" })).toEqual({ ok: false, reason: "unreadable" });
    expect(prepareVehiclePhotoDraft({ documentType: "sts", make: "GAZ", model: "GAZ", year: 2001 })).toEqual({ ok: false, reason: "unreadable" });
  });

  it("keeps document fields editable without transferring OCR VIN or inferred fields", () => {
    const result = prepareVehiclePhotoDraft({ documentType: "sts", make: "GAZ", model: "3110", year: 2001, vin: wrongVin, generation: "guess", confidence: { vin: 0.95 } });
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error("Missing draft");
    expect(result.draft).toMatchObject({ documentType: "sts", make: "GAZ", model: "3110", year: 2001 });
    expect(result.draft).not.toHaveProperty("vin");
    expect(result.draft).not.toHaveProperty("confidence");
    expect(result.draft).not.toHaveProperty("generation");
  });

  it("requires a matching OCR VIN before suggesting updates to a card with a VIN", () => {
    const existing = { vin: testVin, year: 2001 };
    expect(prepareVehiclePhotoDraft({ documentType: "sts", vin: wrongVin, year: 2001 }, existing)).toEqual({ ok: false, reason: "vin" });
    expect(prepareVehiclePhotoDraft({ documentType: "sts", year: 2001 }, existing)).toEqual({ ok: false, reason: "vin" });
    expect(prepareVehiclePhotoDraft({ documentType: "sts", vin: testVin, year: 2002 }, existing)).toEqual({ ok: false, reason: "year" });
    expect(prepareVehiclePhotoDraft({ documentType: "sts", vin: testVin, make: "GAZ", model: "3110", year: 2001 }, existing)).toMatchObject({ ok: true, draft: { year: 2001 } });
  });
});
