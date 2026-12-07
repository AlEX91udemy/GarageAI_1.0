import React from "react";
import {
  Layers,
  Plus,
  ChevronRight,
  TrendingUp,
  DollarSign,
  Calendar,
  CheckCircle2,
  Clock,
  Wrench,
} from "lucide-react";
import { Vehicle } from "../../types";
import { CURRENCY_SYMBOLS, getGarageCurrency } from "../currency";

export interface TuningProject {
  id: string;
  vehicleId: string;
  title: string;
  category: string;
  status: "planning" | "in_progress" | "completed";
  progressPct: number;
  spent: number;
  budget: number;
  stagesCount: number;
  completedStages: number;
  description: string;
  updatedAt: string;
}

interface ProjectsScreenProps {
  vehicle: Vehicle;
  projects: TuningProject[];
  onSelectProject: (project: TuningProject) => void;
  onAddProject: () => void;
}

export const ProjectsScreen: React.FC<ProjectsScreenProps> = ({
  vehicle,
  projects,
  onSelectProject,
  onAddProject,
}) => {
  return (
    <div className="flex flex-col w-full pb-8 bg-[#F4F5F8] dark:bg-[#0d131d] text-neutral-900 dark:text-white select-none">
      {/* Header */}
      <div className="px-4 pt-4 pb-3 flex items-center justify-between bg-white/95 dark:bg-[#17202e]/95 border-b border-neutral-200/90 dark:border-[#243044] sticky top-0 z-20 shadow-xs">
        <div>
          <h2 className="text-xl font-black text-neutral-900 dark:text-white tracking-tight">
            Тюнинг-проекты
          </h2>
          <p className="text-xs text-neutral-500 dark:text-neutral-400">
            Доработки, этапы Stage и кастом {vehicle.make} {vehicle.model}
          </p>
        </div>

        <button
          onClick={onAddProject}
          className="px-3 py-1.5 rounded-xl bg-brand-strong hover:bg-brand text-white text-xs font-bold flex items-center gap-1.5 shadow-md shadow-brand-strong/30 transition cursor-pointer active:scale-95"
        >
          <Plus className="w-3.5 h-3.5 stroke-[2.5]" />
          <span>Доработки</span>
        </button>
      </div>

      <div className="p-4 space-y-3.5">
        {projects.map((proj) => {
          const isDone = proj.status === "completed";

          return (
            <div
              key={proj.id}
              onClick={() => onSelectProject?.(proj)}
              className="p-4 rounded-3xl bg-white dark:bg-[#17202e] border border-neutral-200/90 dark:border-[#243044] hover:border-brand-border dark:hover:border-slate-600 transition active:scale-[0.99] cursor-pointer shadow-sm hover:shadow-md space-y-3"
            >
              <div className="flex justify-between items-start">
                <div>
                  <span className="text-[10px] text-brand-strong dark:text-brand-on-dark font-bold uppercase tracking-wider px-2 py-0.5 rounded-full bg-brand-soft dark:bg-brand/10 border border-brand-border dark:border-brand/20 inline-block mb-1">
                    {proj.category}
                  </span>
                  <h3 className="text-base font-black text-neutral-900 dark:text-white tracking-tight">
                    {proj.title}
                  </h3>
                </div>

                <span
                  className={`text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-md ${
                    isDone
                      ? "bg-emerald-100 dark:bg-emerald-500/15 text-emerald-800 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-500/30"
                      : "bg-blue-100 dark:bg-blue-500/15 text-blue-800 dark:text-blue-400 border border-blue-200 dark:border-blue-500/30"
                  }`}
                >
                  {isDone ? "ЗАВЕРШЕН" : proj.status === "planning" ? "ЗАПЛАНИРОВАН" : "В РАБОТЕ"}
                </span>
              </div>

              {/* Progress bar */}
              <div className="space-y-1">
                <div className="flex justify-between text-xs text-neutral-500 dark:text-neutral-400">
                  <span>Прогресс</span>
                  <span className="font-mono font-bold text-neutral-900 dark:text-white">
                    {proj.progressPct}%
                  </span>
                </div>
                <div className="w-full h-2 bg-neutral-200 dark:bg-[#0d131d] rounded-full overflow-hidden">
                  <div
                    className="h-full bg-gradient-to-r from-brand-strong to-emerald-500 rounded-full transition-all duration-500"
                    style={{ width: `${proj.progressPct}%` }}
                  />
                </div>
              </div>

              {/* Budget & Stages */}
              <div className="flex items-center justify-between pt-2 border-t border-neutral-100 dark:border-[#243044] text-xs">
                <div>
                  <div className="text-[10px] text-neutral-500 dark:text-neutral-400">Бюджет проекта:</div>
                  <div className="font-mono font-bold text-neutral-900 dark:text-white mt-0.5">
                    {proj.spent.toLocaleString("ru-RU")} / {proj.budget.toLocaleString("ru-RU")} {CURRENCY_SYMBOLS[getGarageCurrency()]}
                  </div>
                </div>

                <div className="text-right flex items-center gap-1 text-brand-strong dark:text-brand-on-dark font-semibold">
                  <span>{proj.completedStages}/{proj.stagesCount} этапов</span>
                  <ChevronRight className="w-4 h-4" />
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
