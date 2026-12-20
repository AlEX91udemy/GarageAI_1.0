import { isDeepStrictEqual } from "node:util";

type Candidate = { id: string };
// Compare the server-normalized fields, not untrusted raw JSON or field order.
// JSON round-trip omits undefined keys like the persisted JSON representation.
export function receiptReplay<T extends Candidate>(
  kind: "srv" | "fuel", id: unknown, scopedRows: T[], candidate: T,
): { status: "new" } | { status: "match"; record: T } | { status: "conflict" } {
  if (typeof id !== "string" || !id.startsWith(kind + "-scan-") ||
    !/^(?:srv|fuel)-scan-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id)) return { status: "new" };
  const existing = scopedRows.find((r) => r.id === id);
  if (!existing) return { status: "new" };
  const comparable = (r: T) => {
    const { id: _id, calculatedConsumption: _computed, ...fields } = r as T & { calculatedConsumption?: number };
    return JSON.parse(JSON.stringify(fields));
  };
  return isDeepStrictEqual(comparable(existing), comparable(candidate))
    ? { status: "match", record: existing } : { status: "conflict" };
}
