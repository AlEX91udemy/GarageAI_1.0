import React, { useState } from "react";
import {
  Car,
  Gauge,
  CalendarCheck,
  Wrench,
  Sparkles,
  ArrowRight,
  Check,
} from "lucide-react";

interface OnboardingScreenProps {
  onComplete: () => void;
}

export const OnboardingScreen: React.FC<OnboardingScreenProps> = ({ onComplete }) => {
  const [currentStep, setCurrentStep] = useState(0);

  const steps = [
    {
      title: "Your Digital Garage",
      subtitle: "Ваш цифровой гараж",
      description:
        "Единое защищенное пространство для всех ваших автомобилей: пробеги, документы, технические паспорта и состояние узлов всегда под рукой.",
      badge: "Шаг 1 из 5",
      icon: <Car className="w-12 h-12 text-brand-strong dark:text-brand-on-dark" />,
      tag: "Мультиавтопарк",
      color: "from-brand/10 to-white dark:from-brand/20 dark:to-[#17202e]",
      accent: "border-brand/25 dark:border-brand/30",
    },
    {
      title: "Know your car",
      subtitle: "Знайте каждую деталь",
      description:
        "Следите за реальным здоровьем мотора, вариатора, подвески и тормозов. Интеллектуальный расчет стоимости 1 км владения.",
      badge: "Шаг 2 из 5",
      icon: <Gauge className="w-12 h-12 text-neutral-700 dark:text-slate-200" />,
      tag: "Телеметрия",
      color: "from-neutral-100 to-white dark:from-[#1c2637] dark:to-[#17202e]",
      accent: "border-neutral-200 dark:border-[#243044]",
    },
    {
      title: "Never miss maintenance",
      subtitle: "Никаких пропущенных ТО",
      description:
        "Заводские регламенты автопроизводителей, предиктивные напоминания по пробегу и точный журнал замен с артикулами и брендами.",
      badge: "Шаг 3 из 5",
      icon: <CalendarCheck className="w-12 h-12 text-neutral-700 dark:text-slate-200" />,
      tag: "Регламент ТО",
      color: "from-neutral-100 to-white dark:from-[#1c2637] dark:to-[#17202e]",
      accent: "border-neutral-200 dark:border-[#243044]",
    },
    {
      title: "Build and track projects",
      subtitle: "Ведите тюнинг-проекты",
      description:
        "Управляйте этапами доработок, бюджетом, фотосравнением «До и После», списком заказанных деталей и таймлайном создания вашего авто.",
      badge: "Шаг 4 из 5",
      icon: <Wrench className="w-12 h-12 text-neutral-700 dark:text-slate-200" />,
      tag: "Тюнинг и кастом",
      color: "from-neutral-100 to-white dark:from-[#1c2637] dark:to-[#17202e]",
      accent: "border-neutral-200 dark:border-[#243044]",
    },
    {
      title: "AI understands your car",
      subtitle: "AI понимает ваш авто",
      description:
        "Встроенный Garage AI анализирует историю заказ-нарядов, ошибки OBD-II, симптомы стуков и выявляет скрытые риски до поломки.",
      badge: "Шаг 5 из 5",
      icon: <Sparkles className="w-12 h-12 text-brand-strong dark:text-brand-on-dark" />,
      tag: "Garage AI",
      color: "from-brand/10 to-white dark:from-brand/20 dark:to-[#17202e]",
      accent: "border-brand/25 dark:border-brand/30",
    },
  ];

  const current = steps[currentStep];

  const handleNext = () => {
    if (currentStep < steps.length - 1) {
      setCurrentStep((prev) => prev + 1);
    } else {
      onComplete();
    }
  };

  return (
    <div className="flex flex-col justify-between h-full w-full bg-[#F4F5F8] dark:bg-[#0d131d] text-neutral-900 dark:text-white p-6 pb-8 select-none">
      {/* Top bar with skip button */}
      <div className="flex items-center justify-between pt-4">
        <div className="flex items-center gap-1.5">
          <img src="/garage-ai-mark.png" alt="" className="w-6 h-6 rounded-md" />
          <span className="text-xs font-bold text-neutral-700 dark:text-slate-300">Garage AI</span>
        </div>

        <button
          onClick={onComplete}
          className="text-xs font-medium text-neutral-500 dark:text-slate-400 hover:text-neutral-900 dark:hover:text-white px-2 py-1 rounded-md transition cursor-pointer"
        >
          Пропустить
        </button>
      </div>

      {/* Main card illustration */}
      <div className="my-auto flex flex-col items-center text-center px-2">
        <div
          className={`w-36 h-36 rounded-3xl bg-gradient-to-b ${current.color} border ${current.accent} flex items-center justify-center shadow-sm mb-8 relative transition-all duration-300`}
        >
          {current.icon}
          <div className="absolute -bottom-3 px-3 py-1 rounded-full bg-white dark:bg-[#17202e] border border-neutral-200 dark:border-[#243044] text-[10px] font-bold text-neutral-700 dark:text-slate-300 tracking-wide uppercase shadow-2xs">
            {current.tag}
          </div>
        </div>

        <div className="text-[11px] font-semibold text-neutral-500 dark:text-slate-400 uppercase tracking-widest mb-1.5">
          {current.badge}
        </div>

        <h2 className="text-2xl font-black tracking-tight text-neutral-900 dark:text-white mb-1">
          {current.title}
        </h2>
        <div className="text-sm font-semibold text-brand-strong dark:text-brand-on-dark mb-3">
          {current.subtitle}
        </div>

        <p className="text-xs text-neutral-600 dark:text-slate-400 leading-relaxed max-w-xs">
          {current.description}
        </p>
      </div>

      {/* Bottom controls */}
      <div className="flex flex-col gap-4">
        {/* Step indicators */}
        <div className="flex items-center justify-center gap-1.5">
          {steps.map((_, idx) => (
            <button
              key={idx}
              onClick={() => setCurrentStep(idx)}
              className={`h-1.5 rounded-full transition-all cursor-pointer ${
                idx === currentStep
                  ? "w-7 bg-brand"
                  : "w-1.5 bg-neutral-300 dark:bg-[#243044] hover:bg-neutral-400 dark:hover:bg-slate-600"
              }`}
            />
          ))}
        </div>

        {/* CTA Button */}
        <button
          onClick={handleNext}
          className="w-full py-3.5 px-5 rounded-2xl bg-gradient-to-r from-brand-strong to-brand hover:from-brand hover:to-brand-strong text-white font-bold text-sm flex items-center justify-center gap-2 shadow-lg shadow-brand-strong/30 active:scale-[0.98] transition cursor-pointer"
        >
          <span>{currentStep === steps.length - 1 ? "Войти в Гараж" : "Продолжить"}</span>
          <ArrowRight className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
};
