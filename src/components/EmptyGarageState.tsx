import React from "react";
import { Car, Play, ScanLine, Sparkles } from "lucide-react";

interface EmptyGarageStateProps {
  isDark?: boolean;
  onAddVehicle?: () => void;
  onLoadDemoGarage?: () => void;
  onOpenScanReceipt?: () => void;
  onOpenScanVehicleDocument?: () => void;
  onOpenAiDiagnostics?: () => void;
  className?: string;
}

export const EmptyGarageState: React.FC<EmptyGarageStateProps> = ({
  isDark = false,
  onAddVehicle,
  onLoadDemoGarage,
  onOpenScanReceipt,
  onOpenScanVehicleDocument,
  onOpenAiDiagnostics,
  className = "",
}) => {
  return (
    <div
      className={`h-full w-full flex flex-col items-center justify-center px-6 py-8 text-center transition-colors ${
        isDark ? "bg-[#0d131d] text-white" : "bg-[#F4F5F8] text-[#0F172A]"
      } ${className}`}
    >
      <div className="w-16 h-16 rounded-2xl bg-brand-strong/15 text-brand-strong dark:text-brand-on-dark flex items-center justify-center mb-4">
        <Car className="w-8 h-8" />
      </div>
      <h2 className="text-xl font-black">Гараж пока пуст</h2>
      <p className={`text-sm mt-2 max-w-xs ${isDark ? "text-slate-400" : "text-slate-500"}`}>
        Добавьте автомобиль, загрузите демо-авто с историей ТО или сразу проверьте чек / смету СТО через AI.
      </p>
      <div className="mt-5 w-full max-w-xs flex flex-col gap-2.5">
        <button
          id="empty-garage-add-vehicle"
          type="button"
          onClick={onAddVehicle}
          className="w-full rounded-xl bg-brand-strong px-5 py-3 text-sm font-bold text-white shadow-sm transition hover:bg-brand-hover active:scale-95 cursor-pointer"
        >
          Добавить автомобиль
        </button>
        {onLoadDemoGarage && (
          <button
            id="empty-garage-load-demo"
            type="button"
            onClick={onLoadDemoGarage}
            className={`w-full rounded-xl border px-4 py-2.5 text-xs font-bold flex items-center justify-center gap-2 transition active:scale-95 cursor-pointer ${
              isDark
                ? "bg-[#17202e] border-[#243044] text-slate-200 hover:border-slate-500"
                : "bg-white border-neutral-200 text-slate-800 hover:bg-neutral-50 shadow-2xs"
            }`}
          >
            <Play className="w-3.5 h-3.5 text-brand-strong" />
            <span>Посмотреть демо-авто с историей</span>
          </button>
        )}
        {onOpenScanVehicleDocument && (
          <button
            id="empty-garage-scan-vehicle-document"
            type="button"
            onClick={onOpenScanVehicleDocument}
            className={`w-full rounded-xl border px-3 py-2.5 text-xs font-semibold flex items-center justify-center gap-1.5 transition active:scale-95 cursor-pointer ${
              isDark
                ? "bg-[#17202e]/80 border-[#243044] text-slate-300 hover:text-white"
                : "bg-white border-neutral-200 text-slate-700 hover:bg-neutral-50"
            }`}
          >
            <ScanLine className="w-3.5 h-3.5 text-brand-strong shrink-0" aria-hidden="true" />
            <span>Сканировать СТС / ПТС</span>
          </button>
        )}
        <div className="grid grid-cols-2 gap-2 pt-1">
          <button
            id="empty-garage-scan-receipt"
            type="button"
            onClick={onOpenScanReceipt}
            className={`rounded-xl border px-3 py-2.5 text-xs font-semibold flex items-center justify-center gap-1.5 transition active:scale-95 cursor-pointer ${
              isDark
                ? "bg-[#17202e]/80 border-[#243044] text-slate-300 hover:text-white"
                : "bg-white border-neutral-200 text-slate-700 hover:bg-neutral-50"
            }`}
          >
            <ScanLine className="w-3.5 h-3.5 text-brand-strong shrink-0" />
            <span>Сканер СТО</span>
          </button>
          <button
            id="empty-garage-ai-diagnostics"
            type="button"
            onClick={onOpenAiDiagnostics}
            className={`rounded-xl border px-3 py-2.5 text-xs font-semibold flex items-center justify-center gap-1.5 transition active:scale-95 cursor-pointer ${
              isDark
                ? "bg-[#17202e]/80 border-[#243044] text-slate-300 hover:text-white"
                : "bg-white border-neutral-200 text-slate-700 hover:bg-neutral-50"
            }`}
          >
            <Sparkles className="w-3.5 h-3.5 text-brand-strong shrink-0" />
            <span>AI-диагностика</span>
          </button>
        </div>
      </div>
    </div>
  );
};
