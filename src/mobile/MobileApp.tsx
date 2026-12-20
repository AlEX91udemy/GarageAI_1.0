import type { RepairTaskSaveOutcome } from "../utils/diagnosticTasks";
import React, { lazy, Suspense, useLayoutEffect, useState } from "react";
import {
  Vehicle,
  ServiceRecord,
  FuelRecord,
  OemScheduleItem,
  ToFixTask,
  GaragePart,
  ReminderRecord,
  TuningStage,
} from "../types";
import { MobileTab, MobileScreenId, QuickActionType, SyncStatus } from "./types";
import { DarkVariant, ThemeMode, readDarkVariant, saveDarkVariant } from "./theme";
import { readThemePreference, saveThemePreference, applyThemePreference } from "../themePreference";
import { MobileBottomBar } from "./navigation/MobileBottomBar";
import { QuickActionSheet } from "./navigation/QuickActionSheet";

// Core eager screens (first paint & instant tab/profile navigation)
import { SplashScreen } from "./screens/SplashScreen";
import { HomeScreen } from "./screens/HomeScreen";
import { VehicleProfileScreen } from "./screens/VehicleProfileScreen";
import { ServiceScreen } from "./screens/ServiceScreen";
import { ProjectsScreen, TuningProject } from "./screens/ProjectsScreen";
import { ProjectDetailScreen } from "./screens/ProjectDetailScreen";

// Secondary screens code-split with React.lazy to shrink initial MobileApp bundle
const OnboardingScreen = lazy(() => import("./screens/OnboardingScreen").then((m) => ({ default: m.OnboardingScreen })));
const AuthScreen = lazy(() => import("./screens/AuthScreen").then((m) => ({ default: m.AuthScreen })));
const GarageScreen = lazy(() => import("./screens/GarageScreen").then((m) => ({ default: m.GarageScreen })));
const ServiceDetailScreen = lazy(() => import("./screens/ServiceDetailScreen").then((m) => ({ default: m.ServiceDetailScreen })));
const RepairScreen = lazy(() => import("./screens/RepairScreen").then((m) => ({ default: m.RepairScreen })));
const ExpensesScreen = lazy(() => import("./screens/ExpensesScreen").then((m) => ({ default: m.ExpensesScreen })));
const ToFixScreen = lazy(() => import("./screens/ToFixScreen").then((m) => ({ default: m.ToFixScreen })));
const ProblemDetailScreen = lazy(() => import("./screens/ProblemDetailScreen").then((m) => ({ default: m.ProblemDetailScreen })));
const AiDiagnosticsScreen = lazy(() => import("./screens/AiDiagnosticsScreen").then((m) => ({ default: m.AiDiagnosticsScreen })));
const FuelScreen = lazy(() => import("./screens/FuelScreen").then((m) => ({ default: m.FuelScreen })));
const PartsScreen = lazy(() => import("./screens/PartsScreen").then((m) => ({ default: m.PartsScreen })));
const PartDetailScreen = lazy(() => import("./screens/PartDetailScreen").then((m) => ({ default: m.PartDetailScreen })));
const BeforeAfterScreen = lazy(() => import("./screens/BeforeAfterScreen").then((m) => ({ default: m.BeforeAfterScreen })));
const AddEventScreen = lazy(() => import("./screens/AddEventScreen").then((m) => ({ default: m.AddEventScreen })));
const ScanReceiptScreen = lazy(() => import("./screens/ScanReceiptScreen").then((m) => ({ default: m.ScanReceiptScreen })));
const BarcodeScannerScreen = lazy(() => import("./screens/BarcodeScannerScreen").then((m) => ({ default: m.BarcodeScannerScreen })));
const NotificationsScreen = lazy(() => import("./screens/NotificationsScreen").then((m) => ({ default: m.NotificationsScreen })));
const ProfileScreen = lazy(() => import("./screens/ProfileScreen").then((m) => ({ default: m.ProfileScreen })));
const SettingsScreen = lazy(() => import("./screens/SettingsScreen").then((m) => ({ default: m.SettingsScreen })));
import { PrefilledScanData } from "./types";
import { buildNotifications } from "../notifications";
import {
  GARAGE_SETTINGS_CHANGE_EVENT,
  readNotificationPreferences,
  readNotificationReadIds,
  saveNotificationReadIds,
} from "./settings";

// Web modals we can trigger if needed or re-use
import { Smartphone, Monitor } from "lucide-react";
import { EmptyGarageState } from "../components/EmptyGarageState";

