export const DIAGNOSTIC_CONDITION_CHIPS = [
  "На холодную",
  "На горячую",
  "На холостом ходу",
  "При разгоне",
  "На скорости",
  "После ремонта / заправки",
] as const;

export interface ObdCodeEntry {
  code: string;
  system: string;
  meaning: string;
  urgency: "high" | "medium" | "low";
  safetyNote: string;
  causes: string[];
  checks: string[];
  searchKeywords: string;
}

const OBD_DICTIONARY: Record<string, Omit<ObdCodeEntry, "code">> = {
  P0101: {
    system: "Впуск / ДМРВ (MAF)",
    meaning: "Выход сигнала датчика массового расхода воздуха (MAF) из допустимого диапазона",
    urgency: "medium",
    safetyNote: "Двигатель может терять тягу и расходовать больше топлива; резкие обгоны нежелательны.",
    causes: [
      "Загрязнение чувствительного элемента ДМРВ или забитый воздушный фильтр",
      "Подсос неучтённого воздуха после ДМРВ (трещина патрубка, хомут)",
    ],
    checks: [
      "Осмотреть гофру впуска от фильтра до дросселя на трещины и подсос воздуха",
      "Проверить состояние воздушного фильтра и разъём ДМРВ",
    ],
    searchKeywords: "air filter intake sensor ДМРВ воздушный фильтр",
  },
  P0115: {
    system: "Охлаждение / ДТОЖ",
    meaning: "Неисправность цепи датчика температуры охлаждающей жидкости (ECT)",
    urgency: "high",
    safetyNote: "При неверном сигнале температуры можно пропустить перегрев двигателя или отказ вентилятора.",
    causes: ["Обрыв/окисление контакта датчика ОЖ", "Неисправность самого датчика температуры или термостата"],
    checks: ["Проверить уровень антифриза (на холодную) и разъём ДТОЖ", "Сравнить показания температуры ОЖ по сканеру с реальным прогревом"],
    searchKeywords: "coolant antifreeze temperature термостат антифриз охлаждение",
  },
  P0118: {
    system: "Охлаждение / ДТОЖ",
    meaning: "Высокий уровень сигнала датчика температуры охлаждающей жидкости",
    urgency: "high",
    safetyNote: "Возможен перегрев или включение вентиляторов на максимум и затруднённый пуск.",
    causes: ["Обрыв провода/фишки ДТОЖ", "Замыкание или отказ датчика температуры ОЖ"],
    checks: ["Проверить уровень антифриза на остывшем моторе", "Прозвонить разъём ДТОЖ и проследить температуру по OBD"],
    searchKeywords: "coolant antifreeze overheating антифриз охлаждение",
  },
  P0128: {
    system: "Охлаждение / Термостат",
    meaning: "Температура охлаждающей жидкости ниже температуры открытия термостата",
    urgency: "low",
    safetyNote: "Обычно не опасно мгновенно, но мотор недогревается и растёт износ/расход топлива.",
    causes: ["Заклинивание термостата в открытом положении", "Заниженные показания датчика температуры ОЖ"],
    checks: ["Проверить температуру прогрева верхнего/нижнего патрубков радиатора", "Проверить уровень антифриза"],
    searchKeywords: "thermostat coolant термостат антифриз",
  },
  P0171: {
    system: "Топливная смесь (Бедная)",
    meaning: "Слишком бедная топливовоздушная смесь (Банк 1)",
    urgency: "medium",
    safetyNote: "Бедная смесь повышает температуру в цилиндрах и вызывает детонацию под нагрузкой.",
    causes: [
      "Подсос воздуха во впуске или через клапан ВКГ (PCV) / вакуумные шланги",
      "Снижение давления топлива (насос, фильтр) или загрязнение форсунок / ДМРВ",
    ],
    checks: [
      "Проверить впуск дымогенератором или осмотреть вакуумные шланги и гофру",
      "Оценить долгосрочные топливные коррекции (LTFT) и давление в топливной рампе",
    ],
    searchKeywords: "fuel filter pump vacuum pressure топливный фильтр впуск",
  },
  P0172: {
    system: "Топливная смесь (Богатая)",
    meaning: "Слишком богатая топливовоздушная смесь (Банк 1)",
    urgency: "medium",
    safetyNote: "Повышенный расход и риск быстрого выхода из строя катализатора.",
    causes: ["Забитый воздушный фильтр или врущий ДМРВ", "Подтекающие форсунки или зависший клапан продувки адсорбера"],
    checks: ["Осмотреть воздушный фильтр и свечи зажигания на чёрный нагар", "Проверить герметичность клапана EVAP и форсунок"],
    searchKeywords: "spark plugs air filter fuel injector свечи воздушный фильтр",
  },
  P0300: {
    system: "Зажигание / Цилиндры",
    meaning: "Обнаружены множественные / случайные пропуски воспламенения",
    urgency: "high",
    safetyNote: "Несгоревшее топливо быстро разрушает катализатор; при мигающем Check Engine движение следует ограничить.",
    causes: [
      "Износ свечей зажигания или пробой катушек/проводов",
      "Некачественное топливо, подсос воздуха или падение давления в рампе",
    ],
    checks: [
      "Проверить состояние свечей зажигания, зазоры и следы пробоя на катушках",
      "Считать счётчик пропусков по цилиндрам и давление топлива",
    ],
    searchKeywords: "spark plug ignition coil свечи зажигания катушка",
  },
  P0420: {
    system: "Выхлоп / Катализатор",
    meaning: "Низкая эффективность каталитического нейтрализатора (Банк 1)",
    urgency: "low",
    safetyNote: "Срочной угрозы на ходу обычно нет, но при разрушении сот катализатора возможна потеря тяги и задиры.",
    causes: [
      "Естественное старение или оплавление катализатора",
      "Неисправность заднего лямбда-зонда или негерметичность выпуска до катализатора",
    ],
    checks: [
      "Сравнить осциллограммы первого и второго кислородных датчиков",
      "Проверить выхлопной тракт на сечение и осмотреть катализатор эндоскопом",
    ],
    searchKeywords: "catalyst exhaust oxygen sensor свечи масло расход",
  },
  P0500: {
    system: "Трансмиссия / Датчик скорости",
    meaning: "Неисправность датчика скорости автомобиля (VSS / ABS)",
    urgency: "medium",
    safetyNote: "Возможны некорректные переключения АКПП/вариатора и отказ систем ABS/ESP.",
    causes: ["Обрыв цепи/разъёма колёсного датчика ABS или датчика скорости КПП", "Загрязнение магнитного кольца ступицы"],
    checks: ["Проверить ошибки по блоку ABS и показания скорости каждого колеса", "Осмотреть проводку датчиков скорости"],
    searchKeywords: "transmission sensor abs speed трансмиссия датчик скорости",
  },
  P0700: {
    system: "Трансмиссия (АКПП / CVT)",
    meaning: "Общий запрос неисправности от блока управления трансмиссией (TCM)",
    urgency: "high",
    safetyNote: "КПП может перейти в аварийный режим; не затягивайте с проверкой уровня и ошибок TCM.",
    causes: ["В памяти блока TCM сохранена конкретная ошибка соленоида, давления или перегрева ATF/CVT", "Старая/недостаточная жидкость КПП"],
    checks: [
      "Считать коды непосредственно из блока TCM (P07xx/P27xx), т.к. P0700 — лишь общий флаг",
      "Проверить уровень, цвет и запах трансмиссионной жидкости, а также отсутствие течей",
    ],
    searchKeywords: "transmission fluid atf cvt трансмиссия масло вариатор акпп",
  },
  C0035: {
    system: "Тормоза / ABS",
    meaning: "Неисправность цепи переднего левого датчика скорости колеса ABS",
    urgency: "high",
    safetyNote: "При горящей лампе ABS/ESP антиблокировочная система может быть отключена на скользком покрытии.",
    causes: ["Повреждение провода/разъёма датчика ABS у ступицы", "Люфт ступичного подшипника или загрязнение задающего кольца"],
    checks: ["Проверить целостность жгута датчика ABS в арке колеса", "Проверить люфт переднего ступичного подшипника"],
    searchKeywords: "brake abs wheel bearing тормозная система тормоз",
  },
  U0100: {
    system: "CAN-шина / Электроника",
    meaning: "Потеря связи с блоком управления двигателем (ECM/PCM)",
    urgency: "high",
    safetyNote: "Риск внезапного отказа запуска или перехода авто в аварийный режим.",
    causes: ["Слабый заряд АКБ, окисление клемм массы или предохранителей ECM", "Повреждение или окисление проводов CAN-шины"],
    checks: ["Проверить напряжение АКБ, клеммы, точки массы на кузове и силовые предохранители", "Считать ошибки связи во всех остальных блоках"],
    searchKeywords: "fuse battery fusebox предохранитель аккумулятор",
  },
};

