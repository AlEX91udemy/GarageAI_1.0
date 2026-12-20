import { findMake } from "../carCatalog";
import { currentVehicleManufactureYear, vehicleManufactureYears } from "./vehicleYear";

/** Catalog bands are suggestions, not a document-backed claim about an individual vehicle. */
export function vehicleCatalogYearSuggestions(
  make: string, model: string, generation: string, currentYear = currentVehicleManufactureYear(),
): number[] {
  const same = (left: string, right: string) => left.trim().toLowerCase() === right.trim().toLowerCase();
  const entry = findMake(make)?.models.find(candidate => same(candidate.name, model));
  if (!entry || !model.trim()) return [];
  const exactGeneration = generation.trim()
    ? entry.generations.find(candidate => same(candidate.name, generation))
    : undefined;
  const ranges = exactGeneration ? [exactGeneration.yearRange] : entry.generations.map(candidate => candidate.yearRange);
  return vehicleManufactureYears(currentYear).filter(year => ranges.some(([first, last]) => year >= first && year <= (last ?? currentYear)));
}
