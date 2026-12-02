export const DIAGNOSTIC_CONDITION_CHIPS = [
  "На холодную",
  "На горячую",
  "На холостом ходу",
  "При разгоне",
  "На скорости",
  "После ремонта / заправки",
] as const;

const CLIENT_OBD_REGEX = /\b([PCBU][0-9A-F]{4})\b/gi;

export function parseObdCodesFromInput(text: string, extraText = ""): string[] {
  const combined = `${text} ${extraText}`.toUpperCase();
  const seen = new Set<string>();
  for (const match of combined.matchAll(CLIENT_OBD_REGEX)) {
    if (match[1]) seen.add(match[1]);
  }
  return Array.from(seen).slice(0, 8);
}
