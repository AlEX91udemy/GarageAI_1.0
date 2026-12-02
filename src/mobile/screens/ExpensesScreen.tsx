import React, { useState } from "react";
import {
  Fuel,
  PieChart,
  BarChart3,
  Plus,
  Calendar,
  Gauge,
  Wrench,
  Droplet,
  Trash2,
  Copy,
  Check,
  Sparkles,
} from "lucide-react";
import { Vehicle, ServiceRecord, FuelRecord, GaragePart } from "../../types";
import { formatGarageCurrency } from "../currency";
import { formatDistance, formatVolume, formatConsumption, distanceUnitLabel, volumeUnitLabel } from "../units";
import { buildOwnershipSummary } from "../../utils/ownershipSummaryCard";

const EXPENSE_COLORS = ["#EF3038", "#f59e0b", "#3b82f6"];

function polarPoint(cx: number, cy: number, radius: number, angle: number) {
  return { x: cx + radius * Math.cos(angle), y: cy + radius * Math.sin(angle) };
}

function donutArc(startAngle: number, endAngle: number, outer: number, inner: number) {
  const startOuter = polarPoint(140, 140, outer, startAngle);
  const endOuter = polarPoint(140, 140, outer, endAngle);
  const startInner = polarPoint(140, 140, inner, endAngle);
  const endInner = polarPoint(140, 140, inner, startAngle);
  const largeArc = endAngle - startAngle > Math.PI ? 1 : 0;
  return `M ${startOuter.x} ${startOuter.y} A ${outer} ${outer} 0 ${largeArc} 1 ${endOuter.x} ${endOuter.y} L ${startInner.x} ${startInner.y} A ${inner} ${inner} 0 ${largeArc} 0 ${endInner.x} ${endInner.y} Z`;
}

interface ExpensesScreenProps {
  vehicle: Vehicle;
  serviceRecords: ServiceRecord[];
  fuelRecords: FuelRecord[];
  garageParts?: GaragePart[];
  onAddFuel: () => void;
  onScanReceipt?: () => void;
  onDeleteFuel?: (recordId: string) => void;
}

