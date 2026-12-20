import {
  extractObdCodes,
  lookupObdCodes,
  type ObdCodeEntry,
} from "../src/utils/obdInput";

export { extractObdCodes, lookupObdCodes, type ObdCodeEntry };

export interface DiagnosticFallbackInput {
  vehicleMake: string;
  vehicleModel: string;
  vehicleYear: string;
  problemDescription: string;
  obdCodes: string[];
  conditionTags: string[];
  uploadedManualChunks: Array<{ manualTitle: string; pageNumber: number; sectionTitle: string | null; content: string }>;
  knowledgeSources: Array<{
    evidenceType: "vehicle_document_excerpt" | "make_guidance" | "model_series_guidance" | "general_guidance";
    title: string;
    documentName?: string;
    locator?: string;
    sourceUrl?: string;
    applicability: string;
  }>;
  nhtsaSafetyContext?: {
    recallScope?: "make_model_year";
    recallsStatus?: "available" | "unavailable";
    complaintsStatus?: "available" | "unavailable";
    recallsCount: number;
    recalls: Array<{ campaignNumber: string; component: string; summary: string; parkIt: boolean }>;
    complaintsCount: number;
    topComplaintComponents: Array<{ component: string; count: number; sampleSummary: string }>;
  } | null;
  fallbackReason: "missing_config" | "provider_error" | "unverified_oem";
}

type Urgency = "high" | "medium" | "low";
type DiagnosticSafetyInput = Pick<DiagnosticFallbackInput, "problemDescription" | "obdCodes" | "conditionTags" | "nhtsaSafetyContext">;
const urgencyRank: Record<Urgency, number> = { low: 0, medium: 1, high: 2 };

function assessDiagnosticSafety(input: DiagnosticSafetyInput) {
  const obdEntries = lookupObdCodes(input.obdCodes);
  const lowerProblem = `${input.problemDescription} ${input.conditionTags.join(" ")}`.toLowerCase();
  // Only an isolated routine-service label is exempt, never a symptom or a second clause.
  const text = lowerProblem.trim().replace(/ё/g, "е").replace(/\s+/g, " ");
  const routinePadsOnly = /^(?:плановая|регламентная) замена тормозных колодок[.!?]?$/.test(text);
  const knownSafetyTerm = /(тормоз|abs|esp|перегрев|дым|давлени[ея].*масл|airbag|подушк|рулев|утечк[аи] топлива|пожар)/i.test(text);
  const clearFailure = [
    // Active warning reports only; colour/level or scheduled oil service alone is not a diagnosis.
    /(?<!не )(?:загорелась|горит|мигает|замигала|не гаснет) (?:красная масленка|масленка красным)/,
    /(?:стрелка|указатель) температуры (?:двигателя |охлаждающей жидкости )?(?:(?:ушла|ушел|поднялась|поднялся|зашла|зашел) )?в красн(?:ую зону|ой зоне)/,
    /руль перестал (?:поворачиваться|крутиться)/,
    /(?:педал[ьи].{0,30}(?:провал|ушла в пол)|провал.{0,20}педал)/,
    /(?:рул[ья].{0,35}(?:заклин|заблок|не (?:поворач|крут))|(?:заклин|заблок).{0,30}рул[ья])/,
    /(?:(?:пахнет|воняет|запах|течет|подтекает|утечка).{0,25}(?:бензин|топлив|солярк|дизел)|(?:бензин|топлив|солярк).{0,18}(?:течет|капает))/,
    /\b(?:brake pedal.{0,24}(?:floor|sinks)|(?:lost|no) brakes|steering.{0,20}(?:locked|jammed)|(?:smell|leak).{0,24}(?:fuel|gasoline|petrol)|(?:fuel|gasoline|petrol).{0,16}(?:smell|leak))\b/i,
  ].some((rule) => rule.test(text));
  const isCriticalSymptom = clearFailure || (knownSafetyTerm && !routinePadsOnly);
  const hasHighObd = obdEntries.some((item) => item.urgency === "high");
  const recalls = input.nhtsaSafetyContext?.recallsStatus === "unavailable"
    ? []
    : input.nhtsaSafetyContext?.recalls ?? [];
  const stopRecall = recalls.find((recall) => recall.parkIt);
  const urgency: Urgency = isCriticalSymptom || hasHighObd || stopRecall
    ? "high"
    : obdEntries.length > 0 || /(шум|стук|теч|провал|рывк|вибра|чек|check)/i.test(lowerProblem)
      ? "medium"
      : "low";
  const recallDetail = stopRecall ?? recalls[0];
  const recallNote = recallDetail
    ? `${stopRecall ? "[STOP / Park It] " : ""}NHTSA: кампания ${recallDetail.campaignNumber} (${recallDetail.component}) найдена по марке, модели и году. Это не подтверждает применимость к вашему автомобилю; уточните её по VIN у производителя или дилера.`
    : "";
  const stopGuidance = [
    isCriticalSymptom || hasHighObd
      ? "Если опасный симптом проявляется сейчас, остановитесь в безопасном месте. Продолжение движения не подтверждено безопасным; до поездки нужна очная проверка."
      : "",
    recallNote,
    stopRecall
      ? "До проверки применимости кампании по VIN не продолжайте поездку; при подтверждении следуйте указаниям производителя."
      : "",
  ].filter(Boolean).join(" ");
  return { urgency, recallNote, stopGuidance };
}

