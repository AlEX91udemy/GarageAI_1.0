import { normalizeReceiptAmount, normalizeReceiptDate, normalizeReceiptMerchant } from "../src/receiptFields";
import { extractRussianPlateFromText, extractVinFromText } from "./vehicleDocumentOcr";

export type ReceiptCategory = "repair" | "fuel" | "parts" | "wash" | "tires" | "tuning" | "other";

export interface ReceiptClassification {
  category: ReceiptCategory;
  fuelDetails?: {
    fuelType: string | null;
    liters: number | null;
    pricePerLiter: number | null;
  };
}

export interface LocalReceiptFields {
  merchantName: string | null;
  date: string | null;
  totalAmount: number | null;
  category: ReceiptCategory;
  description: string;
  fuelDetails?: ReceiptClassification["fuelDetails"];
  currency?: string | null;
  works: Array<{ description: string; cost: number | null }>;
  parts: Array<{ name: string; quantity: number; price: number | null }>;
  notes: string | null;
  rawText: string;
  vin?: string | null;
  licensePlate?: string | null;
  operation?: "refund";
  _source: "local-tesseract";
}

const FUEL_TYPE_PATTERN = /(АИ[- ]?\s?\d{2}(?:\s?К\d)?|ДТ|дизел(?:ь|ьное топливо)|diesel|gasoline|бензин)/i;