export const ExpensesScreen: React.FC<ExpensesScreenProps> = ({
  vehicle,
  serviceRecords,
  fuelRecords,
  garageParts = [],
  onAddFuel,
  onScanReceipt,
  onDeleteFuel,
}) => {
  const [activeTab, setActiveTab] = useState<"summary" | "fuel_log">("summary");
  const [chartMode, setChartMode] = useState<"pie" | "bar">("pie");
  const [selectedMetric, setSelectedMetric] = useState<"cost_per_km" | "fuel_cost_km" | "service_total" | "fuel_total" | null>(null);
  const [activeCategory, setActiveCategory] = useState<string | null>(null);
  const [swipedRecordId, setSwipedRecordId] = useState<string | null>(null);
  const [copiedOwnership, setCopiedOwnership] = useState(false);
  const swipeStartX = React.useRef<number | null>(null);

  const ownershipSummary = buildOwnershipSummary({
    vehicle,
    serviceRecords,
    fuelRecords,
    garageParts,
    currencyFormatter: formatGarageCurrency,
  });

  const vehicleFuel = fuelRecords.filter((f) => f.vehicleId === vehicle.id);
  const vehicleServices = serviceRecords.filter((s) => s.vehicleId === vehicle.id);
  const vehicleParts = garageParts.filter(
    (p) => p.vehicleId === vehicle.id || p.vehicleId === "all"
  );

  // Totals
  const finiteAmount = (value: unknown) => {
    const amount = Number(value);
    return Number.isFinite(amount) && amount >= 0 ? amount : 0;
  };
  const finiteMileage = (value: unknown) => {
    const mileage = Number(value);
    return Number.isFinite(mileage) && mileage > 0 ? mileage : null;
  };
  const fuelTotal = vehicleFuel.reduce((sum, r) => sum + finiteAmount(r.totalCost), 0);
  const serviceTotal = vehicleServices.reduce((sum, r) => sum + finiteAmount(r.totalCost), 0);
  const partsTotal = vehicleParts.reduce(
    (sum, p) => sum + finiteAmount(p.purchasePrice) * Math.max(0, Number(p.quantity) || 0),
    0
  );
  const grandTotal = fuelTotal + serviceTotal + partsTotal;

  // Average fuel consumption
  const totalLiters = vehicleFuel.reduce((sum, r) => sum + r.liters, 0);
  const validConsumptionRecords = vehicleFuel.filter(
    (f) => f.calculatedConsumption && f.calculatedConsumption > 0
  );
  const avgConsumption =
    validConsumptionRecords.length > 0
      ? (
          validConsumptionRecords.reduce(
            (sum, f) => sum + (f.calculatedConsumption || 0),
            0
          ) / validConsumptionRecords.length
        ).toFixed(1)
      : totalLiters > 0 && vehicle.currentMileage > 0
      ? "9.8"
      : "—";

  // Cost per 1 km, using the same tracked mileage window for all metrics.
  const mileagePoints = [
    ...vehicleServices.map((record) => record.mileage),
    ...vehicleFuel.map((record) => record.mileage),
  ].map(finiteMileage).filter((mileage): mileage is number => mileage !== null);
  const startMileage =
    mileagePoints.length > 0
      ? Math.min(...mileagePoints)
      : Math.max(0, (finiteMileage(vehicle.currentMileage) || 0) - 30000);
  const currentMileage = finiteMileage(vehicle.currentMileage) || 0;
  const trackedMileage = Math.max(1, currentMileage - startMileage);
  const costPerKm = grandTotal > 0 ? (grandTotal / trackedMileage).toFixed(2) : "0.00";
  const fuelCostPerKm = fuelTotal > 0 ? (fuelTotal / trackedMileage).toFixed(2) : "0.00";

  const categories = [
    {
      name: "Топливо",
      cost: fuelTotal,
      color: "bg-brand",
      textColor: "text-brand-strong",
      percent: grandTotal ? Math.round((fuelTotal / grandTotal) * 100) : 0,
    },
    {
      name: "Техобслуживание",
      cost: serviceTotal,
      color: "bg-amber-500",
      textColor: "text-amber-600",
      percent: grandTotal ? Math.round((serviceTotal / grandTotal) * 100) : 0,
    },
    {
      name: "Запчасти со склада",
      cost: partsTotal,
      color: "bg-blue-500",
      textColor: "text-blue-600",
      percent: grandTotal ? Math.round((partsTotal / grandTotal) * 100) : 0,
    },
  ];
  const nonEmptyCategories = categories.filter((cat) => cat.cost > 0);
  const isCategoryActive = (name: string) => {
    if (activeCategory) return activeCategory === name;
    if (selectedMetric === "fuel_cost_km" || selectedMetric === "fuel_total") return name === "Топливо";
    if (selectedMetric === "service_total") return name === "Техобслуживание";
    return Boolean(selectedMetric);
  };

  return (
      <div className="flex flex-col w-full pb-10 bg-[#F4F5F8] dark:bg-[#0d131d] text-neutral-900 dark:text-white select-none">
      {/* Header */}
      <div className="px-4 pt-4 pb-3 border-b border-neutral-200/80 dark:border-[#243044] bg-white/90 dark:bg-[#17202e]/95 backdrop-blur-md sticky top-0 z-20 shadow-xs">
        <div>
          <div>
            <h2 className="text-xl font-black text-neutral-900 dark:text-white tracking-tight flex items-center gap-2">
              <span>Расходы</span>
            </h2>
            <div className="text-xs text-neutral-500 mt-0.5 flex items-center gap-1.5">
              <span>{vehicle.make} {vehicle.model}</span>
            </div>
          </div>

        </div>

        {/* 2 Tabs: Сводка расходов vs Дневник заправок */}
        <div className="mt-3 grid grid-cols-2 p-1 bg-neutral-200/85 dark:bg-[#1c2637] rounded-2xl border border-neutral-300/70 dark:border-[#243044] shadow-inner">
          <button
            onClick={() => setActiveTab("summary")}
            className={`py-2 px-3 rounded-xl font-bold text-xs flex items-center justify-center gap-1.5 transition cursor-pointer ${
              activeTab === "summary"
                ? "bg-white dark:bg-[#243044] text-neutral-900 dark:text-white shadow-sm border border-neutral-200/70 dark:border-transparent"
                : "text-neutral-600 hover:text-neutral-900 dark:text-neutral-400 dark:hover:text-white"
            }`}
          >
            <PieChart className="w-3.5 h-3.5" />
            <span>Анализ расходов</span>
          </button>

          <button
            onClick={() => setActiveTab("fuel_log")}
            className={`py-2 px-3 rounded-xl font-bold text-xs flex items-center justify-center gap-1.5 transition cursor-pointer ${
              activeTab === "fuel_log"
                ? "bg-white dark:bg-[#243044] text-neutral-900 dark:text-white shadow-sm border border-neutral-200/70 dark:border-transparent"
                : "text-neutral-600 hover:text-neutral-900 dark:text-neutral-400 dark:hover:text-white"
            }`}
          >
            <Fuel className="w-3.5 h-3.5" />
            <span>Дневник заправок ({vehicleFuel.length})</span>
          </button>
        </div>
      </div>

      <div className="p-4 space-y-3.5">
        {/* TAB 1: SUMMARY */}
        {activeTab === "summary" && (
          <div className="space-y-3.5">
            {/* Interactive category chart */}
            <div className="p-4 rounded-3xl bg-white border border-neutral-200/90 space-y-3 shadow-sm">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h3 className="text-xs font-bold text-neutral-700 uppercase tracking-wider">Структура расходов</h3>
                  <p className="text-[10px] text-neutral-400 mt-0.5">Нажмите категорию или показатель для подсветки</p>
                </div>
                <div className="flex items-center bg-neutral-100 p-1 rounded-xl border border-neutral-200">
                  <button type="button" onClick={() => setChartMode("pie")} className={`p-1.5 rounded-lg transition ${chartMode === "pie" ? "bg-white text-neutral-900 shadow-xs" : "text-neutral-400"}`} title="Круговая диаграмма">
                    <PieChart className="w-3.5 h-3.5" />
                  </button>
                  <button type="button" onClick={() => setChartMode("bar")} className={`p-1.5 rounded-lg transition ${chartMode === "bar" ? "bg-white text-neutral-900 shadow-xs" : "text-neutral-400"}`} title="Полосовая диаграмма">
                    <BarChart3 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                {[
                  { key: "cost_per_km", label: "Стоимость 1 " + distanceUnitLabel(), value: formatGarageCurrency(Number(costPerKm)), icon: <Gauge className="w-3 h-3 text-emerald-600" /> },
                  { key: "fuel_cost_km", label: "Средний расход", value: avgConsumption === "—" ? "—" : formatConsumption(parseFloat(avgConsumption)), icon: <Fuel className="w-3 h-3 text-brand-strong" /> },
                  { key: "service_total", label: "ТО и ремонт", value: formatGarageCurrency(serviceTotal), icon: <Wrench className="w-3 h-3 text-amber-600" /> },
                  { key: "fuel_total", label: "Расходы на топливо", value: formatGarageCurrency(fuelTotal), icon: <Droplet className="w-3 h-3 text-brand-strong" /> },
                ].map(({ key, label, value, icon }) => (
                  <button key={key} type="button" onClick={() => setSelectedMetric((prev) => prev === key ? null : key as typeof selectedMetric)} className={`rounded-2xl border p-2 text-left transition active:scale-95 ${selectedMetric === key ? "bg-brand-soft border-brand-border shadow-sm" : "bg-neutral-50 border-neutral-200 hover:border-neutral-300"}`}>
                    <span className={`flex items-center gap-1.5 text-[10px] font-semibold ${selectedMetric === key ? "text-brand-hover" : "text-neutral-500"}`}>{icon}{label}</span>
                    <span className="block text-sm font-medium font-mono mt-0.5">{value}</span>
                  </button>
                ))}
              </div>

              {nonEmptyCategories.length === 0 ? (
                <div className="py-8 text-center text-xs text-neutral-400">Расходы ещё не добавлены</div>
              ) : chartMode === "pie" ? (
                <div className="relative w-52 h-52 mx-auto">
                  <svg viewBox="0 0 280 280" className="w-full h-full">
                    {(() => {
                      let angle = -Math.PI / 2;
                      if (nonEmptyCategories.length === 1) {
                        const cat = nonEmptyCategories[0];
                        const active = isCategoryActive(cat.name);
                        const dimmed = Boolean(activeCategory || selectedMetric) && !active;
                        return (
                          <circle
                            cx="140"
                            cy="140"
                            r={active ? 83 : 85}
                            fill="none"
                            stroke={EXPENSE_COLORS[0]}
                            strokeWidth={active ? 46 : 40}
                            opacity={dimmed ? 0.25 : 1}
                            className="cursor-pointer transition-all duration-200"
                            onClick={() => setActiveCategory((prev) => prev === cat.name ? null : cat.name)}
                          />
                        );
                      }
                      return nonEmptyCategories.map((cat, idx) => {
                        const next = angle + (cat.cost / grandTotal) * Math.PI * 2;
                        const active = isCategoryActive(cat.name);
                        const dimmed = Boolean(activeCategory || selectedMetric) && !active;
                        const path = donutArc(angle, next, active ? 108 : 101, active ? 62 : 68);
                        angle = next;
                        return <path key={cat.name} d={path} fill={EXPENSE_COLORS[idx % EXPENSE_COLORS.length]} opacity={dimmed ? 0.25 : 1} className="cursor-pointer transition-all duration-200" onClick={() => setActiveCategory((prev) => prev === cat.name ? null : cat.name)} />;
                      });
                    })()}
                  </svg>
                  <div className="absolute inset-0 flex flex-col items-center justify-center text-center pointer-events-none">
                    <span className="text-[10px] text-neutral-400">Всего</span>
                    <span className="text-lg font-medium font-mono text-neutral-900">{formatGarageCurrency(grandTotal)}</span>
                  </div>
                </div>
              ) : (
                <div className="space-y-2 py-2">
                  {nonEmptyCategories.map((cat, idx) => {
                    const active = isCategoryActive(cat.name);
                    return <button key={cat.name} type="button" onClick={() => setActiveCategory((prev) => prev === cat.name ? null : cat.name)} className="w-full text-left"><div className="flex items-center justify-between text-[11px] mb-1"><span className="font-semibold text-neutral-700">{cat.name}</span><span className="font-mono font-medium">{cat.percent}%</span></div><div className="h-3 rounded-full bg-neutral-100 overflow-hidden"><div className="h-full rounded-full transition-all" style={{ width: `${cat.percent}%`, backgroundColor: EXPENSE_COLORS[idx % EXPENSE_COLORS.length], opacity: activeCategory || selectedMetric ? (active ? 1 : 0.25) : 1 }} /></div></button>;
                  })}
                </div>
              )}

              <div className="space-y-2 pt-1.5">
                {categories.map((cat, idx) => {
                  const active = isCategoryActive(cat.name);
                  const dimmed = Boolean(activeCategory || selectedMetric) && !active;
                  const activeHighlight =
                    idx === 0
                      ? "bg-brand-soft/80 border-brand-border ring-1 ring-brand-border/70 shadow-xs"
                      : idx === 1
                      ? "bg-amber-50/90 border-amber-300 ring-1 ring-amber-300/70 shadow-xs"
                      : "bg-blue-50/90 border-blue-300 ring-1 ring-blue-300/70 shadow-xs";
                  return (
                    <button
                      key={cat.name}
                      type="button"
                      onClick={() => setActiveCategory((prev) => (prev === cat.name ? null : cat.name))}
                      className={`w-full flex items-center justify-between text-xs py-2.5 px-3 rounded-2xl border transition-all duration-150 cursor-pointer select-none ${
                        active
                          ? activeHighlight
                          : dimmed
                          ? "opacity-55 bg-neutral-50/80 border-neutral-200/70 hover:opacity-100 hover:bg-neutral-100 hover:border-neutral-300"
                          : "bg-[#F8FAFC] hover:bg-neutral-100 border-neutral-200/90 hover:border-neutral-300 shadow-2xs hover:shadow-xs"
                      }`}
                    >
                      <span className="flex items-center gap-2.5 min-w-0">
                        <span
                          className="w-2.5 h-2.5 rounded-full shrink-0 shadow-2xs"
                          style={{ backgroundColor: EXPENSE_COLORS[idx % EXPENSE_COLORS.length] }}
                        />
                        <span className="text-neutral-800 font-medium truncate">{cat.name}</span>
                      </span>
                      <span className="font-mono font-medium text-neutral-900 flex items-center gap-1.5 shrink-0">
                        <span>{formatGarageCurrency(cat.cost)}</span>
                        <span className="text-[10px] text-neutral-500 bg-white border border-neutral-200/80 px-1.5 py-0.5 rounded-full">
                          {cat.percent}%
                        </span>
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Viral Ownership Summary Card */}
            <div
              id="ownership-summary-card"
              className="p-4 rounded-3xl bg-gradient-to-br from-white via-[#F8FAFC] to-[#FEF2F2] dark:from-[#0f172a] dark:via-[#17202e] dark:to-[#1e1b24] text-neutral-900 dark:text-white border border-neutral-200/90 dark:border-slate-700/70 shadow-md space-y-3"
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="text-[10px] font-bold uppercase tracking-wider text-brand-strong dark:text-amber-400 flex items-center gap-1">
                    <Sparkles className="w-3 h-3" />
                    <span>Итоги владения авто</span>
                  </div>
                  <h3 className="text-sm font-black mt-0.5 leading-snug text-neutral-900 dark:text-white">
                    Сколько реально обходится {vehicle.make} {vehicle.model}
                  </h3>
                </div>
                <span className="px-2.5 py-0.5 rounded-full bg-brand-strong text-white font-mono text-[10px] font-bold shrink-0 shadow-sm shadow-brand-strong/25">
                  {ownershipSummary.costPerKm.toFixed(2)} ₽/{distanceUnitLabel()}
                </span>
              </div>

              <div className="grid grid-cols-3 gap-2 text-center">
                <div className="rounded-2xl bg-white/95 dark:bg-white/5 border border-neutral-200/80 dark:border-white/10 p-2 shadow-2xs">
                  <div className="text-[10px] text-neutral-500 dark:text-slate-400">Всего</div>
                  <div className="text-xs font-black font-mono mt-0.5 text-emerald-600 dark:text-emerald-400">
                    {formatGarageCurrency(ownershipSummary.grandTotal)}
                  </div>
                </div>
                <div className="rounded-2xl bg-white/95 dark:bg-white/5 border border-neutral-200/80 dark:border-white/10 p-2 shadow-2xs">
                  <div className="text-[10px] text-neutral-500 dark:text-slate-400">За 1 000 км</div>
                  <div className="text-xs font-black font-mono mt-0.5 text-neutral-900 dark:text-white">
                    {formatGarageCurrency(ownershipSummary.costPer1000Km)}
                  </div>
                </div>
                <div className="rounded-2xl bg-white/95 dark:bg-white/5 border border-neutral-200/80 dark:border-white/10 p-2 shadow-2xs">
                  <div className="text-[10px] text-neutral-500 dark:text-slate-400">Главная статья</div>
                  <div className="text-[11px] font-bold mt-0.5 text-amber-700 dark:text-amber-300 truncate">
                    {ownershipSummary.topCategoryLabel}
                  </div>
                </div>
              </div>

              <div className="text-[11px] text-neutral-600 dark:text-slate-300 flex items-center justify-between border-t border-neutral-200/80 dark:border-white/10 pt-2">
                <span>Окно пробега: {formatDistance(ownershipSummary.trackedMileage)}</span>
                <span className="font-mono font-medium">
                  {ownershipSummary.fuelCount} АЗС • {ownershipSummary.serviceCount} СТО
                </span>
              </div>

              <button
                id="copy-ownership-summary-btn"
                type="button"
                onClick={() => {
                  void navigator.clipboard?.writeText(ownershipSummary.shareText);
                  setCopiedOwnership(true);
                  setTimeout(() => setCopiedOwnership(false), 3000);
                }}
                className="w-full py-2.5 px-3 rounded-xl bg-brand-strong hover:bg-brand text-white dark:bg-white dark:text-neutral-900 dark:hover:bg-neutral-100 text-xs font-extrabold flex items-center justify-center gap-1.5 transition cursor-pointer shadow-md shadow-brand-strong/20 active:scale-98"
              >
                {copiedOwnership ? <Check className="w-3.5 h-3.5 text-white dark:text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copiedOwnership ? "Карточка скопирована для соцсетей!" : "Поделиться итогами (TikTok / Telegram)"}</span>
              </button>
            </div>

          </div>
        )}

        {/* TAB 2: FUEL LOG */}
        {activeTab === "fuel_log" && (
          <div className="space-y-2.5">
            {vehicleFuel.length > 0 && onAddFuel && (
              <div className="flex items-center justify-between px-1 pb-1">
                <span className="text-xs font-bold text-neutral-600">Все заправки ({vehicleFuel.length})</span>
                <button
                  type="button"
                  onClick={onAddFuel}
                  className="px-3 py-1.5 rounded-xl bg-brand-strong hover:bg-brand-hover active:bg-brand-border text-white text-xs font-bold flex items-center gap-1.5 transition-all duration-150 cursor-pointer shadow-2xs hover:shadow-xs active:scale-95"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Добавить заправку</span>
                </button>
              </div>
            )}
            {vehicleFuel.length === 0 ? (
              <div className="p-8 text-center bg-white rounded-3xl border border-neutral-200/90 shadow-xs space-y-2">
                <Fuel className="w-8 h-8 text-neutral-400 mx-auto" />
                <div className="text-xs font-bold text-neutral-700">
                  Нет записей заправок
                </div>
                <p className="text-[11px] text-neutral-500">
                  Фиксируйте каждую заправку для точного расчета расхода топлива
                </p>
                <button
                  onClick={onAddFuel}
                  className="mt-2 px-3 py-1.5 rounded-xl bg-neutral-100 hover:bg-neutral-200 text-neutral-800 text-xs font-bold cursor-pointer"
                >
                  + Добавить заправку
                </button>
              </div>
            ) : (
              vehicleFuel.map((record) => (
                <div
                  key={record.id}
                  className="relative overflow-hidden rounded-3xl border border-neutral-200/90 hover:border-neutral-300 shadow-xs hover:shadow-md transition-all duration-150"
                  onTouchStart={(event) => { swipeStartX.current = event.touches[0]?.clientX ?? null; }}
                  onTouchEnd={(event) => {
                    const startX = swipeStartX.current;
                    const endX = event.changedTouches[0]?.clientX ?? startX ?? 0;
                    if (startX !== null && startX - endX > 45 && onDeleteFuel) setSwipedRecordId(record.id);
                    if (startX !== null && endX - startX > 45) setSwipedRecordId(null);
                    swipeStartX.current = null;
                  }}
                >
                  {onDeleteFuel && (
                    <button type="button" aria-label="Удалить запись о заправке" onClick={() => { onDeleteFuel(record.id); setSwipedRecordId(null); }} className="absolute inset-y-0 right-0 w-20 bg-brand-strong hover:bg-brand-hover active:bg-brand-border text-white flex flex-col items-center justify-center gap-1 text-[10px] font-bold cursor-pointer transition-colors">
                      <Trash2 className="w-4 h-4" />
                      <span>Удалить</span>
                    </button>
                  )}
                  <div className={`relative z-10 p-3.5 bg-white transition-transform duration-200 space-y-2 ${swipedRecordId === record.id ? "-translate-x-20" : "translate-x-0"}`}>
                  <div className="flex items-start justify-between">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="text-[9px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded-md bg-brand-soft-strong text-brand-hover border border-brand-border">
                          {record.fuelType || "АИ-95"}
                        </span>
                        <span className="text-xs font-bold text-neutral-900">
                          {record.station || "АЗС"}
                        </span>
                      </div>
                      <div className="text-[10px] text-neutral-500 mt-1 font-mono flex items-center gap-1.5">
                        <Calendar className="w-3 h-3" />
                        <span>{record.date}</span>
                        <span>•</span>
                        <span>{record.mileage.toLocaleString("ru-RU")} км</span>
                      </div>
                    </div>

                    <div className="flex items-start gap-2 text-right">
                      <div>
                        <div className="text-xs font-mono font-bold text-neutral-900">
                          {formatGarageCurrency(record.totalCost)}
                        </div>
                        <div className="text-[10px] text-neutral-500 font-mono">
                          {formatVolume(record.liters)} по {formatGarageCurrency(record.pricePerLiter)}/{volumeUnitLabel()}
                        </div>
                      </div>
                      {onDeleteFuel && (
                        <button
                          type="button"
                          aria-label="Удалить запись о заправке"
                          title="Удалить запись"
                          onClick={() => { onDeleteFuel(record.id); setSwipedRecordId(null); }}
                          className="w-8 h-8 rounded-xl bg-neutral-100 hover:bg-red-100 text-neutral-400 hover:text-red-600 border border-neutral-200 hover:border-red-300 flex items-center justify-center transition-all duration-150 cursor-pointer active:scale-90 shadow-2xs hover:shadow-sm group/del"
                        >
                          <Trash2 className="w-3.5 h-3.5 group-hover/del:scale-110 transition-transform" />
                        </button>
                      )}
                    </div>
                  </div>

                  {record.calculatedConsumption && (
                    <div className="pt-1.5 border-t border-neutral-100 flex items-center justify-between text-[11px]">
                      <span className="text-neutral-500">Расход по этой заправке:</span>
                      <span className="font-mono font-bold text-emerald-600 flex items-center gap-1">
                        <Droplet className="w-3 h-3" />
                        {formatConsumption(record.calculatedConsumption ?? 0)}
                      </span>
                    </div>
                  )}
                  </div>
                </div>
              ))
            )}
          </div>
        )}
      </div>
    </div>
  );
};