/** Known safety signals take precedence over a provider's or a low-risk DTC's assessment. */
export function applyDiagnosticSafetyFloor<T extends Record<string, unknown>>(input: DiagnosticSafetyInput, result: T) {
  const safety = assessDiagnosticSafety(input);
  const modelUrgency = result.urgency as Urgency;
  if (safety.urgency === "high") {
    const reportedCodes = extractObdCodes("", input.obdCodes);
    return {
      ...result,
      // Never retain an unchecked provider headline, summary or cause beside the stop warning.
      primaryDiagnosis: "Причина не подтверждена" + (reportedCodes.length ? " (сообщены коды: " + reportedCodes.join(", ") + ")" : ""),
      summary: "Есть сигнал высокого риска. По этим данным нельзя подтвердить неисправность конкретной детали или безопасность движения.",
      likelyCauses: reportedCodes.length
        ? reportedCodes.map((code) => ({ cause: "[" + code + "] Причина не подтверждена, нужна очная диагностика." }))
        : [{ cause: "Причина не подтверждена, нужна очная диагностика." }],
      urgency: "high",
      safetyAssessment: safety.stopGuidance,
      // Do not surface potentially contradictory model/DIY actions when safety is unresolved.
      diagnosticSteps: [safety.stopGuidance],
      possibleCauses: [],
      mechanicTip: "Передайте специалисту симптомы и считанные коды OBD-II.",
      proTip: "",
    };
  }
  if (urgencyRank[safety.urgency] > urgencyRank[modelUrgency]) {
    return {
      ...result,
      urgency: safety.urgency,
      safetyAssessment: "Без очной проверки безопасность движения не подтверждена.",
    };
  }
  return result;
}

export function buildDiagnosticFallbackResponse(input: DiagnosticFallbackInput) {
  const obdEntries = lookupObdCodes(input.obdCodes);
  const { urgency, recallNote } = assessDiagnosticSafety(input);
  const safetyContext = input.nhtsaSafetyContext ?? null;


  const likelyCauses: Array<{ cause: string }> = obdEntries.flatMap((entry) =>
    entry.causes.map((cause) => ({ cause: `[${entry.code}] ${cause}` })),
  );
  if (likelyCauses.length === 0) {
    likelyCauses.push({
      cause: "Требуется инструментальная проверка узла по симптомам и состоянию расходников",
    });
  }

  const diagnosticSteps: string[] = [
    ...obdEntries.flatMap((entry) => entry.checks.map((step) => `[${entry.code}] ${step}`)),
    ...input.uploadedManualChunks.slice(0, 2).map(
      (chunk) => `Сверьте с подходящим руководством. Загруженный источник «${chunk.manualTitle}», стр. ${chunk.pageNumber}; применимость не подтверждена.`,
    ),
  ];
  if (diagnosticSteps.length === 0) {
    diagnosticSteps.push(
      "Проверить уровни технических жидкостей, состояние ремней/патрубков и видимые подтёки",
      "Считать ошибки и стоп-кадр (Freeze Frame) диагностическим сканером OBD-II",
      "Сверить интервалы замены узла с регламентом в сервисной книжке",
    );
  }
  if (recallNote) {
    diagnosticSteps.unshift(recallNote);
  }

  const carLabel = [input.vehicleMake, input.vehicleModel, input.vehicleYear].filter(Boolean).join(" ") || "автомобиля";
  const primaryDiagnosis = obdEntries.length > 0
    ? `${obdEntries.map((e) => e.code).join(", ")}: ${obdEntries[0].meaning}`
    : `Предварительный разбор по симптомам (${carLabel})`;

  const summaryPrefix = input.fallbackReason === "unverified_oem"
    ? "Код производителя нельзя определить без точной комплектации, названия блока и полного кода со сканера. Остальные сигналы разобраны отдельно."
    : input.fallbackReason === "missing_config"
      ? "Внешний анализ не настроен. Выполнен предварительный разбор по словарю OBD-II и доступным данным."
      : "Внешний анализ временно недоступен. Выполнен предварительный разбор по словарю OBD-II и доступным данным.";

  const manualHint = input.uploadedManualChunks.length > 0
    ? ` Найдено фрагментов в загруженной инструкции: ${input.uploadedManualChunks.length}.`
    : " Загрузите PDF-инструкцию авто в карточке рекомендаций для точных заводских допусков.";

  const baseSafetyAssessment = obdEntries[0]?.safetyNote ||
    "По введённым данным безопасность движения не подтверждена.";


  return applyDiagnosticSafetyFloor(input, {
    primaryDiagnosis,
    summary: `${summaryPrefix}${manualHint}`,
    urgency,
    safetyAssessment: recallNote ? `${baseSafetyAssessment} ${recallNote}` : baseSafetyAssessment,
    likelyCauses: likelyCauses.slice(0, 6),
    possibleCauses: obdEntries.slice(0, 4).map((entry) => ({
      cause: `${entry.code} — ${entry.system}`,
      explanation: entry.meaning,
      checkMethod: entry.checks.join("; "),
    })),
    diagnosticSteps: diagnosticSteps.slice(0, 6),
    mechanicTip: input.fallbackReason === "unverified_oem"
      ? "Передайте специалисту полный код, название блока и симптомы, не сбрасывая ошибки до их записи."
      : "Для более подробного разбора нужны проверенные данные автомобиля и результаты очной диагностики.",
    proTip: "Сохраните стоп-кадр ошибок и историю замен перед визитом в сервис.",
    knowledgeSources: input.knowledgeSources,
    ...(safetyContext ? { nhtsaSafetyContext: safetyContext } : {}),
    detectedObdCodes: input.obdCodes,
    analysisMode: "knowledge_fallback" as const,
  });
}
