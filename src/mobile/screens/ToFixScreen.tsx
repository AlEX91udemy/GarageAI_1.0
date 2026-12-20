import React, { useState } from "react";
import {
  AlertTriangle,
  Plus,
  Filter,
  CheckCircle2,
  Clock,
  Sparkles,
  ChevronRight,
  ShieldAlert,
} from "lucide-react";
import { ToFixTask, Vehicle } from "../../types";
import { formatGarageCurrency } from "../currency";

interface ToFixScreenProps {
  vehicle: Vehicle;
  tasks: ToFixTask[];
  onSelectTask: (task: ToFixTask) => void;
  onAddTask: () => void;
  onOpenAiDiagnostic: () => void;
  onToggleTaskStatus: (taskId: string, currentStatus: string) => void;
}

export const ToFixScreen: React.FC<ToFixScreenProps> = ({
  vehicle,
  tasks,
  onSelectTask,
  onAddTask,
  onOpenAiDiagnostic,
  onToggleTaskStatus,
}) => {
  const [filterPriority, setFilterPriority] = useState<
    "all" | "high" | "medium" | "low"
  >("all");

  const carTasks = tasks.filter((t) => t.vehicleId === vehicle.id);
  const filtered = carTasks.filter((t) => {
    if (filterPriority === "all") return true;
    return t.priority === filterPriority;
  });

  return (
    <div className="flex flex-col w-full pb-8 bg-[#F4F5F8] dark:bg-[#0d131d] text-neutral-900 dark:text-white select-none">
      {/* Header */}
      <div className="px-4 pt-4 pb-3 flex items-center justify-between bg-white/95 dark:bg-[#17202e]/95 border-b border-neutral-200/90 dark:border-[#243044] sticky top-0 z-20 shadow-xs">
        <div>
          <h2 className="text-xl font-black text-neutral-900 dark:text-white tracking-tight">
            To-Fix Проблемы
          </h2>
          <p className="text-xs text-neutral-500 dark:text-neutral-400">
            {carTasks.filter((t) => t.status !== "completed").length} неисправностей в очереди
          </p>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            onClick={onOpenAiDiagnostic}
            className="px-2.5 py-1.5 rounded-xl bg-amber-50 hover:bg-amber-100 dark:bg-amber-500/20 dark:hover:bg-amber-500/30 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-500/30 text-xs font-bold flex items-center gap-1 transition cursor-pointer"
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>AI</span>
          </button>
          <button
            onClick={onAddTask}
            className="px-3 py-1.5 rounded-xl bg-brand-strong hover:bg-brand text-white text-xs font-bold flex items-center gap-1 shadow-md shadow-brand-strong/30 transition cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5 stroke-[2.5]" />
            <span>Проблема</span>
          </button>
        </div>
      </div>

      {/* Filter Chips */}
      <div className="px-4 py-3 flex items-center gap-2 overflow-x-auto no-scrollbar">
        {[
          { id: "all", label: "Все" },
          { id: "high", label: "CRITICAL / HIGH" },
          { id: "medium", label: "MEDIUM" },
          { id: "low", label: "LOW / WATCH" },
        ].map((f) => (
          <button
            key={f.id}
            onClick={() => setFilterPriority(f.id as any)}
            className={`px-3 py-1.5 rounded-full text-xs font-bold whitespace-nowrap transition cursor-pointer ${
              filterPriority === f.id
                ? "bg-brand-strong text-white shadow-sm"
                : "bg-white dark:bg-[#17202e] text-neutral-600 dark:text-neutral-400 border border-neutral-200 dark:border-[#243044] hover:text-neutral-900 dark:hover:text-white"
            }`}
          >
            {f.label}
          </button>
        ))}
      </div>

      {/* Tasks List */}
      <div className="px-4 space-y-3">
        {filtered.length === 0 ? (
          <div className="p-8 rounded-3xl bg-white dark:bg-[#17202e] border border-neutral-200/90 dark:border-[#243044] shadow-sm text-center flex flex-col items-center">
            <CheckCircle2 className="w-10 h-10 text-emerald-600 dark:text-emerald-400 mb-2" />
            <div className="text-sm font-bold text-neutral-900 dark:text-white mb-1">
              Отлично! Нет активных проблем
            </div>
            <p className="text-xs text-neutral-500 dark:text-neutral-400 max-w-xs">
              Garage AI не обнаружил незакрытых замечаний для {vehicle.make} {vehicle.model}.
            </p>
          </div>
        ) : (
          filtered.map((task) => {
            const isCompleted = task.status === "completed";
            const isHigh = task.priority === "high";

            return (
              <div
                key={task.id}
                onClick={() => onSelectTask?.(task)}
                className={`p-4 rounded-2xl border transition active:scale-[0.99] cursor-pointer shadow-sm ${
                  isCompleted
                    ? "bg-neutral-50 dark:bg-[#17202e]/60 border-neutral-200 dark:border-[#243044] opacity-60"
                    : isHigh
                    ? "bg-white dark:bg-brand/10 border-brand-border dark:border-brand/30 hover:border-brand"
                    : "bg-white dark:bg-[#17202e] border-neutral-200/90 dark:border-[#243044] hover:border-neutral-300"
                }`}
              >
                <div className="flex items-start justify-between gap-2 mb-1.5">
                  <div className="flex items-center gap-2">
                    <span
                      className={`text-[9px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full ${
                        isHigh
                          ? "bg-brand-soft-strong dark:bg-brand/25 text-brand-hover dark:text-brand-light border border-brand-border dark:border-brand/40"
                          : "bg-amber-100 dark:bg-amber-500/20 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-500/30"
                      }`}
                    >
                      {task.priority?.toUpperCase() || "НЕ УКАЗАН"}
                    </span>
                    <span className="text-[10px] text-neutral-500 dark:text-neutral-400 font-medium">
                      {task.category}
                    </span>
                  </div>

                  {task.estimatedCost && (
                    <div className="text-xs font-bold text-neutral-900 dark:text-neutral-200 font-mono">
                      ~{formatGarageCurrency(task.estimatedCost)}
                    </div>
                  )}
                </div>

                <h3
                  className={`text-sm font-bold leading-tight ${
                    isCompleted ? "line-through text-neutral-400" : "text-neutral-900 dark:text-white"
                  }`}
                >
                  {task.title}
                </h3>

                {task.description && (
                  <p className="text-xs text-neutral-600 dark:text-neutral-400 mt-1 line-clamp-2 leading-relaxed">
                    {task.description}
                  </p>
                )}

                {task.linkedPartSku && (
                  <div className="mt-2 text-[10px] font-mono text-emerald-700 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-500/10 px-2 py-0.5 rounded-md inline-block border border-emerald-200 dark:border-emerald-500/20">
                    📦 Запчасть: {task.linkedPartSku}
                  </div>
                )}

                <div className="mt-3 flex items-center justify-between pt-2 border-t border-neutral-100 dark:border-[#243044] text-[11px] text-neutral-500 dark:text-neutral-400">
                  <span>Срок: {task.dueDate || "По плану"}</span>
                  <div className="flex items-center gap-1 text-brand-strong dark:text-brand-on-dark font-semibold">
                    <span>Подробнее</span>
                    <ChevronRight className="w-3.5 h-3.5" />
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
};
