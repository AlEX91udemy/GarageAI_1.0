/**
 * Contract for server-side pilot adapters. Not wired to a live provider.
 * OCR data, VIN and customer identifiers do not belong in this boundary.
 */
export interface DiagnosticScope {
  market: string;
  make: string;
  model: string;
  generation: string;
  modelYear: number;
  engine: string;
  transmission: string;
  drive: string;
  ecu?: string;
}

export type DiagnosticEvidenceTopic =
  | { kind: "maintenance" | "procedure"; key: string }
  | { kind: "dtc"; key: string; manufacturerSpecific: boolean };

type EvidenceUse = "display" | "ai";
type FailureStatus = "ambiguous" | "not_found" | "unavailable" | "not_licensed";
type Failure = { status: FailureStatus };
type Lookup<T> = Failure | { status: "matched"; value: T };

export interface ProviderEvidence {
  scope: DiagnosticScope;
  topic: DiagnosticEvidenceTopic;
  sourceId: string;
  revision: string;
  locator: string;
  excerpt: string;
  permissions: { display: boolean; ai: boolean };
}

export interface DiagnosticEvidenceProvider {
  resolve(scope: DiagnosticScope): Promise<Lookup<{ typeId: string; scope: DiagnosticScope }>>;
  fetchEvidence(typeId: string, topic: DiagnosticEvidenceTopic): Promise<Lookup<ProviderEvidence>>;
}

const scopeKeys = ["market", "make", "model", "generation", "engine", "transmission", "drive"] as const;
const unavailableText = /^(?:unknown|not specified|unspecified|n\/a|нет данных|не указан(?:о)?|неизвестно|-+)$/i;
const isKnown = (value: string | undefined) => Boolean(value?.trim() && !unavailableText.test(value.trim()));
const normalize = (value: string | undefined) => value?.trim().toLowerCase();
const same = (left: string | undefined, right: string | undefined) => normalize(left) === normalize(right);

function validScope(scope: DiagnosticScope, ecuRequired: boolean): boolean {
  return Number.isInteger(scope.modelYear) && scope.modelYear >= 1886 && scope.modelYear <= 2200
    && scopeKeys.every((key) => isKnown(scope[key])) && (!ecuRequired || isKnown(scope.ecu));
}

function exact(expected: DiagnosticScope, actual: DiagnosticScope, ecuRequired: boolean): boolean {
  return validScope(actual, ecuRequired)
    && expected.modelYear === actual.modelYear
    && scopeKeys.every((key) => same(expected[key], actual[key]))
    && (!(ecuRequired || isKnown(expected.ecu)) || same(expected.ecu, actual.ecu));
}

export async function getDiagnosticEvidence(
  provider: DiagnosticEvidenceProvider,
  scope: DiagnosticScope,
  topic: DiagnosticEvidenceTopic,
  use: EvidenceUse,
): Promise<Failure | { status: "verified"; evidence: Omit<ProviderEvidence, "permissions"> }> {
  const ecuRequired = topic.kind === "dtc" && topic.manufacturerSpecific;
  if (!validScope(scope, ecuRequired) || !isKnown(topic.key)) return { status: "ambiguous" };
  try {
    const vehicle = await provider.resolve(scope);
    if (vehicle.status !== "matched") return { status: vehicle.status };
    if (!isKnown(vehicle.value.typeId) || !exact(scope, vehicle.value.scope, ecuRequired)) return { status: "ambiguous" };

    const result = await provider.fetchEvidence(vehicle.value.typeId, topic);
    if (result.status !== "matched") return { status: result.status };
    const data = result.value;
    if (!exact(scope, data.scope, ecuRequired)
      || data.topic.kind !== topic.kind || !same(data.topic.key, topic.key)
      || (topic.kind === "dtc" && (data.topic.kind !== "dtc" || topic.manufacturerSpecific !== data.topic.manufacturerSpecific))
      || ![data.sourceId, data.revision, data.locator, data.excerpt].every(isKnown)) return { status: "not_found" };
    if (data.permissions?.[use] !== true) return { status: "not_licensed" };

    // Explicit projection; the adapter response must not cross this boundary wholesale.
    const { market, make, model, generation, modelYear, engine, transmission, drive, ecu } = data.scope;
    const evidenceTopic = topic.kind === "dtc"
      ? { kind: "dtc" as const, key: topic.key, manufacturerSpecific: topic.manufacturerSpecific }
      : { kind: topic.kind, key: topic.key };
    return { status: "verified", evidence: {
      scope: { market, make, model, generation, modelYear, engine, transmission, drive, ...(ecu ? { ecu } : {}) },
      topic: evidenceTopic, sourceId: data.sourceId, revision: data.revision, locator: data.locator, excerpt: data.excerpt,
    } };
  } catch {
    return { status: "unavailable" };
  }
}
