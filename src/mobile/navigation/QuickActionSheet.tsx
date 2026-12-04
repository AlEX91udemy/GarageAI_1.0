import React from "react";
import {
  Wrench,
  Fuel,
  ScanLine,
  Sparkles,
  X,
} from "lucide-react";
import { QuickActionType } from "../types";
import { useModalFocus } from "../../components/useModalFocus";

interface QuickActionSheetProps {
  isOpen: boolean;
  onClose: () => void;
  onSelectAction: (action: QuickActionType) => void;
  carName: string;
}

export const QuickActionSheet: React.FC<QuickActionSheetProps> = ({
  isOpen,
  onClose,
  onSelectAction,
  carName,
}) => {
  const sheetRef = useModalFocus(onClose, isOpen);
  if (!isOpen) return null;

  // Rows: [Scanner full-width], [Fuel | Service], [AI-diagnostics full-width]
  // Logical order: primary action (scan) → routine daily actions (fuel, service) → analytical (AI diagnosis)
  const primaryAction = {
    id: "scanner" as QuickActionType | "scanner",
    label: "Сканировать чек или смету СТО",
    sublabel: "AI распознает заказ-наряд, запчасти, работы или чек АЗС",
    icon: <ScanLine className="w-5 h-5 text-brand-strong" />,
    bg: "bg-brand-soft",
    border: "border-brand-soft-strong",
  };

  const secondaryActions: Array<{
    id: QuickActionType | "scanner";
    label: string;
    sublabel: string;
    icon: React.ReactNode;
    bg: string;
    border: string;
  }> = [
    {
      id: "fuel",
      label: "Заправка",
      sublabel: "Литры, стоимость, АЗС, расчет расхода",
      icon: <Fuel className="w-5 h-5 text-neutral-700" />,
      bg: "bg-neutral-100",
      border: "border-neutral-200",
    },
    {
      id: "service",
      label: "Обслуживание и ремонт",
      sublabel: "Плановое ТО, ремонт и замена узлов",
      icon: <Wrench className="w-5 h-5 text-neutral-700" />,
      bg: "bg-neutral-100",
      border: "border-neutral-200",
    },
  ];

  const aiAction = {
    id: "ai_diagnostics" as QuickActionType | "scanner",
    label: "AI-диагностика и разбор",
    sublabel: "Проверка симптомов, кодов OBD-II и рекомендаций по авто",
    icon: <Sparkles className="w-5 h-5 text-neutral-700" />,
    bg: "bg-neutral-100",
    border: "border-neutral-200",
  };

  return (
    <div
      ref={sheetRef}
      role="dialog"
      aria-modal="true"
      aria-label="Быстрое действие"
      tabIndex={-1}
      className="fixed inset-0 z-50 flex flex-col justify-end bg-black/60 backdrop-blur-sm animate-fade-in select-none"
    >
      {/* Tap backdrop to close */}
      <button
        type="button"
        tabIndex={-1}
        aria-label="Закрыть меню быстрых действий"
        className="flex-1 w-full bg-transparent"
        onClick={onClose}
      />

      {/* Native-style bottom sheet */}
      <div className="w-full max-w-md mx-auto bg-white border-t border-neutral-200 rounded-t-3xl shadow-2xl p-4 pb-8 max-h-[85vh] overflow-y-auto animate-slide-up text-neutral-900">
        {/* Drag handle */}
        <div className="w-12 h-1.5 bg-neutral-300 rounded-full mx-auto mb-3" />

        {/* Header */}
        <div className="flex items-center justify-between px-1 mb-4">
          <div>
            <h3 className="text-base font-bold text-neutral-900 tracking-tight">
              Быстрое действие
            </h3>
            <p className="text-xs text-neutral-500">
              Автомобиль: <span className="text-neutral-800 font-semibold">{carName}</span>
            </p>
          </div>
          <button
            type="button"
            aria-label="Закрыть меню быстрых действий"
            onClick={onClose}
            className="w-8 h-8 rounded-full bg-neutral-100 hover:bg-neutral-200 text-neutral-500 hover:text-neutral-900 flex items-center justify-center transition cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="space-y-2.5">
          {/* Row 1: Scanner — full width, primary CTA */}
          {(() => {
            const act = primaryAction;
            return (
              <button
                key={act.id}
                type="button"
                onClick={() => { onClose(); onSelectAction("scan_receipt"); }}
                className="w-full flex items-center gap-3.5 p-4 rounded-2xl bg-neutral-50/90 hover:bg-neutral-100 border border-neutral-200/90 hover:border-neutral-300 transition-all duration-150 active:scale-[0.98] text-left cursor-pointer group shadow-2xs hover:shadow-xs"
              >
                <div className={`w-11 h-11 rounded-xl ${act.bg} ${act.border} border flex items-center justify-center shrink-0 group-hover:scale-110 transition-transform`}>
                  {act.icon}
                </div>
                <div className="min-w-0">
                  <div className="text-sm font-bold text-neutral-900 tracking-tight leading-snug group-hover:text-black">{act.label}</div>
                  <div className="text-[11px] text-neutral-500 mt-0.5 leading-snug">{act.sublabel}</div>
                </div>
              </button>
            );
          })()}

          {/* Row 2: Fuel + Service — 2-col grid, everyday actions */}
          <div className="grid grid-cols-2 gap-2.5">
            {secondaryActions.map((act) => (
              <button
                key={act.id}
                type="button"
                onClick={() => { onClose(); onSelectAction(act.id as QuickActionType); }}
                className="flex flex-col items-start justify-between p-3.5 rounded-2xl bg-neutral-50/90 hover:bg-neutral-100 border border-neutral-200/90 hover:border-neutral-300 transition-all duration-150 active:scale-[0.98] text-left cursor-pointer group shadow-2xs hover:shadow-xs min-h-[110px]"
              >
                <div className={`w-10 h-10 rounded-xl ${act.bg} ${act.border} border flex items-center justify-center shrink-0 group-hover:scale-110 transition-transform`}>
                  {act.icon}
                </div>
                <div className="min-w-0 w-full mt-2">
                  <div className="text-xs font-bold text-neutral-900 tracking-tight leading-snug group-hover:text-black">{act.label}</div>
                  <div className="text-[10px] text-neutral-500 line-clamp-2 mt-0.5 leading-snug">{act.sublabel}</div>
                </div>
              </button>
            ))}
          </div>

          {/* Row 3: AI-diagnostics — full width, analytical/secondary */}
          {(() => {
            const act = aiAction;
            return (
              <button
                key={act.id}
                type="button"
                onClick={() => { onClose(); onSelectAction(act.id as QuickActionType); }}
                className="w-full flex items-center gap-3.5 p-4 rounded-2xl bg-neutral-50/90 hover:bg-neutral-100 border border-neutral-200/90 hover:border-neutral-300 transition-all duration-150 active:scale-[0.98] text-left cursor-pointer group shadow-2xs hover:shadow-xs"
              >
                <div className={`w-11 h-11 rounded-xl ${act.bg} ${act.border} border flex items-center justify-center shrink-0 group-hover:scale-110 transition-transform`}>
                  {act.icon}
                </div>
                <div className="min-w-0">
                  <div className="text-sm font-bold text-neutral-900 tracking-tight leading-snug group-hover:text-black">{act.label}</div>
                  <div className="text-[11px] text-neutral-500 mt-0.5 leading-snug">{act.sublabel}</div>
                </div>
              </button>
            );
          })()}
        </div>
      </div>
    </div>
  );
};
