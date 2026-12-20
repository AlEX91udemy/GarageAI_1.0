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

  describe("complaints upstream resilience", () => {
    const vehicle = { make: "Toyota", model: "Camry", year: 2021 };
    const success = () => Response.json({
      count: 1, results: [{ components: "ENGINE", summary: "Example complaint." }],
    });

    it.each(["transport", "gateway"] as const)("retries one transient %s failure and caches only the success", async (failure) => {
      const http = vi.fn<typeof fetch>();
      if (failure === "transport") http.mockRejectedValueOnce(new TypeError("fetch failed"));
      else http.mockResolvedValueOnce(new Response(null, { status: 503 }));
      http.mockResolvedValueOnce(success());
      const result = await fetchNhtsaComplaints(vehicle, http);
      expect(result).toMatchObject({ count: 1, source: "nhtsa_complaints" });
      expect(await fetchNhtsaComplaints(vehicle, http)).toEqual(result);
      expect(http).toHaveBeenCalledTimes(2);
      expect(http.mock.calls[0][0]).toBe(http.mock.calls[1][0]);
    });

    it("bounds two stalled responses including time spent waiting for the body", async () => {
      vi.useFakeTimers();
      const timeout = vi.spyOn(AbortSignal, "timeout").mockImplementation((ms) => {
        const controller = new AbortController();
        setTimeout(() => controller.abort(), ms);
        return controller.signal;
      });
      try {
        const http = vi.fn<typeof fetch>(async (_url, init) => {
          const response = new Response("{}");
          vi.spyOn(response, "json").mockImplementation(() => new Promise((_resolve, reject) => {
            init!.signal!.addEventListener("abort", () => reject(new Error("body timed out")), { once: true });
          }));
          return response;
        });
        const failure = expect(fetchNhtsaComplaints(vehicle, http)).rejects.toThrow("body timed out");
        await vi.advanceTimersByTimeAsync(6_000);
        await failure;
        expect(http).toHaveBeenCalledTimes(2);
        expect(timeout.mock.calls.map(([ms]) => ms)).toEqual([4_000, 2_000]);
        http.mockResolvedValueOnce(success());
        expect((await fetchNhtsaComplaints(vehicle, http)).count).toBe(1);
      } finally {
        timeout.mockRestore();
        vi.useRealTimers();
      }
    });

    it.each([
      ["client error", () => new Response(null, { status: 400 })],
      ["rate limit", () => new Response(null, { status: 429 })],
      ["retry-after", () => new Response(null, { status: 503, headers: { "Retry-After": "30" } })],
      ["broken JSON", () => new Response("{")],
      ["missing results", () => Response.json({})],
    ] as const)("does not retry or cache %s as a successful empty result", async (_reason, failure) => {
      const http = vi.fn<typeof fetch>().mockResolvedValueOnce(failure());
      await expect(fetchNhtsaComplaints(vehicle, http)).rejects.toThrow();
      expect(http).toHaveBeenCalledTimes(1);
      http.mockResolvedValueOnce(Response.json({ count: 0, results: [] }));
      await expect(fetchNhtsaComplaints(vehicle, http)).resolves.toMatchObject({ count: 0, topComponents: [] });
      expect(http).toHaveBeenCalledTimes(2);
    });
  });

  it("retains a STOP campaign beyond the display limit even when complaints time out", async () => {
    const fetchMock = vi.fn<typeof fetch>(async (url) => {
      if (!String(url).includes("recallsByVehicle")) return new Promise<Response>(() => {});
      return Response.json({
        Count: 18,
        results: Array.from({ length: 18 }, (_, i) => ({
          NHTSACampaignNumber: `fixture-${i}`,
          ParkIt: i === 17 ? "Yes" : "No",
        })),
      });
    });
    const result = await fetchNhtsaSafetySnapshot({ make: "Toyota", model: "Camry", year: 2021 }, fetchMock, 20);
    expect(result).toMatchObject({
      recallScope: "make_model_year",
      recallsStatus: "available",
      complaintsStatus: "unavailable",
      recallsCount: 18,
    });
    expect(result?.recalls.map(({ campaignNumber, parkIt }) => [campaignNumber, parkIt])).toEqual([
      ["fixture-17", true], ["fixture-0", false], ["fixture-1", false],
    ]);
  });

  it("reports invalid recall payload as unavailable rather than a verified empty response", async () => {
    const fetchMock = vi.fn<typeof fetch>(async (url) => String(url).includes("recallsByVehicle")
      ? Response.json({ Count: 0 })
      : Response.json({ count: 0, results: [] }));
    const result = await fetchNhtsaSafetySnapshot({ make: "Toyota", model: "Camry", year: 2021 }, fetchMock);
    expect(result).toMatchObject({ recallsStatus: "unavailable", complaintsStatus: "available" });
  });

  it("builds an NHTSA safety snapshot with independent source availability", async () => {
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
      recallScope: "make_model_year",
      recallsStatus: "unavailable",
      complaintsStatus: "available",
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
    ).toMatchObject({ recallsStatus: "unavailable", complaintsStatus: "unavailable" });

    clearNhtsaCaches();
    const emptyFetch = vi.fn().mockImplementation(async () => new Response(JSON.stringify({ Count: 0, count: 0, results: [] }), { status: 200 }));
    expect(
      await fetchNhtsaSafetySnapshot({ make: "Subaru", model: "Forester", year: 2020 }, emptyFetch as typeof fetch),
    ).toMatchObject({ recallsStatus: "available", complaintsStatus: "available", recallsCount: 0, complaintsCount: 0 });

    clearNhtsaCaches();
    const slowFetch = vi.fn(
      () => new Promise<Response>((resolve) => setTimeout(() => resolve(new Response("{}", { status: 200 })), 200)),
    );
    expect(
      await fetchNhtsaSafetySnapshot({ make: "Subaru", model: "Forester", year: 2020 }, slowFetch as typeof fetch, 20),
    ).toMatchObject({ recallsStatus: "unavailable", complaintsStatus: "unavailable" });

    expect(
      await fetchNhtsaSafetySnapshot({ make: "", model: "Forester", year: 2020 }, bothFailFetch as typeof fetch),
    ).toBeNull();
  });
});
