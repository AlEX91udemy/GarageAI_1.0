import React, { useEffect, useRef, useState } from "react";
import { BookOpen, ExternalLink, FileText, Loader2, RefreshCw, Search, ShieldAlert, Sparkles, Trash2, Upload, Wrench } from "lucide-react";
import {
  deleteIngestedManual,
  fetchIngestedManuals,
  fetchManualChunks,
  fetchVehicleRecommendations,
  importArchiveManual,
  ingestPdfManual,
  refreshPublicKnowledgeSources,
  requestManualRecommendationsAi,
  type IngestedManualSummary,
  type ManualChunkPreview,
  type ManualRecommendationsResponse,
  type VehicleRecommendationResponse,
} from "../api";
import type { ServiceRecord, Vehicle } from "../types";
import { buildRecentServiceHistory } from "../utils/serviceEstimateAudit";

interface KnowledgeRecommendationsPanelProps {
  vehicle: Vehicle;
  serviceRecords?: ServiceRecord[];
  onUpdateDrivingConditions?: (conditions: "normal" | "severe") => void;
  allowServerManuals?: boolean;
}

const riskLabel: Record<VehicleRecommendationResponse["recommendations"][number]["risk"], string> = {
  safety: "Безопасность",
  urgent: "Срочно",
  routine: "Планово",
  informational: "Справка",
};

const riskClass: Record<VehicleRecommendationResponse["recommendations"][number]["risk"], string> = {
  safety: "border-brand-border bg-brand-soft/70 text-brand-deep dark:border-brand/30 dark:bg-brand/10 dark:text-brand-soft-strong",
  urgent: "border-amber-200 bg-amber-50/70 text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-100",
  routine: "border-emerald-200 bg-emerald-50/70 text-emerald-900 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-100",
  informational: "border-neutral-200 bg-neutral-50/70 text-neutral-800 dark:border-[#243044] dark:bg-[#17202e] dark:text-slate-200",
};

const confidenceLabel: Record<VehicleRecommendationResponse["recommendations"][number]["confidence"], string> = {
  high: "Подтверждено для комплектации",
  medium: "Общая рекомендация",
  low: "Требует проверки по руководству",
};