interface MobileAppProps {
  variant?: "preview" | "web";
  vehicles: Vehicle[];
  reminders?: ReminderRecord[];
  currentVehicle: Vehicle;
  onSelectVehicle: (v: Vehicle) => void;
  serviceRecords: ServiceRecord[];
  fuelRecords: FuelRecord[];
  oemSchedules: OemScheduleItem[];
  toFixTasks: ToFixTask[];
  garageParts: GaragePart[];
  tuningStages: TuningStage[];
  receiptOwner?: string;
  onSaveScannedReceipt?: (record: ServiceRecord | FuelRecord) => Promise<boolean>;
  onAddServiceRecord: (record: ServiceRecord) => void;
  onDeleteServiceRecord: (id: string) => void;
  onAddFuelRecord: (record: FuelRecord) => void;
  onAddGaragePart: (part: GaragePart) => void;
  onDeleteGaragePart: (id: string) => void;
  onUpdateGaragePart: (part: GaragePart) => void;
  onCreateTuningStage: (stage: TuningStage) => void;
  onUpdateTuningStage: (stage: TuningStage) => void;
  onDeleteTuningStage: (stageId: string) => void;
  onAddToFixTask: (task: ToFixTask) => Promise<RepairTaskSaveOutcome>;
  onToggleToFixStatus: (id: string, currentStatus: string) => void;
  onUpdateMileage: (mileage: number) => void;
  onOpenAddVehicleModal: () => void;
  onOpenDataBackupModal: () => void;
  onSwitchToWebView?: () => void;
  onOpenServiceBookModal?: () => void;
  onOpenRemindersModal?: () => void;
  onOpenAiMechanicModal?: (record?: ServiceRecord) => void;
  onOpenScanReceiptModal?: () => void;
  onOpenScanStsModal?: () => void;
  onOpenScanVehicleDocumentShortcut?: () => void;
  onOpenAddServiceModal?: (data?: Partial<ServiceRecord>) => void;
  onOpenEditVehicleModal?: () => void;
  onApplyVinToVehicle?: (vin: string, matchingVehicleId?: string) => void;
  onUpdateVehicleColor?: (vehicleId: string, color: string) => void;
  onUpdateDrivingConditions?: (vehicleId: string, conditions: "normal" | "severe") => void;
  allowServerManuals?: boolean;
  onAuthSuccess?: () => void;
  syncStatus?: SyncStatus;
  onLogout?: () => void | boolean | Promise<void | boolean>;
  onDeleteFuelRecord?: (id: string) => void;
  onLoadDemoGarage?: () => void;
}

