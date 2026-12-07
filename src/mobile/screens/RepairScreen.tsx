import React, { useState } from "react";
import {
  Wrench,
  Calendar,
  AlertTriangle,
  CheckCircle2,
  Clock,
  Plus,
  Sparkles,
  ChevronRight,
  Car,
} from "lucide-react";
import { Vehicle, OemScheduleItem } from "../../types";
import { formatDistance } from "../units";

interface RepairScreenProps {
  vehicle: Vehicle;
  schedules: OemScheduleItem[];
  onMarkDone: (item: OemScheduleItem) => void;
  onAddScheduleItem: () => void;
  onOpenAiDiagnostic?: () => void;
}

export const RepairScreen: React.FC<RepairScreenProps> = ({
  vehicle,
  schedules,
  onMarkDone,
  onAddScheduleItem,
  onOpenAiDiagnostic,
}) => {
  const [statusFilter, setStatusFilter] = useState<"all" | "overdue" | "soon" | "ok">("all");

  const vehicleSchedules = schedules.filter(
    (s) => s.vehicleId === vehicle.id || s.vehicleId === "all"
  );

  const getStatusInfo = (item: OemScheduleItem) => {
    const lastDone = item.lastDoneKm || 0;
    const kmSince = vehicle.currentMileage - lastDone;
    const kmLeft = item.intervalKm - kmSince;
    const percent = Math.min(100, Math.max(0, Math.round((kmSince / item.intervalKm) * 100)));

    let status: "overdue" | "soon" | "ok" = "ok";
    let badgeColor = "bg-emerald-100 text-emerald-800 border-emerald-200";
    let label = "В норме";

    if (kmLeft <= 0) {
      status = "overdue";
      badgeColor = "bg-brand-soft-strong text-brand-hover border-brand-border";
      label = "Просрочено";
    } else if (kmLeft < 1500) {
      status = "soon";
      badgeColor = "bg-amber-100 text-amber-800 border-amber-200";
      label = "Скоро замена";
    }

    return { kmSince, kmLeft, percent, status, badgeColor, label };
  };

  const overdueCount = vehicleSchedules.filter(
    (s) => getStatusInfo(s).status === "overdue"
  ).length;

  const soonCount = vehicleSchedules.filter(
    (s) => getStatusInfo(s).status === "soon"
  ).length;

  const filteredItems = vehicleSchedules.filter((item) => {
    if (statusFilter === "all") return true;
    return getStatusInfo(item).status === statusFilter;
  });

  return (
    <div className="flex flex-col w-full pb-10 bg-[#F4F5F8] dark:bg-[#0d131d] text-neutral-900 dark:text-white select-none">
      {/* Header */}
      <div className="px-4 pt-4 pb-3 border-b border-neutral-200/80 dark:border-[#243044] bg-white/90 dark:bg-[#17202e]/95 backdrop-blur-md sticky top-0 z-20 shadow-xs">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-xl font-black text-neutral-900 dark:text-white tracking-tight flex items-center gap-2">
              <span>Ремонт</span>
              <span className="text-xs font-medium text-neutral-500 dark:text-slate-400 bg-neutral-100 dark:bg-[#1E293B] border border-neutral-200 dark:border-[#243044] px-2 py-0.5 rounded-lg">
                Регламент ТО
              </span>
            </h2>
            <div className="text-xs text-neutral-500 mt-0.5 flex items-center gap-1.5">
              <Car className="w-3.5 h-3.5 text-brand-strong" />
              <span>{vehicle.make} {vehicle.model} • {formatDistance(vehicle.currentMileage)}</span>
            </div>
          </div>

          <button
            onClick={onAddScheduleItem}
            className="px-3 py-1.5 rounded-xl bg-brand-strong hover:bg-brand text-white text-xs font-bold flex items-center gap-1.5 shadow-md shadow-brand-strong/30 transition cursor-pointer active:scale-95"
          >
            <Plus className="w-3.5 h-3.5 stroke-[2.5]" />
            <span>Регламент</span>
          </button>
        </div>

        {/* Status filters */}
        <div className="mt-3 flex gap-1.5 text-xs overflow-x-auto no-scrollbar">
          {[
            { id: "all", label: "Все регламенты", count: vehicleSchedules.length },
            { id: "overdue", label: "Срочно", count: overdueCount },
            { id: "soon", label: "Скоро", count: soonCount },
            { id: "ok", label: "В норме" },
          ].map((f) => (
            <button
              key={f.id}
              onClick={() => setStatusFilter(f.id as any)}
              className={`px-3 py-1.5 rounded-xl border text-[11px] font-semibold transition cursor-pointer whitespace-nowrap flex items-center gap-1.5 ${
                statusFilter === f.id
                  ? "bg-brand-strong text-white border-brand-strong shadow-xs"
                  : "bg-white dark:bg-[#17202e] text-neutral-600 dark:text-slate-300 border-neutral-200 dark:border-[#243044] hover:bg-neutral-50 dark:hover:bg-[#1E293B]"
              }`}
            >
              <span>{f.label}</span>
              {Boolean(f.count) && (
                <span
                  className={`px-1.5 py-0.2 rounded-full text-[9px] font-mono font-bold ${
                    f.id === "overdue"
                      ? "bg-brand-soft-strong dark:bg-brand/20 text-brand-hover dark:text-brand-on-dark"
                      : f.id === "soon"
                      ? "bg-amber-100 dark:bg-amber-500/20 text-amber-800 dark:text-amber-300"
                      : "bg-neutral-100 dark:bg-[#1E293B] text-neutral-700 dark:text-slate-300"
                  }`}
                >
                  {f.count}
                </span>
              )}
            </button>
          ))}
        </div>
      </div>

      <div className="p-4 space-y-3.5">
        {/* Urgent alert if overdue */}
        {overdueCount > 0 && (
          <div className="p-3.5 rounded-2xl bg-brand-soft dark:bg-brand/10 border border-brand-border dark:border-brand/30 flex items-center gap-3">
            <AlertTriangle className="w-5 h-5 text-brand-strong dark:text-brand-on-dark shrink-0" />
            <div className="text-xs">
              <span className="font-bold text-brand-hover dark:text-brand-on-dark">
                Требуется техническое обслуживание!
              </span>
              <p className="text-[11px] text-brand-hover dark:text-brand-on-dark/90 mt-0.5">
                {overdueCount} {overdueCount === 1 ? "процедура" : "процедуры"} превысили рекомендованный заводом интервал.
              </p>
            </div>
          </div>
        )}

        {/* AI Rev Assistant Diagnostic banner */}
        {onOpenAiDiagnostic && (
          <div
            onClick={onOpenAiDiagnostic}
            className="p-3.5 rounded-2xl bg-gradient-to-r from-brand-strong to-brand-hover text-white border border-brand/30 flex items-center justify-between cursor-pointer active:scale-[0.99] transition shadow-md shadow-brand-strong/25"
          >
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-xl bg-white/20 flex items-center justify-center text-white">
                <Sparkles className="w-4 h-4" />
              </div>
              <div>
                <h4 className="text-xs font-bold text-white">
                  Диагностика и регламент завода (AI)
                </h4>
                <p className="text-[10px] text-brand-soft-strong">
                  Рекомендации по замене узлов для двигателя {vehicle.engine || "авто"}
                </p>
              </div>
            </div>
            <ChevronRight className="w-4 h-4 text-white" />
          </div>
        )}

        {/* Schedules list */}
        <div className="space-y-3">
          {filteredItems.length === 0 ? (
            <div className="p-8 text-center bg-white rounded-3xl border border-neutral-200/90 shadow-xs space-y-2">
              <CheckCircle2 className="w-8 h-8 text-emerald-600 mx-auto" />
              <div className="text-xs font-bold text-neutral-800">
                Все регламентные работы в норме
              </div>
              <p className="text-[11px] text-neutral-500">
                График обслуживания соблюдается в полной мере
              </p>
            </div>
          ) : (
            filteredItems.map((item) => {
              const { kmSince, kmLeft, percent, status, badgeColor, label } =
                getStatusInfo(item);

              return (
                <div
                  key={item.id}
                  className="p-4 rounded-3xl bg-white border border-neutral-200/90 hover:border-neutral-300 transition space-y-3 shadow-xs"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-2">
                        <span
                          className={`text-[9px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-md border ${badgeColor}`}
                        >
                          {label}
                        </span>
                        <span className="text-[10px] text-neutral-500 font-medium">
                          {item.category}
                        </span>
                      </div>
                      <h3 className="text-sm font-bold text-neutral-900 mt-1.5">
                        {item.title}
                      </h3>
                    </div>

                    <button
                      onClick={() => onMarkDone(item)}
                      className="px-2.5 py-1.5 rounded-xl bg-neutral-100 dark:bg-[#1E293B] hover:bg-emerald-600 hover:text-white text-neutral-800 dark:text-slate-200 text-[11px] font-bold flex items-center gap-1.5 transition cursor-pointer active:scale-95 border border-neutral-200 dark:border-[#243044]"
                      title="Отметить выполненным"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                      <span>Выполнено</span>
                    </button>
                  </div>

                  {item.description && (
                    <p className="text-xs text-neutral-600 leading-relaxed">
                      {item.description}
                    </p>
                  )}

                  {/* Progress bar */}
                  <div className="space-y-1.5 pt-1">
                    <div className="flex justify-between text-[11px] font-mono text-neutral-500">
                      <span>Интервал: {formatDistance(item.intervalKm)}</span>
                      <span className={status === "overdue" ? "text-brand-strong font-bold" : "text-neutral-700 font-semibold"}>
                        {kmLeft <= 0
                          ? `Просрочено на ${formatDistance(Math.abs(kmLeft))}`
                          : `Осталось: ${formatDistance(kmLeft)}`}
                      </span>
                    </div>

                    <div className="w-full h-2 rounded-full bg-neutral-200 overflow-hidden">
                      <div
                        className={`h-full rounded-full transition-all ${
                          status === "overdue"
                            ? "bg-brand-strong"
                            : status === "soon"
                            ? "bg-amber-500"
                            : "bg-emerald-500"
                        }`}
                        style={{ width: `${percent}%` }}
                      />
                    </div>

                    <div className="flex justify-between text-[10px] text-neutral-400 font-mono">
                      <span>Было на {formatDistance(item.lastDoneKm || 0)}</span>
                      <span>{percent}% ресурса</span>
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
};