function parseRussianNumber(value: string): number | null {
  const parsed = Number(value.replace(/\s/g, "").replace(",", "."));
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

function parseDate(value: string): string | null {
  for (const match of value.matchAll(/(?<!\d)(20\d{2}[.\-/]\d{1,2}[.\-/]\d{1,2}|\d{1,2}[.\-/][ \t]*\d{1,2}(?:[.\-/][ \t]*|[ \t]+)20\d{2}|\d{1,2}[.\-/]\d{1,2}[.\-/]\d{2})(?!\d)/g)) {
    const cleaned = match[1].replace(/[ \t]+/g, ".").replace(/([.\-/])\.+/g, "$1");
    const candidate = normalizeReceiptDate(cleaned);
    if (candidate) return candidate;
  }
  return null;
}

export function isReceiptRefund(text: string): boolean {
  return /отмен[аы]\s+(?:оплаты|платежа|операции)|возврат\s+(?:прихода|расхода|покупки|оплаты|средств)|(?:^|\n)\s*(?:кассовый чек[.\s]+)?возврат\s*(?:[.!]|\n|$)|\b(?:payment reversal|refund)\b/i.test(text);
}

export function parseBankReceiptText(text: string) {
  const table = /сумма\s+в\s+валюте|дата\s+и\s+время\s+операции/i.exec(text);
  if (!table && !/документ по операции/i.test(text)) return null;
  const operationText = table ? text.slice(table.index) : text;
  const merchant = operationText.match(/(?:отмена\s+оплаты|оплата\s+в)\s+([^\r\n|]+)/i)?.[1];
  const amounts = [...operationText.matchAll(/(?<![\d.,])(\d+(?:[ \u00a0]\d{3})*[.,]\d{2})[ \t]*(?:RUB\b|РУБ(?:\.|\s)|₽)/gi)];
  const merchantName = normalizeReceiptMerchant(merchant);
  return {
    merchantName,
    date: table ? parseDate(operationText) : null,
    totalAmount: normalizeReceiptAmount(amounts.at(-1)?.[1]),
    category: "other" as const,
    description: merchantName ? "Операция в " + merchantName : "Операция по банковскому документу",
  };
}

function parseFuelDisplay(text: string): { liters: number | null; pricePerLiter: number | null; currency: string | null } {
  const gallonsMatch = text.match(/([0-9]{1,4}(?:[\s.,][0-9]{1,3})?)\s* gallons?/i);
  const litersMatch = text.match(/([0-9]{1,4}(?:[\s.,][0-9]{1,3})?)\s*(?:л\.?|литр(?:а|ов|ы)?)/i);
  const unitPriceMatch = text.match(/(?:price\s*(?:per|\/)\s*(?:gallon|gal)|цена\s*(?:за|\/)\s*(?:галлон|литр)|price)[^0-9]{0,12}([$€£₽])?\s*([0-9]{1,4}(?:[\s.,][0-9]{1,3})?)/i);
  const gallons = gallonsMatch ? parseRussianNumber(gallonsMatch[1]) : null;
  const liters = litersMatch ? parseRussianNumber(litersMatch[1]) : gallons ? gallons * 3.785411784 : null;
  const unitPrice = unitPriceMatch ? parseRussianNumber(unitPriceMatch[2]) : null;
  const currency = unitPriceMatch?.[1] || (/[€]/.test(text) ? "€" : /[£]/.test(text) ? "£" : /[$]/.test(text) ? "$" : null);
  const pricePerLiter = unitPrice && gallonsMatch && !litersMatch ? unitPrice / 3.785411784 : unitPrice;
  return { liters, pricePerLiter, currency };
}

/** Extracts conservative work and part line items from STO / service order text. */
function extractLocalReceiptLineItems(lines: string[], category: ReceiptCategory): {
  works: Array<{ description: string; cost: number | null }>;
  parts: Array<{ name: string; quantity: number; price: number | null }>;
} {
  if (category === "fuel") return { works: [], parts: [] };
  const works: Array<{ description: string; cost: number | null }> = [];
  const parts: Array<{ name: string; quantity: number; price: number | null }> = [];
  const summaryRe = /^(?:итого?|всего|сумма|к оплате|ндс|скидка|оплата|безнал|наличн|сдача|дата|время|чек|кассир|заказ-?наряд)/i;
  const partKeywordRe = /(масл[оа]|фильтр|колодк|свеч|антифриз|жидкост|ремень|ролик|подшипник|диск|арт\.?|oem|шт\.?)/i;

  for (const line of lines) {
    if (summaryRe.test(line)) continue;
    const itemMatch = line.match(/^(?:\d+[.)]\s*)?(.{4,90}?)\s*(?:[-–—:]\s*|\s+)(\d+(?:[ \u00a0]\d{3})*(?:[.,]\d{1,2})?)\s*(?:₽|руб(?:\.|лей)?|р\.?)\s*$/i);
    if (!itemMatch) continue;
    const label = itemMatch[1].replace(/\s+/g, " ").trim();
    const cost = normalizeReceiptAmount(itemMatch[2]);
    if (!label || summaryRe.test(label) || cost === null || cost <= 0) continue;
    if (category === "parts" || (partKeywordRe.test(label) && !/(замен[аы]|сняти|установ|ремонт|промыв|диагностик|регулиров|развал)/i.test(label))) {
      const qtyMatch = label.match(/\b(\d+)\s*шт\.?/i);
      const quantity = qtyMatch ? Math.max(1, Number(qtyMatch[1])) : 1;
      parts.push({ name: label, quantity, price: cost });
    } else if (category === "repair" || category === "tires" || category === "wash" || category === "tuning") {
      works.push({ description: label, cost });
    }
  }
  return { works, parts };
}