export const MobileApp: React.FC<MobileAppProps> = ({
  variant = "preview",
  vehicles,
  reminders = [],
  currentVehicle,
  onSelectVehicle,
  serviceRecords,
  fuelRecords,
  oemSchedules,
  toFixTasks,
  garageParts,
  tuningStages,
  receiptOwner,
  onSaveScannedReceipt,
  onAddServiceRecord,
  onDeleteServiceRecord,
  onAddFuelRecord,
  onAddGaragePart,
  onDeleteGaragePart,
  onUpdateGaragePart,
  onCreateTuningStage,
  onUpdateTuningStage,
  onDeleteTuningStage,
  onAddToFixTask,
  onToggleToFixStatus,
  onUpdateMileage,
  onOpenAddVehicleModal,
  onOpenDataBackupModal,
  onSwitchToWebView,
  onOpenServiceBookModal,
  onOpenRemindersModal,
  onOpenAiMechanicModal,
  onOpenScanReceiptModal,
  onOpenScanStsModal,
  onOpenScanVehicleDocumentShortcut,
  onOpenAddServiceModal,
  onOpenEditVehicleModal,
  onApplyVinToVehicle,
  onUpdateVehicleColor,
  onUpdateDrivingConditions,
  allowServerManuals = true,
  onAuthSuccess,
  syncStatus = "loading",
  onLogout,
  onDeleteFuelRecord,
  onLoadDemoGarage,
}) => {
  const isWeb = variant === "web";
  // Navigation state
  const [currentScreen, setCurrentScreen] = useState<MobileScreenId>("home");
  const [activeTab, setActiveTab] = useState<MobileTab>("home");
  const [readNotificationIds, setReadNotificationIds] = useState<string[]>(readNotificationReadIds);
  useLayoutEffect(() => {
    saveNotificationReadIds(readNotificationIds);
  }, [readNotificationIds]);
  const [notificationPreferences, setNotificationPreferences] = useState(readNotificationPreferences);
  useLayoutEffect(() => {
    const refreshNotificationPreferences = () => {
      setNotificationPreferences(readNotificationPreferences());
    };
    window.addEventListener(GARAGE_SETTINGS_CHANGE_EVENT, refreshNotificationPreferences);
    return () => window.removeEventListener(GARAGE_SETTINGS_CHANGE_EVENT, refreshNotificationPreferences);
  }, []);
  const generatedNotifications = buildNotifications(currentVehicle, oemSchedules, serviceRecords, toFixTasks, garageParts, reminders)
    .filter((notification) => notification.category === "service" ? notificationPreferences.service : notification.category === "ai" ? notificationPreferences.ai : true);
  const unreadNotifications = generatedNotifications.filter((notification) => !readNotificationIds.includes(notification.id));
  const [isQuickActionOpen, setIsQuickActionOpen] = useState(false);
  const [deviceFrameMode, setDeviceFrameMode] = useState<"frame" | "full">(() => {
    try {
      if (typeof window !== "undefined") {
        const params = new URLSearchParams(window.location.search);
        if (params.get("frame") === "1" || params.get("preview") === "device") {
          return "frame";
        }
      }
    } catch {
      // ignore
    }
    return "full";
  });

  // App color theme state. Light is the default (Photo 2); dark stays a toggle.
  const [themeMode, setThemeMode] = useState<ThemeMode>(readThemePreference);
  const [darkVariant, setDarkVariant] = useState<DarkVariant>(readDarkVariant);

  useLayoutEffect(() => {
    const html = document.documentElement;
    const wasDark = html.classList.contains("dark");
    const wasLight = html.classList.contains("light");
    applyThemePreference(themeMode);
    return () => {
      html.classList.toggle("dark", wasDark);
      html.classList.toggle("light", wasLight);
    };
  }, [themeMode]);

  // Selection states for detail screens
  const [selectedRecord, setSelectedRecord] = useState<ServiceRecord | null>(
    serviceRecords[0] || null
  );
  const [selectedTask, setSelectedTask] = useState<ToFixTask | null>(
    toFixTasks[0] || null
  );
  const [selectedPart, setSelectedPart] = useState<GaragePart | null>(
    garageParts[0] || null
  );
  const [initialQuickActionType, setInitialQuickActionType] = useState<QuickActionType>("service");
  const [prefilledScanData, setPrefilledScanData] = useState<PrefilledScanData | null>(null);

  const handleApplyScanResult = (prefilled: PrefilledScanData) => {
    setPrefilledScanData(prefilled);
    setInitialQuickActionType(prefilled.targetType === "part" ? "part" : "service");
    setCurrentScreen("add_event");
  };

  // Mobile tuning views use the same persisted, per-vehicle stages as the web garage.
  const projectStages = tuningStages.filter((stage) => stage.vehicleId === currentVehicle.id);
  const completedStages = projectStages.filter((stage) => stage.status === "completed").length;
  const mobileProject: TuningProject = {
    id: `tuning-${currentVehicle.id}`,
    vehicleId: currentVehicle.id,
    title: "План доработок",
    category: "Этапы автомобиля",
    status: projectStages.length > 0 && completedStages === projectStages.length
      ? "completed"
      : projectStages.some((stage) => stage.status === "in_progress")
      ? "in_progress"
      : "planning",
    progressPct: projectStages.length > 0 ? Math.round((completedStages / projectStages.length) * 100) : 0,
    spent: projectStages.reduce((total, stage) => total + (stage.actualCost || (stage.status === "completed" ? stage.estimatedBudget : 0)), 0),
    budget: projectStages.reduce((total, stage) => total + stage.estimatedBudget, 0),
    stagesCount: projectStages.length,
    completedStages,
    description: "Этапы тюнинга и запланированные доработки этого автомобиля.",
    updatedAt: "",
  };

  // Handle Bottom Bar Tab changes
  const handleTabChange = (tab: MobileTab) => {
    setActiveTab(tab);
    switch (tab) {
      case "home":
        setCurrentScreen("home");
        break;
      case "vehicle":
        setCurrentScreen("vehicle_profile");
        break;
      case "history":
      case "service":
        setCurrentScreen("service");
        break;
      case "repair":
        setCurrentScreen("repair");
        break;
      case "expenses":
        setCurrentScreen("expenses");
        break;
      case "profile":
        setCurrentScreen("profile");
        break;
      case "garage":
        setCurrentScreen("garage");
        break;
    }
  };

  const navigateTo = (screen: MobileScreenId) => {
    setCurrentScreen(screen);
    // sync bottom tab if relevant
    if (screen === "home") setActiveTab("home");
    else if (screen === "service" || screen === "service_detail") setActiveTab("service");
    else if (screen === "repair") setActiveTab("repair");
    else if (screen === "expenses" || screen === "fuel") setActiveTab("expenses");
    else if (
      screen === "garage" ||
      screen === "parts" ||
      screen === "to_fix" ||
      screen === "projects"
    )
      setActiveTab("garage");
  };

  // Handle Quick Action sheet selections
  const handleSelectQuickAction = (action: QuickActionType) => {
    if (action === "scan_receipt") {
      setCurrentScreen("scan_receipt");
    } else if (action === "scan_barcode") {
      setCurrentScreen("scan_barcode");
    } else if (action === "ai_diagnostics") {
      setCurrentScreen("ai_diagnostics");
    } else if (action === "photo") {
      setCurrentScreen("before_after");
    } else {
      setPrefilledScanData(null);
      setInitialQuickActionType(action);
      setCurrentScreen("add_event");
    }
  };

  // Determine if bottom bar should be displayed
  const showBottomBar = [
    "home",
    "vehicle",
    "vehicle_profile",
    "service",
    "repair",
    "expenses",
    "garage",
    "to_fix",
    "fuel",
    "parts",
    "projects",
    "profile",
  ].includes(currentScreen);

  // Render current screen content
  const renderScreen = () => {
    switch (currentScreen) {
      case "splash":
        return <SplashScreen onFinish={() => setCurrentScreen("onboarding")} />;

      case "onboarding":
        return <OnboardingScreen onComplete={() => setCurrentScreen("home")} />;

      case "auth":
        return <AuthScreen onSuccess={() => setCurrentScreen("home")} />;

      case "home":
        if (vehicles.length === 0 && currentVehicle.id === "empty-garage") {
          return (
            <EmptyGarageState
              isDark={themeMode === "dark"}
              onAddVehicle={onOpenAddVehicleModal}
              onLoadDemoGarage={onLoadDemoGarage}
              onOpenScanReceipt={() => setCurrentScreen("scan_receipt")}
              onOpenScanVehicleDocument={onOpenScanVehicleDocumentShortcut}
              onOpenAiDiagnostics={() => setCurrentScreen("ai_diagnostics")}
            />
          );
        }
        return (
          <HomeScreen
            currentVehicle={currentVehicle}
            allVehicles={vehicles}
            onSelectVehicle={onSelectVehicle}
            serviceRecords={serviceRecords}
            fuelRecords={fuelRecords}
            oemSchedules={oemSchedules}
            toFixTasks={toFixTasks}
            garageParts={garageParts}
            onNavigate={navigateTo}
            onOpenQuickAction={(initialType) => {
              if (initialType) setInitialQuickActionType(initialType);
              setIsQuickActionOpen(true);
            }}
            onOpenNotifications={() => navigateTo("notifications")}
            onOpenProfile={() => {
              navigateTo("profile");
            }}
            onUpdateMileage={onUpdateMileage}
            unreadNotificationsCount={unreadNotifications.length}
            onOpenAddVehicle={onOpenAddVehicleModal}
            onOpenServiceBook={onOpenServiceBookModal}
            onOpenReminders={onOpenRemindersModal}
            onOpenAiMechanic={() => navigateTo("ai_diagnostics")}
            onOpenScanReceipt={() => navigateTo("scan_receipt")}
            onOpenScanVehicleDocument={onOpenScanVehicleDocumentShortcut}
            onOpenAddService={() => {
              setPrefilledScanData(null);
              setInitialQuickActionType("service");
              setCurrentScreen("add_event");
            }}
            themeMode={themeMode}
          />
        );

      case "garage":
        return (
          <GarageScreen
            vehicle={currentVehicle}
            vehicles={vehicles}
            garageParts={garageParts}
            toFixTasks={toFixTasks}
            onSelectVehicle={(veh) => onSelectVehicle?.(veh)}
            onSelectPart={(p) => {
              setSelectedPart(p);
              setCurrentScreen("part_detail");
            }}
            onAddPart={() => {
              setInitialQuickActionType("part");
              setCurrentScreen("add_event");
            }}
            onInstallPart={(part) => {
              onUpdateGaragePart?.({ ...part, status: "installed" });
              onAddServiceRecord?.({
                id: `srv-part-${Date.now()}`,
                vehicleId: currentVehicle.id,
                date: new Date().toISOString().slice(0, 10),
                mileage: currentVehicle.currentMileage,
                title: `Установка запчасти: ${part.brand} ${part.name}`,
                category: part.category || "Подвеска и рулевое",
                totalCost: part.purchasePrice * part.quantity,
                laborCost: 0,
                description: `Деталь со склада гаража (${part.location || "Бокс"}) установлена на автомобиль.`,
                serviceCenter: "Гараж",
                parts: [
                  {
                    id: part.id,
                    name: part.name,
                    brand: part.brand,
                    partNumber: part.partNumber,
                    quantity: part.quantity,
                    unitPrice: part.purchasePrice,
                  },
                ],
              });
            }}
            onSelectTask={(task) => {
              setSelectedTask(task);
              setCurrentScreen("problem_detail");
            }}
            onAddTask={() => {
              setInitialQuickActionType("problem");
              setCurrentScreen("add_event");
            }}
            onToggleTaskStatus={onToggleToFixStatus}
            onOpenAiDiagnostic={() => setCurrentScreen("ai_diagnostics")}
          />
        );

      case "repair":
        return (
          <RepairScreen
            vehicle={currentVehicle}
            schedules={oemSchedules}
            onMarkDone={(item) => {
              onAddServiceRecord?.({
                id: `srv-${Date.now()}`,
                vehicleId: currentVehicle.id,
                date: new Date().toISOString().slice(0, 10),
                mileage: currentVehicle.currentMileage,
                title: item.title,
                category: (item.category as any) || "ТО и замена жидкостей",
                totalCost: 4500,
                laborCost: 1500,
                description: `Выполнен регламент ОЕМ: ${item.title}.`,
                serviceCenter: "Гараж",
                parts: [],
              });
            }}
            onAddScheduleItem={() => {
              setInitialQuickActionType("service");
              setCurrentScreen("add_event");
            }}
            onOpenAiDiagnostic={() => setCurrentScreen("ai_diagnostics")}
          />
        );

      case "expenses":
        return (
          <ExpensesScreen
            vehicle={currentVehicle}
            serviceRecords={serviceRecords}
            fuelRecords={fuelRecords}
            garageParts={garageParts}
            onAddFuel={() => {
              setInitialQuickActionType("fuel");
              setCurrentScreen("add_event");
            }}
            onScanReceipt={() => setCurrentScreen("scan_receipt")}
            onDeleteFuel={onDeleteFuelRecord}
          />
        );

      case "vehicle":
      case "vehicle_profile":
        return (
          <VehicleProfileScreen
            vehicle={currentVehicle}
            onBack={() => setCurrentScreen("home")}
            serviceRecords={serviceRecords}
            fuelRecords={fuelRecords}
            oemSchedules={oemSchedules}
            toFixTasks={toFixTasks}
            garageParts={garageParts}
            onNavigate={navigateTo}
            onOpenAddEvent={() => {
              setInitialQuickActionType("service");
              setCurrentScreen("add_event");
            }}
            onOpenScanReceipt={() => setCurrentScreen("scan_receipt")}
            onOpenScanSts={() => {
              if (typeof onOpenScanStsModal === "function") {
                onOpenScanStsModal();
              } else if (typeof onOpenEditVehicleModal === "function") {
                onOpenEditVehicleModal();
              }
            }}
            onEditVehicle={() => {
              if (typeof onOpenEditVehicleModal === "function") {
                onOpenEditVehicleModal();
              } else if (typeof onOpenAddVehicleModal === "function") {
                onOpenAddVehicleModal();
              }
            }}
            onOpenServiceBook={onOpenServiceBookModal}
            onOpenReminders={onOpenRemindersModal}
            onOpenAiMechanic={onOpenAiMechanicModal}
            onUpdateColor={(color) => {
              if (typeof onUpdateVehicleColor === "function") {
                onUpdateVehicleColor(currentVehicle.id, color);
              }
            }}
            themeMode={themeMode}
            onSelectRecord={(rec) => {
              setSelectedRecord(rec);
              setCurrentScreen("service_detail");
            }}
            onAddServiceRecord={() => {
              setInitialQuickActionType("service");
              setCurrentScreen("add_event");
            }}
            onUpdateDrivingConditions={(conditions) => {
              onUpdateDrivingConditions?.(currentVehicle.id, conditions);
            }}
            allowServerManuals={allowServerManuals}
          />
        );

      case "service":
        return (
          <ServiceScreen
            vehicle={currentVehicle}
            records={serviceRecords}
            oemSchedules={oemSchedules}
            onSelectRecord={(rec) => {
              setSelectedRecord(rec);
              setCurrentScreen("service_detail");
            }}
            onOpenAddService={() => {
              setPrefilledScanData(null);
              setInitialQuickActionType("service");
              setCurrentScreen("add_event");
            }}
            onOpenScanReceipt={() => setCurrentScreen("scan_receipt")}
            onOpenScanBarcode={() => {
              setInitialQuickActionType("service");
              setCurrentScreen("scan_barcode");
            }}
            onMarkOemDone={(item) => {
              onAddServiceRecord?.({
                id: `srv-${Date.now()}`,
                vehicleId: currentVehicle.id,
                date: new Date().toISOString().slice(0, 10),
                mileage: currentVehicle.currentMileage,
                title: item.title,
                category: "ТО и замена жидкостей",
                totalCost: 4500,
                laborCost: 1500,
                description: `Выполнен плановый регламент: ${item.title}. ОЕМ запчасти: ${item.oemPartHint || "Оригинал"}`,
                serviceCenter: "Гараж",
                parts: [],
              });
            }}
          />
        );

      case "service_detail":
        return selectedRecord ? (
          <ServiceDetailScreen
            record={selectedRecord}
            vehicle={currentVehicle}
            onBack={() => setCurrentScreen("service")}
            onDelete={onDeleteServiceRecord}
            onAskMechanic={(record) => onOpenAiMechanicModal?.(record)}
          />
        ) : (
          <div className="p-8 text-center text-white">Запись не найдена</div>
        );

      case "to_fix":
        return (
          <ToFixScreen
            vehicle={currentVehicle}
            tasks={toFixTasks}
            onSelectTask={(t) => {
              setSelectedTask(t);
              setCurrentScreen("problem_detail");
            }}
            onAddTask={() => {
              setInitialQuickActionType("problem");
              setCurrentScreen("add_event");
            }}
            onOpenAiDiagnostic={() => setCurrentScreen("ai_diagnostics")}
            onToggleTaskStatus={onToggleToFixStatus}
          />
        );

      case "problem_detail":
        return selectedTask ? (
          <ProblemDetailScreen
            task={selectedTask}
            vehicle={currentVehicle}
            onBack={() => setCurrentScreen("to_fix")}
            onResolve={(taskId) => {
              onToggleToFixStatus(taskId, selectedTask.status);
            }}
            onScheduleRepair={(task) => {
              setInitialQuickActionType("repair");
              setCurrentScreen("add_event");
            }}
          />
        ) : (
          <div className="p-8 text-center text-white">Проблема не найдена</div>
        );

      case "ai_diagnostics":
        return (
          <AiDiagnosticsScreen
            key={currentVehicle.id}
            vehicle={currentVehicle}
            serviceRecords={serviceRecords}
            fuelRecords={fuelRecords}
            oemSchedules={oemSchedules}
            toFixTasks={toFixTasks}
            onBack={() => setCurrentScreen("home")}
            onAddTask={onAddToFixTask}
            onUpdateDrivingConditions={(conditions) => {
              onUpdateDrivingConditions?.(currentVehicle.id, conditions);
            }}
            allowServerManuals={allowServerManuals}
          />
        );

      case "fuel":
        return (
          <FuelScreen
            vehicle={currentVehicle}
            fuelRecords={fuelRecords}
            onAddFuelRecord={onAddFuelRecord}
            onOpenQuickFuel={() => {
              setInitialQuickActionType("fuel");
              setCurrentScreen("add_event");
            }}
          />
        );

      case "parts":
        return (
          <PartsScreen
            parts={garageParts}
            vehicles={vehicles}
            currentVehicle={currentVehicle}
            onSelectPart={(p) => {
              setSelectedPart(p);
              setCurrentScreen("part_detail");
            }}
            onAddPart={() => {
              setPrefilledScanData(null);
              setInitialQuickActionType("part");
              setCurrentScreen("add_event");
            }}
            onOpenScanBarcode={() => {
              setInitialQuickActionType("part");
              setCurrentScreen("scan_barcode");
            }}
          />
        );

      case "part_detail":
        return selectedPart ? (
          <PartDetailScreen
            part={selectedPart}
            vehicle={currentVehicle}
            onBack={() => setCurrentScreen("parts")}
            onInstall={(part) => {
              onUpdateGaragePart?.({ ...part, status: "installed" });
              onAddServiceRecord?.({
                id: `srv-part-${Date.now()}`,
                vehicleId: currentVehicle.id,
                date: new Date().toISOString().slice(0, 10),
                mileage: currentVehicle.currentMileage,
                title: `Установка запчасти: ${part.brand} ${part.name}`,
                category: part.category || "Подвеска и рулевое",
                totalCost: part.purchasePrice * part.quantity,
                laborCost: 0,
                description: `Деталь со склада гаража (${part.location || "Бокс"}) установлена на автомобиль.`,
                serviceCenter: "Гараж",
                parts: [
                  {
                    id: part.id,
                    name: part.name,
                    brand: part.brand,
                    partNumber: part.partNumber,
                    quantity: part.quantity,
                    unitPrice: part.purchasePrice,
                  },
                ],
              });
            }}
            onDelete={onDeleteGaragePart}
          />
        ) : (
          <div className="p-8 text-center text-white">Запчасть не найдена</div>
        );

      case "projects":
        return (
          <ProjectsScreen
            vehicle={currentVehicle}
            projects={[mobileProject]}
            onSelectProject={() => setCurrentScreen("project_detail")}
            onAddProject={() => setCurrentScreen("project_detail")}
          />
        );

      case "project_detail":
        return (
          <ProjectDetailScreen
            vehicle={currentVehicle}
            stages={projectStages}
            onCreateStage={onCreateTuningStage}
            onUpdateStage={onUpdateTuningStage}
            onDeleteStage={onDeleteTuningStage}
            onBack={() => setCurrentScreen("projects")}
            onOpenBeforeAfter={() => setCurrentScreen("before_after")}
          />
        );

      case "before_after":
        return (
          <BeforeAfterScreen
            key={currentVehicle.id}
            vehicle={currentVehicle}
            onBack={() => setCurrentScreen("vehicle_profile")}
          />
        );

      case "add_event":
        return (
          <AddEventScreen
            vehicle={currentVehicle}
            allVehicles={vehicles}
            garageParts={garageParts}
            initialType={initialQuickActionType}
            initialPrefilledData={prefilledScanData || undefined}
            onBack={() => {
              setPrefilledScanData(null);
              setCurrentScreen(
                initialQuickActionType === "fuel" || initialQuickActionType === "expense"
                  ? "expenses"
                  : initialQuickActionType === "part"
                  ? "parts"
                  : "home"
              );
            }}
            onSaveService={(rec) => {
              setPrefilledScanData(null);
              onAddServiceRecord?.({
                id: `srv-${Date.now()}`,
                vehicleId: currentVehicle.id,
                title: rec.title || "Обслуживание",
                category: rec.category || "ТО и замена жидкостей",
                date: rec.date || new Date().toISOString().slice(0, 10),
                mileage: rec.mileage || currentVehicle.currentMileage,
                totalCost: rec.totalCost || 0,
                laborCost: rec.laborCost || 0,
                description: rec.description || "",
                serviceCenter: rec.serviceCenter || "Сервис",
                parts: rec.parts || [],
                receiptImages: rec.receiptImages || [],
              });
            }}
            onSaveFuel={(f) => {
              setPrefilledScanData(null);
              onAddFuelRecord?.({
                id: `fuel-${Date.now()}`,
                vehicleId: currentVehicle.id,
                date: f.date || new Date().toISOString().slice(0, 10),
                mileage: f.mileage || currentVehicle.currentMileage,
                liters: f.liters || 45,
                pricePerLiter: f.pricePerLiter || 59,
                totalCost: f.totalCost || 2650,
                fuelType: f.fuelType || "АИ-95",
                station: f.station || "Газпромнефть",
                calculatedConsumption: 10.4,
                isFullTank: true,
              });
            }}
            onSaveProblem={async (p) => {
              const outcome = await onAddToFixTask({
                id: `tf-${Date.now()}`,
                vehicleId: currentVehicle.id,
                title: p.title || "Неисправность",
                category: p.category || "Подвеска и рулевое",
                priority: p.priority || "medium",
                estimatedCost: p.estimatedCost,
                description: p.description,
                status: "pending",
              });
              if (outcome === "saved") setPrefilledScanData(null);
              return outcome;
            }}
            onSavePart={(part) => {
              setPrefilledScanData(null);
              onAddGaragePart?.({
                id: `prt-${Date.now()}`,
                vehicleId: currentVehicle.id,
                name: part.name || "Запчасть",
                brand: part.brand || "OEM",
                partNumber: part.partNumber || "SKU-100",
                category: (part.category as any) || "ТО и замена жидкостей",
                quantity: part.quantity || 1,
                purchasePrice: typeof part.purchasePrice === "number" ? part.purchasePrice : 0,
                purchaseDate: new Date().toISOString().slice(0, 10),
                status: "in_stock",
                location: part.location?.trim() || undefined,
              });
            }}
          />
        );

      case "scan_barcode":
        return (
          <BarcodeScannerScreen
            vehicle={currentVehicle}
            allVehicles={vehicles}
            garageParts={garageParts}
            defaultTarget={initialQuickActionType === "part" ? "part" : "service"}
            onBack={() =>
              setCurrentScreen(initialQuickActionType === "part" ? "parts" : "home")
            }
            onApplyResult={handleApplyScanResult}
            onApplyVin={onApplyVinToVehicle}
          />
        );

      case "scan_receipt":
        return (
          <ScanReceiptScreen
            vehicle={currentVehicle}
            serviceRecords={serviceRecords}
            onBack={() => setCurrentScreen("service")}
            key={JSON.stringify([receiptOwner, currentVehicle.id])}
            onConfirmFuel={(rec) => onSaveScannedReceipt ? onSaveScannedReceipt(rec) : Promise.reject(new Error("Сохранение недоступно."))}
            onConfirmRecord={(rec) => onSaveScannedReceipt ? onSaveScannedReceipt(rec) : Promise.reject(new Error("Сохранение недоступно."))}
          />
        );

      case "notifications":
        return (
          <NotificationsScreen
            onBack={() => setCurrentScreen("home")}
            onNavigate={(s) => setCurrentScreen(s)}
            themeMode={themeMode}
            notifications={generatedNotifications}
            readIds={readNotificationIds}
            onMarkRead={(id) => setReadNotificationIds((prev) => [...new Set([...prev, id])])}
            onMarkAllRead={() => setReadNotificationIds((prev) => [...new Set([...prev, ...generatedNotifications.map((notification) => notification.id)])])}
          />
        );

      case "profile":
        return (
          <ProfileScreen
            vehicles={vehicles}
            serviceRecords={serviceRecords}
            garageParts={garageParts}
            onNavigate={(s) => setCurrentScreen(s)}
            onOpenBackup={onOpenDataBackupModal}
            onOpenServiceBook={onOpenServiceBookModal}
            onOpenReminders={onOpenRemindersModal}
            onOpenAddVehicle={onOpenAddVehicleModal}
            onSwitchToWebView={isWeb ? undefined : onSwitchToWebView}
            onLogout={async () => {
              const result = await onLogout?.();
              if (result !== false) setCurrentScreen("profile");
              return result;
            }}
            onAuthSuccess={onAuthSuccess}
            syncStatus={syncStatus}
          />
        );

      case "settings":
        return (
          <SettingsScreen
            onBack={() => setCurrentScreen("profile")}
            themeMode={themeMode}
            onThemeChange={(mode) => {
              setThemeMode(mode);
              saveThemePreference(mode);
            }}
            darkVariant={darkVariant}
            onDarkVariantChange={(variant: DarkVariant) => {
              setDarkVariant(variant);
              saveDarkVariant(variant);
            }}
          />
        );

      default:
        return null;
    }
  };

  return (
    <div
      className={`garage-mobile h-[100dvh] w-full flex flex-col items-center justify-start p-0 overflow-hidden transition-colors ${
        themeMode === "dark"
          ? isWeb
            ? "bg-[#0D131D] text-neutral-100"
            : "bg-[#090d14] text-neutral-100 sm:py-6"
          : isWeb
          ? "bg-[#F4F5F8] text-neutral-900"
          : "bg-[#E6EAF0] text-neutral-900 sm:py-6"
      }`}
    >
      {/* Top Floating Control Bar (Desktop/Preview mode toggle) */}
      {!isWeb && (
      <header
        className={`mobile-preview-controls w-full max-w-[430px] shrink-0 px-3 sm:px-4 py-2 flex items-center justify-between z-40 backdrop-blur-md rounded-2xl mb-2 sm:mb-3 border text-xs transition-colors ${
          themeMode === "dark"
            ? "bg-neutral-900/90 border-neutral-800 text-white shadow-xl"
            : "bg-white/95 border-neutral-200/90 text-neutral-900 shadow-lg shadow-slate-900/5"
        }`}
      >
        <div className="flex items-center gap-2">
          <img src="/garage-ai-mark.png" alt="GarageAI" className="w-6 h-6 rounded-lg object-contain" />
          <span className={`font-bold tracking-tight text-xs ${themeMode === "dark" ? "text-white" : "text-neutral-900"}`}>GarageAI</span>
          <span
            className={`text-[10px] font-mono px-1.5 py-0.5 rounded hidden xs:inline ${
              themeMode === "dark"
                ? "text-neutral-400 bg-neutral-800"
                : "text-neutral-600 bg-neutral-100 border border-neutral-200/80"
            }`}
          >
            iOS / Android
          </span>
        </div>

        <div className="flex items-center gap-1.5">
          {/* Switch to Web view if available */}
          {onSwitchToWebView && (
            <button
              onClick={onSwitchToWebView}
              className={`flex items-center gap-1 px-2.5 py-1 rounded-xl transition cursor-pointer font-semibold text-[11px] ${
                themeMode === "dark"
                  ? "bg-neutral-800 hover:bg-neutral-700 text-neutral-300 hover:text-white"
                  : "bg-neutral-100 hover:bg-neutral-200 text-neutral-700 hover:text-neutral-950 border border-neutral-200/80"
              }`}
              title="Переключиться на Web-версию"
            >
              <Monitor className={`w-3.5 h-3.5 ${themeMode === "dark" ? "text-neutral-400" : "text-neutral-500"}`} />
              <span>Web</span>
            </button>
          )}

          {/* Device frame switch */}
          <button
            onClick={() =>
              setDeviceFrameMode(deviceFrameMode === "frame" ? "full" : "frame")
            }
            className={`flex items-center gap-1 px-2.5 py-1 rounded-xl transition cursor-pointer font-semibold text-[11px] ${
              themeMode === "dark"
                ? "bg-neutral-800 hover:bg-neutral-700 text-neutral-300 hover:text-white"
                : "bg-neutral-100 hover:bg-neutral-200 text-neutral-700 hover:text-neutral-950 border border-neutral-200/80"
            }`}
            title="Переключить рамку смартфона"
          >
            <Smartphone className={`w-3.5 h-3.5 ${themeMode === "dark" ? "text-neutral-400" : "text-neutral-500"}`} />
            <span>{deviceFrameMode === "frame" ? "Без рамки" : "В рамке"}</span>
          </button>
        </div>
      </header>
      )}

      {/* Main Mobile Device Container (Matches 360-430px mobile specs) */}
      <div
        data-theme-variant={themeMode === "dark" ? darkVariant : "light"}
        className={`w-full mx-auto relative flex flex-1 min-h-0 flex-col justify-between overflow-hidden transition-all ${
          isWeb ? "max-w-[820px]" : "max-w-[430px]"
        } ${
          themeMode === "dark"
            ? "bg-[#0d131d] text-white shadow-2xl"
            : "bg-[#F4F5F8] text-[#0F172A] shadow-[0_24px_60px_-15px_rgba(15,23,42,0.18)]"
        } ${
          !isWeb && deviceFrameMode === "frame"
            ? themeMode === "dark"
              ? "sm:flex-none sm:rounded-[44px] sm:border-[8px] sm:border-neutral-800 sm:h-[840px] sm:max-h-[calc(100vh-60px)] sm:min-h-[640px] sm:ring-1 sm:ring-neutral-700"
              : "sm:flex-none sm:rounded-[44px] sm:border-[8px] sm:border-slate-300/90 sm:h-[840px] sm:max-h-[calc(100vh-60px)] sm:min-h-[640px] sm:ring-1 sm:ring-slate-300/70"
            : ""
        }`}
      >
        {/* Dynamic Island / Native Notch Simulation */}
        {!isWeb && deviceFrameMode === "frame" && (
        <div
          className={`w-full pt-3 pb-1 px-7 flex items-center justify-between z-30 pointer-events-none transition-colors ${
            themeMode === "dark"
              ? "bg-[#0d131d] text-slate-300"
              : "bg-[#F4F5F8] text-slate-700"
          }`}
        >
          <div className="text-[12px] font-black font-mono tracking-tight">
            9:41
          </div>
          {/* Dynamic Island pill */}
          <div className="w-24 h-5 rounded-full bg-black border border-neutral-800/80 flex items-center justify-center gap-2 px-2 shadow-inner">
            <span className="w-2 h-2 rounded-full bg-neutral-900 border border-neutral-700" />
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
          </div>
          <div className="flex items-center gap-1.5 text-[11px] font-mono opacity-80">
            <span>5G</span>
            <div className="w-4 h-2.5 rounded-sm border border-current p-0.5 flex items-center">
              <div className="w-full h-full bg-emerald-400 rounded-2xs" />
            </div>
          </div>
        </div>
        )}

        {/* Scrollable Screen Content */}
        <main
          className={`app-main flex-1 overflow-y-auto no-scrollbar relative flex flex-col transition-colors ${
            themeMode === "dark"
              ? "bg-[#0d131d] text-white"
              : "bg-[#F4F5F8] text-[#0F172A]"
          }`}
        >
          <Suspense fallback={<div className="flex-1 flex items-center justify-center p-6 text-xs text-slate-400">Загрузка…</div>}>
            {renderScreen()}
          </Suspense>
        </main>

        {/* Persistent Native Mobile Bottom Bar */}
        {showBottomBar && (
          <MobileBottomBar
            activeTab={activeTab}
            onTabChange={handleTabChange}
            onQuickAction={() => setIsQuickActionOpen(true)}
            themeMode={themeMode}
            badgeCounts={{
              service: serviceRecords.filter((s) => s.vehicleId === currentVehicle.id).length,
              repair: oemSchedules.filter(
                (s) =>
                  (s.vehicleId === currentVehicle.id || s.vehicleId === "all") &&
                  currentVehicle.currentMileage - (s.lastDoneKm || 0) >= s.intervalKm
              ).length,
              garage: toFixTasks.filter(
                (t) => t.vehicleId === currentVehicle.id && t.status !== "completed"
              ).length,
            }}
          />
        )}

        {/* Native Home Indicator Bar */}
        {!isWeb && deviceFrameMode === "frame" && (
        <div
          className={`w-full py-2 flex items-center justify-center pointer-events-none border-t transition-colors ${
            themeMode === "dark"
              ? "bg-[#0d131d] border-[#1c2637]"
              : "bg-white border-[#E2E8F0]"
          }`}
        >
          <div
            className={`w-32 h-1 rounded-full ${
              themeMode === "dark" ? "bg-slate-700" : "bg-neutral-300"
            }`}
          />
        </div>
        )}

        {/* Quick Action Sheet Modal */}
        <QuickActionSheet
          isOpen={isQuickActionOpen}
          onClose={() => setIsQuickActionOpen(false)}
          onSelectAction={handleSelectQuickAction}
          carName={`${currentVehicle.make} ${currentVehicle.model}`}
        />
      </div>
    </div>
  );
};