export const KnowledgeRecommendationsPanel: React.FC<KnowledgeRecommendationsPanelProps> = ({ vehicle, serviceRecords = [], onUpdateDrivingConditions, allowServerManuals = true }) => {
  const [state, setState] = useState<{ loading: boolean; data: VehicleRecommendationResponse | null; error: string | null }>({ loading: true, data: null, error: null });
  const [refreshState, setRefreshState] = useState<{ loading: boolean; message: string | null }>({ loading: false, message: null });
  const [drivingConditions, setDrivingConditions] = useState<"normal" | "severe">(vehicle.drivingConditions === "severe" ? "severe" : "normal");
  const [manualQuestion, setManualQuestion] = useState("");
  const [aiManualState, setAiManualState] = useState<{ loading: boolean; data: ManualRecommendationsResponse | null; error: string | null }>({ loading: false, data: null, error: null });
  const [uploadedManuals, setUploadedManuals] = useState<IngestedManualSummary[]>([]);
  const [uploadState, setUploadState] = useState<{ loading: boolean; message: string | null; error: string | null }>({ loading: false, message: null, error: null });
  const [importingArchiveId, setImportingArchiveId] = useState<string | null>(null);
  const [inspectedManualId, setInspectedManualId] = useState<string | null>(null);
  const [chunkSearchQuery, setChunkSearchQuery] = useState("");
  const [chunksState, setChunksState] = useState<{ loading: boolean; items: ManualChunkPreview[]; error: string | null }>({ loading: false, items: [], error: null });
  const manualFileInputRef = useRef<HTMLInputElement | null>(null);
  const questionInputRef = useRef<HTMLInputElement | null>(null);
  const hasVehicle = vehicle.id !== "empty-garage";

  useEffect(() => {
    setDrivingConditions(vehicle.drivingConditions === "severe" ? "severe" : "normal");
  }, [vehicle.id, vehicle.drivingConditions]);

  const handleSelectDrivingConditions = (mode: "normal" | "severe") => {
    setDrivingConditions(mode);
    if (hasVehicle && mode !== drivingConditions) {
      onUpdateDrivingConditions?.(mode);
    }
  };

  const handleUploadManualPdf = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file || !hasVehicle) return;
    setUploadState({ loading: true, message: null, error: null });
    try {
      const { extractTextPagesFromPdf } = await import("../utils/pdfManualExtractor");
      const extracted = await extractTextPagesFromPdf(file, (msg) =>
        setUploadState({ loading: true, message: msg, error: null }),
      );
      const title = file.name.replace(/\.pdf$/i, "");
      const manual = await ingestPdfManual({
        vehicle,
        title,
        fileName: file.name,
        pages: extracted.pages,
      });
      setUploadedManuals((prev) => [manual, ...prev.filter((item) => item.id !== manual.id)]);
      setUploadState({
        loading: false,
        message: `Проиндексировано ${manual.pageCount} стр. (${manual.chunkCount} фрагментов)${extracted.usedOcr ? " через OCR" : ""}${extracted.truncated ? " — лимит страниц" : ""}`,
        error: null,
      });
    } catch (error) {
      setUploadState({
        loading: false,
        message: null,
        error: error instanceof Error ? error.message : "Не удалось загрузить PDF-инструкцию",
      });
    }
  };

  const handleDeleteManual = async (manualId: string) => {
    try {
      await deleteIngestedManual(manualId);
      setUploadedManuals((prev) => prev.filter((item) => item.id !== manualId));
      if (inspectedManualId === manualId) {
        setInspectedManualId(null);
        setChunksState({ loading: false, items: [], error: null });
      }
    } catch {
      setUploadState((prev) => ({ ...prev, error: "Не удалось удалить инструкцию" }));
    }
  };

  const handleLoadManualChunks = async (manualId: string, query?: string) => {
    setInspectedManualId(manualId);
    setChunksState({ loading: true, items: [], error: null });
    try {
      const items = await fetchManualChunks(manualId, query, 6);
      setChunksState({ loading: false, items, error: null });
    } catch (error) {
      setChunksState({
        loading: false,
        items: [],
        error: error instanceof Error ? error.message : "Не удалось загрузить страницы",
      });
    }
  };

  const handleImportArchive = async (identifier: string, title: string) => {
    if (!hasVehicle || importingArchiveId) return;
    setImportingArchiveId(identifier);
    setUploadState({ loading: false, message: null, error: null });
    try {
      const manual = await importArchiveManual({ identifier, title, vehicle });
      setUploadedManuals((prev) => [manual, ...prev.filter((item) => item.id !== manual.id)]);
      setUploadState({
        loading: false,
        message: `Подключён мануал из архива: ${manual.pageCount} стр. (${manual.chunkCount} фрагментов)`,
        error: null,
      });
    } catch (error) {
      setUploadState({
        loading: false,
        message: null,
        error: error instanceof Error ? error.message : "Не удалось подключить мануал из архива",
      });
    } finally {
      setImportingArchiveId(null);
    }
  };

  const handleRequestManualAi = async (event?: React.FormEvent) => {
    event?.preventDefault();
    if (!hasVehicle || aiManualState.loading) return;
    setAiManualState({ loading: true, data: null, error: null });
    try {
      const recentHistory = buildRecentServiceHistory(serviceRecords, vehicle.id);
      const data = await requestManualRecommendationsAi({
        vehicle,
        drivingConditions,
        question: manualQuestion.trim(),
        serviceHistory: recentHistory,
      });
      setAiManualState({ loading: false, data, error: null });
    } catch (error) {
      setAiManualState({
        loading: false,
        data: null,
        error: error instanceof Error ? error.message : "Не удалось получить AI-рекомендации",
      });
    }
  };

  useEffect(() => {
    let cancelled = false;
    if (!hasVehicle) {
      setState({ loading: false, data: null, error: null });
      return () => { cancelled = true; };
    }
    setState({ loading: true, data: null, error: null });
    fetchVehicleRecommendations(vehicle)
      .then((data) => { if (!cancelled) setState({ loading: false, data, error: null }); })
      .catch((error) => { if (!cancelled) setState({ loading: false, data: null, error: error instanceof Error ? error.message : "Рекомендации временно недоступны" }); });
    if (allowServerManuals) {
      fetchIngestedManuals(vehicle.make, vehicle.model)
        .then((items) => { if (!cancelled) setUploadedManuals(items); })
        .catch(() => { if (!cancelled) setUploadedManuals([]); });
    } else {
      setUploadedManuals([]);
    }
    return () => { cancelled = true; };
  }, [hasVehicle, allowServerManuals, vehicle.id, vehicle.make, vehicle.model, vehicle.generation, vehicle.market, vehicle.year, vehicle.engine, vehicle.transmission, vehicle.fuelType, vehicle.currentMileage]);

  const handleRefreshSources = async () => {
    setRefreshState({ loading: true, message: null });
    try {
      const result = await refreshPublicKnowledgeSources();
      const reachable = result.statuses.filter((item) => item.status === "reachable").length;
      setRefreshState({ loading: false, message: "Проверено источников: " + reachable + " из " + result.statuses.length });
    } catch (error) {
      setRefreshState({ loading: false, message: error instanceof Error ? error.message : "Проверка источников недоступна" });
    }
  };

  return (
    <section className="rounded-3xl border border-neutral-200/80 bg-white p-4 sm:p-5 shadow-sm overflow-hidden dark:border-[#243044] dark:bg-[#17202e]" aria-labelledby="knowledge-recommendations-title">
      <div className="flex flex-wrap items-start justify-between gap-2.5">
        <div className="flex items-start gap-3 min-w-0 flex-1">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-brand-soft text-brand-strong dark:bg-brand/15 dark:text-brand-on-dark">
            <BookOpen className="h-5 w-5" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <h3 id="knowledge-recommendations-title" className="text-base font-bold text-neutral-900 dark:text-white">Советы по вашей машине</h3>
            <p className="mt-0.5 text-xs text-neutral-500 dark:text-neutral-400">Выдержки руководства показываются с точной страницей и применимостью; остальные советы отмечены как общие</p>
          </div>
        </div>
          <button type="button" onClick={handleRefreshSources} disabled={refreshState.loading} className="inline-flex shrink-0 items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wide text-neutral-500 hover:text-brand-strong disabled:cursor-wait disabled:opacity-60" title="Проверить доступность источников">
            <RefreshCw className={refreshState.loading ? "h-3.5 w-3.5 animate-spin" : "h-3.5 w-3.5"} aria-hidden="true" />
            Источники
          </button>
        </div>
        {refreshState.message && <p className="mt-2 text-[11px] text-neutral-500 dark:text-neutral-400" role="status">{refreshState.message}</p>}

        {hasVehicle && (
          <form onSubmit={handleRequestManualAi} className="mt-4 rounded-2xl border border-neutral-200/80 bg-neutral-50/80 p-3 dark:border-[#243044] dark:bg-[#0d131d]/70 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[11px] font-bold text-neutral-700 dark:text-slate-200 flex items-center gap-1.5">
                <Sparkles className="h-3.5 w-3.5 text-brand-strong" aria-hidden="true" />
                AI-разбор по инструкции и пробегу
              </span>
              <div className="inline-flex rounded-xl bg-white p-0.5 border border-neutral-200 dark:bg-[#17202e] dark:border-[#243044]">
                <button
                  type="button"
                  onClick={() => handleSelectDrivingConditions("normal")}
                  className={`px-2 py-1 text-[10px] font-semibold rounded-lg transition ${drivingConditions === "normal" ? "bg-brand-strong text-white" : "text-neutral-500 dark:text-slate-400"}`}
                >
                  Обычные
                </button>
                <button
                  type="button"
                  onClick={() => handleSelectDrivingConditions("severe")}
                  className={`px-2 py-1 text-[10px] font-semibold rounded-lg transition ${drivingConditions === "severe" ? "bg-brand-strong text-white" : "text-neutral-500 dark:text-slate-400"}`}
                >
                  Тяжёлые (пробки/зима)
                </button>
              </div>
            </div>
            <div className="flex flex-col sm:flex-row gap-2">
              <input
                ref={questionInputRef}
                type="text"
                value={manualQuestion}
                onChange={(e) => setManualQuestion(e.target.value)}
                placeholder="Вопрос по мануалу (необязательно): допуск масла, свечи, КПП…"
                className="flex-1 rounded-xl border border-neutral-200 bg-white px-3 py-2 text-xs text-neutral-900 outline-none focus:border-brand-strong dark:border-[#243044] dark:bg-[#17202e] dark:text-slate-100"
              />
              <button
                type="submit"
                disabled={aiManualState.loading}
                className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-brand-strong px-3.5 py-2 text-xs font-bold text-white transition hover:bg-brand-hover disabled:opacity-60 cursor-pointer shrink-0"
              >
                {aiManualState.loading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
                Подобрать
              </button>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
              <input
                ref={manualFileInputRef}
                type="file"
                accept="application/pdf"
                onChange={handleUploadManualPdf}
                className="hidden"
              />
              <button
                type="button"
                disabled={uploadState.loading || !allowServerManuals}
                onClick={() => manualFileInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-neutral-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-neutral-700 hover:border-brand-strong hover:text-brand-strong disabled:opacity-60 cursor-pointer dark:border-[#243044] dark:bg-[#17202e] dark:text-slate-200"
              >
                {uploadState.loading ? <Loader2 className="h-3 w-3 animate-spin" /> : <Upload className="h-3 w-3" />}
                <span>{uploadState.loading ? "Индексация PDF…" : "Загрузить свой PDF-мануал"}</span>
              </button>
              {!allowServerManuals ? (
                <span className="text-[10px] text-neutral-500 dark:text-slate-400">
                  Войдите в аккаунт для сохранения своих PDF
                </span>
              ) : uploadedManuals.length > 0 && (
                <span className="text-[10px] font-semibold text-emerald-600 dark:text-emerald-400">
                  В базе для авто: {uploadedManuals.length} PDF
                </span>
              )}
            </div>
            {uploadState.message && (
              <p className="text-[11px] text-emerald-700 dark:text-emerald-300" role="status">{uploadState.message}</p>
            )}
            {uploadState.error && (
              <p className="text-[11px] text-brand-strong dark:text-brand-on-dark" role="alert">{uploadState.error}</p>
            )}
            {uploadedManuals.length > 0 && (
              <div className="space-y-2">
                <div className="flex flex-wrap gap-1.5 min-w-0">
                  {uploadedManuals.slice(0, 3).map((m) => {
                    const isOpen = inspectedManualId === m.id;
                    return (
                      <span key={m.id} className="inline-flex max-w-full min-w-0 items-center gap-1.5 rounded-lg border border-neutral-200 bg-white px-2 py-1 text-[10px] text-neutral-700 dark:border-[#243044] dark:bg-[#17202e] dark:text-slate-300">
                        <FileText className="h-3 w-3 text-brand-strong shrink-0" />
                        <button
                          type="button"
                          onClick={() => {
                            if (isOpen) {
                              setInspectedManualId(null);
                            } else {
                              setChunkSearchQuery("");
                              void handleLoadManualChunks(m.id, "");
                            }
                          }}
                          className="min-w-0 max-w-[140px] sm:max-w-[180px] truncate font-medium hover:text-brand-strong cursor-pointer text-left"
                          title="Показать проиндексированные фрагменты"
                        >
                          {m.title}
                        </button>
                        <span className="text-neutral-400 shrink-0">({m.pageCount} стр.)</span>
                        <button
                          type="button"
                          onClick={() => void handleDeleteManual(m.id)}
                          aria-label={`Удалить ${m.title}`}
                          className="text-neutral-400 hover:text-brand cursor-pointer"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      </span>
                    );
                  })}
                </div>
                {inspectedManualId && (
                  <div className="rounded-xl border border-neutral-200 bg-white p-2.5 space-y-2 dark:border-[#243044] dark:bg-[#17202e]">
                    <div className="flex items-center gap-1.5">
                      <Search className="h-3.5 w-3.5 text-neutral-400 shrink-0" />
                      <input
                        type="text"
                        value={chunkSearchQuery}
                        onChange={(e) => setChunkSearchQuery(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            e.preventDefault();
                            void handleLoadManualChunks(inspectedManualId, chunkSearchQuery);
                          }
                        }}
                        placeholder="Поиск по мануалу (например: масло, свечи, fuse)…"
                        className="flex-1 bg-transparent text-[11px] text-neutral-800 dark:text-slate-100 outline-none placeholder:text-neutral-400"
                      />
                      <button
                        type="button"
                        onClick={() => void handleLoadManualChunks(inspectedManualId, chunkSearchQuery)}
                        className="px-2 py-0.5 rounded bg-neutral-100 hover:bg-neutral-200 text-[10px] font-semibold text-neutral-700 dark:bg-[#0d131d] dark:text-slate-200 cursor-pointer"
                      >
                        Найти
                      </button>
                    </div>
                    {chunksState.loading && (
                      <div className="text-[11px] text-neutral-500 flex items-center gap-1.5">
                        <Loader2 className="h-3 w-3 animate-spin" />
                        <span>Загружаем фрагменты…</span>
                      </div>
                    )}
                    {chunksState.error && (
                      <p className="text-[11px] text-brand-strong dark:text-brand-on-dark">{chunksState.error}</p>
                    )}
                    {!chunksState.loading && !chunksState.error && chunksState.items.length === 0 && (
                      <p className="text-[11px] text-neutral-500">Совпадающих фрагментов не найдено.</p>
                    )}
                    {chunksState.items.length > 0 && (
                      <div className="space-y-1.5 max-h-48 overflow-y-auto pr-1">
                        {chunksState.items.map((chunk) => (
                          <div key={chunk.id} className="rounded-lg border border-neutral-100 bg-neutral-50/80 p-2 text-[11px] dark:border-[#243044] dark:bg-[#0d131d]">
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-semibold text-neutral-800 dark:text-slate-200">
                                Стр. {chunk.pageNumber}{chunk.sectionTitle ? ` · ${chunk.sectionTitle}` : ""}
                              </span>
                              <button
                                type="button"
                                onClick={() => {
                                  setManualQuestion(`Разбери пункт со стр. ${chunk.pageNumber}: ${chunk.content.slice(0, 120)}`);
                                  questionInputRef.current?.focus();
                                }}
                                className="text-[10px] font-semibold text-brand-strong hover:underline cursor-pointer shrink-0"
                              >
                                Спросить по фрагменту
                              </button>
                            </div>
                            <p className="mt-0.5 text-neutral-600 dark:text-slate-400 line-clamp-3">{chunk.content}</p>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
            {aiManualState.error && (
              <p className="text-xs text-brand-strong dark:text-brand-on-dark" role="alert">{aiManualState.error}</p>
            )}
            {aiManualState.data && (
              <div className="space-y-2 pt-1 border-t border-neutral-200/70 dark:border-[#243044]">
                <p className="text-xs font-medium text-neutral-800 dark:text-slate-100">{aiManualState.data.summary}</p>
                {aiManualState.data.manualAnswer && (
                  <div className="rounded-xl bg-white p-2.5 text-xs text-neutral-700 border border-neutral-200 dark:bg-[#17202e] dark:text-slate-200 dark:border-[#243044]">
                    {aiManualState.data.manualAnswer}
                  </div>
                )}
                {(aiManualState.data.oilAndFluids.engineOil || aiManualState.data.oilAndFluids.transmissionFluid) && (
                  <div className="flex flex-wrap gap-2 text-[11px] text-neutral-600 dark:text-slate-300">
                    {aiManualState.data.oilAndFluids.engineOil && (
                      <span className="rounded-lg bg-white px-2 py-1 border border-neutral-200 dark:bg-[#17202e] dark:border-[#243044]">
                        Масло ДВС: <strong>{aiManualState.data.oilAndFluids.engineOil}</strong>
                        {aiManualState.data.oilAndFluids.oilVolumeLiters ? ` (${aiManualState.data.oilAndFluids.oilVolumeLiters} л)` : ""}
                      </span>
                    )}
                    {aiManualState.data.oilAndFluids.transmissionFluid && (
                      <span className="rounded-lg bg-white px-2 py-1 border border-neutral-200 dark:bg-[#17202e] dark:border-[#243044]">
                        КПП: <strong>{aiManualState.data.oilAndFluids.transmissionFluid}</strong>
                      </span>
                    )}
                  </div>
                )}
                {aiManualState.data.recommendations.slice(0, 4).map((rec, idx) => (
                  <div key={idx} className="rounded-xl bg-white p-2.5 border border-neutral-200/80 dark:bg-[#17202e] dark:border-[#243044]">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-neutral-900 dark:text-white">{rec.title}</span>
                      <span className="text-[10px] font-semibold text-neutral-500 dark:text-slate-400">
                        {rec.sourceBasis === "manual_excerpt" ? "По инструкции" : rec.sourceBasis === "service_history" ? "По истории ТО" : "Оценка OEM"}
                      </span>
                    </div>
                    <p className="mt-1 text-xs text-neutral-600 dark:text-slate-300">{rec.action}</p>
                  </div>
                ))}
                {aiManualState.data.manuals.length > 0 && (
                  <div className="space-y-1.5 text-[11px] text-neutral-500 dark:text-slate-400">
                    <div>Открытые и официальные мануалы:</div>
                    <div className="flex flex-wrap gap-1.5 min-w-0">
                      {aiManualState.data.manuals.map((m) => (
                        <span key={m.identifier} className="inline-flex max-w-full min-w-0 flex-wrap items-center gap-1.5 rounded-lg border border-neutral-200 bg-white px-2 py-1 dark:border-[#243044] dark:bg-[#17202e]">
                          <a href={m.url} target="_blank" rel="noreferrer" className="inline-flex max-w-full min-w-0 items-center gap-1 font-semibold text-brand-strong underline underline-offset-2 break-words [overflow-wrap:anywhere]">
                            <span className="min-w-0 break-words">{m.title}</span>
                            <ExternalLink className="h-3 w-3 shrink-0" />
                          </a>
                          {m.importable !== false && (
                            <button
                              type="button"
                              disabled={importingArchiveId !== null}
                              onClick={() => void handleImportArchive(m.identifier, m.title)}
                              className="rounded-md bg-brand-soft px-1.5 py-0.5 text-[10px] font-bold text-brand-strong hover:bg-brand-soft-strong disabled:opacity-50 cursor-pointer"
                            >
                              {importingArchiveId === m.identifier ? "Импорт…" : "Подключить к AI"}
                            </button>
                          )}
                        </span>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}
          </form>
        )}

      {!hasVehicle && (
        <div className="mt-4 rounded-2xl border border-neutral-200 bg-neutral-50 p-3 text-xs text-neutral-600 dark:border-neutral-700 dark:bg-neutral-800/60 dark:text-neutral-300">
          Добавьте автомобиль, чтобы получить рекомендации по обслуживанию.
        </div>
      )}
      {hasVehicle && state.loading && (
        <div className="mt-4 flex items-center gap-2 text-xs text-neutral-500" role="status">
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> Загружаем рекомендации…
        </div>
      )}
      {hasVehicle && state.error && !state.loading && (
        <div className="mt-4 rounded-2xl border border-neutral-200 bg-neutral-50 p-3 text-xs text-neutral-600 dark:border-neutral-700 dark:bg-neutral-800/60 dark:text-neutral-300" role="status">
          {state.error}. Остальные функции гаража доступны.
        </div>
      )}
      {hasVehicle && !state.loading && !state.error && state.data?.recommendations.length === 0 && (
        <div className="mt-4 rounded-2xl border border-neutral-200 bg-neutral-50 p-3 text-xs text-neutral-600 dark:border-neutral-700 dark:bg-neutral-800/60 dark:text-neutral-300">
          Для этого профиля пока нет подходящих правил. Уточните двигатель, год и пробег, чтобы сузить рекомендации.
        </div>
      )}
      {hasVehicle && !state.loading && !state.error && state.data && state.data.recommendations.length > 0 && (
        <div className="mt-4 space-y-2.5">
          {state.data.recommendations.slice(0, 3).map((item) => (
            <article key={item.id} className={riskClass[item.risk] + " rounded-2xl border p-3 min-w-0 overflow-hidden"}>
              <div className="flex items-start justify-between gap-2 min-w-0">
                <div className="flex min-w-0 flex-1 items-start gap-2">
                  {item.risk === "safety" ? <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" /> : <Wrench className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />}
                  <h4 className="text-xs font-bold leading-snug min-w-0 break-words">{item.title}</h4>
                </div>
                <span className="shrink-0 text-[10px] font-bold uppercase tracking-wide">{riskLabel[item.risk]}</span>
              </div>
              <p className="mt-2 text-xs leading-relaxed opacity-90 break-words">{item.text}</p>
              <div className="mt-2 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[10px] opacity-75 min-w-0">
                <span className="min-w-0 break-words">{item.evidenceType === "vehicle_document_excerpt" ? "По выдержке руководства" : item.evidenceType === "model_series_guidance" ? "По модельной серии" : item.evidenceType === "make_guidance" ? "По марке" : "Общая рекомендация"}</span>
                <span className="min-w-0 break-words">{confidenceLabel[item.confidence]}</span>
                <span className="min-w-0 break-words">{item.applicability}</span>
                {item.citation && <span className="min-w-0 max-w-full break-words [overflow-wrap:anywhere]">{item.citation.documentName} · {item.citation.locator} · SHA-256 <span className="font-mono">{item.citation.documentHash.slice(0, 12)}</span>…</span>}
                {item.sources.slice(0, 2).map((source) => (
                  <a key={source.id} href={source.url} target="_blank" rel="noreferrer" className="inline-flex max-w-full min-w-0 items-center gap-1 font-semibold underline underline-offset-2 hover:no-underline break-words [overflow-wrap:anywhere]">
                    <span className="min-w-0 break-words">{source.publisher}</span><ExternalLink className="h-3 w-3 shrink-0" aria-hidden="true" />
                  </a>
                ))}
              </div>
            </article>
          ))}
        </div>
      )}
    </section>
  );
};
