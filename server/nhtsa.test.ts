import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  clearNhtsaCaches,
  decodeNhtsaVin,
  fetchNhtsaComplaints,
  fetchNhtsaRecalls,
  fetchNhtsaSafetySnapshot,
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
    await expect(fetchNhtsaComplaints({ make: "Toyota", model: "Camry", year: 1940 }, fetchMock)).rejects.toThrow("корректные");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("aggregates NHTSA complaints by component, sorts top 5, and clears cache", async () => {
    const fetchMock = vi.fn().mockImplementation(async () =>
      new Response(
        JSON.stringify({
          count: 11,
          results: [
            { components: "ENGINE", summary: "" },
            { components: "engine", summary: "Engine stalls at highway speed." },
            { components: "ENGINE", summary: "Second engine summary should not overwrite first." },
            { components: "ENGINE", summary: "Third." },
            { components: "BRAKES", summary: "Brake pedal feels spongy." },
            { components: "BRAKES", summary: "Another brake note." },
            { components: "BRAKES", summary: "Third brake note." },
            { components: "STEERING", summary: "Steering wheel vibrates." },
            { components: "STEERING", summary: "Second steering note." },
            { components: "SUSPENSION", summary: "Clunking noise over bumps." },
            { components: "AIR BAGS", summary: "Warning light stays on." },
            { components: "", summary: "Unspecified component complaint." },
          ],
        }),
        { status: 200 },
      ),
    );

    const first = await fetchNhtsaComplaints({ make: "Toyota", model: "Camry", year: 2020 }, fetchMock);
    const second = await fetchNhtsaComplaints({ make: "Toyota", model: "Camry", year: 2020 }, fetchMock);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(first).toEqual(second);
    expect(first.source).toBe("nhtsa_complaints");
    expect(first.count).toBe(11);
    expect(first.topComponents).toHaveLength(5);
    expect(first.topComponents[0]).toEqual({
      component: "ENGINE",
      count: 4,
      sampleSummary: "Engine stalls at highway speed.",
    });
    expect(first.topComponents[1]).toEqual({
      component: "BRAKES",
      count: 3,
      sampleSummary: "Brake pedal feels spongy.",
    });
    expect(first.topComponents[2]).toEqual({
      component: "STEERING",
      count: 2,
      sampleSummary: "Steering wheel vibrates.",
    });

    clearNhtsaCaches();
    await fetchNhtsaComplaints({ make: "Toyota", model: "Camry", year: 2020 }, fetchMock);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("builds NHTSA safety snapshot and fails open when one or both endpoints fail or return empty", async () => {
    const partialFailFetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("recallsByVehicle")) {
        return new Response("Server error", { status: 500 });
      }
      return new Response(
        JSON.stringify({
          count: 2,
          results: [
            { components: "TRANSMISSION", summary: "Delayed shift from P to D." },
            { components: "ELECTRICAL SYSTEM", summary: "Infotainment reboot." },
          ],
        }),
        { status: 200 },
      );
    });

    const partialSnapshot = await fetchNhtsaSafetySnapshot(
      { make: "Subaru", model: "Forester", year: 2020 },
      partialFailFetch as typeof fetch,
    );
    expect(partialSnapshot).toEqual({
      recallsCount: 0,
      recalls: [],
      complaintsCount: 2,
      topComplaintComponents: [
        { component: "TRANSMISSION", count: 1, sampleSummary: "Delayed shift from P to D." },
        { component: "ELECTRICAL SYSTEM", count: 1, sampleSummary: "Infotainment reboot." },
      ],
    });

    clearNhtsaCaches();
    const bothFailFetch = vi.fn().mockRejectedValue(new Error("Network down"));
    expect(
      await fetchNhtsaSafetySnapshot({ make: "Subaru", model: "Forester", year: 2020 }, bothFailFetch as typeof fetch),
    ).toBeNull();

    clearNhtsaCaches();
    const emptyFetch = vi.fn().mockImplementation(async () => new Response(JSON.stringify({ Count: 0, count: 0, results: [] }), { status: 200 }));
    expect(
      await fetchNhtsaSafetySnapshot({ make: "Subaru", model: "Forester", year: 2020 }, emptyFetch as typeof fetch),
    ).toBeNull();

    clearNhtsaCaches();
    const slowFetch = vi.fn(
      () => new Promise<Response>((resolve) => setTimeout(() => resolve(new Response("{}", { status: 200 })), 200)),
    );
    expect(
      await fetchNhtsaSafetySnapshot({ make: "Subaru", model: "Forester", year: 2020 }, slowFetch as typeof fetch, 20),
    ).toBeNull();

    expect(
      await fetchNhtsaSafetySnapshot({ make: "", model: "Forester", year: 2020 }, bothFailFetch as typeof fetch),
    ).toBeNull();
  });
});
