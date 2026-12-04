export interface EstimateWorkItem {
  description?: string;
  cost?: number;
}

export interface EstimatePartItem {
  name?: string;
  brand?: string;
  partNumber?: string;
  quantity?: number;
  unitPrice?: number;
  price?: number;
}

export interface EstimateAuditInput {
  title?: string;
  serviceCenter?: string;
  totalCost?: number;
  laborCost?: number;
  works?: EstimateWorkItem[];
  parts?: EstimatePartItem[];
}

export interface EstimateAuditFinding {
  id: string;
  severity: "warning" | "info";
  title: string;
  detail: string;
  amountRub?: number;
}

export interface EstimateAuditReport {
  status: "clean" | "attention";
  findings: EstimateAuditFinding[];
  questionsForAdvisor: string[];
  calculatedItemsTotal: number;
  unexplainedDiffRub: number;
  flaggedUpsellRub: number;
  summaryText: string;
}

const UPSELL_PATTERNS: Array<{
  id: string;
  regex: RegExp;
  title: string;
  reason: string;
  question: string;
}> = [
  {
    id: "upsell-injector-flush",
    regex: /(промывк[аи]\s+(инжектор|форсунок|топливн|дроссел)|раскоксовк)/i,
    title: "Профилактическая промывка без симптомов",
    reason:
      "Промывка форсунок или дроссельной заслонки часто включается в стандартное ТО без предварительной диагностики и коррекций топливной смеси.",
    question:
      "Какие показания топливных коррекций или коды ошибок подтверждают необходимость промывки именно сейчас?",
  },
  {
    id: "upsell-hinges-grease",
    regex: /(смазк[аи]\s+(петель|замков|клемм|уплотнител)|расходн(ые|ых)\s+материал(ы|ов)\s+цеха|мелкосрочн|ветошь)/i,
    title: "Сервисные мелочи отдельной строкой",
    reason:
      "Смазка петель, клемм и «расходные материалы цеха» нередко добавляются автоматически к каждому заказ-наряду.",
    question:
      "Можно ли исключить необязательную смазку петель и цеховые расходники из сметы?",
  },
  {
    id: "upsell-ac-ozone",
    regex: /(антибактериальн|озонирован|дезинфекц[ия]\s+кондиционер)/i,
    title: "Антибактериальная обработка кондиционера",
    reason:
      "Услуга полезна при появлении запаха, но часто включается в счёт по умолчанию при замене салонного фильтра.",
    question:
      "Обработка испарителя включена по моей заявке или автоматически в пакет ТО?",
  },
  {
    id: "upsell-additives",
    regex: /(присадк[аи]|супротек|кондиционер\s+металла|очиститель\s+клапанов)/i,
    title: "Дополнительные присадки в агрегаты",
    reason:
      "Большинство автопроизводителей не рекомендуют сторонние присадки при использовании сертифицированных масел и топлива.",
    question:
      "Есть ли официальный допуск производителя автомобиля на применение этой присадки?",
  },
];

