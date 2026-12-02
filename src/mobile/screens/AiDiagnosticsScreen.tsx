import React, { useState } from "react";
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
  onAddTask: (task: any) => void;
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

  const detectedCodesPreview = parseObdCodesFromInput(obdInput, symptomsInput);
  const instantObdPreview = lookupObdCodes(detectedCodesPreview);
  const toggleConditionTag = (tag: string) => {
    setConditionTags((prev) => (prev.includes(tag) ? prev.filter((item) => item !== tag) : [...prev, tag]));
  };

  const executeDiagnosis = async (userNotes?: string) => {
    const obdCodes = parseObdCodesFromInput(obdInput, symptomsInput);
    const problemDescription = symptomsInput.trim() || (obdCodes.length > 0 ? `Коды ошибок OBD-II: ${obdCodes.join(", ")}` : "");
    if (!problemDescription || diagState.loading || vehicle.id === "empty-garage") return;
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
      setDiagState({ loading: false, data, error: null });
    } catch (err) {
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

  const carServices = serviceRecords.filter((r) => r.vehicleId === vehicle.id);
  const intelligence = computeGarageIntelligence({
    vehicle,
    serviceRecords,
    fuelRecords,
    oemSchedules,
    toFixTasks,
  });

  return (
    <div className="flex flex-col w-full pb-10 text-white select-none">
      {/* Header */}
      <div className="sticky top-0 z-30 bg-neutral-950/90 backdrop-blur-md px-4 py-3 flex items-center justify-between border-b border-neutral-800/80">
        <button
          onClick={onBack}
          className="flex items-center gap-1.5 text-xs font-semibold text-neutral-300 hover:text-white cursor-pointer active:scale-95"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>Назад</span>
        </button>

        <div className="flex items-center gap-1.5 text-xs font-bold text-amber-400">
          <Sparkles className="w-3.5 h-3.5" />
          <span>Garage AI Core</span>
        </div>

        <span className="text-[10px] font-mono text-neutral-400 bg-neutral-900 px-2 py-0.5 rounded-full border border-neutral-800">
          Правила + данные
        </span>
      </div>

      <div className="p-4 space-y-4">
        {/* 1. SUMMARY HERO CARD */}
        <div className="p-4 rounded-3xl bg-gradient-to-br from-amber-500/15 via-neutral-900 to-neutral-900 border border-amber-500/30 shadow-xl">
          <div className="flex items-center justify-between mb-2">
            <div className="flex items-center gap-2">
              <span className="w-2.5 h-2.5 rounded-full bg-amber-400 animate-ping" />
              <span className="text-xs font-bold text-amber-300 uppercase tracking-wider">
                Анализ состояния бортового журнала
              </span>
            </div>
            <span className="text-[10px] font-mono font-bold px-2 py-0.5 rounded-md bg-amber-500/20 text-amber-300 border border-amber-500/30">
              Риск: {intelligence.riskLevel === "high" ? "ВЫСОКИЙ" : intelligence.riskLevel === "medium" ? "СРЕДНИЙ" : "НИЗКИЙ"}
            </span>
          </div>

          <h2 className="text-base font-bold text-white mb-2 leading-snug">
            Диагностический вердикт для {vehicle.make} {vehicle.model} ({vehicle.year})
          </h2>

          <p className="text-xs text-neutral-300 leading-relaxed">
            {intelligence.explanation}
          </p>
        </div>

        {/* 2. TAB TOGGLE */}
        <div className="flex p-1 bg-neutral-900 rounded-2xl border border-neutral-800 text-[11px] font-bold">
          <button
            type="button"
            onClick={() => setActiveTab("ai_manual")}
            className={`flex-1 py-2 px-1.5 rounded-xl transition cursor-pointer ${
              activeTab === "ai_manual"
                ? "bg-brand-strong text-white shadow-sm"
                : "text-neutral-400 hover:text-white"
            }`}
          >
            AI и Мануал
          </button>
          <button
            type="button"
            onClick={() => setActiveTab("patterns")}
            className={`flex-1 py-2 px-1.5 rounded-xl transition cursor-pointer ${
              activeTab === "patterns"
                ? "bg-neutral-800 text-white shadow-sm"
                : "text-neutral-400 hover:text-white"
            }`}
          >
            Паттерны
          </button>
          <button
            type="button"
            onClick={() => setActiveTab("causes")}
            className={`flex-1 py-2 px-1.5 rounded-xl transition cursor-pointer ${
              activeTab === "causes"
                ? "bg-neutral-800 text-white shadow-sm"
                : "text-neutral-400 hover:text-white"
            }`}
          >
            Причины
          </button>
          <button
            type="button"
            onClick={() => setActiveTab("evidence")}
            className={`flex-1 py-2 px-1.5 rounded-xl transition cursor-pointer ${
              activeTab === "evidence"
                ? "bg-neutral-800 text-white shadow-sm"
                : "text-neutral-400 hover:text-white"
            }`}
          >
            История
          </button>
        </div>

        {/* TAB CONTENT */}
        {activeTab === "ai_manual" && (
          <div className="space-y-4">
            <form onSubmit={handleRunSymptomDiagnosis} className="p-4 rounded-2xl bg-neutral-900 border border-neutral-800 space-y-2.5">
              <div className="flex items-center gap-2 text-xs font-bold text-amber-400">
                <Sparkles className="w-4 h-4 shrink-0" />
                <span>AI-разбор симптомов и кодов OBD-II</span>
              </div>
              <textarea
                rows={2}
                value={symptomsInput}
                onChange={(e) => setSymptomsInput(e.target.value)}
                placeholder="Опишите симптом или код ошибки (например: вибрация на 80 км/ч или P0420)…"
                className="w-full rounded-xl bg-neutral-950 border border-neutral-800 px-3 py-2 text-xs text-white placeholder:text-neutral-500 outline-none focus:border-amber-500/60"
              />
              <input
                id="mobile-obd-input"
                type="text"
                value={obdInput}
                onChange={(e) => setObdInput(e.target.value)}
                placeholder="Код OBD-II (например: P0300, P0420)…"
                className="w-full rounded-xl bg-neutral-950 border border-neutral-800 px-3 py-1.5 text-xs font-mono text-white placeholder:text-neutral-500 outline-none focus:border-amber-500/60"
              />
              {instantObdPreview.length > 0 && (
                <div className="space-y-1">
                  {instantObdPreview.slice(0, 3).map((entry) => (
                    <div key={entry.code} className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-2.5 py-1.5 text-[11px] text-amber-200">
                      <span className="font-mono font-bold text-amber-300">{entry.code}</span> · {entry.system}: {entry.meaning}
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
                      className={`px-2 py-1 rounded-lg text-[10px] font-semibold border transition cursor-pointer ${
                        active
                          ? "bg-amber-500 text-neutral-950 border-amber-400"
                          : "bg-neutral-950 text-neutral-400 border-neutral-800 hover:text-white"
                      }`}
                    >
                      {tag}
                    </button>
                  );
                })}
              </div>
              <button
                type="submit"
                disabled={diagState.loading || (!symptomsInput.trim() && detectedCodesPreview.length === 0) || vehicle.id === "empty-garage"}
                className="w-full py-2.5 rounded-xl bg-brand-strong hover:bg-brand text-white text-xs font-bold flex items-center justify-center gap-1.5 transition cursor-pointer disabled:opacity-50"
              >
                {diagState.loading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
                <span>{diagState.loading ? "Анализируем симптомы…" : "Проверить через AI-механика"}</span>
              </button>
              {diagState.error && (
                <p className="text-xs text-red-400" role="alert">{diagState.error}</p>
              )}
              {diagState.data && (
                <div className="pt-2 border-t border-neutral-800 space-y-2.5">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className={`text-[10px] font-semibold px-2 py-0.5 rounded-full ${
                      diagState.data.analysisMode === "knowledge_fallback"
                        ? "bg-blue-500/20 text-blue-300 border border-blue-500/30"
                        : "bg-emerald-500/20 text-emerald-300 border border-emerald-500/30"
                    }`}>
                      {diagState.data.analysisMode === "knowledge_fallback" ? "Справочник OBD-II + Мануал" : "AI-анализ"}
                    </span>
                    {(diagState.data.detectedObdCodes?.length ?? 0) > 0 && diagState.data.detectedObdCodes!.map((code) => (
                      <span key={code} className="text-[10px] font-mono font-bold px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300 border border-amber-500/30">
                        {code}
                      </span>
                    ))}
                  </div>
                  <div className="text-xs font-bold text-white">{diagState.data.primaryDiagnosis}</div>
                  <p className="text-xs text-neutral-300 leading-relaxed">{diagState.data.summary}</p>
                  {(diagState.data.diagnosticSteps?.length ?? 0) > 0 && (
                    <ul className="list-disc pl-4 space-y-1 text-[11px] text-neutral-300">
                      {(diagState.data.diagnosticSteps ?? []).slice(0, 4).map((step, idx) => (
                        <li key={idx}>{step}</li>
                      ))}
                    </ul>
                  )}
                  {(diagState.data.knowledgeSources?.length ?? 0) > 0 && (
                    <div className="rounded-xl bg-neutral-950/70 border border-neutral-800 p-2 text-[10px] text-neutral-400 space-y-0.5">
                      <div className="font-semibold text-neutral-300">Источники и мануал:</div>
                      {(diagState.data.knowledgeSources ?? []).slice(0, 3).map((src, idx) => (
                        <div key={idx}>
                          • {src.documentName || src.title}{src.locator ? ` (${src.locator})` : ""}
                        </div>
                      ))}
                    </div>
                  )}
                  <div className="flex gap-1.5 pt-1">
                    <input
                      id="mobile-followup-input"
                      type="text"
                      value={followUpInput}
                      onChange={(e) => setFollowUpInput(e.target.value)}
                      placeholder="Уточнить (например: свечи менял)…"
                      className="flex-1 rounded-xl bg-neutral-950 border border-neutral-800 px-2.5 py-1.5 text-[11px] text-white placeholder:text-neutral-500 outline-none focus:border-amber-500/60"
                    />
                    <button
                      id="mobile-ai-followup-submit"
                      type="button"
                      disabled={diagState.loading || !followUpInput.trim()}
                      onClick={() => {
                        const note = `Предыдущий вывод: ${diagState.data?.primaryDiagnosis || "не указан"}. Уточнение водителя: ${followUpInput.trim()}`;
                        setFollowUpInput("");
                        void executeDiagnosis(note);
                      }}
                      className="px-3 py-1.5 rounded-xl bg-neutral-800 hover:bg-neutral-700 text-[11px] font-bold text-white cursor-pointer disabled:opacity-50"
                    >
                      Уточнить
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      onAddTask({
                        vehicleId: vehicle.id,
                        title: diagState.data!.primaryDiagnosis,
                        description: diagState.data!.summary,
                        severity: diagState.data!.urgency === "high" ? "urgent" : "soon",
                        status: "open",
                        createdDate: new Date().toISOString().slice(0, 10),
                      })
                    }
                    className="w-full py-2 rounded-xl bg-neutral-800 hover:bg-neutral-700 text-amber-300 text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Добавить в список ремонта</span>
                  </button>
                </div>
              )}
            </form>

            <KnowledgeRecommendationsPanel vehicle={vehicle} serviceRecords={serviceRecords} onUpdateDrivingConditions={onUpdateDrivingConditions} allowServerManuals={allowServerManuals} />
          </div>
        )}
        {activeTab === "patterns" && (
          <div className="space-y-3">
            {intelligence.overdueMaintenance.map((item) => (
              <div key={item.title} className="p-4 rounded-2xl bg-neutral-900 border border-neutral-800 space-y-2">
                <div className="flex items-center gap-2 text-brand-on-dark text-xs font-bold">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>Просрочено по регламенту: {item.title}</span>
                </div>
                <p className="text-xs text-neutral-300 leading-relaxed">
                  Превышение интервала на {item.kmOverdue.toLocaleString("ru-RU")} км при текущем пробеге{" "}
                  {vehicle.currentMileage.toLocaleString("ru-RU")} км.
                </p>
              </div>
            ))}

            {intelligence.soonMaintenance.map((item) => (
              <div key={item.title} className="p-4 rounded-2xl bg-neutral-900 border border-neutral-800 space-y-2">
                <div className="flex items-center gap-2 text-amber-400 text-xs font-bold">
                  <Activity className="w-4 h-4 shrink-0" />
                  <span>Приближается ресурс: {item.title}</span>
                </div>
                <p className="text-xs text-neutral-300 leading-relaxed">
                  Осталось {item.kmRemaining.toLocaleString("ru-RU")} км до планового интервала.
                </p>
              </div>
            ))}

            <div className="p-4 rounded-2xl bg-neutral-900 border border-neutral-800 space-y-2">
              <div className="flex items-center gap-2 text-blue-400 text-xs font-bold">
                <Activity className="w-4 h-4 shrink-0" />
                <span>Аналитика парка</span>
              </div>
              <ul className="text-xs text-neutral-300 leading-relaxed list-disc pl-4">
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
              <div key={item.category} className="p-3.5 rounded-2xl bg-neutral-900 border border-neutral-800 space-y-1.5">
                <div className="flex justify-between items-start">
                  <h4 className="text-xs font-bold text-white">{item.category}</h4>
                  <span className="text-[10px] font-mono text-amber-400 font-semibold px-2 py-0.5 rounded bg-amber-500/10">
                    {item.count} записей
                  </span>
                </div>
                <div className="text-[11px] text-neutral-300 font-mono">
                  Суммарные затраты: {formatGarageCurrency(item.totalCost)}
                </div>
              </div>
            ))}
          </div>
        )}

        {activeTab === "evidence" && (
          <div className="space-y-2.5">
            <div className="text-xs font-bold text-neutral-400 uppercase tracking-wider mb-1">
              Фактические записи из истории авто
            </div>
            {carServices.map((rec) => (
              <div key={rec.id} className="p-3 rounded-xl bg-neutral-900 border border-neutral-800 flex justify-between items-center text-xs">
                <div>
                  <div className="font-bold text-white">{rec.title}</div>
                  <div className="text-[10px] text-neutral-400">{rec.date} • {formatDistance(rec.mileage)}</div>
                </div>
                <div className="font-mono text-neutral-300 font-bold">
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
