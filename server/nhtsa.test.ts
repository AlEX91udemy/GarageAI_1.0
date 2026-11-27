import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  clearNhtsaCaches,
  decodeNhtsaVin,
  fetchNhtsaRecalls,
  isValidVin,
  mapNhtsaBodyType,
  normalizeVin,
} from "./nhtsa";

describe("NHTSA VIN decoder and recalls client", () => {
  beforeEach(() => {
    clearNhtsaCaches();
  });

  it("validates and normalizes VINs while rejecting I, O, Q", () => {
    expect(normalizeVin(" jn1tbnt31-u0048123 ")).toBe("JN1TBNT31U0048123");
    expect(isValidVin("JN1TBNT31U0048123")).toBe(true);
    expect(isValidVin("JN1TBNT31O0048123")).toBe(false);
    expect(isValidVin("SHORTVIN")).toBe(false);
  });

  it("maps NHTSA body classes to GarageAI body types", () => {
    expect(mapNhtsaBodyType("Sport Utility Vehicle (SUV)/Multi-Purpose Vehicle (MPV)")).toBe("suv");
    expect(mapNhtsaBodyType("Sedan/Saloon")).toBe("sedan");
    expect(mapNhtsaBodyType("Hatchback/Liftback/Notchback")).toBe("hatchback");
    expect(mapNhtsaBodyType("Pickup")).toBe("pickup");
  });

  it("decodes a valid VIN via vPIC API and caches the result", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          Results: [
            {
              Make: "NISSAN",
              Model: "Rogue",
              ModelYear: "2020",
              BodyClass: "Sport Utility Vehicle (SUV)",
              DisplacementL: "2.5",
              EngineModel: "QR25DE",
              EngineHP: "170",
              FuelTypePrimary: "Gasoline",
              TransmissionStyle: "Continuously Variable Transmission (CVT)",
              DriveType: "AWD/All-Wheel Drive",
              PlantCountry: "UNITED STATES (USA)",
              ErrorCode: "0",
            },
          ],
        }),
        { status: 200 },
      ),
    );

    const first = await decodeNhtsaVin("5N1AT2MV0LC712345", fetchMock);
    const second = await decodeNhtsaVin("5N1AT2MV0LC712345", fetchMock);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(first).toEqual(second);
    expect(first).toMatchObject({
      vin: "5N1AT2MV0LC712345",
      make: "NISSAN",
      model: "Rogue",
      year: 2020,
      bodyType: "suv",
      engine: "2.5L QR25DE (170 hp)",
      fuelType: "Бензин (АИ-95)",
      driveType: "Полный привод (AWD/4WD)",
      source: "nhtsa_vpic",
    });
  });

  it("fetches and normalizes recalls by make, model, and year", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          Count: 1,
          results: [
            {
              NHTSACampaignNumber: "24V123000",
              ReportReceivedDate: "15/02/2024",
              Component: "FUEL SYSTEM, GASOLINE",
              Summary: "Fuel pump impeller may deform.",
              Consequence: "Engine stall while driving.",
              Remedy: "Dealers will replace the fuel pump free of charge.",
              ParkIt: false,
            },
          ],
        }),
        { status: 200 },
      ),
    );

    const result = await fetchNhtsaRecalls({ make: "Toyota", model: "Camry", year: 2020 }, fetchMock);

    expect(result.count).toBe(1);
    expect(result.recalls).toHaveLength(1);
    expect(result.recalls[0]).toMatchObject({
      campaignNumber: "24V123000",
      component: "FUEL SYSTEM, GASOLINE",
      parkIt: false,
    });
  });

  it("rejects invalid VINs and out-of-range recall requests before making HTTP calls", async () => {
    const fetchMock = vi.fn();
    await expect(decodeNhtsaVin("INVALID", fetchMock)).rejects.toThrow("17 латинских букв");
    await expect(fetchNhtsaRecalls({ make: "", model: "Camry", year: 2020 }, fetchMock)).rejects.toThrow("корректные");
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