const OBD_REGEX = /\b([PCBU][0-9A-F]{4})\b/gi;

export function extractObdCodes(text: string, explicitCodes?: unknown): string[] {
  const collected = new Set<string>();
  const scanString = (raw: string) => {
    for (const match of raw.toUpperCase().matchAll(OBD_REGEX)) {
      if (match[1]) collected.add(match[1]);
    }
  };

  if (typeof text === "string") scanString(text);
  if (Array.isArray(explicitCodes)) {
    for (const item of explicitCodes.slice(0, 10)) {
      if (typeof item === "string") scanString(item);
    }
  } else if (typeof explicitCodes === "string") {
    scanString(explicitCodes);
  }
  return Array.from(collected).slice(0, 8);
}

export function parseObdCodesFromInput(text: string, extraText = ""): string[] {
  return extractObdCodes(text, extraText);
}

function resolveSingleObdCode(code: string): ObdCodeEntry {
  const upper = code.toUpperCase();
  if (OBD_DICTIONARY[upper]) {
    return { code: upper, ...OBD_DICTIONARY[upper] };
  }
  if (/^P030[1-9A-C]$/.test(upper)) {
    const cyl = upper.slice(4);
    return {
      code: upper,
      system: `Зажигание / Цилиндр ${cyl}`,
      meaning: `Пропуски воспламенения в цилиндре ${cyl}`,
      urgency: "high",
      safetyNote: "При мигающем Check Engine не нагружайте мотор — возможен перегрев и оплавление катализатора.",
      causes: [
        `Неисправность свечи зажигания или катушки в цилиндре ${cyl}`,
        `Проблема топливной форсунки или компрессии в цилиндре ${cyl}`,
      ],
      checks: [
        `Поменять местами катушку зажигания цилиндра ${cyl} с соседним и проверить, перейдёт ли код ошибки`,
        `Осмотреть свечу цилиндра ${cyl} и проверить разъём форсунки`,
      ],
      searchKeywords: "spark plug ignition coil свечи зажигания",
    };
  }
  if (upper.startsWith("P07") || upper.startsWith("P08") || upper.startsWith("P27")) {
    return {
      code: upper,
      system: "Трансмиссия (P07xx/P27xx)",
      meaning: `Код неисправности трансмиссии / гидроблока ${upper}`,
      urgency: "high",
      safetyNote: "Во избежание перегрева и дорогого износа фрикционов избегайте пробуксовки и буксировки.",
      causes: ["Низкий уровень или деградация жидкости КПП", "Сбой датчика давления/скорости или соленоида гидроблока"],
      checks: ["Проверить уровень/температуру и состояние жидкости КПП по регламенту авто", "Выполнить профильную компьютерную диагностику блока TCM"],
      searchKeywords: "transmission fluid cvt atf трансмиссия вариатор",
    };
  }
  const prefix = upper[0];
  const systemMap: Record<string, { system: string; urgency: "high" | "medium" | "low"; keywords: string }> = {
    P: { system: "Силовой агрегат (Двигатель / КПП)", urgency: "medium", keywords: "engine oil spark maintenance" },
    C: { system: "Шасси (ABS / ESP / Рулевое)", urgency: "high", keywords: "brake abs suspension steering тормоз" },
    B: { system: "Кузовная электроника / Подушки / Климат", urgency: "medium", keywords: "fuse battery airbag климат предохранитель" },
    U: { system: "Сетевая шина CAN / Связь блоков", urgency: "high", keywords: "battery fuse can bus аккумулятор предохранитель" },
  };
  const group = systemMap[prefix] ?? systemMap.P;
  return {
    code: upper,
    system: group.system,
    meaning: `Код неисправности ${upper} (${group.system})`,
    urgency: group.urgency,
    safetyNote: group.urgency === "high"
      ? "Код относится к критическим системам безопасности или связи блоков; проверьте авто до дальней поездки."
      : "Требуется считывание стоп-кадра (Freeze Frame) и проверка по заводской таблице DTC для вашей модели.",
    causes: ["Постоянная или спорадическая неисправность в узле/цепи кода " + upper, "Просадка напряжения АКБ или окисление разъёма"],
    checks: ["Сохранить стоп-кадр (Freeze Frame) сканером перед сбросом ошибки", "Сверить точную расшифровку " + upper + " по сервис-мануалу вашей марки"],
    searchKeywords: group.keywords,
  };
}

export function lookupObdCodes(codes: string[]): ObdCodeEntry[] {
  return codes.map(resolveSingleObdCode);
}
