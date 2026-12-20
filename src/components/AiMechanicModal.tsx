import { useModalFocus } from "./useModalFocus";
import { buildDiagnosticRepairTask, hasExactDiagnosticEvidence, nhtsaCountLabel, type RepairTaskSaveOutcome } from "../utils/diagnosticTasks";
import React, { useEffect, useRef, useState } from "react";
import {
  X,
  Sparkles,
  MessageSquareWarning,
  Wrench,
  AlertTriangle,
  CheckCircle2,
  HelpCircle,
  Cpu,
  Loader2,
  DollarSign,
  Package,
  Plus,
  ArrowRight,
  Lightbulb,
  BookOpen,
} from "lucide-react";
import { Vehicle, ServiceRecord, ToFixTask, DiagnosticResult } from "../types";
import { authenticatedFetch } from "../api";
import { DIAGNOSTIC_CONDITION_CHIPS, lookupObdCodes, parseObdCodesFromInput } from "../utils/obdInput";

interface AiMechanicModalProps {
  vehicle: Vehicle;
  serviceRecords: ServiceRecord[];
  selectedServiceRecord?: ServiceRecord;
  onClose: () => void;
  onAddTaskToFix: (task: ToFixTask) => Promise<RepairTaskSaveOutcome>;
}

export const AiMechanicModal: React.FC<AiMechanicModalProps> = ({
  vehicle,
  serviceRecords,
  selectedServiceRecord,
  onClose,
  onAddTaskToFix,
}) => {
  const [symptomInput, setSymptomInput] = useState("");
  const [obdInput, setObdInput] = useState("");
  const [conditionTags, setConditionTags] = useState<string[]>([]);
  const [followUpInput, setFollowUpInput] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [diagnosticResult, setDiagnosticResult] = useState<DiagnosticResult | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [submittedCodes, setSubmittedCodes] = useState<string[]>([]);
  const resultHeadingRef = useRef<HTMLHeadingElement>(null);
  const revealRequestRef = useRef<{ origin: Element | null; edited: boolean } | null>(null);

  const markEditing = () => {
    if (revealRequestRef.current) revealRequestRef.current.edited = true;
  };

  useEffect(() => {
    if (!diagnosticResult) return;
    const pending = revealRequestRef.current;
    revealRequestRef.current = null;
    const heading = resultHeadingRef.current;
    const active = document.activeElement;
    // A disabled or removed submit button may release focus to body; never
    // take focus from another control chosen while the analysis was pending.
    if (!pending || pending.edited || !heading || (active !== pending.origin && active !== document.body)) return;
    heading.focus({ preventScroll: true });
    heading.scrollIntoView?.({ block: "center", inline: "nearest", behavior: "instant" });
  }, [diagnosticResult]);
  const [taskSave, setTaskSave] = useState<"idle" | "saving" | "saved" | "failed">("idle");

  const detectedCodesPreview = parseObdCodesFromInput(obdInput, symptomInput);
  const instantObdPreview = lookupObdCodes(detectedCodesPreview);
  const toggleConditionTag = (tag: string) => {
    markEditing();
    setConditionTags((prev) => (prev.includes(tag) ? prev.filter((item) => item !== tag) : [...prev, tag]));
  };

  const vehicleRecords = serviceRecords.filter((r) => r.vehicleId === vehicle.id);

  // Quick preset queries
  const presets = [
    "Гул спереди справа на скорости от 60 км/ч, усиливается в левом повороте",
    "Рывки и пинки вариатора при плавном разгоне с места",
    "Свист приводного ремня на холодную при запуске утром",
    "Ошибка Check Engine: код P0420 (эффективность катализатора)",
    "Стук в передней подвеске при проезде мелких неровностей",
  ];

  const handleDiagnose = async (queryText?: string, userNotes?: string) => {
    const query = queryText ?? symptomInput;
    const obdCodes = parseObdCodesFromInput(obdInput, query);
    if (taskSave === "saving" || (!query.trim() && obdCodes.length === 0 && !selectedServiceRecord)) return;

    revealRequestRef.current = { origin: document.activeElement, edited: false };
    setTaskSave("idle");
    setIsLoading(true);
    setErrorMsg(null);
    setDiagnosticResult(null);

    // Build context
    const recentHistory = vehicleRecords.slice(0, 5).map((r) => ({
      date: r.date,
      mileage: r.mileage,
      title: r.title,
      parts: r.parts.map((p) => `${p.name} (${p.brand})`),
    }));

    try {
      const response = await authenticatedFetch("/api/ai/diagnose", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          vehicleId: vehicle.id,
          make: vehicle.make,
          model: vehicle.model,
          generation: vehicle.generation,
          market: vehicle.market,
          year: vehicle.year,
          engine: vehicle.engine,
          transmission: vehicle.transmission,
          driveType: vehicle.driveType,
          fuelType: vehicle.fuelType,
          currentMileage: vehicle.currentMileage,
          symptoms: query || (obdCodes.length > 0 ? `Коды ошибок OBD-II: ${obdCodes.join(", ")}` : "Разбор выполненного ремонта: " + (selectedServiceRecord?.title || "запись обслуживания")),
          obdCodes,
          conditionTags,
          ...(userNotes ? { userNotes } : {}),
          serviceHistory: recentHistory,
          ...(selectedServiceRecord ? {
            selectedServiceRecord: {
              date: selectedServiceRecord.date, mileage: selectedServiceRecord.mileage,
              category: selectedServiceRecord.category, title: selectedServiceRecord.title,
              description: selectedServiceRecord.description, serviceCenter: selectedServiceRecord.serviceCenter,
              parts: (selectedServiceRecord.parts || []).map(({ name, brand, partNumber, quantity }) => ({ name, brand, partNumber, quantity })),
            },
          } : {}),
        }),
      });

      if (!response.ok) {
        const err = await response.json().catch(() => ({}));
        throw new Error((err && typeof err.error === "string" && err.error) || "Не удалось связаться с сервером AI.");
      }

      const data = await response.json();
      setSubmittedCodes(obdCodes);
      setDiagnosticResult(data);
    } catch (err: any) {
      revealRequestRef.current = null;
      setErrorMsg(err instanceof Error ? err.message : "Не удалось получить диагностику. Проверьте подключение к серверу.");
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    if (selectedServiceRecord) void handleDiagnose("");
  }, [selectedServiceRecord?.id]);

  const handleAddDiagnosisToFix = async () => {
    if (!diagnosticResult || taskSave === "saving" || taskSave === "saved") return;
    setTaskSave("saving");
    try {
      const outcome = await onAddTaskToFix(buildDiagnosticRepairTask(vehicle.id, diagnosticResult, submittedCodes));
      setTaskSave(outcome === "cancelled" ? "idle" : outcome);
    } catch {
      setTaskSave("failed");
    }
  };

  const dialogRef = useModalFocus(onClose);

  return (
    <div
      ref={dialogRef} role="dialog" aria-modal="true" aria-label="AI-диагностика" tabIndex={-1}
      className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-4 bg-black/80 backdrop-blur-sm overflow-hidden"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="bg-white rounded-3xl w-full max-w-2xl shadow-2xl border border-neutral-200 flex flex-col max-h-[92vh] overflow-hidden animate-in fade-in zoom-in-95 duration-150">
        {/* Fixed Header */}
        <div className="p-4 sm:p-5 pb-3 border-b border-neutral-100 shrink-0 bg-white flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-brand-soft text-brand-strong flex items-center justify-center shrink-0">
              <Sparkles className="w-5 h-5" />
            </div>
            <div>
              <div className="text-[11px] font-bold text-brand-strong uppercase tracking-wider flex items-center gap-1">
                Garage AI Rev • Диагностический AI-ассистент
              </div>
              <h2 className="text-lg sm:text-xl font-bold text-neutral-900 leading-tight">
                Есть проблема? Разберёмся
              </h2>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-2 hover:bg-neutral-100 rounded-full text-neutral-400 hover:text-neutral-700 transition cursor-pointer"
            title="Закрыть (Esc)"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Scrollable Body */}
        <div className="overflow-y-auto p-4 sm:p-6 flex-1 space-y-4" onInputCapture={markEditing}>
        {selectedServiceRecord && (
          <div className="rounded-xl border border-amber-200 dark:border-amber-500/30 bg-amber-50 dark:bg-amber-500/10 px-3 py-2 text-xs text-amber-950 dark:text-amber-200">
            Совет по ремонту от {selectedServiceRecord.date}: <strong>{selectedServiceRecord.title}</strong>
          </div>
        )}
        {/* Car Context Bar */}
        <div className="mt-4 p-3 rounded-2xl bg-neutral-100 text-neutral-900 border border-neutral-200 flex items-center justify-between text-xs">
          <div className="flex items-center gap-2">
            <span className="w-2 h-2 rounded-full bg-brand-strong" />
            <span className="font-semibold text-neutral-600">Контекст авто:</span>
            <span className="font-bold text-neutral-900">
              {vehicle.make} {vehicle.model} ({vehicle.year} г.)
            </span>
            <span className="text-neutral-500 font-mono">
              • {vehicle.currentMileage.toLocaleString("ru-RU")} км
            </span>
          </div>
          <span className="text-[11px] text-neutral-500 hidden sm:inline">
            Учтено {vehicleRecords.length} записей из журнала
          </span>
        </div>

        {/* Input Area */}
        <div className="space-y-3 mt-4">
          <div>
            <label className="block text-xs font-semibold text-neutral-700 mb-1">
              {selectedServiceRecord
                ? "Добавьте жалобу после ремонта, если она есть (необязательно):"
                : "Опишите симптомы, посторонний звук или код ошибки OBD-II (DTC):"}
            </label>
            <div className="relative">
              <textarea
                rows={3}
                placeholder={selectedServiceRecord
                  ? "Например: после ремонта появился стук на неровностях"
                  : "Например: появился гул спереди справа на скорости выше 60 км/ч или ошибка P0420"}
                value={symptomInput}
                onChange={(e) => setSymptomInput(e.target.value)}
                className="w-full bg-neutral-50 border border-neutral-200 rounded-2xl p-3 text-xs text-neutral-900 focus:outline-none focus:border-brand-strong"
              />
            </div>
          </div>

          {/* OBD-II codes & conditions */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div>
              <label htmlFor="ai-obd-input" className="block text-[11px] font-semibold text-neutral-600 mb-1">
                Коды ошибок OBD-II / DTC (если считывали сканером)
              </label>
              <input
                id="ai-obd-input"
                type="text"
                placeholder="Например: P0420, P0300"
                value={obdInput}
                onChange={(e) => setObdInput(e.target.value)}
                className="w-full bg-neutral-50 border border-neutral-200 rounded-xl px-3 py-1.5 text-xs font-mono text-neutral-900 focus:outline-none focus:border-brand-strong"
              />
              {instantObdPreview.length > 0 && (
                <div className="mt-1.5 space-y-1">
                  {instantObdPreview.slice(0, 3).map((entry) => (
                    <div key={entry.code} className="rounded-lg border border-amber-200 dark:border-amber-500/30 bg-amber-50/80 dark:bg-amber-500/10 px-2.5 py-1.5 text-[11px] text-amber-950 dark:text-amber-200">
                      <span className="font-mono font-bold">{entry.code}</span> · <span className="font-semibold">{entry.system}:</span> {entry.meaning}
                    </div>
                  ))}
                </div>
              )}
            </div>
            <div>
              <div className="text-[11px] font-semibold text-neutral-600 mb-1">
                Когда проявляется:
              </div>
              <div className="flex flex-wrap gap-1">
                {DIAGNOSTIC_CONDITION_CHIPS.map((tag) => {
                  const active = conditionTags.includes(tag);
                  return (
                    <button
                      key={tag}
                      type="button"
                      onClick={() => toggleConditionTag(tag)}
                      className={`px-2 py-1 rounded-lg text-[10px] font-semibold border transition cursor-pointer ${
                        active
                          ? "bg-brand-strong text-white border-brand-strong"
                          : "bg-neutral-50 text-neutral-600 border-neutral-200 hover:bg-neutral-100"
                      }`}
                    >
                      {tag}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Quick presets */}
          <div>
            <div className="text-[11px] font-semibold text-neutral-400 mb-1.5">
              Быстрые варианты частых проблем:
            </div>
            <div className="flex flex-wrap gap-1.5">
              {presets.map((preset, idx) => (
                <button
                  key={idx}
                  type="button"
                  onClick={() => {
                    setSymptomInput(preset);
                    handleDiagnose(preset);
                  }}
                  className="px-2.5 py-1 bg-neutral-100 hover:bg-neutral-200 text-neutral-700 rounded-xl text-[11px] transition text-left cursor-pointer"
                >
                  {preset}
                </button>
              ))}
            </div>
          </div>

          <div className="flex justify-end pt-1">
            <button
              onClick={() => handleDiagnose()}
              disabled={isLoading || (!symptomInput.trim() && detectedCodesPreview.length === 0 && !selectedServiceRecord)}
              className="px-5 py-2.5 bg-brand-strong hover:bg-brand-hover text-white text-xs font-bold rounded-xl transition cursor-pointer shadow-md flex items-center gap-1.5 disabled:opacity-50 active:scale-95"
            >
              {isLoading ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Анализируем историю авто и симптомы...</span>
                </>
              ) : (
                <>
                  <Sparkles className="w-4 h-4" />
                  <span>{selectedServiceRecord ? "Разобрать ремонт" : "Провести диагностику"}</span>
                </>
              )}
            </button>
          </div>
        </div>

        {errorMsg && (
          <div role="alert" className="mt-4 rounded-2xl border border-brand-border bg-brand-soft px-3 py-2 text-xs font-medium text-brand-strong">
            {errorMsg}
          </div>
        )}

        {/* Structured Diagnostic Result */}
        {diagnosticResult && (
          <div className="mt-5 space-y-4 border-t border-neutral-100 pt-4">
            <div className="bg-neutral-50 rounded-2xl p-4 border border-neutral-200 space-y-3">
              {/* Preliminary assessment */}
              <div className="flex items-start justify-between gap-3">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-[10px] bg-neutral-200/80 dark:bg-[#1E293B] text-neutral-700 dark:text-slate-300 font-bold px-2 py-0.5 rounded-full uppercase">
                      Предварительный разбор
                    </span>
                    <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-neutral-100 dark:bg-[#1E293B] text-neutral-700 dark:text-slate-300 border border-neutral-200 dark:border-[#243044]">
                      {diagnosticResult.analysisMode === "knowledge_fallback" ? "Справочный разбор" : diagnosticResult.analysisMode === "ai_llm" ? "Гипотезы ИИ" : "Режим анализа не указан"}
                    </span>
                    {submittedCodes.map((code) => (
                      <span key={code} className="text-[10px] font-mono font-bold px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-500/20 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-500/30">
                        {code} (указан вами)
                      </span>
                    ))}
                  </div>
                  <h3 ref={resultHeadingRef} tabIndex={-1} className="text-base font-extrabold text-neutral-900 mt-1">
                    {diagnosticResult.primaryDiagnosis}
                  </h3>
                </div>

                <span
                  className={`text-[11px] font-bold px-2.5 py-1 rounded-full shrink-0 ${
                    diagnosticResult.urgency === "high"
                      ? "bg-brand-soft-strong dark:bg-brand/20 text-brand-hover dark:text-brand-on-dark"
                      : "bg-amber-100 dark:bg-amber-500/20 text-amber-700 dark:text-amber-300"
                  }`}
                >
                  {diagnosticResult.urgency === "high" ? "Срочная проверка" : diagnosticResult.urgency ? "Плановый осмотр" : "Срочность не определена"}
                </span>
              </div>

              {(diagnosticResult.urgency === "high" || diagnosticResult.safetyAssessment) && (
                <div className={`flex items-start gap-2 rounded-xl border p-3 text-xs ${
                  diagnosticResult.urgency === "high"
                    ? "border-brand-border dark:border-brand/30 bg-brand-soft dark:bg-brand/10 text-brand-deep dark:text-brand-on-dark"
                    : "border-amber-200 dark:border-amber-500/30 bg-amber-50 dark:bg-amber-500/10 text-amber-900 dark:text-amber-200"
                }`}>
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                  <div>
                    <div className="font-bold">Оценка безопасности движения</div>
                    <p className="mt-1 leading-relaxed">{diagnosticResult.safetyAssessment || "Безопасность движения по этому ответу не подтверждена."}</p>
                  </div>
                </div>
              )}

              {/* Diagnostic Steps */}
              {diagnosticResult.diagnosticSteps && (
                <div>
                  <div className="text-[11px] font-bold text-neutral-500 uppercase tracking-wider mb-1">
                    Что делать сейчас
                  </div>
                  <ul className="space-y-1 text-xs text-neutral-700 list-disc list-inside bg-white p-3 rounded-xl border border-neutral-200/80">
                    {diagnosticResult.diagnosticSteps.map((step, i) => (
                      <li key={i} className="leading-relaxed">
                        {step}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {/* Diagnostic hypotheses */}
              {diagnosticResult.likelyCauses && (
                <div>
                  <div className="text-[11px] font-bold text-neutral-500 uppercase tracking-wider mb-1.5">
                    Направления проверки:
                  </div>
                  <div className="space-y-1.5">
                    {diagnosticResult.likelyCauses.map((c, i) => (
                      <div
                        key={i}
                        className="flex items-center justify-between text-xs bg-white p-2 rounded-xl border border-neutral-200/80"
                      >
                        <span className="text-neutral-800 font-medium">{c.cause}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Mechanic Tip */}
              {diagnosticResult.mechanicTip && (
                <div className="p-3 bg-amber-50 dark:bg-amber-500/10 rounded-xl border border-amber-200 dark:border-amber-500/30 flex items-start gap-2 text-xs text-amber-900 dark:text-amber-200">
                  <Lightbulb className="w-4 h-4 shrink-0 text-amber-600 dark:text-amber-400 mt-0.5" />
                  <span className="leading-relaxed">{diagnosticResult.mechanicTip}</span>
                </div>
              )}

              <div className="rounded-xl border border-neutral-200 bg-white p-3 text-xs">
                <div className="mb-1.5 flex items-center gap-1.5 font-bold text-neutral-600">
                  <BookOpen className="h-3.5 w-3.5" aria-hidden="true" />
                  <h4>Источники</h4>
                </div>
                <div className="mb-1.5 font-semibold text-neutral-600">
                  {hasExactDiagnosticEvidence(diagnosticResult) ? "Есть выдержка для указанной конфигурации" : "Точная выдержка для этой конфигурации не подтверждена"}
                </div>
                {!diagnosticResult.knowledgeSources?.length ? (
                  <p className="text-neutral-500">Точная выдержка руководства для этой конфигурации не найдена. Ответ содержит общие рекомендации и диагностические гипотезы.</p>
                ) : (
                  <ul className="space-y-1.5 text-neutral-600">
                    {diagnosticResult.knowledgeSources.map((source, index) => (
                      <li key={`${source.title}-${index}`}>
                        <span className="font-semibold">{source.evidenceType === "vehicle_document_excerpt" ? "Руководство" : source.evidenceType === "model_series_guidance" ? "Модельная серия" : source.evidenceType === "make_guidance" ? "Марка" : "Общее правило"}:</span>{" "}
                        {source.documentName || source.title}{source.locator ? `, ${source.locator}` : ""}
                        {source.sourceUrl?.startsWith("https://") && <a className="ml-1 underline" href={source.sourceUrl} target="_blank" rel="noreferrer">Источник</a>}
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              {diagnosticResult.nhtsaSafetyContext && (
                  <div className="rounded-xl border border-neutral-200 dark:border-[#243044] bg-white dark:bg-[#17202e] p-3 text-xs space-y-2">
                    <div className="flex items-center gap-1.5 font-bold text-neutral-600 dark:text-neutral-300">
                      <AlertTriangle className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" aria-hidden="true" />
                      NHTSA: данные по марке, модели и году, не подтверждение применимости по VIN
                    </div>
                    <div>Отзывные кампании: {nhtsaCountLabel(diagnosticResult.nhtsaSafetyContext.recallsStatus, diagnosticResult.nhtsaSafetyContext.recallsCount)}</div>
                    <div>Жалобы владельцев: {nhtsaCountLabel(diagnosticResult.nhtsaSafetyContext.complaintsStatus, diagnosticResult.nhtsaSafetyContext.complaintsCount)}</div>
                    {diagnosticResult.nhtsaSafetyContext.recallsStatus === "available" && diagnosticResult.nhtsaSafetyContext.recallsCount > 0 && (
                      <div className="space-y-1">
                        <ul className="space-y-1 text-neutral-600 dark:text-neutral-300">
                          {diagnosticResult.nhtsaSafetyContext.recalls.slice(0, 2).map((recall, index) => (
                            <li key={`${recall.campaignNumber}-${index}`}>
                              {recall.parkIt && (
                                <span className="mr-1.5 font-bold text-red-600 dark:text-red-400">
                                  [STOP / Park It]
                                </span>
                              )}
                              <span className="font-semibold">{recall.campaignNumber}</span> — {recall.component}
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                    {diagnosticResult.nhtsaSafetyContext.complaintsStatus === "available" && diagnosticResult.nhtsaSafetyContext.complaintsCount > 0 && (
                      <div className="space-y-1">
                        {diagnosticResult.nhtsaSafetyContext.topComplaintComponents.length > 0 && (
                          <ul className="space-y-0.5 text-neutral-600 dark:text-neutral-300">
                            {diagnosticResult.nhtsaSafetyContext.topComplaintComponents.slice(0, 3).map((c, index) => (
                              <li key={`${c.component}-${index}`}>
                                {c.component} ({c.count})
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>
                    )}
                  </div>
                )}

              {/* Follow-up clarification */}
              <div className="pt-2 border-t border-neutral-200/80 flex flex-col sm:flex-row gap-2">
                <input
                  id="ai-followup-input"
                  type="text"
                  value={followUpInput}
                  onChange={(e) => setFollowUpInput(e.target.value)}
                  placeholder="Уточнить детали (например: свечи менял месяц назад)..."
                  className="flex-1 bg-white border border-neutral-200 rounded-xl px-3 py-1.5 text-xs text-neutral-900 focus:outline-none focus:border-brand-strong"
                />
                <button
                  id="ai-followup-submit"
                  type="button"
                  disabled={isLoading || !followUpInput.trim()}
                  onClick={() => {
                    const note = `Предыдущий вывод: ${diagnosticResult.primaryDiagnosis || "не указан"}. Уточнение водителя: ${followUpInput.trim()}`;
                    setFollowUpInput("");
                    void handleDiagnose(undefined, note);
                  }}
                  className="px-3.5 py-1.5 bg-neutral-200 dark:bg-[#243044] hover:bg-neutral-300 dark:hover:bg-slate-700 text-neutral-800 dark:text-slate-100 text-xs font-bold rounded-xl transition cursor-pointer disabled:opacity-50"
                >
                  Добавить уточнение
                </button>
              </div>

              {/* Action */}
              <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 pt-2">
                <p className="text-xs text-neutral-500">Стоимость и артикулы требуют проверки по региону и комплектации.</p>

                {taskSave === "failed" && <p role="alert" className="text-xs text-brand-strong">Задача не сохранена. Повторите попытку.</p>}
                {taskSave === "saved" ? (
                  <div className="px-4 py-2 bg-emerald-600 text-white text-xs font-bold rounded-xl flex items-center gap-1.5 shadow-sm animate-in fade-in duration-200">
                    <CheckCircle2 className="w-4 h-4 text-white" />
                    <span>Добавлено в задачи To-Fix!</span>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => void handleAddDiagnosisToFix()}
                    disabled={taskSave === "saving"}
                    className="px-4 py-2 bg-brand-strong hover:bg-brand-hover text-white text-xs font-bold rounded-xl transition cursor-pointer flex items-center gap-1.5 shadow-sm"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>{taskSave === "saving" ? "Сохраняется…" : "Добавить в задачи To-Fix"}</span>
                  </button>
                )}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Fixed Footer */}
      <div className="flex justify-end p-3.5 sm:px-6 border-t border-neutral-100 dark:border-[#243044] shrink-0 bg-neutral-50/80 dark:bg-[#17202e]">
        <button
          type="button"
          onClick={onClose}
          className="px-5 py-2 text-xs font-semibold text-neutral-700 dark:text-slate-200 hover:text-neutral-900 dark:hover:text-white bg-neutral-200/80 dark:bg-[#243044] hover:bg-neutral-200 dark:hover:bg-slate-700 rounded-xl transition cursor-pointer"
        >
          Закрыть
        </button>
      </div>
    </div>
  </div>
);
};
