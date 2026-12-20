import type { ApplicableKnowledgeContext, DocumentDriveType } from "./types";

interface VerifiedPowertrainProfile {
  make: string;
  model: string;
  generation: string;
  catalogGeneration: string;
  market: "US";
  modelYears: readonly { year: number; sourceId: string }[];
  engine: string;
  transmission: string;
  driveTypes: readonly DocumentDriveType[];
}

/**
 * Selectable configurations from reviewed OEM specifications. Keep this
 * small and separate from the server corpus; tests check each value and
 * year/source against the exact document matcher.
 */
export const verifiedPowertrainProfiles: readonly VerifiedPowertrainProfile[] = [
  {
    make: "Nissan",
    model: "Murano",
    generation: "Z52",
    catalogGeneration: "Z52 (2014–2023)",
    market: "US",
    modelYears: [
      { year: 2020, sourceId: "source-nissan-murano-us-z52-2020-brochure" },
      { year: 2023, sourceId: "source-nissan-murano-us-z52-2023-brochure" },
    ],
    engine: "3.5L V6 VQ35DE (260 hp)",
    transmission: "Xtronic CVT",
    driveTypes: ["AWD", "FWD"],
  },
  {
    make: "Toyota",
    model: "Corolla Cross",
    generation: "XG10",
    catalogGeneration: "XG10 (2020–н.в.)",
    market: "US",
    modelYears: [
      { year: 2023, sourceId: "source-toyota-corolla-cross-hybrid-2023-us-spec" },
      { year: 2024, sourceId: "source-toyota-corolla-cross-hybrid-2024-us-spec" },
    ],
    engine: "2.0L Dynamic Force Hybrid (196 hp)",
    transmission: "E-CVT",
    driveTypes: ["AWD"],
  },
];

type PowertrainSelection = Pick<ApplicableKnowledgeContext, "make" | "model" | "generation" | "market" | "year">;
const normalize = (label: string | undefined) => label?.trim().toLowerCase().replace(/\s+/g, " ");

/** Returns additional choices only. It never sets a value or confirms fitment. */
export function getVerifiedPowertrainOptions(selection: PowertrainSelection): { engines: string[]; transmissions: string[] } {
  const available = verifiedPowertrainProfiles.filter((profile) =>
    normalize(selection.make) === normalize(profile.make)
    && normalize(selection.model) === normalize(profile.model)
    && [profile.generation, profile.catalogGeneration].some((generation) => normalize(selection.generation) === normalize(generation))
    && normalize(selection.market) === normalize(profile.market)
    && profile.modelYears.some(({ year }) => year === selection.year),
  );
  return {
    engines: Array.from(new Set(available.map(({ engine }) => engine))),
    transmissions: Array.from(new Set(available.map(({ transmission }) => transmission))),
  };
}
