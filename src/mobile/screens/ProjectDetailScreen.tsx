import React from "react";
import { ArrowLeft, Camera, ChevronRight } from "lucide-react";
import type { TuningStage, Vehicle } from "../../types";
import { TuningProjectView } from "../../components/TuningProjectView";

interface ProjectDetailScreenProps {
  vehicle: Vehicle;
  stages: TuningStage[];
  onCreateStage: (stage: TuningStage) => void;
  onUpdateStage: (stage: TuningStage) => void;
  onDeleteStage: (stageId: string) => void;
  onBack: () => void;
  onOpenBeforeAfter: () => void;
}

export const ProjectDetailScreen: React.FC<ProjectDetailScreenProps> = ({
  vehicle,
  stages,
  onCreateStage,
  onUpdateStage,
  onDeleteStage,
  onBack,
  onOpenBeforeAfter,
}) => (
  <div className="flex flex-col w-full pb-10 bg-[#F4F5F8] dark:bg-[#0d131d] text-neutral-900 dark:text-white">
    <div className="sticky top-0 z-30 bg-white/95 dark:bg-[#17202e]/95 backdrop-blur-md px-4 py-3 flex items-center justify-between border-b border-neutral-200/90 dark:border-[#243044]">
      <button
        type="button"
        onClick={onBack}
        className="flex items-center gap-1.5 text-xs font-semibold text-neutral-600 hover:text-neutral-900 dark:text-neutral-300 dark:hover:text-white cursor-pointer active:scale-95"
      >
        <ArrowLeft className="w-4 h-4" />
        <span>Назад</span>
      </button>
      <span className="text-xs font-bold text-neutral-600 dark:text-neutral-300">Тюнинг-проект</span>
      <button
        type="button"
        onClick={onOpenBeforeAfter}
        className="w-8 h-8 rounded-full bg-neutral-100 dark:bg-[#0d131d] border border-neutral-200 dark:border-[#243044] flex items-center justify-center text-brand-strong dark:text-brand-on-dark hover:bg-neutral-200 dark:hover:bg-slate-800 cursor-pointer"
        title="Сравнение До / После"
        aria-label="Фотосравнение до и после"
      >
        <Camera className="w-4 h-4" />
      </button>
    </div>

    <div className="p-4">
      <TuningProjectView
        vehicle={vehicle}
        stages={stages}
        onCreateStage={onCreateStage}
        onUpdateStage={onUpdateStage}
        onDeleteStage={onDeleteStage}
      />
      <button
        type="button"
        onClick={onOpenBeforeAfter}
        className="mt-4 w-full p-3.5 rounded-2xl bg-white dark:bg-[#17202e] border border-neutral-200/90 dark:border-brand/30 hover:border-brand-border shadow-sm flex items-center justify-between cursor-pointer transition active:scale-[0.99]"
      >
        <span className="flex items-center gap-2.5 text-xs font-bold text-neutral-900 dark:text-white">
          <Camera className="w-5 h-5 text-brand-strong dark:text-brand-on-dark" />
          Фотосравнение До / После
        </span>
        <ChevronRight className="w-4 h-4 text-brand-strong dark:text-brand-on-dark" />
      </button>
    </div>
  </div>
);
