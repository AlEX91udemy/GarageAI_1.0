import { describe, expect, it } from "vitest";
import type { Vehicle } from "../src/types";
import { resolveConfirmedGroundingVehicle, resolveConfirmedSeriesVehicle } from "./vehicleMarketConfirmation";

describe("confirmed model-series documentation scope", () => {
  const saved = { id: "series-card", make: "LADA", model: "Granta", year: 2024, market: "RU", confirmedMarket: "RU" } satisfies Partial<Vehicle>;
  it("uses a saved partial card for series guidance without weakening exact fitment", () => {
    expect(resolveConfirmedSeriesVehicle([saved as Vehicle], saved)).toEqual({ make: "LADA", model: "Granta", year: 2024, market: "RU" });
    expect(resolveConfirmedGroundingVehicle([saved as Vehicle], saved)).toBeUndefined();
  });
  it.each([{ year: 2025 }, { market: "EU" }, { model: "Vesta" }, { id: "not-in-garage" }])("rejects a stale or unrelated request %j", (change) => {
    expect(resolveConfirmedSeriesVehicle([saved as Vehicle], { ...saved, ...change })).toBeUndefined();
  });
  it("does not accept market confirmation supplied only in the request", () => {
    expect(resolveConfirmedSeriesVehicle([{ ...saved, confirmedMarket: undefined } as Vehicle], saved)).toBeUndefined();
  });
});