export function auditServiceEstimate(input: EstimateAuditInput): EstimateAuditReport {
  const works = Array.isArray(input.works) ? input.works : [];
  const parts = Array.isArray(input.parts) ? input.parts : [];
  const findings: EstimateAuditFinding[] = [];
  const questions = new Set<string>();

  const worksSum = works.reduce((sum, w) => {
    const c = Number(w?.cost);
    return sum + (Number.isFinite(c) && c > 0 ? c : 0);
  }, 0);
  const laborCost =
    worksSum > 0
      ? worksSum
      : Number.isFinite(Number(input.laborCost)) && Number(input.laborCost) > 0
      ? Number(input.laborCost)
      : 0;

  const partsSum = parts.reduce((sum, p) => {
    const unit = Number.isFinite(Number(p?.unitPrice))
      ? Number(p?.unitPrice)
      : Number(p?.price);
    const qty = Number.isFinite(Number(p?.quantity)) && Number(p?.quantity) > 0 ? Number(p?.quantity) : 1;
    return sum + (Number.isFinite(unit) && unit > 0 ? unit * qty : 0);
  }, 0);

  const calculatedItemsTotal = Math.round((laborCost + partsSum) * 100) / 100;
  const declaredTotal =
    Number.isFinite(Number(input.totalCost)) && Number(input.totalCost) > 0
      ? Number(input.totalCost)
      : calculatedItemsTotal;

  let flaggedUpsellRub = 0;

  // 1. Check all works and parts against common upsell patterns
  const allLines = [
    ...works.map((w) => ({
      text: (w.description || "").trim(),
      cost: Number.isFinite(Number(w.cost)) && Number(w.cost) > 0 ? Number(w.cost) : 0,
    })),
    ...parts.map((p) => {
      const unit = Number.isFinite(Number(p.unitPrice)) ? Number(p.unitPrice) : Number(p.price);
      const qty = Number.isFinite(Number(p.quantity)) && Number(p.quantity) > 0 ? Number(p.quantity) : 1;
      return {
        text: `${p.name || ""} ${p.brand || ""}`.trim(),
        cost: Number.isFinite(unit) && unit > 0 ? unit * qty : 0,
      };
    }),
  ];
  if (allLines.length === 0 && input.title) {
    allLines.push({ text: input.title, cost: 0 });
  }

  for (const line of allLines) {
    if (!line.text) continue;
    for (const pattern of UPSELL_PATTERNS) {
      if (pattern.regex.test(line.text)) {
        if (!findings.some((f) => f.id === pattern.id)) {
          findings.push({
            id: pattern.id,
            severity: "warning",
            title: `${pattern.title}: «${line.text}»`,
            detail: pattern.reason,
            ...(line.cost > 0 ? { amountRub: line.cost } : {}),
          });
          flaggedUpsellRub += line.cost;
          questions.add(pattern.question);
        }
      }
    }
  }

  // 2. Check for duplicate work descriptions
  const seenWorks = new Map<string, number>();
  for (const work of works) {
    const norm = (work.description || "").trim().toLowerCase().replace(/\s+/g, " ");
    if (!norm) continue;
    seenWorks.set(norm, (seenWorks.get(norm) || 0) + 1);
  }
  for (const [normWork, count] of seenWorks.entries()) {
    if (count > 1) {
      findings.push({
        id: `duplicate-work-${normWork.slice(0, 24)}`,
        severity: "warning",
        title: `Дублирование работы (${count}×): «${normWork}»`,
        detail: "Позиция встречается в заказ-наряде несколько раз. Убедитесь, что слесарная операция не посчитана дважды.",
      });
      questions.add(`Почему операция «${normWork}» указана в заказ-наряде ${count} раза?`);
    }
  }

  // 3. Check arithmetic discrepancy between line items and total
  const unexplainedDiffRub =
    calculatedItemsTotal > 0 && declaredTotal > calculatedItemsTotal + 10
      ? Math.round((declaredTotal - calculatedItemsTotal) * 100) / 100
      : 0;

  if (unexplainedDiffRub > 0) {
    findings.push({
      id: "arithmetic-mismatch",
      severity: "warning",
      title: `Расхождение суммы позиций и итога на ${unexplainedDiffRub.toLocaleString("ru-RU")} ₽`,
      detail: `Сумма распознанных работ и запчастей (${calculatedItemsTotal.toLocaleString("ru-RU")} ₽) меньше итоговой суммы документа (${declaredTotal.toLocaleString("ru-RU")} ₽).`,
      amountRub: unexplainedDiffRub,
    });
    questions.add(
      `За счёт каких позиций итоговая сумма (${declaredTotal.toLocaleString("ru-RU")} ₽) превышает сумму работ и запчастей (${calculatedItemsTotal.toLocaleString("ru-RU")} ₽)?`
    );
  }

  // 4. Check parts without part numbers (OEM/SKU transparency)
  const partsWithoutSku = parts.filter((p) => p?.name && !(p.partNumber || "").trim());
  if (partsWithoutSku.length > 0) {
    findings.push({
      id: "missing-part-numbers",
      severity: "info",
      title: `Не указан артикул у ${partsWithoutSku.length} запчастей`,
      detail:
        "Без каталожного номера (OEM/артикула) сложно сверить бренд детали и защититься от установки более дешёвого аналога.",
    });
    questions.add("Укажите в заказ-наряде точные каталожные артикулы и бренды всех устанавливаемых запчастей.");
  }

  if (questions.size === 0) {
    questions.add("Сохраните старые заменённые детали и упаковку от новых запчастей до выдачи автомобиля.");
    questions.add("Подтвердите срок гарантии на работы и запчасти в печатном заказ-наряде.");
  }

  const status = findings.some((f) => f.severity === "warning") ? "attention" : "clean";
  const potentialSavings = flaggedUpsellRub + unexplainedDiffRub;

  const summaryText = [
    `🔍 AI-Аудит сметы СТО (${input.serviceCenter || "Автосервис"})`,
    `Итого по документу: ${declaredTotal.toLocaleString("ru-RU")} ₽`,
    potentialSavings > 0
      ? `⚠️ Потенциально спорные позиции / расхождение: ${potentialSavings.toLocaleString("ru-RU")} ₽`
      : `✅ Явных навязанных работ и расхождений в сумме не обнаружено`,
    ...findings.map((f) => `• ${f.title}`),
    `Вопросы мастеру: ${Array.from(questions).slice(0, 2).join(" ")}`,
  ].join("\n");

  return {
    status,
    findings,
    questionsForAdvisor: Array.from(questions),
    calculatedItemsTotal,
    unexplainedDiffRub,
    flaggedUpsellRub,
    summaryText,
  };
}

/** Returns up to `limit` newest non-PII service entries for AI context (no costs/VINs). */
export function buildRecentServiceHistory(
  serviceRecords: Array<{ vehicleId: string; date: string; mileage: number; title: string; category?: string }>,
  vehicleId: string,
  limit = 8,
): Array<{ date: string; mileage: number; title: string; category: string }> {
  return [...serviceRecords]
    .filter((r) => r.vehicleId === vehicleId)
    .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime())
    .slice(0, limit)
    .map((r) => ({
      date: r.date,
      mileage: r.mileage,
      title: r.title,
      category: r.category || "Другое",
    }));
}
