import { buildDiagnosticRepairTask, hasExactDiagnosticEvidence, nhtsaCountLabel, type RepairTaskSaveOutcome } from "../../utils/diagnosticTasks";
import React, { useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  Sparkles,
  AlertTriangle,
  Activity,
  Loader2,
  Plus,
} from "lucide-react";
import { Vehicle, ServiceRecord, ToFixTask, FuelRecord, OemScheduleItem, DiagnosticResult } from "../../types";
import { computeGarageIntelligence } from "../../garageIntelligence";
import { formatGarageCurrency } from "../currency";
import { formatDistance } from "../units";
import { requestAiDiagnosis } from "../../api";
import { buildRecentServiceHistory } from "../../utils/serviceEstimateAudit";
import { DIAGNOSTIC_CONDITION_CHIPS, lookupObdCodes, parseObdCodesFromInput } from "../../utils/obdInput";
import { KnowledgeRecommendationsPanel } from "../../components/KnowledgeRecommendationsPanel";

interface AiDiagnosticsScreenProps {
  vehicle: Vehicle;
  serviceRecords: ServiceRecord[];
  fuelRecords: FuelRecord[];
  oemSchedules: OemScheduleItem[];
  toFixTasks: ToFixTask[];
  onBack: () => void;
  onAddTask: (task: ToFixTask) => Promise<RepairTaskSaveOutcome>;
  onUpdateDrivingConditions?: (conditions: "normal" | "severe") => void;
  allowServerManuals?: boolean;
}