/** Extracts conservative receipt fields from local OCR text without guessing. */
export function parseLocalReceiptText(text: string): LocalReceiptFields {
  const rawText = text.trim();
  const lines = rawText.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const classification = classifyReceiptText(rawText);
  const fuelDisplay = classification.category === "fuel" ? parseFuelDisplay(rawText) : { liters: null, pricePerLiter: null, currency: null };
  const spacedKopeckMatch = rawText.match(/(?:^|[\s|])(?:итого?|всего(?: к оплате)?|к оплате|(?:grand )?total)\s*[:=|]?\s*[₽$€£]?\s*(\d+(?:[ \u00a0]\d{3})*)[ \u00a0]+(\d{2})(?![\d.,])[ \t]*(?:₽|руб(?:\.|лей)?|rub\b|pyb\b)/im);
  const totalMatch = rawText.match(/(?:^|[\s|])(?:итого?|всего(?: к оплате)?|к оплате|(?:grand )?total)\s*[:=|]?\s*[₽$€£]?\s*(\d+(?:[ \u00a0]\d{3})*(?:[.,]\d{1,2})?)(?![\d.,]|[ \t]*@)/im)
    ?? rawText.match(/(?:^|\n)\s*сумма\s*[:=|]?\s*[₽$€£]?\s*(\d+(?:[ \u00a0]\d{3})*(?:[.,]\d{1,2})?)(?![\d.,]|[ \t]*@)/im);
  const totalAmount = normalizeReceiptAmount(
    spacedKopeckMatch ? `${spacedKopeckMatch[1]}.${spacedKopeckMatch[2]}` : totalMatch?.[1],
  );
  const date = parseDate(rawText);
  const vin = extractVinFromText(rawText);
  const licensePlate = extractRussianPlateFromText(rawText);
  const merchantCandidates = lines.slice(0, 12).filter((line) =>
    normalizeReceiptMerchant(line) &&
    !/(итог|всего|сумма|дата|время|кассир|адрес|телефон|чек|фп|ккт|сканер|документ|освещение|назад|фото|интерфейс|amocrm|garageai|функции|статус|топливо|цена|объем|объём|факт|данным|подтвердите|действие|gallons?|price|fuel|receipt)/i.test(line) &&
    /[а-яёa-z]{3,}/i.test(line) &&
    !/^.{0,3}\d+.{0,3}$/.test(line)
  );
  const legalName = lines.slice(0, 12).join("\n").match(/(?:ООО|АО|ИП|ОБЩЕСТВО С ОГРАНИЧЕННОЙ ОТВЕТСТВЕННОСТЬЮ)[ \t]+[«"]([^»"\n]+(?:\n[^»"\n]+)?)[»"]/i)?.[1];
  const merchantName = normalizeReceiptMerchant(legalName) ?? (classification.category === "fuel"
    ? merchantCandidates.find((line) => /(азс|лукойл|газпром|роснефть|shell|bp|топливо)/i.test(line)) || null
    : merchantCandidates[0] || null);
  const description = classification.category === "fuel"
    ? `Заправка${classification.fuelDetails?.fuelType ? ` ${classification.fuelDetails.fuelType}` : ""}`
    : merchantName ? `Расход по чеку ${merchantName}` : "Расход по распознанному чеку";
  const extractedItems = extractLocalReceiptLineItems(lines, classification.category);

  const resolvedLiters = classification.fuelDetails?.liters ?? fuelDisplay.liters ?? null;
  let resolvedUnitPrice = classification.fuelDetails?.pricePerLiter ?? fuelDisplay.pricePerLiter ?? null;
  if (classification.category === "fuel" && resolvedUnitPrice === null && totalAmount !== null && resolvedLiters !== null && resolvedLiters > 0) {
    const derived = Math.round((totalAmount / resolvedLiters) * 100) / 100;
    if (derived >= 5 && derived <= 1000) resolvedUnitPrice = derived;
  }

  return {
    merchantName,
    date,
    totalAmount,
    category: classification.category,
    description,
    ...(classification.fuelDetails ? {
      fuelDetails: {
        ...classification.fuelDetails,
        liters: resolvedLiters,
        pricePerLiter: resolvedUnitPrice,
      },
    } : resolvedLiters || resolvedUnitPrice ? { fuelDetails: { fuelType: null, liters: resolvedLiters, pricePerLiter: resolvedUnitPrice } } : {}),
    currency: fuelDisplay.currency,
    works: extractedItems.works,
    parts: extractedItems.parts,
    ...(vin ? { vin } : {}),
    ...(licensePlate ? { licensePlate } : {}),
    notes: rawText ? "Поля извлечены локальным OCR. Проверьте данные перед сохранением." : null,
    rawText,
    ...(parseBankReceiptText(rawText) ?? {}),
    ...(isReceiptRefund(rawText) ? { operation: "refund" as const } : {}),
    _source: "local-tesseract",
  };
}

export function parseReceiptText(text: string, extractedFields: Record<string, unknown> = {}) {
  const local = parseLocalReceiptText(text);
  return {
    ...local,
    ...extractedFields,
    category: classifyReceiptText(text, extractedFields.category ?? local.category).category,
    merchantName: normalizeReceiptMerchant(extractedFields.merchantName) ?? local.merchantName,
    date: normalizeReceiptDate(extractedFields.date) ?? local.date,
    totalAmount: normalizeReceiptAmount(extractedFields.totalAmount) ?? local.totalAmount,
    operation: isReceiptRefund(text) ? "refund" as const : "expense" as const,
  };
}

const INAPPROPRIATE_RECEIPT_CONTENT = /(?:^|[^\p{L}\p{N}])(?:письк\p{L}*|сиськ\p{L}*|пенис\p{L}*|вагин\p{L}*|порн\p{L}*|хуй\p{L}*|ху[йеия]\p{L}*|пизд\p{L}*|ебл\p{L}*|ебат\p{L}*|ебан\p{L}*|сперм\p{L}*|pussy|boobs?|tits?|penis|dicks?|cock|porn|nudes?)($|[^\p{L}\p{N}])/iu;

/** Rejects obvious non-receipts while allowing ordinary retail purchases. */
export function getReceiptContentRejection(text: string, fields: Record<string, unknown> = {}): "inappropriate" | "not_receipt" | null {
  if (fields.notReceipt === true) return "not_receipt";
  const fieldText = [fields.merchantName, fields.description, fields.notes]
    .filter((value): value is string => typeof value === "string")
    .concat(
      ...(Array.isArray(fields.parts) ? fields.parts.map((part: any) => typeof part?.name === "string" ? part.name : "") : []),
      ...(Array.isArray(fields.works) ? fields.works.map((work: any) => typeof work?.description === "string" ? work.description : "") : []),
    )
    .join(" ");
  const content = `${text} ${fieldText}`.normalize("NFKC");
  if (INAPPROPRIATE_RECEIPT_CONTENT.test(content)) return "inappropriate";

  const hasReceiptLabel = /(?:^|[^\p{L}\p{N}])(?:чек|кассов\p{L}*|фискал\p{L}*|покупк\p{L}*|оплат\p{L}*|receipt|invoice|subtotal)(?=$|[^\p{L}\p{N}])/iu.test(content);
  const hasAmount = /(?:итог\w*|всего|к оплате|сумм\w*|total|amount|₽|руб(?:\.|лей)?|RUB|[$€£])/i.test(content) || normalizeReceiptAmount(fields.totalAmount) !== null;
  const hasDate = /(?<!\d)(?:20\d{2}[.\-/]\d{1,2}[.\-/]\d{1,2}|\d{1,2}[.\-/]\d{1,2}[.\-/](?:20\d{2}|\d{2}))(?!\d)/.test(content) || normalizeReceiptDate(fields.date) !== null;
  const hasMerchant = normalizeReceiptMerchant(fields.merchantName) !== null;
  const hasLineItems = (Array.isArray(fields.parts) && fields.parts.length > 0) || (Array.isArray(fields.works) && fields.works.length > 0);
  const hasFuelEvidence = classifyReceiptText(content, fields.category).category === "fuel";
  if ((hasReceiptLabel && hasAmount) || (hasAmount && (hasDate || hasMerchant || hasLineItems || hasFuelEvidence))) return null;
  return "not_receipt";
}

export function classifyReceiptText(text: string, currentCategory?: unknown): ReceiptClassification {
  const normalized = text.toLocaleLowerCase("ru-RU");
  const current = typeof currentCategory === "string" ? currentCategory.toLowerCase() : "";
  const valid = new Set<ReceiptCategory>(["repair", "fuel", "parts", "wash", "tires", "tuning", "other"]);
  const requestedCategory = valid.has(current as ReceiptCategory) ? current as ReceiptCategory : "other";

  const strongFuelSignal =
    /(азс|заправк[а-я]*|топлив[а-я]*|бензин|дизельное топливо|дизтопливо|дт)/i.test(normalized) ||
    /(аи[- ]?\d{2}(?:\s?к\d)?)/i.test(normalized) ||
    /\b(?:gallons?|price\s+per\s+(?:gallon|gal)|fuel\s+pump)\b/i.test(normalized) ||
    (/(литр(?:а|ов|ы)?|л\.?\s*(?:×|x|по|\d))/i.test(normalized) &&
      /(?:₽\s*\/\s*л|руб(?:\.|лей)?\s*(?:за|\/)?\s*литр|цена\s*за\s*литр|колонка)/i.test(normalized));
  const repairSignal = /(?:^|[^а-яё])сто(?:$|[^а-яё])|заказ[- ]?наряд|автосервис|ремонт|замена масла|нормо[- ]?час|работы по ремонту/i.test(normalized);
  const partsSignal = /(магазин автозапчастей|автозапчасти|артикул|каталожный номер|домкрат)|(?:^|[^а-яёa-z])(?:фильтр[а-я]*|колодк[а-я]*|свеч[а-я]*|тормозн[а-я]*\s+жидкост|антифриз|моторн[оа]е?\s+масл[оа]|[мm][аa][сc][лпn][оo]\s+\d+\s*[лпn](?![а-яёa-z]))/i.test(normalized);
  const washSignal = /(автомойк|мойка(?:\s+(?:кузова|автомобил[яей]?|двигателя|днища))?|детейлинг|химчистк[аи]\s+салон|уборка\s+салона)/i.test(normalized);
  const tiresSignal = /(шиномонтаж|шины|покрышк|диск колес|балансировк колес)/i.test(normalized);
  const tuningSignal = /(тюнинг автомобил|стайлинг автомобил|чип[- ]тюнинг)/i.test(normalized);

  let category: ReceiptCategory = "other";
  if (requestedCategory === "repair" && repairSignal) category = "repair";
  else if (requestedCategory === "parts" && partsSignal) category = "parts";
  else if (requestedCategory === "wash" && washSignal) category = "wash";
  else if (requestedCategory === "tires" && tiresSignal) category = "tires";
  else if (requestedCategory === "tuning" && tuningSignal) category = "tuning";

  if (strongFuelSignal && !repairSignal) category = "fuel";
  else if (repairSignal) category = "repair";
  else if (category === "other" && partsSignal) category = "parts";
  else if (category === "other" && washSignal) category = "wash";
  else if (category === "other" && tiresSignal) category = "tires";
  else if (category === "other" && tuningSignal) category = "tuning";

  if (category !== "fuel") return { category };

  const fuelTypeMatch = text.match(/(?:топливо|fuel)[^\n:]{0,12}[:\-]?\s*(АИ[- ]?\s?\d{2}(?:\s?К\d)?|ДТ|дизел(?:ь|ьное топливо)|diesel|gasoline|бензин)/i)
    || text.match(/\b(АИ[- ]?\s?\d{2}(?:\s?К\d)?|ДТ|дизел(?:ь|ьное топливо)|diesel|gasoline)\b/i);
  const litersMatch = text.match(/(\d{1,4}(?:[\s.,]\d{1,3})?)\s*(?:л\.?|литр(?:а|ов|ы)?)/i)
    || text.match(/(?:объем|объём|факт\s+объем|факт\s+объём)[^0-9]{0,12}(\d{1,4}(?:[\s.,]\d{1,3})?)/i);
  const priceMatch = text.match(/(\d{1,4}(?:[.,]\d{1,3})?)\s*(?:[₽РP]|руб(?:\.|лей)?)?\s*(?:\/\s*л|за\s*литр)/i)
    || text.match(/(?:цена\s*за\s*литр|цена|по)\s*[:—-]?\s*(\d{1,4}(?:[\s.,]\d{1,3})?)\s*(?:[₽РP]|руб(?:\.|лей)?)?/i);

  return {
    category,
    fuelDetails: {
      fuelType: fuelTypeMatch?.[1]?.toUpperCase().replace(/\s+/g, "") || null,
      liters: litersMatch ? parseRussianNumber(litersMatch[1]) : null,
      pricePerLiter: priceMatch ? parseRussianNumber(priceMatch[1]) : null,
    },
  };
}
