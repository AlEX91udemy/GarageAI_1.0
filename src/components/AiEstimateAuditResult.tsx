import React from "react";
import type { EstimateAuditAiResponse } from "../api";

interface AiEstimateAuditResultProps {
  data: EstimateAuditAiResponse | null;
  error: string | null;
}

export const AiEstimateAuditResult: React.FC<AiEstimateAuditResultProps> = ({ data, error }) => {
  if (error) {
    return (
      <p className="text-[11px] text-brand-strong font-medium" role="alert">
        {error}
      </p>
    );
  }
  if (!data) return null;

  return (
    <div className="rounded-xl bg-white border border-brand/25 p-3 space-y-2 text-xs">
      <div className="flex items-center justify-between gap-2">
        <span className="font-bold text-neutral-900">AI-сверка с мануалом и пробегом</span>
        {data.potentialSavingsRub > 0 && (
          <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 font-mono text-[10px] font-bold">
            Экономия до {data.potentialSavingsRub.toLocaleString("ru-RU")} ₽
          </span>
        )}
      </div>
      <p className="text-[11px] text-neutral-700">{data.verdict}</p>
      {data.findings.map((finding, idx) => (
        <div key={idx} className="rounded-lg bg-neutral-50 border border-neutral-200/80 p-2 text-[11px]">
          <div className="font-bold text-neutral-900 flex items-center justify-between gap-2">
            <span>{finding.title}</span>
            {finding.potentialSavingRub ? (
              <span className="font-mono text-brand-strong">{finding.potentialSavingRub.toLocaleString("ru-RU")} ₽</span>
            ) : null}
          </div>
          <p className="text-neutral-600 mt-0.5">{finding.reason}</p>
        </div>
      ))}
      {data.manualReferences.length > 0 && (
        <p className="text-[10px] text-neutral-500">Источники мануала: {data.manualReferences.join("; ")}</p>
      )}
    </div>
  );
};