export const AiDiagnosticsScreen: React.FC<AiDiagnosticsScreenProps> = ({
  vehicle,
  serviceRecords,
  fuelRecords,
  oemSchedules,
  toFixTasks,
  onBack,
  onAddTask,
  onUpdateDrivingConditions,
  allowServerManuals = true,
}) => {
  const [activeTab, setActiveTab] = useState<"ai_manual" | "patterns" | "causes" | "evidence">("ai_manual");
  const [symptomsInput, setSymptomsInput] = useState("");
  const [obdInput, setObdInput] = useState("");
  const [conditionTags, setConditionTags] = useState<string[]>([]);
  const [followUpInput, setFollowUpInput] = useState("");
  const [diagState, setDiagState] = useState<{ loading: boolean; data: DiagnosticResult | null; error: string | null }>({
    loading: false,
    data: null,
    error: null,
  });

  const [submittedCodes, setSubmittedCodes] = useState<string[]>([]);
  const resultHeadingRef = useRef<HTMLHeadingElement>(null);
  const revealRequestRef = useRef<{ origin: Element | null; edited: boolean } | null>(null);

  const markEditing = () => {
    if (revealRequestRef.current) revealRequestRef.current.edited = true;
  };

  useEffect(() => {
    if (!diagState.data) return;
    const pending = revealRequestRef.current;
    revealRequestRef.current = null;
    const heading = resultHeadingRef.current;
    const active = document.activeElement;
    if (!pending || pending.edited || !heading || (active !== pending.origin && active !== document.body)) return;
    heading.focus({ preventScroll: true });
    heading.scrollIntoView?.({ block: "center", inline: "nearest", behavior: "instant" });
  }, [diagState.data]);
  const [taskSave, setTaskSave] = useState<"idle" | "saving" | "saved" | "failed">("idle");

  const detectedCodesPreview = parseObdCodesFromInput(obdInput, symptomsInput);
  const instantObdPreview = lookupObdCodes(detectedCodesPreview);
  const toggleConditionTag = (tag: string) => {
    markEditing();
    setConditionTags((prev) => (prev.includes(tag) ? prev.filter((item) => item !== tag) : [...prev, tag]));
  };

  const executeDiagnosis = async (userNotes?: string) => {
    const obdCodes = parseObdCodesFromInput(obdInput, symptomsInput);
    const problemDescription = symptomsInput.trim() || (obdCodes.length > 0 ? `Коды ошибок OBD-II: ${obdCodes.join(", ")}` : "");
    if (!problemDescription || diagState.loading || taskSave === "saving" || vehicle.id === "empty-garage") return;
    revealRequestRef.current = { origin: document.activeElement, edited: false };
    setTaskSave("idle");
    setDiagState({ loading: true, data: null, error: null });
    try {
      const history = buildRecentServiceHistory(serviceRecords, vehicle.id, 6)
        .map((r) => `${r.date} (${r.mileage} км): ${r.title}`)
        .join("; ");
      const data = await requestAiDiagnosis({
        vehicle,
        problemDescription,
        recentHistory: history || undefined,
        ...(userNotes ? { userNotes } : {}),
        ...(obdCodes.length > 0 ? { obdCodes } : {}),
        ...(conditionTags.length > 0 ? { conditionTags } : {}),
      });
      setSubmittedCodes(obdCodes);
      setDiagState({ loading: false, data, error: null });
    } catch (err) {
      revealRequestRef.current = null;
      setDiagState({
        loading: false,
        data: null,
        error: err instanceof Error ? err.message : "Не удалось выполнить AI-диагностику",
      });
    }
  };

  const handleRunSymptomDiagnosis = async (event: React.FormEvent) => {
    event.preventDefault();
    await executeDiagnosis();
  };

  const saveDiagnosticTask = async () => {
    if (!diagState.data || taskSave === "saving" || taskSave === "saved") return;
    setTaskSave("saving");
    try {
      const outcome = await onAddTask(buildDiagnosticRepairTask(vehicle.id, diagState.data, submittedCodes));
      setTaskSave(outcome === "cancelled" ? "idle" : outcome);
    } catch {
      setTaskSave("failed");
    }
  };

  const carServices = serviceRecords.filter((r) => r.vehicleId === vehicle.id);
  const intelligence = computeGarageIntelligence({
    vehicle,
    serviceRecords,
    fuelRecords,
    oemSchedules,
    toFixTasks,
  });
  const hasMaintenanceData = vehicle.id !== "empty-garage" && (
    carServices.length > 0 ||
    oemSchedules.some((item) => item.vehicleId === vehicle.id) ||
    intelligence.openTasks > 0
  );
  const maintenanceLabel = !hasMaintenanceData ? "Недостаточно данных"
    : intelligence.riskLevel === "low" ? "Нет срочных отметок" : "Проверьте журнал";

  return (
    <div className="flex flex-col w-full pb-10 bg-[#F4F5F8] dark:bg-[#0d131d] text-neutral-900 dark:text-white select-none">
      {/* Header */}
      <div className="sticky top-0 z-30 bg-white/95 dark:bg-[#17202e]/95 backdrop-blur-md px-4 py-3 flex items-center justify-between border-b border-neutral-200/90 dark:border-[#243044] shadow-xs">
        <button
          onClick={onBack}
          className="flex items-center gap-1.5 text-xs font-semibold text-neutral-600 hover:text-neutral-900 dark:text-neutral-300 dark:hover:text-white cursor-pointer active:scale-95"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>Назад</span>
        </button>

        <div className="flex items-center gap-1.5 text-xs font-bold text-neutral-900 dark:text-white">
          <Sparkles className="w-3.5 h-3.5 text-brand-strong dark:text-brand-on-dark" />
          <span>Garage AI Core</span>
        </div>

        <span className="text-[10px] text-neutral-600 dark:text-neutral-300 bg-neutral-100 dark:bg-[#0d131d] px-2 py-0.5 rounded-full border border-neutral-200 dark:border-[#243044]">
          Правила + данные
        </span>
      </div>

      <div className="p-4 space-y-4">
        {/* 1. SUMMARY HERO CARD */}
        <div className="p-4 rounded-3xl bg-white dark:bg-[#17202e] border border-neutral-200/90 dark:border-[#243044] shadow-sm">
          <div className="flex items-center justify-between mb-2 gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <span
                className={`w-2.5 h-2.5 rounded-full shrink-0 ${
                  !hasMaintenanceData ? "bg-neutral-400"
                    : intelligence.riskLevel === "high"
                    ? "bg-brand-strong"
                    : intelligence.riskLevel === "medium"
                    ? "bg-amber-500 dark:bg-amber-400"
                    : "bg-emerald-500 dark:bg-emerald-400"
                }`}
              />
              <span className="text-xs font-bold text-neutral-600 dark:text-slate-300 uppercase tracking-wider truncate">
                По журналу обслуживания
              </span>
            </div>
            <span
              className={`text-[10px] font-bold px-2 py-0.5 rounded-full border shrink-0 ${
                !hasMaintenanceData ? "bg-neutral-100 dark:bg-[#0d131d] text-neutral-600 dark:text-neutral-300 border-neutral-200 dark:border-[#243044]"
                  : intelligence.riskLevel === "high"
                  ? "bg-brand-soft dark:bg-brand/15 text-brand-strong dark:text-brand-on-dark border-brand-border dark:border-brand/30"
                  : intelligence.riskLevel === "medium"
                  ? "bg-amber-50 dark:bg-amber-500/15 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-500/30"
                  : "bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-500/30"
              }`}
            >
              {maintenanceLabel}
            </span>
          </div>

          <h2 className="text-base font-bold text-neutral-900 dark:text-white mb-2 leading-snug">
            Сводка обслуживания: {vehicle.make} {vehicle.model} ({vehicle.year})
          </h2>

          <p className="text-xs text-neutral-600 dark:text-neutral-300 leading-relaxed">
            {hasMaintenanceData ? intelligence.explanation : "Нет записей об обслуживании, регламента или открытых задач по этому автомобилю."}{" "}
            Эта сводка не показывает, безопасно ли продолжать поездку.
          </p>
        </div>

        {/* 2. TAB TOGGLE */}
        <div className="flex p-1 bg-neutral-200/85 dark:bg-[#1c2637] rounded-2xl border border-neutral-300/70 dark:border-[#243044] shadow-inner text-[11px] font-bold">
          <button
            type="button"
            onClick={() => setActiveTab("ai_manual")}
            className={`flex-1 py-2 px-1.5 rounded-xl transition cursor-pointer ${
              activeTab === "ai_manual"
                ? "bg-brand-strong text-white shadow-sm"
                : "text-neutral-600 hover:text-neutral-900 dark:text-neutral-400 dark:hover:text-white"
            }`}
          >
            AI и Мануал
          </button>
          <button
            type="button"
            onClick={() => setActiveTab("patterns")}
            className={`flex-1 py-2 px-1.5 rounded-xl transition cursor-pointer ${
              activeTab === "patterns"
                ? "bg-white dark:bg-[#243044] text-neutral-900 dark:text-white shadow-sm border border-neutral-200/70 dark:border-transparent"
                : "text-neutral-600 hover:text-neutral-900 dark:text-neutral-400 dark:hover:text-white"
            }`}
          >
            Паттерны
          </button>
          <button
            type="button"
            onClick={() => setActiveTab("causes")}
            className={`flex-1 py-2 px-1.5 rounded-xl transition cursor-pointer ${
              activeTab === "causes"
                ? "bg-white dark:bg-[#243044] text-neutral-900 dark:text-white shadow-sm border border-neutral-200/70 dark:border-transparent"
                : "text-neutral-600 hover:text-neutral-900 dark:text-neutral-400 dark:hover:text-white"
            }`}
          >
            Причины
          </button>
          <button
            type="button"
            onClick={() => setActiveTab("evidence")}
            className={`flex-1 py-2 px-1.5 rounded-xl transition cursor-pointer ${
              activeTab === "evidence"
                ? "bg-white dark:bg-[#243044] text-neutral-900 dark:text-white shadow-sm border border-neutral-200/70 dark:border-transparent"
                : "text-neutral-600 hover:text-neutral-900 dark:text-neutral-400 dark:hover:text-white"
            }`}
          >
            История
          </button>
        </div>

        {/* TAB CONTENT */}
        {activeTab === "ai_manual" && (
          <div className="space-y-4">
            <form onSubmit={handleRunSymptomDiagnosis} onInputCapture={markEditing} className="p-4 rounded-2xl bg-white dark:bg-[#17202e] border border-neutral-200/90 dark:border-[#243044] shadow-sm space-y-2.5">
              <div className="flex items-center gap-2 text-xs font-bold text-neutral-900 dark:text-white">
                <Sparkles className="w-4 h-4 shrink-0 text-brand-strong dark:text-brand-on-dark" />
                <span>AI-разбор симптомов и кодов OBD-II</span>
              </div>
              <textarea
                rows={2}
                value={symptomsInput}
                onChange={(e) => setSymptomsInput(e.target.value)}
                placeholder="Опишите симптом или код ошибки (например: вибрация на 80 км/ч или P0420)…"
                className="w-full rounded-xl bg-[#F8FAFC] dark:bg-[#0d131d] border border-neutral-200 dark:border-[#243044] px-3 py-2 text-xs text-neutral-900 dark:text-white placeholder:text-neutral-400 outline-none focus:border-brand-strong"
              />
              <input
                id="mobile-obd-input"
                type="text"
                value={obdInput}
                onChange={(e) => setObdInput(e.target.value)}
                placeholder="Код OBD-II (например: P0300, P0420)…"
                className="w-full rounded-xl bg-[#F8FAFC] dark:bg-[#0d131d] border border-neutral-200 dark:border-[#243044] px-3 py-1.5 text-xs font-mono text-neutral-900 dark:text-white placeholder:text-neutral-400 outline-none focus:border-brand-strong"
              />
              {instantObdPreview.length > 0 && (
                <div className="space-y-1">
                  {instantObdPreview.slice(0, 3).map((entry) => (
                    <div key={entry.code} className="rounded-xl border border-amber-300/80 dark:border-amber-500/30 bg-amber-50 dark:bg-amber-500/10 px-2.5 py-1.5 text-[11px] text-amber-900 dark:text-amber-200">
                      <span className="font-mono font-bold text-amber-800 dark:text-amber-300">{entry.code}</span> · {entry.system}: {entry.meaning}
                    </div>
                  ))}
                </div>
              )}
              <div className="flex flex-wrap gap-1.5">
                {DIAGNOSTIC_CONDITION_CHIPS.map((tag) => {
                  const active = conditionTags.includes(tag);
                  return (
                    <button
                      key={tag}
                      type="button"
                      onClick={() => toggleConditionTag(tag)}
                      className={`px-2.5 py-1 rounded-lg text-[10px] font-semibold border transition cursor-pointer ${
                        active
                          ? "bg-brand-soft text-brand-strong border-brand-border dark:bg-brand-strong dark:text-white dark:border-brand"
                          : "bg-[#F8FAFC] dark:bg-[#0d131d] text-neutral-600 dark:text-neutral-300 border-neutral-200 dark:border-[#243044] hover:border-neutral-300 hover:text-neutral-900 dark:hover:text-white"
                      }`}
                    >
                      {tag}
                    </button>
                  );
                })}
              </div>
              <button
                type="submit"
                disabled={diagState.loading || taskSave === "saving" || (!symptomsInput.trim() && detectedCodesPreview.length === 0) || vehicle.id === "empty-garage"}
                className="w-full py-2.5 rounded-xl bg-brand-strong hover:bg-brand text-white text-xs font-bold flex items-center justify-center gap-1.5 transition cursor-pointer shadow-md shadow-brand-strong/20 disabled:opacity-50"
              >
                {diagState.loading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
                <span>{diagState.loading ? "Анализируем симптомы…" : "Проверить через AI-механика"}</span>
              </button>
              {diagState.error && (
                <p className="text-xs text-brand-strong dark:text-brand-on-dark" role="alert">{diagState.error}</p>
              )}
              {diagState.data && (
                <div className="pt-2.5 border-t border-neutral-200/80 dark:border-[#243044] space-y-2.5">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-neutral-100 dark:bg-[#0d131d] text-neutral-700 dark:text-slate-300 border border-neutral-200 dark:border-[#243044]">
                      {diagState.data.analysisMode === "knowledge_fallback" ? "Справочный разбор" : diagState.data.analysisMode === "ai_llm" ? "Гипотезы ИИ" : "Режим анализа не указан"}
                    </span>
                    {submittedCodes.map((code) => (
                      <span key={code} className="text-[10px] font-mono font-bold px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-500/20 text-amber-800 dark:text-amber-300 border border-amber-300/70 dark:border-amber-500/30">
                        {code} (указан вами)
                      </span>
                    ))}
                  </div>
                  {(diagState.data.urgency === "high" || diagState.data.safetyAssessment) && (
                    <div className={diagState.data.urgency === "high" ? "text-xs text-brand-strong dark:text-brand-on-dark" : "text-xs text-amber-900 dark:text-amber-200"} role={diagState.data.urgency === "high" ? "alert" : undefined}>
                      <strong>{diagState.data.urgency === "high" ? "Срочная проверка. " : "Безопасность движения. "}</strong>
                      {diagState.data.safetyAssessment || "Безопасность движения по этому ответу не подтверждена."}
                    </div>
                  )}
                  <h3 ref={resultHeadingRef} tabIndex={-1} className="text-xs font-bold text-neutral-900 dark:text-white">Предварительный разбор: {diagState.data.primaryDiagnosis || "недостаточно данных"}</h3>
                  <p className="text-xs text-neutral-600 dark:text-neutral-300 leading-relaxed">{diagState.data.summary}</p>
                  {(diagState.data.diagnosticSteps?.length ?? 0) > 0 && (
                    <div>
                    <h4 className="mb-1 text-xs font-bold">Что делать сейчас</h4>
                    <ul className="list-disc pl-4 space-y-1 text-[11px] text-neutral-700 dark:text-neutral-300">
                      {(diagState.data.diagnosticSteps ?? []).slice(0, 4).map((step, idx) => (
                        <li key={idx}>{step}</li>
                      ))}
                    </ul>
                    </div>
                  )}
                  <div className="rounded-xl bg-[#F8FAFC] dark:bg-[#0d131d] border border-neutral-200 dark:border-[#243044] p-2 text-[10px] text-neutral-600 dark:text-neutral-400 space-y-0.5">
                    <div className="font-semibold text-neutral-800 dark:text-neutral-300">
                      <h4>Источники</h4>
                      {hasExactDiagnosticEvidence(diagState.data) ? "Есть выдержка для указанной конфигурации" : "Точная выдержка для этой конфигурации не подтверждена"}
                    </div>
                    {(diagState.data.knowledgeSources ?? []).map((src, idx) => (
                      <div key={idx}>
                        • {src.documentName || src.title}{src.locator ? " (" + src.locator + ")" : ""}
                        {src.sourceUrl?.startsWith("https://") && <a className="ml-1 underline" href={src.sourceUrl} target="_blank" rel="noreferrer">Источник</a>}
                      </div>
                    ))}
                  </div>
                  {diagState.data.nhtsaSafetyContext && (
                      <div className="rounded-xl bg-[#F8FAFC] dark:bg-[#0d131d] border border-neutral-200 dark:border-[#243044] p-2 text-[10px] text-neutral-600 dark:text-neutral-400 space-y-0.5">
                        <div className="font-semibold text-neutral-800 dark:text-neutral-300">
                          NHTSA: данные по марке, модели и году, не подтверждение применимости по VIN
                        </div>
                        <div>Кампании: {nhtsaCountLabel(diagState.data.nhtsaSafetyContext.recallsStatus, diagState.data.nhtsaSafetyContext.recallsCount)}</div>
                        <div>Жалобы: {nhtsaCountLabel(diagState.data.nhtsaSafetyContext.complaintsStatus, diagState.data.nhtsaSafetyContext.complaintsCount)}</div>
                        {diagState.data.nhtsaSafetyContext.recallsStatus === "available" && diagState.data.nhtsaSafetyContext.recallsCount > 0 && (
                          <div className="space-y-0.5">
                            {diagState.data.nhtsaSafetyContext.recalls.slice(0, 2).map((recall, idx) => (
                              <div key={`${recall.campaignNumber}-${idx}`}>
                                •{" "}
                                {recall.parkIt && (
                                  <span className="font-bold text-red-600 dark:text-red-400 mr-1">
                                    [STOP / Park It]
                                  </span>
                                )}
                                {recall.campaignNumber} — {recall.component}
                              </div>
                            ))}
                          </div>
                        )}
                        {diagState.data.nhtsaSafetyContext.complaintsStatus === "available" && diagState.data.nhtsaSafetyContext.complaintsCount > 0 && (
                          <div className="space-y-0.5">
                            {diagState.data.nhtsaSafetyContext.topComplaintComponents.slice(0, 3).map((c, idx) => (
                              <div key={`${c.component}-${idx}`}>
                                • {c.component} ({c.count})
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                  <div className="flex gap-1.5 pt-1">
                    <input
                      id="mobile-followup-input"
                      type="text"
                      value={followUpInput}
                      onChange={(e) => setFollowUpInput(e.target.value)}
                      placeholder="Уточнить (например: свечи менял)…"
                      className="flex-1 rounded-xl bg-[#F8FAFC] dark:bg-[#0d131d] border border-neutral-200 dark:border-[#243044] px-2.5 py-1.5 text-[11px] text-neutral-900 dark:text-white placeholder:text-neutral-400 outline-none focus:border-brand-strong"
                    />
                    <button
                      id="mobile-ai-followup-submit"
                      type="button"
                      disabled={diagState.loading || taskSave === "saving" || !followUpInput.trim()}
                      onClick={() => {
                        const note = `Предыдущий вывод: ${diagState.data?.primaryDiagnosis || "не указан"}. Уточнение водителя: ${followUpInput.trim()}`;
                        setFollowUpInput("");
                        void executeDiagnosis(note);
                      }}
                      className="px-3 py-1.5 rounded-xl bg-neutral-100 hover:bg-neutral-200 dark:bg-[#243044] dark:hover:bg-slate-700 border border-neutral-200 dark:border-[#243044] text-[11px] font-bold text-neutral-800 dark:text-white cursor-pointer disabled:opacity-50"
                    >
                      Уточнить
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={() => void saveDiagnosticTask()}
                    disabled={taskSave === "saving" || taskSave === "saved"}
                    className="w-full py-2 rounded-xl bg-neutral-100 hover:bg-neutral-200 dark:bg-[#243044] dark:hover:bg-slate-700 border border-neutral-200 dark:border-[#243044] text-neutral-900 dark:text-white text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>{taskSave === "saving" ? "Сохраняется…" : taskSave === "saved" ? "Добавлено в список ремонта" : "Добавить в список ремонта"}</span>
                  </button>
                  {taskSave === "failed" && <p role="alert" className="text-xs text-brand-strong dark:text-brand-on-dark">Задача не сохранена. Повторите попытку.</p>}
                </div>
              )}
            </form>

            <KnowledgeRecommendationsPanel vehicle={vehicle} serviceRecords={serviceRecords} onUpdateDrivingConditions={onUpdateDrivingConditions} allowServerManuals={allowServerManuals} />
          </div>
        )}
        {activeTab === "patterns" && (
          <div className="space-y-3">
            {intelligence.overdueMaintenance.map((item) => (
              <div key={item.title} className="p-4 rounded-2xl bg-white dark:bg-[#17202e] border border-brand-border/80 dark:border-[#243044] shadow-sm space-y-2">
                <div className="flex items-center gap-2 text-brand-strong dark:text-brand-on-dark text-xs font-bold">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>Просрочено по регламенту: {item.title}</span>
                </div>
                <p className="text-xs text-neutral-600 dark:text-neutral-300 leading-relaxed">
                  Превышение интервала на {item.kmOverdue.toLocaleString("ru-RU")} км при текущем пробеге{" "}
                  {vehicle.currentMileage.toLocaleString("ru-RU")} км.
                </p>
              </div>
            ))}

            {intelligence.soonMaintenance.map((item) => (
              <div key={item.title} className="p-4 rounded-2xl bg-white dark:bg-[#17202e] border border-amber-200 dark:border-[#243044] shadow-sm space-y-2">
                <div className="flex items-center gap-2 text-amber-700 dark:text-amber-400 text-xs font-bold">
                  <Activity className="w-4 h-4 shrink-0" />
                  <span>Приближается ресурс: {item.title}</span>
                </div>
                <p className="text-xs text-neutral-600 dark:text-neutral-300 leading-relaxed">
                  Осталось {item.kmRemaining.toLocaleString("ru-RU")} км до планового интервала.
                </p>
              </div>
            ))}

            <div className="p-4 rounded-2xl bg-white dark:bg-[#17202e] border border-neutral-200/90 dark:border-[#243044] shadow-sm space-y-2">
              <div className="flex items-center gap-2 text-neutral-900 dark:text-white text-xs font-bold">
                <Activity className="w-4 h-4 shrink-0 text-brand-strong dark:text-brand-on-dark" />
                <span>Аналитика парка</span>
              </div>
              <ul className="text-xs text-neutral-600 dark:text-neutral-300 leading-relaxed list-disc pl-4">
                <li>Средний пробег: {intelligence.avgKmPerMonth !== null ? `${intelligence.avgKmPerMonth.toLocaleString("ru-RU")} км/мес` : "нет данных"}</li>
                <li>Средний расход: {intelligence.avgFuelConsumption !== null ? `${intelligence.avgFuelConsumption} л/100 км` : "нет данных"}</li>
                <li>Средняя стоимость ТО: {intelligence.avgServiceCost !== null ? formatGarageCurrency(intelligence.avgServiceCost) : "нет данных"}</li>
                <li>Открытых задач: {intelligence.openTasks}, срочных: {intelligence.urgentTasks}</li>
              </ul>
            </div>
          </div>
        )}

        {activeTab === "causes" && (
          <div className="space-y-3">
            {intelligence.topCategories.map((item) => (
              <div key={item.category} className="p-3.5 rounded-2xl bg-white dark:bg-[#17202e] border border-neutral-200/90 dark:border-[#243044] shadow-sm space-y-1.5">
                <div className="flex justify-between items-start">
                  <h4 className="text-xs font-bold text-neutral-900 dark:text-white">{item.category}</h4>
                  <span className="text-[10px] text-neutral-700 dark:text-slate-300 font-semibold px-2 py-0.5 rounded-full bg-neutral-100 dark:bg-[#0d131d] border border-neutral-200 dark:border-[#243044] shrink-0">
                    {item.count} записей
                  </span>
                </div>
                <div className="text-[11px] text-neutral-600 dark:text-neutral-300 font-mono">
                  Суммарные затраты: {formatGarageCurrency(item.totalCost)}
                </div>
              </div>
            ))}
          </div>
        )}

        {activeTab === "evidence" && (
          <div className="space-y-2.5">
            <div className="text-xs font-bold text-neutral-500 dark:text-neutral-400 uppercase tracking-wider mb-1">
              Фактические записи из истории авто
            </div>
            {carServices.map((rec) => (
              <div key={rec.id} className="p-3 rounded-xl bg-white dark:bg-[#17202e] border border-neutral-200/90 dark:border-[#243044] shadow-xs flex justify-between items-center text-xs">
                <div>
                  <div className="font-bold text-neutral-900 dark:text-white">{rec.title}</div>
                  <div className="text-[10px] text-neutral-500 dark:text-neutral-400">{rec.date} • {formatDistance(rec.mileage)}</div>
                </div>
                <div className="font-mono text-neutral-800 dark:text-neutral-300 font-bold">
                  {formatGarageCurrency(rec.totalCost)}
                </div>
              </div>
            ))}
          </div>
        )}

      </div>
    </div>
  );
};
