import type { ConfirmedVehicleMarket, Vehicle } from "../src/types";

/** Values in the selector or existing documented markets; OTHER remains unconfirmed. */
const KNOWN_MARKETS = new Set(["RU", "EU", "US", "CA", "JP", "TH", "ZA", "OTHER"]);
const normal = (text: unknown) => typeof text === "string" ? text.trim().toUpperCase() : "";
const confirmable = (value: string): value is ConfirmedVehicleMarket => value !== "OTHER" && KNOWN_MARKETS.has(value);
type MarketFields = Pick<Partial<Vehicle>, "market" | "confirmedMarket">;

export function resolveVehicleMarketUpdate(current: MarketFields, updates: Record<string, unknown>):
  { fields: MarketFields; error?: never } | { error: string; fields?: never } {
  const hasMarket = Object.hasOwn(updates, "market");
  const hasConfirmation = Object.hasOwn(updates, "confirmedMarket");
  const incomingMarket = normal(updates.market);
  if (hasMarket && (typeof updates.market !== "string" || (incomingMarket && !KNOWN_MARKETS.has(incomingMarket)))) {
    return { error: "Некорректный рынок поставки" };
  }
  const market = hasMarket ? incomingMarket || undefined : current.market;
  const code = normal(market);
  if (hasConfirmation) {
    const candidate = normal(updates.confirmedMarket);
    if (typeof updates.confirmedMarket !== "string" || !confirmable(candidate) || candidate !== code) {
      return { error: "Подтверждённый рынок должен совпадать с рынком поставки" };
    }
    return { fields: { market, confirmedMarket: candidate } };
  }
  const previous = normal(current.confirmedMarket);
  const confirmedMarket = previous === code && confirmable(previous) ? previous : undefined;
  return { fields: { market, confirmedMarket } };
}

/** Resolve from the requesting user's stored garage only, not a client assertion. */
export function resolveConfirmedGroundingVehicle(vehicles: readonly Vehicle[], request: Record<string, unknown>): Vehicle | undefined {
  if (typeof request.id !== "string" || !request.id || request.id.length > 128) return undefined;
  const stored = vehicles.find((entry) => entry.id === request.id);
  if (!stored) return undefined;
  const code = normal(stored.market);
  if (!confirmable(code) || normal(stored.confirmedMarket) !== code || normal(request.market) !== code) return undefined;
  // A stale or inconsistent selected-vehicle payload cannot borrow the saved market.
  for (const key of ["make", "model", "generation", "engine", "transmission", "driveType"] as const) {
    if (!normal(stored[key]) || normal(request[key]) !== normal(stored[key])) return undefined;
  }
  if (!Number.isInteger(stored.year) || Number(request.year) !== stored.year) return undefined;
  return { ...stored, market: code };
}

/** Series-level manuals do not require a complete powertrain, but must not
 * inherit a market/year from a different or unconfirmed garage card. */
export function resolveConfirmedSeriesVehicle(
  vehicles: readonly Vehicle[],
  request: Record<string, unknown>,
): Pick<Vehicle, "make" | "model" | "market" | "year"> | undefined {
  if (typeof request.id !== "string" || !request.id || request.id.length > 128) return undefined;
  const stored = vehicles.find((entry) => entry.id === request.id);
  if (!stored) return undefined;
  const code = normal(stored.market);
  if (!confirmable(code) || normal(stored.confirmedMarket) !== code || normal(request.market) !== code) return undefined;
  if (!normal(stored.make) || !normal(stored.model) ||
      normal(stored.make) !== normal(request.make) || normal(stored.model) !== normal(request.model)) return undefined;
  if (!Number.isInteger(stored.year) || Number(request.year) !== stored.year) return undefined;
  return { make: stored.make, model: stored.model, market: code, year: stored.year };
}
