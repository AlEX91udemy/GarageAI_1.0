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
    recallsCount: number;
    recalls: Array<{ campaignNumber: string; component: string; summary: string; parkIt: boolean }>;
    complaintsCount: number;
    topComplaintComponents: Array<{ component: string; count: number; sampleSummary: string }>;
  } | null;
  fallbackReason: "missing_config" | "provider_error";
}

export function buildDiagnosticFallbackResponse(input: DiagnosticFallbackInput) {
  const obdEntries = lookupObdCodes(input.obdCodes);
  const lowerProblem = `${input.problemDescription} ${input.conditionTags.join(" ")}`.toLowerCase();
  const isCriticalSymptom = /(тормоз|abs|esp|перегрев|кипит|давлени.*масл|airbag|подушк|рулев|течет топлив|бензин)/i.test(lowerProblem);
  const hasHighObd = obdEntries.some((item) => item.urgency === "high");
  const safetyContext = input.nhtsaSafetyContext ?? null;
  const hasRecalls = Boolean(safetyContext && safetyContext.recallsCount > 0);
  const hasParkItRecall = Boolean(hasRecalls && safetyContext?.recalls.some((recall) => recall.parkIt));
  const urgency: "high" | "medium" | "low" = isCriticalSymptom || hasHighObd || hasParkItRecall
    ? "high"
    : obdEntries.length > 0 || /(стук|гул|вибрац|троит|рывки|пинки|чек|check)/i.test(lowerProblem)
      ? "medium"
      : "low";

  const likelyCauses: Array<{ cause: string }> = obdEntries.flatMap((entry) =>
    entry.causes.map((cause) => ({ cause: `[${entry.code}] ${cause}` })),
  );
  if (likelyCauses.length === 0) {
    likelyCauses.push({
      cause: "Требуется инструментальная проверка узла по симптомам и состоянию расходников",
    });
  }

  let recallNote = "";
  if (hasRecalls && safetyContext) {
    const firstRecall = safetyContext.recalls[0];
    const parkItPrefix = hasParkItRecall ? "[STOP / Park It] " : "";
    const campaignDetail = firstRecall
      ? ` (${firstRecall.campaignNumber}: ${firstRecall.component})`
      : "";
    recallNote = `${parkItPrefix}NHTSA: зафиксировано отзывных кампаний (${safetyContext.recallsCount})${campaignDetail}. Проверьте VIN на открытые отзывы у дилера.`;
  }

  const diagnosticSteps: string[] = [
    ...obdEntries.flatMap((entry) => entry.checks.map((step) => `[${entry.code}] ${step}`)),
    ...input.uploadedManualChunks.slice(0, 2).map(
      (chunk) => `Сверить требования из инструкции «${chunk.manualTitle}» (Стр. ${chunk.pageNumber}): ${chunk.content.slice(0, 140)}…`,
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

  const summaryPrefix = input.fallbackReason === "missing_config"
    ? "Внешний LLM-провайдер на сервере не настроен — выполнен разбор по встроенному справочнику OBD-II и найденным материалам."
    : "Внешний LLM-провайдер временно недоступен — выполнен разбор по встроенному справочнику OBD-II и найденным материалам.";

  const manualHint = input.uploadedManualChunks.length > 0
    ? ` Найдено фрагментов в загруженной инструкции: ${input.uploadedManualChunks.length}.`
    : " Загрузите PDF-инструкцию авто в карточке рекомендаций для точных заводских допусков.";

  const baseSafetyAssessment = obdEntries[0]?.safetyNote || (
    urgency === "high"
      ? "Признаки указывают на критичный узел (тормоза, охлаждение, рулевое управление или пропуски). Перед поездкой проведите осмотр."
      : "Критических аварийных кодов в явном виде не обнаружено, но при ухудшении симптомов обратитесь на СТО."
  );

  return {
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
    mechanicTip: "Для полноценного диалогового анализа LLM настройте GEMINI_API_KEY, Vertex AI или OPENROUTER_API_KEY на сервере.",
    proTip: "Сохраните стоп-кадр ошибок и историю замен перед визитом в сервис.",
    knowledgeSources: input.knowledgeSources,
    ...(safetyContext ? { nhtsaSafetyContext: safetyContext } : {}),
    detectedObdCodes: input.obdCodes,
    analysisMode: "knowledge_fallback" as const,
  };
}
