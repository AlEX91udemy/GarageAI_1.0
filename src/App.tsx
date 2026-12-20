import { parseVehicleMileage } from "./utils/vehicleInput";
import React, { lazy, Suspense, useState, useEffect, useRef } from "react";
import {
  Home,
  BookOpen,
  ClipboardCheck,
  ScanLine,
  Paintbrush,
  LayoutDashboard,
  Wrench,
  Wallet,
  Layers,
  Sparkles,
  FileText,
  Car,
  Plus,
  Database,
  Sun,
  Moon,
  Download,
  Monitor,
} from "lucide-react";
import {
  Vehicle,
  ServiceRecord,
  FuelRecord,
  OemScheduleItem,
  GaragePart,
  ToFixTask,
  TuningStage,
  MaintenanceCategory,
  ReminderRecord,
} from "./types";
import {
  fetchGarageData,
  createVehicle as apiCreateVehicle,
  updateVehicle as apiUpdateVehicle,
  updateMileage as apiUpdateMileage,
  deleteVehicle as apiDeleteVehicle,
  createServiceRecord as apiCreateServiceRecord,
  updateServiceRecord as apiUpdateServiceRecord,
  deleteServiceRecord as apiDeleteServiceRecord,
  createFuelRecord as apiCreateFuelRecord,
  deleteFuelRecord as apiDeleteFuelRecord,
  createGaragePart as apiCreateGaragePart,
  updateGaragePart as apiUpdateGaragePart,
  deleteGaragePart as apiDeleteGaragePart,
  installGaragePart as apiInstallGaragePart,
  createToFixTask as apiCreateToFixTask,
  updateToFixTask as apiUpdateToFixTask,
  completeToFixTask as apiCompleteToFixTask,
  updateOemScheduleItem as apiUpdateOemScheduleItem,
  saveOemScheduleItems as apiSaveOemScheduleItems,
  createTuningStage as apiCreateTuningStage,
  updateTuningStage as apiUpdateTuningStage,
  deleteTuningStage as apiDeleteTuningStage,
  FullGarageData,
  createReminder as apiCreateReminder,
  updateReminder as apiUpdateReminder,
  deleteReminder as apiDeleteReminder,
  logout as apiLogout,
  ACTIVE_USER_KEY, SESSION_RECHECK_EVENT, getActiveUsername, getVerifiedUsername, invalidateSessionView,
  restoreSession,
} from "./api";
import { CarHeader } from "./components/CarHeader";
import { EmptyGarageState } from "./components/EmptyGarageState";
import { persistRepairTask, type RepairTaskSaveOutcome } from "./utils/diagnosticTasks";
import { confirmVehicleCommand } from "./utils/vehicleCommandConfirmation";
import { Dashboard } from "./components/Dashboard";
import { ServiceLogView } from "./components/ServiceLogView";
import { OemScheduleView } from "./components/OemScheduleView";
import { ExpensesFuelView } from "./components/ExpensesFuelView";
import { GarageInventoryToFixView } from "./components/GarageInventoryToFixView";
import { TuningProjectView } from "./components/TuningProjectView";
import { readThemePreference, saveThemePreference, applyThemePreference, type ThemePreference } from "./themePreference";
import { Smartphone } from "lucide-react";
import type { SyncStatus } from "./mobile/types";
import {
  INITIAL_VEHICLES,
  INITIAL_SERVICE_RECORDS,
  INITIAL_FUEL_RECORDS,
  INITIAL_OEM_SCHEDULES,
  INITIAL_GARAGE_PARTS,
  INITIAL_TO_FIX_TASKS,
  INITIAL_TUNING_STAGES,
} from "./mockData";

type ActiveView =
  | "dashboard"
  | "service_log"
  | "oem_schedule"
  | "expenses"
  | "garage_inventory"
  | "tuning";

const MobileApp = lazy(() =>
  import("./mobile/MobileApp").then(({ MobileApp }) => ({ default: MobileApp }))
);

const WebApp = lazy(() =>
  import("./web/WebApp").then(({ WebApp }) => ({ default: WebApp }))
);

const AddServiceModal = lazy(() =>
  import("./components/AddServiceModal").then(({ AddServiceModal }) => ({ default: AddServiceModal }))
);
const ReceiptScannerModal = lazy(() =>
  import("./components/ReceiptScannerModal").then(({ ReceiptScannerModal }) => ({ default: ReceiptScannerModal }))
);
const AiMechanicModal = lazy(() =>
  import("./components/AiMechanicModal").then(({ AiMechanicModal }) => ({ default: AiMechanicModal }))
);
const ServiceBookModal = lazy(() =>
  import("./components/ServiceBookModal").then(({ ServiceBookModal }) => ({ default: ServiceBookModal }))
);
const VehicleModal = lazy(() =>
  import("./components/VehicleModal").then(({ VehicleModal }) => ({ default: VehicleModal }))
);
const RemindersModal = lazy(() =>
  import("./components/RemindersModal").then(({ RemindersModal }) => ({ default: RemindersModal }))
);
const DataSyncBackupModal = lazy(() =>
  import("./components/DataSyncBackupModal").then(({ DataSyncBackupModal }) => ({ default: DataSyncBackupModal }))
);
const InstallPcModal = lazy(() =>
  import("./components/InstallPcModal").then(({ InstallPcModal }) => ({ default: InstallPcModal }))
);

const LEGACY_CACHE_KEYS = [
  "vehicles", "reminders", "service_records", "fuel_records",
  "oem_schedules", "garage_parts", "to_fix_tasks", "tuning_stages",
] as const;
type GarageCacheKey = typeof LEGACY_CACHE_KEYS[number];

// Keep authenticated identities distinct from the guest space and from one another.
const accountCache = (username: string) => "account:" + encodeURIComponent(username);
function cacheKey(owner: string, key: GarageCacheKey): string {
  return `garagehub:${owner}:${key}`;
}
function canUseCache(owner: string): boolean {
  const verified = getVerifiedUsername();
  return verified ? owner === accountCache(verified) : owner === "guest" && !getActiveUsername();
}

function readGarageCache<T>(owner: string, key: GarageCacheKey): T[] {
  if (!canUseCache(owner)) return [];
  try {
    const namespaced = localStorage.getItem(cacheKey(owner, key));
    const username = getVerifiedUsername();
    // Old keys replaced punctuation with '_': never migrate a possibly colliding key.
    const legacy = owner === "guest" ? localStorage.getItem(`garagehub_${key}`) :
      username && username !== "guest" && /^[a-z0-9.-]+$/.test(username)
        ? localStorage.getItem(cacheKey(username, key)) : null;
    const value = JSON.parse(namespaced ?? legacy ?? "[]");
    return Array.isArray(value) ? value : [];
  } catch {
    return [];
  }
}

function writeGarageCache(owner: string, key: GarageCacheKey, value: unknown[]): void {
  if (!canUseCache(owner)) return;
  try {
    localStorage.setItem(cacheKey(owner, key), JSON.stringify(value));
    if (owner === "guest") localStorage.removeItem(`garagehub_${key}`);
  } catch {
    // Offline cache is best effort. Server persistence remains authoritative.
  }
}

function clearGarageCache(owner: string): void {
  try {
    for (const key of LEGACY_CACHE_KEYS) {
      localStorage.removeItem(cacheKey(owner, key));
      const username = owner.startsWith("account:") ? owner.slice(8) : "";
      if (username !== "guest" && /^[a-z0-9.-]+$/.test(username)) localStorage.removeItem(cacheKey(username, key));
    }
  } catch {
    // Best effort cleanup. No authenticated data is loaded from another owner.
  }
}

export default function App() {
  // Theme state: "light" vs "dark" (switchable via button). Light by default.
  const [theme, setTheme] = useState<ThemePreference>(readThemePreference);

  useEffect(() => {
    saveThemePreference(theme);
    applyThemePreference(theme);
  }, [theme]);

  // Mobile vs Web view mode (Defaulting to Web per user requirement)
  const [appPlatform, setAppPlatform] = useState<"mobile" | "web">(() => {
    try {
      if (typeof window !== "undefined") {
        const urlParams = new URLSearchParams(window.location.search);
        if (urlParams.get("view") === "mobile") return "mobile";
        if (urlParams.get("view") === "web") return "web";
      }
    } catch {
      // fallback
    }
    return "web";
  });
  const cacheOwnerRef = useRef("unverified");
  const authLoadGenerationRef = useRef(0);
  const retrySessionRef = useRef<() => void>(() => {});
  const [cacheOwner, setCacheOwner] = useState(cacheOwnerRef.current);
  const updateCacheOwner = (owner: string) => {
    cacheOwnerRef.current = owner;
    setCacheOwner(owner);
  };

  const handleSetPlatform = (mode: "mobile" | "web") => {
    setAppPlatform(mode);
    try {
      localStorage.setItem("garagehub_platform_mode", mode);
    } catch {
      // ignore
    }
  };

  const handleLogout = async (): Promise<boolean> => {
    const generation = ++authLoadGenerationRef.current;
    const previousOwner = cacheOwnerRef.current;
    try {
      await apiLogout();
    } catch {
      if (authLoadGenerationRef.current === generation) {
        const message = "Сервер не подтвердил выход. Проверьте соединение и повторите попытку.";
        setSyncStatus("error");
        setSyncErrorMessage(message);
        window.alert(message);
      }
      return false;
    }
    if (authLoadGenerationRef.current !== generation) return false;
    if (previousOwner.startsWith("account:")) clearGarageCache(previousOwner);
    showLocalGarage("guest", "guest");
    return true;
  };
  // Persistent state initialized from localStorage or mockData
  const [vehicles, setVehicles] = useState<Vehicle[]>([]);
  const [reminders, setReminders] = useState<ReminderRecord[]>([]);

  const [activeVehicleId, setActiveVehicleId] = useState<string>(() => {
    return vehicles[0]?.id || "empty-garage";
  });

  const [serviceRecords, setServiceRecords] = useState<ServiceRecord[]>([]);

  const [fuelRecords, setFuelRecords] = useState<FuelRecord[]>([]);

  const [oemSchedules, setOemSchedules] = useState<OemScheduleItem[]>([]);

  const [garageParts, setGarageParts] = useState<GaragePart[]>([]);

  const [toFixTasks, setToFixTasks] = useState<ToFixTask[]>([]);

  const [tuningStages, setTuningStages] = useState<TuningStage[]>([]);

  // Current view
  const [activeView, setActiveView] = useState<ActiveView>("dashboard");

  // Server state
  const [isOnline, setIsOnline] = useState<boolean>(true);
  const [garageLoaded, setGarageLoaded] = useState(false);
  const [hasGarageAccess, setHasGarageAccess] = useState(false);
  const [syncStatus, setSyncStatus] = useState<SyncStatus>("loading");
  const [syncErrorMessage, setSyncErrorMessage] = useState<string | null>(null);
  const [showBackupModal, setShowBackupModal] = useState<boolean>(false);

  const handleMutationError = (error: unknown) => {
    const message = error instanceof Error ? error.message : "Не удалось сохранить изменения на сервере";
    setSyncStatus("error");
    setSyncErrorMessage(message);
    console.warn("Не удалось сохранить изменения на сервере; локальное состояние может отличаться:", error);

    if (!/сессия|авторизац|войдите/i.test(message)) {
      const generation = authLoadGenerationRef.current;
      const owner = cacheOwnerRef.current;
      if (!owner.startsWith("account:") || !canUseCache(owner)) return;
      void fetchGarageData()
        .then((data) => {
          if (generation !== authLoadGenerationRef.current || !canUseCache(owner)) return;
          setIsOnline(true);
          setVehicles(data.vehicles || []);
          setReminders(data.reminders || []);
          setServiceRecords(data.serviceRecords || []);
          setFuelRecords(data.fuelRecords || []);
          setOemSchedules(data.oemSchedules || []);
          setGarageParts(data.garageParts || []);
          setToFixTasks(data.toFixTasks || []);
          setTuningStages(data.tuningStages || []);
          setActiveVehicleId((current) =>
            data.vehicles?.some((vehicle) => vehicle.id === current)
              ? current
              : data.vehicles?.[0]?.id || "empty-garage"
          );
          setSyncStatus("error");
          setSyncErrorMessage(
            message.includes("Данные гаража изменились")
              ? "Данные обновлены после конфликта. Повторите действие."
              : "Данные обновлены после ошибки сохранения. Повторите действие.",
          );
        })
        .catch((refreshError) => {
          console.warn("Не удалось обновить данные после конфликта:", refreshError);
        });
    }
  };

  // Active Modals
  const [showAddServiceModal, setShowAddServiceModal] = useState(false);
  const [showScanReceiptModal, setShowScanReceiptModal] = useState(false);
  const [showAiMechanicModal, setShowAiMechanicModal] = useState(false);
  const [aiMechanicServiceRecord, setAiMechanicServiceRecord] = useState<ServiceRecord | undefined>();
  const [showServiceBookModal, setShowServiceBookModal] = useState(false);
  const [showVehicleModal, setShowVehicleModal] = useState(false);
  const [vehicleModalMode, setVehicleModalMode] = useState<"edit" | "add">("edit");
  const [initialVehicleVin, setInitialVehicleVin] = useState<string | undefined>(undefined);
  const [autoOpenStsScanner, setAutoOpenStsScanner] = useState(false);
  const [showRemindersModal, setShowRemindersModal] = useState(false);
  const [showInstallPcModal, setShowInstallPcModal] = useState(false);
  const [deferredInstallPrompt, setDeferredInstallPrompt] = useState<any>(null);

  useEffect(() => {
    const handleBeforeInstallPrompt = (e: Event) => {
      e.preventDefault();
      setDeferredInstallPrompt(e);
    };
    window.addEventListener("beforeinstallprompt", handleBeforeInstallPrompt);
    return () => {
      window.removeEventListener("beforeinstallprompt", handleBeforeInstallPrompt);
    };
  }, []);

  // Pre-fill data for AddServiceModal
  const [serviceModalInitialData, setServiceModalInitialData] = useState<
    Partial<ServiceRecord> | undefined
  >(undefined);

  const applyGarage = (data: Partial<FullGarageData>) => {
    const next = data.vehicles || [];
    setVehicles(next);
    setActiveVehicleId(next[0]?.id || "empty-garage");
    setReminders(data.reminders || []);
    setServiceRecords(data.serviceRecords || []);
    setFuelRecords(data.fuelRecords || []);
    setOemSchedules(data.oemSchedules || []);
    setGarageParts(data.garageParts || []);
    setToFixTasks(data.toFixTasks || []);
    setTuningStages(data.tuningStages || []);
  };

  function showLocalGarage(owner: string, status: SyncStatus) {
    updateCacheOwner(owner);
    setIsOnline(false);
    setHasGarageAccess(owner.startsWith("account:") && canUseCache(owner));
    setSyncStatus(status);
    setSyncErrorMessage(null);
    const readable = canUseCache(owner);
    applyGarage(readable ? {
      vehicles: readGarageCache<Vehicle>(owner, "vehicles"),
      reminders: readGarageCache<ReminderRecord>(owner, "reminders"),
      serviceRecords: readGarageCache<ServiceRecord>(owner, "service_records"),
      fuelRecords: readGarageCache<FuelRecord>(owner, "fuel_records"),
      oemSchedules: readGarageCache<OemScheduleItem>(owner, "oem_schedules"),
      garageParts: readGarageCache<GaragePart>(owner, "garage_parts"),
      toFixTasks: readGarageCache<ToFixTask>(owner, "to_fix_tasks"),
      tuningStages: readGarageCache<TuningStage>(owner, "tuning_stages"),
    } : {});
    setGarageLoaded(readable);
  }

  const offlineOwner = () => {
    const verified = getVerifiedUsername();
    return verified ? accountCache(verified) : getActiveUsername() ? "unverified" : "guest";
  };

  const loadVerifiedGarage = async (username: string, current: () => boolean) => {
    const owner = accountCache(username);
    if (!current() || !canUseCache(owner)) return;
    // Clear the previous view before waiting, including when a second account signs in.
    showLocalGarage(owner, "loading");
    try {
      const data = await fetchGarageData();
      if (!current()) return;
      if (!canUseCache(owner)) { showLocalGarage("unverified", "offline"); return; }
      updateCacheOwner(owner);
      applyGarage(data);
      setIsOnline(true);
      setHasGarageAccess(true);
      setSyncStatus("synced");
      setGarageLoaded(true);
    } catch (error) {
      if (!current()) return;
      if (error instanceof Error && error.message.endsWith(": 401") && !getVerifiedUsername() && !getActiveUsername()) {
        showLocalGarage("guest", "guest");
      } else {
        showLocalGarage(canUseCache(owner) ? owner : "unverified", "offline");
      }
    }
  };

  const handleAuthSuccess = async () => {
    const generation = ++authLoadGenerationRef.current;
    const verified = getVerifiedUsername();
    if (!verified) { showLocalGarage("unverified", "offline"); return; }
    await loadVerifiedGarage(verified, () => generation === authLoadGenerationRef.current);
  };

  useEffect(() => {
    let active = true;
    const check = async () => {
      const generation = ++authLoadGenerationRef.current;
      const current = () => active && generation === authLoadGenerationRef.current;
      try {
        const session = await restoreSession();
        if (!current()) return;
        if (!session) { showLocalGarage("guest", "guest"); return; }
        await loadVerifiedGarage(session.username.trim().toLowerCase(), current);
      } catch {
        if (current()) showLocalGarage(offlineOwner(), "offline");
      }
    };
    retrySessionRef.current = () => { void check(); };
    void check();
    const onStorage = (event: StorageEvent) => {
      if (event.key !== ACTIVE_USER_KEY && event.key !== null) return;
      invalidateSessionView();
      showLocalGarage("unverified", "loading");
      void check();
    };
    // Another mounted consumer (for example Profile) can recheck the same cookie.
    const rechecked = () => {
      const shown = cacheOwnerRef.current;
      if (shown === "unverified" || canUseCache(shown)) return;
      const verified = getVerifiedUsername();
      if (verified) { void handleAuthSuccess(); return; }
      ++authLoadGenerationRef.current;
      showLocalGarage(getActiveUsername() ? "unverified" : "guest", getActiveUsername() ? "offline" : "guest");
    };
    window.addEventListener(SESSION_RECHECK_EVENT, rechecked);
    window.addEventListener("online", check);
    window.addEventListener("storage", onStorage);
    return () => { active = false; window.removeEventListener(SESSION_RECHECK_EVENT, rechecked); window.removeEventListener("online", check); window.removeEventListener("storage", onStorage); };
  }, []);

  // Save to localStorage as offline fallback
  useEffect(() => {
    if (!garageLoaded) return;
    writeGarageCache(cacheOwner, "vehicles", vehicles);
  }, [vehicles, garageLoaded, cacheOwner]);

  useEffect(() => {
    if (!garageLoaded) return;
    writeGarageCache(cacheOwner, "reminders", reminders);
  }, [reminders, garageLoaded, cacheOwner]);

  useEffect(() => {
    if (!garageLoaded) return;
    writeGarageCache(cacheOwner, "service_records", serviceRecords);
  }, [serviceRecords, garageLoaded, cacheOwner]);

  useEffect(() => {
    if (!garageLoaded) return;
    writeGarageCache(cacheOwner, "fuel_records", fuelRecords);
  }, [fuelRecords, garageLoaded, cacheOwner]);

  useEffect(() => {
    if (!garageLoaded) return;
    writeGarageCache(cacheOwner, "oem_schedules", oemSchedules);
  }, [oemSchedules, garageLoaded, cacheOwner]);

  useEffect(() => {
    if (!garageLoaded) return;
    writeGarageCache(cacheOwner, "garage_parts", garageParts);
  }, [garageParts, garageLoaded, cacheOwner]);

  useEffect(() => {
    if (!garageLoaded) return;
    writeGarageCache(cacheOwner, "to_fix_tasks", toFixTasks);
  }, [toFixTasks, garageLoaded, cacheOwner]);

  useEffect(() => {
    if (!garageLoaded) return;
    writeGarageCache(cacheOwner, "tuning_stages", tuningStages);
  }, [tuningStages, garageLoaded, cacheOwner]);

  // Current selected vehicle
  const currentVehicle =
    vehicles.find((v) => v.id === activeVehicleId) || vehicles[0] || {
      id: "empty-garage", make: "", model: "", year: new Date().getFullYear(),
      engine: "", transmission: "", currentMileage: 0, lastMileageUpdate: "",
    };

  const currentRecords = serviceRecords.filter(
    (r) => r.vehicleId === currentVehicle.id
  );

  const handleOpenServiceBook = () => {
    if (currentVehicle.id === "empty-garage") return;
    setShowServiceBookModal(true);
  };

  // Handlers
  const persistMileage = (newMileage: number) => {
    if (parseVehicleMileage(newMileage) === undefined) return;
    setVehicles((prev) =>
      prev.map((v) =>
        v.id === currentVehicle.id
          ? { ...v, currentMileage: newMileage, lastMileageUpdate: new Date().toLocaleDateString("ru-RU") }
          : v
      )
    );
    apiUpdateMileage(currentVehicle.id, newMileage).catch(handleMutationError);
  };

  const handleUpdateMileage = (newMileage: number) => {
    if (parseVehicleMileage(newMileage) === undefined) {
      window.alert("Укажите пробег целым числом километров, от 0 до 9 999 999.");
      return;
    }
    confirmVehicleCommand(`Подтвердить изменение пробега ${currentVehicle.make} ${currentVehicle.model} на ${newMileage.toLocaleString("ru-RU")} км?`, () => {
      persistMileage(newMileage);
    });
  };

  const handleSaveServiceRecord = (
    newRecord: ServiceRecord,
    usedPartIds?: string[],
    completedTaskId?: string
  ) => {
    const action = serviceRecords.some((record) => record.id === newRecord.id) ? "изменение" : "добавление";
    const mileageChange = newRecord.mileage > currentVehicle.currentMileage
      ? ` Пробег также будет изменён на ${newRecord.mileage.toLocaleString("ru-RU")} км.`
      : "";
    confirmVehicleCommand(`Подтвердить ${action} записи обслуживания автомобиля ${currentVehicle.make} ${currentVehicle.model}?${mileageChange}`, () => {
      // Add or update record locally
      setServiceRecords((prev) => {
        const exists = prev.some((r) => r.id === newRecord.id);
        if (exists) {
          return prev.map((r) => (r.id === newRecord.id ? newRecord : r));
        }
        return [newRecord, ...prev];
      });

    // Automatically update car's current mileage if new record mileage is higher
      if (newRecord.mileage > currentVehicle.currentMileage) {
        persistMileage(newRecord.mileage);
      }

    // Mark task completed if linked
      if (completedTaskId) {
        setToFixTasks((prev) =>
          prev.map((t) => (t.id === completedTaskId ? { ...t, status: "completed" } : t))
        );
      // BUG FIX: Persist task completion to the backend, otherwise the status
      // resets to "pending" after the next fetchGarageData() refresh.
        apiCompleteToFixTask(completedTaskId).catch(handleMutationError);
      }

    // Mark garage parts installed if used
    // Сверяем не только артикул, но и привязку детали к автомобилю, а при
    // наличии нескольких экземпляров — списываем одну штуку вместо установки.
    // BUG FIX: also persist the deduction on the backend — previously the parts
    // were only consumed in the local state and reappeared after page reload.
      if (newRecord.parts.length > 0) {
        const partNumbers = newRecord.parts.map((p) => p.partNumber.toLowerCase());
        setGarageParts((prev) =>
          prev.map((gp) => {
            if (!partNumbers.includes(gp.partNumber.toLowerCase())) return gp;
            if (gp.vehicleId !== newRecord.vehicleId && gp.vehicleId !== "all") return gp;
            if (gp.quantity > 1) {
              return { ...gp, quantity: gp.quantity - 1 };
            }
            return { ...gp, status: "installed" as const };
          })
        );
      }

    // BUG FIX: explicitly sync the used garage parts with the server.
    // The modal recovers the real part ids (with the "gp-" prefix) and passes
    // them as usedPartIds — call the install endpoint for each of them so the
    // server inventory matches the local state.
    // Keep edit and create operations separate so editing never duplicates a record.
      const saveRequest = currentRecords.some((record) => record.id === newRecord.id)
        ? apiUpdateServiceRecord(newRecord.id, newRecord)
        : apiCreateServiceRecord({
            ...newRecord,
            completedTaskId,
            ...(usedPartIds && usedPartIds.length > 0 ? { installedPartIds: usedPartIds } : {}),
          } as any);
      saveRequest.catch(handleMutationError);

      setShowAddServiceModal(false);
      setServiceModalInitialData(undefined);
    });
  };

  const handleDeleteServiceRecord = (recordId: string) => {
    const record = serviceRecords.find((item) => item.id === recordId);
    confirmVehicleCommand(`Удалить запись обслуживания автомобиля ${currentVehicle.make} ${currentVehicle.model}${record?.title ? `: ${record.title}` : ""}?`, () => {
      setServiceRecords((prev) => prev.filter((r) => r.id !== recordId));
      apiDeleteServiceRecord(recordId).catch(handleMutationError);
    });
  };

  const handleAddFuelRecord = (fuelRecord: FuelRecord) => {
    const mileageChange = fuelRecord.mileage > currentVehicle.currentMileage
      ? ` Пробег также будет изменён на ${fuelRecord.mileage.toLocaleString("ru-RU")} км.`
      : "";
    confirmVehicleCommand(`Подтвердить добавление заправки автомобиля ${currentVehicle.make} ${currentVehicle.model}?${mileageChange}`, () => {
      setFuelRecords((prev) => [fuelRecord, ...prev]);
      if (fuelRecord.mileage > currentVehicle.currentMileage) {
        persistMileage(fuelRecord.mileage);
      }
      apiCreateFuelRecord(fuelRecord).catch(handleMutationError);
    });
  };

  const handleSaveScannedReceipt = async (record: ServiceRecord | FuelRecord): Promise<boolean> => {
    const owner = cacheOwnerRef.current;
    const generation = authLoadGenerationRef.current;
    if (!garageLoaded || record.vehicleId !== currentVehicle.id || !vehicles.some((v) => v.id === record.vehicleId)
      || (getActiveUsername() || "guest") !== owner) throw new Error("Гараж изменился. Откройте сканер снова.");
    const fuel = "liters" in record;
    if (!window.confirm(`Добавить ${fuel ? "заправку" : "запись обслуживания"} для ${currentVehicle.make} ${currentVehicle.model} на ${record.totalCost} ₽?`)) return false;
    const withRecord = <T extends { id: string }>(rows: T[], item: T) => [item, ...rows.filter((r) => r.id !== item.id)];
    const stillCurrent = () => generation === authLoadGenerationRef.current && owner === cacheOwnerRef.current;
    if (owner === "guest") {
      // Unlike the general best-effort cache, quota/storage errors must keep the scan open.
      if (fuel) {
        const rows = withRecord(fuelRecords, record);
        localStorage.setItem(cacheKey(owner, "fuel_records"), JSON.stringify(rows));
        setFuelRecords(rows);
      } else {
        const rows = withRecord(serviceRecords, record);
        localStorage.setItem(cacheKey(owner, "service_records"), JSON.stringify(rows));
        setServiceRecords(rows);
      }
    } else {
      if (!hasGarageAccess) throw new Error("Гараж недоступен.");
      if (fuel) {
        const saved = await apiCreateFuelRecord(record);
        if (stillCurrent()) setFuelRecords((prev) => withRecord(prev, saved));
      } else {
        const saved = await apiCreateServiceRecord(record);
        if (stillCurrent()) setServiceRecords((prev) => withRecord(prev, saved));
      }
    }
    return true;
  };

  const handleDeleteFuelRecord = (id: string) => {
    const record = fuelRecords.find((item) => item.id === id);
    confirmVehicleCommand("Удалить запись о заправке автомобиля " + currentVehicle.make + " " + currentVehicle.model + (record ? " от " + record.date + "?" : "?"), () => {
      setFuelRecords((prev) => prev.filter((item) => item.id !== id));
      apiDeleteFuelRecord(id).catch(handleMutationError);
    });
  };

  // When marking an OEM schedule item done
  const handleMarkOemDone = (item: OemScheduleItem) => {
    confirmVehicleCommand(`Подтвердить выполнение регламентной операции «${item.title}» для ${currentVehicle.make} ${currentVehicle.model}?`, () => {
      const today = new Date().toISOString().split("T")[0];
      setOemSchedules((prev) =>
        prev.map((s) =>
          s.id === item.id
            ? {
                ...s,
                lastDoneKm: currentVehicle.currentMileage,
                lastDoneDate: today,
              }
            : s
        )
      );

      apiUpdateOemScheduleItem(item.id, {
        lastDoneKm: currentVehicle.currentMileage,
        lastDoneDate: today,
      }).catch(handleMutationError);

    // Prompt to create a service record
      setServiceModalInitialData({
        category: (item.category as MaintenanceCategory) || "ТО и замена жидкостей",
        title: item.title,
        description: `Регламентная процедура: ${item.title}. Интервал: ${item.intervalKm} км.`,
        mileage: currentVehicle.currentMileage,
        date: today,
      });
      setShowAddServiceModal(true);
    });
  };

  // When installing a garage part in service.
  // NOTE: the modal strips the leading "gp-" prefix to recover the original
  // garage part id, so we must use exactly one "gp-" prefix here. If part.id
  // already starts with "gp-", the resulting id is "gp-gp-<suffix>", which the
  // modal safely reduces back to the original "gp-<suffix>".
  const handleInstallPartInService = (part: GaragePart) => {
    setServiceModalInitialData({
      category: part.category,
      title: `Замена / Установка: ${part.name}`,
      description: `Установка детали со склада гаража: ${part.brand} ${part.name} (${part.partNumber})`,
      parts: [
        {
          id: "gp-" + part.id,
          name: part.name,
          brand: part.brand,
          partNumber: part.partNumber,
          quantity: part.quantity,
          unitPrice: part.purchasePrice,
        },
      ],
      laborCost: 1500,
      mileage: currentVehicle.currentMileage,
    });
    setShowAddServiceModal(true);
  };

  // Add vehicle
  const handleAddVehicle = (newV: Vehicle): boolean => {
    return confirmVehicleCommand(`Подтвердить добавление автомобиля ${newV.make} ${newV.model} (${newV.year}) в гараж?`, () => {
      setVehicles((prev) => [...prev, newV]);
      setActiveVehicleId(newV.id);
      apiCreateVehicle(newV).catch(handleMutationError);
    });
  };

  // Save vehicle edits
  const handleSaveVehicle = (updatedV: Vehicle): boolean => {
    return confirmVehicleCommand(`Подтвердить сохранение параметров автомобиля ${updatedV.make} ${updatedV.model}?`, () => {
      setVehicles((prev) => prev.map((v) => (v.id === updatedV.id ? updatedV : v)));
      apiUpdateVehicle(updatedV.id, updatedV).catch(handleMutationError);
    });
  };

  // Quick update vehicle color
  const handleUpdateVehicleColor = (newColor: string) => {
    if (!/^#[0-9a-f]{6}$/i.test(newColor)) return;
    confirmVehicleCommand(`Подтвердить изменение цвета автомобиля ${currentVehicle.make} ${currentVehicle.model}?`, () => {
      setVehicles((prev) => prev.map((v) => (v.id === currentVehicle.id ? { ...v, colorHex: newColor } : v)));
      apiUpdateVehicle(currentVehicle.id, { colorHex: newColor }).catch(handleMutationError);
    });
  };

  // Quick update vehicle 3D model
  const handleUpdateVehicleModel3d = (model3dUrl: string) => {
    confirmVehicleCommand(`Подтвердить изменение 3D-модели автомобиля ${currentVehicle.make} ${currentVehicle.model}?`, () => {
      setVehicles((prev) => prev.map((v) => (v.id === currentVehicle.id ? { ...v, model3dUrl } : v)));
      apiUpdateVehicle(currentVehicle.id, { model3dUrl }).catch(handleMutationError);
    });
  };

  // Quick update vehicle driving conditions
  const handleUpdateDrivingConditions = (vehicleId: string, drivingConditions: "normal" | "severe") => {
    setVehicles((prev) => prev.map((v) => (v.id === vehicleId ? { ...v, drivingConditions } : v)));
    if (hasGarageAccess && cacheOwnerRef.current !== "guest") {
      apiUpdateVehicle(vehicleId, { drivingConditions }).catch(handleMutationError);
    }
  };

  const handleLoadDemoGarage = () => {
    if (hasGarageAccess && cacheOwnerRef.current !== "guest") return;
    setVehicles(INITIAL_VEHICLES);
    setServiceRecords(INITIAL_SERVICE_RECORDS);
    setFuelRecords(INITIAL_FUEL_RECORDS);
    setOemSchedules(INITIAL_OEM_SCHEDULES);
    setGarageParts(INITIAL_GARAGE_PARTS);
    setToFixTasks(INITIAL_TO_FIX_TASKS);
    setTuningStages(INITIAL_TUNING_STAGES);
    setActiveVehicleId(INITIAL_VEHICLES[0]?.id || "empty-garage");
  };

  // Delete vehicle
  const handleDeleteVehicle = (vehicleId: string): boolean => {
    const vehicleToDelete = vehicles.find((vehicle) => vehicle.id === vehicleId);
    if (!vehicleToDelete) return false;
    return confirmVehicleCommand(`Удалить ${vehicleToDelete.make} ${vehicleToDelete.model} и связанные с ним записи обслуживания, заправки, напоминания и запчасти? Это действие нельзя отменить.`, () => {
      const remaining = vehicles.filter((v) => v.id !== vehicleId);
      setVehicles(remaining);
      setActiveVehicleId(remaining[0]?.id || "empty-garage");
      setReminders((prev) => prev.filter((r) => r.vehicleId !== vehicleId));
      setServiceRecords((prev) => prev.filter((r) => r.vehicleId !== vehicleId));
      setFuelRecords((prev) => prev.filter((r) => r.vehicleId !== vehicleId));
      setOemSchedules((prev) => prev.filter((s) => s.vehicleId !== vehicleId));
      setGarageParts((prev) => prev.filter((p) => p.vehicleId !== vehicleId));
      setToFixTasks((prev) => prev.filter((t) => t.vehicleId !== vehicleId));
      setTuningStages((prev) => prev.filter((t) => t.vehicleId !== vehicleId));
      apiDeleteVehicle(vehicleId).catch(handleMutationError);
    });
  };

  // Backup restore
  const handleImportBackup = (jsonString: string) => {
    try {
      const data = JSON.parse(jsonString);
      if (data.vehicle) {
        const action = vehicles.some((vehicle) => vehicle.id === data.vehicle.id) ? "обновление" : "добавление";
        if (!confirmVehicleCommand(`Подтвердить ${action} автомобиля ${data.vehicle.make || ""} ${data.vehicle.model || ""} и импорт связанных данных?`, () => undefined)) return;
        const vehicleExists = vehicles.some((v) => v.id === data.vehicle.id);
        setVehicles((prev) => {
          const exists = prev.some((v) => v.id === data.vehicle.id);
          return exists
            ? prev.map((v) => (v.id === data.vehicle.id ? data.vehicle : v))
            : [...prev, data.vehicle];
        });
        setActiveVehicleId(data.vehicle.id);

        // BUG FIX: persist the imported vehicle to the backend, otherwise the
        // import is lost after the next page reload.
        if (vehicleExists) {
          apiUpdateVehicle(data.vehicle.id, data.vehicle).catch(handleMutationError);
        } else {
          apiCreateVehicle(data.vehicle).catch(handleMutationError);
        }
      }
      if (data.serviceRecords && Array.isArray(data.serviceRecords)) {
        // BUG FIX: the exported file holds records for ONE vehicle only, so
        // blindly replacing the whole list would wipe out the records of all
        // other vehicles. Merge instead: keep other vehicles' records and
        // replace the imported vehicle's records with the imported set.
        const targetVehicleId = data.vehicle?.id;
        if (targetVehicleId) {
          const existingForVehicle = serviceRecords.filter(
            (r) => r.vehicleId === targetVehicleId
          );

          setServiceRecords((prev) => [
            ...prev.filter((r) => r.vehicleId !== targetVehicleId),
            ...data.serviceRecords,
          ]);

          // Sync every imported record with the backend: update records that
          // already existed (they are likely persisted server-side too) and
          // create the new ones.
          data.serviceRecords.forEach((record: ServiceRecord) => {
            const existsLocally = existingForVehicle.some((r) => r.id === record.id);
            if (existsLocally) {
              apiUpdateServiceRecord(record.id, record).catch(handleMutationError);
            } else {
              apiCreateServiceRecord(record).catch(handleMutationError);
            }
          });
        }
      }
      const targetVehicleId = data.vehicle?.id;
      if (targetVehicleId) {
        const mergeByVehicle = <T extends { vehicleId: string }>(items: T[], setter: React.Dispatch<React.SetStateAction<T[]>>) => {
          setter((prev) => [...prev.filter((item) => item.vehicleId !== targetVehicleId), ...items]);
        };
        if (Array.isArray(data.fuelRecords)) {
          mergeByVehicle(data.fuelRecords, setFuelRecords);
          data.fuelRecords.forEach((record: FuelRecord) => apiCreateFuelRecord(record).catch(handleMutationError));
        }
        if (Array.isArray(data.garageParts)) {
          mergeByVehicle(data.garageParts, setGarageParts);
          data.garageParts.forEach((part: GaragePart) => apiCreateGaragePart(part).catch(handleMutationError));
        }
        if (Array.isArray(data.toFixTasks)) {
          mergeByVehicle(data.toFixTasks, setToFixTasks);
          data.toFixTasks.forEach((task: ToFixTask) => apiCreateToFixTask(task).catch(handleMutationError));
        }
        if (Array.isArray(data.tuningStages)) {
          mergeByVehicle(data.tuningStages, setTuningStages);
          data.tuningStages.forEach((stage: TuningStage) => apiCreateTuningStage(stage).catch(handleMutationError));
        }
        if (Array.isArray(data.oemSchedules)) {
          setOemSchedules((prev) => [...prev.filter((item) => item.vehicleId !== targetVehicleId), ...data.oemSchedules]);
          apiSaveOemScheduleItems(targetVehicleId, data.oemSchedules).catch(handleMutationError);
        }
      }
    } catch (e) {
      handleMutationError(e);
    }
  };

  const handleDataReloaded = (data: FullGarageData) => {
    // A delayed backup reload must not replace the next owner's snapshot.
    if (!cacheOwner.startsWith("account:") || cacheOwner !== cacheOwnerRef.current || !canUseCache(cacheOwner)) return;
    setIsOnline(true);
    setSyncStatus("synced");
    setSyncErrorMessage(null);
    setVehicles(data.vehicles || []);
    setActiveVehicleId(data.vehicles?.[0]?.id || "empty-garage");
    setReminders(data.reminders || []);
    setServiceRecords(data.serviceRecords || []);
    setFuelRecords(data.fuelRecords || []);
    setOemSchedules(data.oemSchedules || []);
    setGarageParts(data.garageParts || []);
    setToFixTasks(data.toFixTasks || []);
    setTuningStages(data.tuningStages || []);
  };

  const handleAddServiceRecord = (record: ServiceRecord) => {
    handleSaveServiceRecord(record);
  };

  const handleAddGaragePart = (part: GaragePart) => {
    confirmVehicleCommand("Подтвердить добавление детали «" + part.name + "» в гараж автомобиля " + currentVehicle.make + " " + currentVehicle.model + "?", () => {
      setGarageParts((prev) => [part, ...prev]);
      apiCreateGaragePart(part).catch(handleMutationError);
    });
  };

  const handleDeleteGaragePart = (id: string) => {
    const part = garageParts.find((item) => item.id === id);
    confirmVehicleCommand("Удалить деталь «" + (part?.name || id) + "» из гаража автомобиля " + currentVehicle.make + " " + currentVehicle.model + "?", () => {
      setGarageParts((prev) => prev.filter((p) => p.id !== id));
      apiDeleteGaragePart(id).catch(handleMutationError);
    });
  };

  const handleUpdateGaragePart = (part: GaragePart) => {
    confirmVehicleCommand("Подтвердить изменение детали «" + part.name + "» в гараже автомобиля " + currentVehicle.make + " " + currentVehicle.model + "?", () => {
      setGarageParts((prev) => prev.map((p) => (p.id === part.id ? part : p)));
      if (part.status === "installed") {
        apiInstallGaragePart(part.id).catch(() =>
          apiUpdateGaragePart(part.id, part).catch(handleMutationError)
        );
      } else {
        apiUpdateGaragePart(part.id, part).catch(handleMutationError);
      }
    });
  };

  const handleCreateTuningStage = (stage: TuningStage) => {
    confirmVehicleCommand("Подтвердить добавление этапа тюнинга «" + stage.title + "» для автомобиля " + currentVehicle.make + " " + currentVehicle.model + "?", () => {
      setTuningStages((prev) => [stage, ...prev]);
      apiCreateTuningStage(stage).catch(handleMutationError);
    });
  };

  const handleUpdateTuningStage = (stage: TuningStage) => {
    confirmVehicleCommand("Подтвердить изменение этапа тюнинга «" + stage.title + "» для автомобиля " + currentVehicle.make + " " + currentVehicle.model + "?", () => {
      setTuningStages((prev) => prev.map((s) => (s.id === stage.id ? stage : s)));
      apiUpdateTuningStage(stage.id, stage).catch(handleMutationError);
    });
  };

  const handleDeleteTuningStage = (stageId: string) => {
    const stage = tuningStages.find((item) => item.id === stageId);
    confirmVehicleCommand("Удалить этап тюнинга «" + (stage?.title || stageId) + "» для автомобиля " + currentVehicle.make + " " + currentVehicle.model + "?", () => {
      setTuningStages((prev) => prev.filter((s) => s.id !== stageId));
      apiDeleteTuningStage(stageId).catch(handleMutationError);
    });
  };

  const handleCreateToFixTask = async (task: ToFixTask): Promise<RepairTaskSaveOutcome> => {
    if (!confirmVehicleCommand("Подтвердить добавление задачи «" + task.title + "» для автомобиля " + currentVehicle.make + " " + currentVehicle.model + "?", () => undefined)) {
      return "cancelled";
    }
    const owner = cacheOwnerRef.current;
    const generation = authLoadGenerationRef.current;
    const isCurrent = () => cacheOwnerRef.current === owner && authLoadGenerationRef.current === generation;
    const applySaved = (saved: ToFixTask) => setToFixTasks((prev) => [saved, ...prev.filter((item) => item.id !== saved.id)]);
    if (owner === "guest") {
      applySaved(task);
      return "saved";
    }
    try {
      return await persistRepairTask(task, apiCreateToFixTask, applySaved, isCurrent);
    } catch (error) {
      if (!isCurrent()) return "cancelled";
      handleMutationError(error);
      return "failed";
    }
  };

  const handleToggleToFixStatus = (id: string, currentStatus: string) => {
    const nextStatus = currentStatus === "completed" ? "pending" : "completed";
    const task = toFixTasks.find((item) => item.id === id);
    confirmVehicleCommand("Подтвердить " + (nextStatus === "completed" ? "завершение" : "возобновление") + " задачи «" + (task?.title || id) + "» для автомобиля " + currentVehicle.make + " " + currentVehicle.model + "?", () => {
      setToFixTasks((prev) =>
        prev.map((t) => (t.id === id ? { ...t, status: nextStatus as any } : t))
      );
      if (nextStatus === "completed") {
        apiCompleteToFixTask(id).catch(handleMutationError);
      } else {
        apiUpdateToFixTask(id, { status: nextStatus as ToFixTask["status"] }).catch(handleMutationError);
      }
    });
  };

  const handleUpdateToFixTask = (task: ToFixTask) => {
    confirmVehicleCommand("Подтвердить изменение задачи «" + task.title + "» для автомобиля " + currentVehicle.make + " " + currentVehicle.model + "?", () => {
      setToFixTasks((prev) => prev.map((item) => (item.id === task.id ? task : item)));
      apiUpdateToFixTask(task.id, task).catch(handleMutationError);
    });
  };

  const handleCompleteToFixTask = (taskId: string) => {
    const task = toFixTasks.find((item) => item.id === taskId);
    confirmVehicleCommand("Подтвердить завершение задачи «" + (task?.title || taskId) + "» для автомобиля " + currentVehicle.make + " " + currentVehicle.model + "?", () => {
      setToFixTasks((prev) => prev.map((item) => (item.id === taskId ? { ...item, status: "completed" } : item)));
      apiCompleteToFixTask(taskId).catch(handleMutationError);
    });
  };

  const handleSaveOemScheduleItems = (items: OemScheduleItem[]) => {
    confirmVehicleCommand("Подтвердить сохранение регламентных операций для автомобиля " + currentVehicle.make + " " + currentVehicle.model + "?", () => {
      setOemSchedules((prev) => {
        const updatedIds = new Set(items.map((i) => i.id));
        return [...prev.filter((s) => !updatedIds.has(s.id)), ...items];
      });
      apiSaveOemScheduleItems(currentVehicle.id, items).catch(handleMutationError);
    });
  };

  const handleAddOemScheduleItem = (item: OemScheduleItem) => {
    confirmVehicleCommand("Подтвердить добавление регламентной операции «" + item.title + "» для автомобиля " + currentVehicle.make + " " + currentVehicle.model + "?", () => {
      const nextItem = { ...item, vehicleId: currentVehicle.id };
      const itemsForVehicle = [
        ...oemSchedules.filter((s) => s.vehicleId === currentVehicle.id || s.vehicleId === "all"),
        nextItem,
      ];
      setOemSchedules((prev) => [...prev, nextItem]);
      apiSaveOemScheduleItems(currentVehicle.id, itemsForVehicle).catch(handleMutationError);
    });
  };

  const handleAddReminder = (reminder: ReminderRecord) => {
    confirmVehicleCommand("Подтвердить добавление напоминания «" + reminder.kind + "» для автомобиля " + currentVehicle.make + " " + currentVehicle.model + "?", () => {
      setReminders((prev) => [reminder, ...prev]);
      apiCreateReminder(reminder).catch(handleMutationError);
    });
  };

  const handleUpdateReminder = (reminder: ReminderRecord) => {
    confirmVehicleCommand("Подтвердить изменение напоминания «" + reminder.kind + "» для автомобиля " + currentVehicle.make + " " + currentVehicle.model + "?", () => {
      setReminders((prev) => prev.map((item) => (item.id === reminder.id ? reminder : item)));
      apiUpdateReminder(reminder.id, reminder).catch(handleMutationError);
    });
  };

  const handleDeleteReminder = (reminderId: string) => {
    const reminder = reminders.find((item) => item.id === reminderId);
    confirmVehicleCommand("Удалить напоминание «" + (reminder?.kind || reminderId) + "» для автомобиля " + currentVehicle.make + " " + currentVehicle.model + "?", () => {
      setReminders((prev) => prev.filter((item) => item.id !== reminderId));
      apiDeleteReminder(reminderId).catch(handleMutationError);
    });
  };

  // Общий слой модальных окон (веб, мобильный предпросмотр, десктоп)
  const renderAppModals = () => (
    <>
      {showAddServiceModal && (
        <AddServiceModal
          vehicle={currentVehicle}
          garageParts={garageParts}
          toFixTasks={toFixTasks}
          onClose={() => {
            setShowAddServiceModal(false);
            setServiceModalInitialData(undefined);
          }}
          onSave={handleSaveServiceRecord}
          initialData={serviceModalInitialData}
        />
      )}

      {showScanReceiptModal && (
        <ReceiptScannerModal
          vehicle={currentVehicle}
          serviceRecords={serviceRecords}
          onClose={() => setShowScanReceiptModal(false)}
          onApplyService={(serviceData) => {
            setServiceModalInitialData(serviceData);
            setShowAddServiceModal(true);
          }}
          onApplyFuel={(fuelData) => {
            handleAddFuelRecord({
              ...fuelData,
              id: "fuel-" + crypto.randomUUID(),
              vehicleId: currentVehicle.id,
            });
            setActiveView("expenses");
          }}
        />
      )}

      {showAiMechanicModal && (
        <AiMechanicModal
          key={currentVehicle.id}
          vehicle={currentVehicle}
          serviceRecords={serviceRecords}
          selectedServiceRecord={aiMechanicServiceRecord}
          onClose={() => setShowAiMechanicModal(false)}
          onAddTaskToFix={async (task) => {
            const outcome = await handleCreateToFixTask(task);
            if (outcome === "saved") {
              setActiveView("garage_inventory");
              setShowAiMechanicModal(false);
            }
            return outcome;
          }}
        />
      )}

      {showServiceBookModal && currentVehicle.id !== "empty-garage" && (
        <ServiceBookModal
          vehicle={currentVehicle}
          serviceRecords={serviceRecords}
          onClose={() => setShowServiceBookModal(false)}
          onImportBackup={handleImportBackup}
        />
      )}

      {showVehicleModal && (
        <VehicleModal
          currentVehicle={currentVehicle}
          allVehicles={vehicles}
          initialMode={vehicleModalMode}
          initialVin={initialVehicleVin}
          initialOpenStsScanner={autoOpenStsScanner}
          onClose={() => {
            setShowVehicleModal(false);
            setInitialVehicleVin(undefined);
            setAutoOpenStsScanner(false);
          }}
          onSaveVehicle={handleSaveVehicle}
          onAddVehicle={handleAddVehicle}
          onDeleteVehicle={handleDeleteVehicle}
        />
      )}

      {showRemindersModal && (
        <RemindersModal
          vehicle={currentVehicle}
          vehicles={vehicles}
          reminders={reminders}
          toFixTasks={toFixTasks}
          oemSchedules={oemSchedules}
          onClose={() => setShowRemindersModal(false)}
          onOpenOemSchedule={() => {
            setActiveView("oem_schedule");
            setShowRemindersModal(false);
          }}
          onOpenInventoryToFix={() => {
            setActiveView("garage_inventory");
            setShowRemindersModal(false);
          }}
          onResolveOem={handleMarkOemDone}
        />
      )}

      {showBackupModal && (
        <DataSyncBackupModal
          isOpen={showBackupModal}
          onClose={() => setShowBackupModal(false)}
          onDataReloaded={handleDataReloaded}
          isOnline={isOnline}
          vehicleId={currentVehicle.id !== "empty-garage" ? currentVehicle.id : undefined}
        />
      )}

      {showInstallPcModal && (
        <InstallPcModal
          deferredPrompt={deferredInstallPrompt}
          onClose={() => setShowInstallPcModal(false)}
          onInstallSuccess={() => setShowInstallPcModal(false)}
        />
      )}
    </>
  );
  const handleOpenVehicleDocumentScanner = () => {
    setVehicleModalMode(currentVehicle.id === "empty-garage" ? "add" : "edit");
    setInitialVehicleVin(undefined);
    setAutoOpenStsScanner(true);
    setShowVehicleModal(true);
  };
  const openVehicleDocumentShortcut = hasGarageAccess && cacheOwner.startsWith("account:")
    ? handleOpenVehicleDocumentScanner
    : undefined;

  const loadingShell = (
    <main aria-busy={syncStatus === "loading"} className="min-h-screen flex items-center justify-center bg-[#F4F5F8] dark:bg-[#0D131D] text-slate-500 text-sm font-medium">
      {cacheOwner === "unverified" && syncStatus === "offline"
        ? <button type="button" onClick={() => retrySessionRef.current()}>Не удалось проверить владельца гаража. Данные не изменены. Повторить проверку</button>
        : "Загрузка GarageAI…"}
    </main>
  );

  if (cacheOwner === "unverified") return loadingShell;

  // Professional WebApp for desktop, MobileApp for mobile preview
  // below is intentionally unreachable while the product finishes migrating.
  if (appPlatform === "web") {
    return (
      <Suspense fallback={loadingShell}>
        <WebApp
          syncStatus={syncStatus}
          vehicles={vehicles}
          activeVehicleId={activeVehicleId}
          setActiveVehicleId={setActiveVehicleId}
          serviceRecords={serviceRecords}
          fuelRecords={fuelRecords}
          oemSchedules={oemSchedules}
          garageParts={garageParts}
          toFixTasks={toFixTasks}
          tuningStages={tuningStages}
          reminders={reminders}
          theme={theme}
          onUpdateMileage={handleUpdateMileage}
          onSaveServiceRecord={handleSaveServiceRecord}
          onDeleteServiceRecord={handleDeleteServiceRecord}
          onAddFuelRecord={handleAddFuelRecord}
          onMarkOemDone={handleMarkOemDone}
          onInstallPartInService={handleInstallPartInService}
          onAddVehicle={handleAddVehicle}
          onSaveVehicle={handleSaveVehicle}
          onDeleteVehicle={handleDeleteVehicle}
          onUpdateVehicleColor={handleUpdateVehicleColor}
          onUpdateVehicleModel3d={handleUpdateVehicleModel3d}
          onUpdateDrivingConditions={handleUpdateDrivingConditions}
          allowServerManuals={isOnline && hasGarageAccess && cacheOwner.startsWith("account:")}
          onLoadDemoGarage={!hasGarageAccess || cacheOwnerRef.current === "guest" ? handleLoadDemoGarage : undefined}
          onToggleTheme={() => setTheme((prev) => (prev === "dark" ? "light" : "dark"))}
          onSaveOemScheduleItems={handleSaveOemScheduleItems}
          onAddOemScheduleItem={handleAddOemScheduleItem}
          onAddGaragePart={handleAddGaragePart}
          onUpdateGaragePart={handleUpdateGaragePart}
          onDeleteGaragePart={handleDeleteGaragePart}
          onAddToFixTask={handleCreateToFixTask}
          onUpdateToFixTask={handleUpdateToFixTask}
          onCompleteToFixTask={handleCompleteToFixTask}
          onAddTuningStage={handleCreateTuningStage}
          onUpdateTuningStage={handleUpdateTuningStage}
          onDeleteTuningStage={handleDeleteTuningStage}
          onAddReminder={handleAddReminder}
          onUpdateReminder={handleUpdateReminder}
          onDeleteReminder={handleDeleteReminder}
          onImportBackup={handleImportBackup}
          onExportBackup={() => {
            const data = {
              vehicle: currentVehicle,
              serviceRecords: serviceRecords.filter((r) => r.vehicleId === currentVehicle.id),
              fuelRecords: fuelRecords.filter((f) => f.vehicleId === currentVehicle.id),
              oemSchedules: oemSchedules.filter(
                (s) => s.vehicleId === currentVehicle.id || s.vehicleId === "all"
              ),
              garageParts: garageParts.filter(
                (p) => p.vehicleId === currentVehicle.id || p.vehicleId === "all"
              ),
              toFixTasks: toFixTasks.filter((t) => t.vehicleId === currentVehicle.id),
              tuningStages: tuningStages.filter((s) => s.vehicleId === currentVehicle.id),
            };
            return JSON.stringify(data, null, 2);
          }}
          onOpenAddService={() => setShowAddServiceModal(true)}
          onOpenScanReceipt={() => setShowScanReceiptModal(true)}
          onOpenScanVehicleDocument={openVehicleDocumentShortcut}
          onOpenAiMechanic={(record) => {
            setAiMechanicServiceRecord(record);
            setShowAiMechanicModal(true);
          }}
          onOpenServiceBook={handleOpenServiceBook}
          onOpenReminders={() => setShowRemindersModal(true)}
          onOpenAddVehicle={() => {
            setVehicleModalMode("add");
            setShowVehicleModal(true);
          }}
          onOpenEditVehicle={() => {
            setVehicleModalMode("edit");
            setShowVehicleModal(true);
          }}
          onOpenBackup={() => setShowBackupModal(true)}
          onSwitchToMobile={() => handleSetPlatform("mobile")}
          onLogout={handleLogout}
        />
        {renderAppModals()}
      </Suspense>
    );
  }

  // Mobile preview mode
  if (appPlatform === "mobile") {
    return (
      <Suspense fallback={loadingShell}>
        <MobileApp
          variant="preview"
          vehicles={vehicles}
          reminders={reminders}
          currentVehicle={currentVehicle}
          onSelectVehicle={(veh) => setActiveVehicleId(veh.id)}
          serviceRecords={serviceRecords}
          fuelRecords={fuelRecords}
          oemSchedules={oemSchedules}
          toFixTasks={toFixTasks}
          garageParts={garageParts}
          tuningStages={tuningStages}
          receiptOwner={cacheOwner}
          onSaveScannedReceipt={handleSaveScannedReceipt}
          onAddServiceRecord={handleAddServiceRecord}
          onDeleteServiceRecord={handleDeleteServiceRecord}
          onAddFuelRecord={handleAddFuelRecord}
          onAddGaragePart={handleAddGaragePart}
          onDeleteGaragePart={handleDeleteGaragePart}
          onUpdateGaragePart={handleUpdateGaragePart}
          onCreateTuningStage={handleCreateTuningStage}
          onUpdateTuningStage={handleUpdateTuningStage}
          onDeleteTuningStage={handleDeleteTuningStage}
          onAddToFixTask={handleCreateToFixTask}
          onToggleToFixStatus={handleToggleToFixStatus}
          onUpdateMileage={handleUpdateMileage}
          onOpenAddVehicleModal={() => {
            setVehicleModalMode("add");
            setInitialVehicleVin(undefined);
            setShowVehicleModal(true);
          }}
          onOpenEditVehicleModal={() => {
            setVehicleModalMode("edit");
            setInitialVehicleVin(undefined);
            setShowVehicleModal(true);
          }}
          onApplyVinToVehicle={(vin, matchingVehicleId) => {
            const matchingVehicle = vehicles.find((vehicle) => vehicle.id === matchingVehicleId);
            if (matchingVehicle) setActiveVehicleId(matchingVehicle.id);
            setVehicleModalMode(matchingVehicle ? "edit" : "add");
            setInitialVehicleVin(vin);
            setShowVehicleModal(true);
          }}
          onOpenDataBackupModal={() => setShowBackupModal(true)}
          onSwitchToWebView={() => handleSetPlatform("web")}
          onOpenServiceBookModal={handleOpenServiceBook}
          onOpenRemindersModal={() => setShowRemindersModal(true)}
          onOpenAiMechanicModal={(record) => {
            setAiMechanicServiceRecord(record);
            setShowAiMechanicModal(true);
          }}
          onOpenScanReceiptModal={() => setShowScanReceiptModal(true)}
          onOpenScanStsModal={handleOpenVehicleDocumentScanner}
          onOpenScanVehicleDocumentShortcut={openVehicleDocumentShortcut}
          onOpenAddServiceModal={(data) => {
            setServiceModalInitialData(data);
            setShowAddServiceModal(true);
          }}
          onUpdateVehicleColor={(_vehicleId, color) => handleUpdateVehicleColor(color)}
          onUpdateDrivingConditions={handleUpdateDrivingConditions}
          allowServerManuals={isOnline && hasGarageAccess && cacheOwner.startsWith("account:")}
          onAuthSuccess={handleAuthSuccess}
          syncStatus={syncStatus}
          onDeleteFuelRecord={handleDeleteFuelRecord}
          onLoadDemoGarage={handleLoadDemoGarage}
          onLogout={handleLogout}
        />

        {renderAppModals()}
      </Suspense>
    );
  }

  return (
    <div
      className={`min-h-screen flex flex-col selection:bg-brand selection:text-white transition-colors duration-200 ${
        theme === "light"
          ? "bg-[#F4F5F8] text-slate-900"
          : "bg-[#0D131D] text-slate-100"
      }`}
    >
      <a href="#main-content" className="skip-link">Перейти к содержимому</a>
      {/* Top Application Bar with Navigation for Desktop */}
      <nav
        className={`app-navigation sticky top-0 z-40 backdrop-blur-md px-3 sm:px-6 py-2 shadow-md transition-colors duration-200 ${
          theme === "light"
            ? "bg-white/95 border-b border-slate-200 text-slate-900"
            : "bg-[#0D131D]/95 border-b border-[#243044] text-white"
        }`}
      >
        <div className="w-full max-w-7xl mx-auto flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 sm:gap-3 shrink-0">
            {/* Brand Logo & Name */}
            <button type="button" aria-label="Garage AI — главная"
              aria-current={activeView === "dashboard" ? "page" : undefined} onClick={() => setActiveView("dashboard")}
              className="flex items-center gap-2 cursor-pointer group"
            >
              <img src="/garage-ai-mark.png" alt="" className="w-7 h-7 sm:w-8 sm:h-8 rounded-lg group-hover:scale-105 transition-transform" />
              <img src="/garageai-wordmark.png" alt="GarageAI" className="w-24 h-5 object-contain object-left" />
            </button>

            {/* Desktop Navigation Links */}
            <div
              className={`hidden md:flex items-center gap-1 pl-2.5 border-l text-xs font-medium ${
                theme === "light" ? "border-slate-200" : "border-neutral-800"
              }`}
            >
              <button
                aria-current={activeView === "dashboard" ? "page" : undefined} onClick={() => setActiveView("dashboard")}
                className={`app-nav-item px-2.5 py-1 rounded-lg transition cursor-pointer ${
                  activeView === "dashboard"
                    ? theme === "light"
                      ? "bg-slate-100 text-slate-900 font-bold border border-slate-200 shadow-xs"
                      : "bg-[#1e293b] text-white font-bold border border-[#243044]"
                    : theme === "light"
                    ? "text-slate-600 hover:text-slate-900 hover:bg-slate-50"
                    : "text-slate-400 hover:text-white hover:bg-[#17202e]"
                }`}
              >
                <Home aria-hidden="true" />
                <span>Главная</span>
              </button>
              <button
                aria-current={activeView === "service_log" ? "page" : undefined} onClick={() => setActiveView("service_log")}
                className={`app-nav-item px-2.5 py-1 rounded-lg transition cursor-pointer flex items-center gap-1.5 ${
                  activeView === "service_log"
                    ? theme === "light"
                      ? "bg-slate-100 text-slate-900 font-bold border border-slate-200 shadow-xs"
                      : "bg-[#1e293b] text-white font-bold border border-[#243044]"
                    : theme === "light"
                    ? "text-slate-600 hover:text-slate-900 hover:bg-slate-50"
                    : "text-slate-400 hover:text-white hover:bg-[#17202e]"
                }`}
              >
                <BookOpen aria-hidden="true" />
                <span>Журнал</span>
                <span className="text-[10px] bg-brand/20 text-brand-strong px-1.5 py-0.2 rounded-full font-mono font-bold">
                  {currentRecords.length}
                </span>
              </button>
              <button
                aria-current={activeView === "oem_schedule" ? "page" : undefined} onClick={() => setActiveView("oem_schedule")}
                className={`app-nav-item px-2.5 py-1 rounded-lg transition cursor-pointer ${
                  activeView === "oem_schedule"
                    ? theme === "light"
                      ? "bg-slate-100 text-slate-900 font-bold border border-slate-200 shadow-xs"
                      : "bg-[#1e293b] text-white font-bold border border-[#243044]"
                    : theme === "light"
                    ? "text-slate-600 hover:text-slate-900 hover:bg-slate-50"
                    : "text-slate-400 hover:text-white hover:bg-[#17202e]"
                }`}
              >
                <ClipboardCheck aria-hidden="true" />
                <span>Регламент ТО</span>
              </button>
              <button
                aria-current={activeView === "expenses" ? "page" : undefined} onClick={() => setActiveView("expenses")}
                className={`app-nav-item px-2.5 py-1 rounded-lg transition cursor-pointer ${
                  activeView === "expenses"
                    ? theme === "light"
                      ? "bg-slate-100 text-slate-900 font-bold border border-slate-200 shadow-xs"
                      : "bg-[#1e293b] text-white font-bold border border-[#243044]"
                    : theme === "light"
                    ? "text-slate-600 hover:text-slate-900 hover:bg-slate-50"
                    : "text-slate-400 hover:text-white hover:bg-[#17202e]"
                }`}
              >
                <Wallet aria-hidden="true" />
                <span>Расходы</span>
              </button>
              <button
                aria-current={activeView === "garage_inventory" ? "page" : undefined} onClick={() => setActiveView("garage_inventory")}
                className={`app-nav-item px-2.5 py-1 rounded-lg transition cursor-pointer ${
                  activeView === "garage_inventory"
                    ? theme === "light"
                      ? "bg-slate-100 text-slate-900 font-bold border border-slate-200 shadow-xs"
                      : "bg-[#1e293b] text-white font-bold border border-[#243044]"
                    : theme === "light"
                    ? "text-slate-600 hover:text-slate-900 hover:bg-slate-50"
                    : "text-slate-400 hover:text-white hover:bg-[#17202e]"
                }`}
              >
                <Layers aria-hidden="true" />
                <span>Склад</span>
              </button>
              <button
                aria-current={activeView === "tuning" ? "page" : undefined} onClick={() => setActiveView("tuning")}
                className={`app-nav-item px-2.5 py-1 rounded-lg transition cursor-pointer ${
                  activeView === "tuning"
                    ? theme === "light"
                      ? "bg-slate-100 text-slate-900 font-bold border border-slate-200 shadow-xs"
                      : "bg-[#1e293b] text-white font-bold border border-[#243044]"
                    : theme === "light"
                    ? "text-slate-600 hover:text-slate-900 hover:bg-slate-50"
                    : "text-slate-400 hover:text-white hover:bg-[#17202e]"
                }`}
              >
                <Paintbrush aria-hidden="true" />
                <span>Тюнинг</span>
              </button>
            </div>
          </div>

          {/* Quick Utility Action Buttons & Theme Switcher */}
          <div className="app-navigation-actions flex items-center gap-1.5 shrink-0">
            {/* Server Sync & Database status indicator */}
            <button
              onClick={() => setShowBackupModal(true)}
              className={`app-nav-utility p-1 sm:px-2.5 sm:py-1 rounded-lg text-xs font-medium transition flex items-center gap-1.5 cursor-pointer shadow-xs border ${
                theme === "light"
                  ? "bg-slate-100 hover:bg-slate-200 text-slate-700 border-slate-200"
                  : "bg-[#17202E] hover:bg-[#1e293b] text-slate-200 border-[#243044]"
              }`}
              title={
                syncErrorMessage
                  ? `Ошибка синхронизации: ${syncErrorMessage}`
                  : "Статус сервера базы данных и резервное копирование"
              }
            >
              <span
                className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                  syncStatus === "error"
                    ? "bg-brand"
                    : isOnline
                    ? "bg-emerald-500 shadow-sm shadow-emerald-500/80 animate-pulse"
                    : "bg-amber-500"
                }`}
              />
              <Database aria-hidden="true" />
              <span className="hidden xl:inline text-xs">БД</span>
            </button>

            {/* AI Rev Assistant shortcut */}
            <button
              onClick={() => setShowAiMechanicModal(true)}
              className={`app-nav-utility app-nav-ai px-2.5 py-1 rounded-lg text-xs font-bold transition flex items-center gap-1.5 cursor-pointer border ${
                theme === "light"
                  ? "bg-amber-50 hover:bg-amber-100 text-amber-900 border-amber-200"
                  : "bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 border-amber-500/30"
              }`}
              title="Диагностический AI-ассистент"
            >
              <Sparkles aria-hidden="true" />
              <span className="hidden sm:inline">AI-диагностика</span>
              <span className="sm:hidden">AI</span>
            </button>

            {/* Receipt scanner shortcut */}
            <button
              onClick={() => setShowScanReceiptModal(true)}
              className={`app-nav-utility px-2.5 py-1 rounded-lg text-xs font-medium transition flex items-center gap-1.5 cursor-pointer border ${
                theme === "light"
                  ? "bg-slate-100 hover:bg-slate-200 text-slate-700 border-slate-200"
                  : "bg-[#17202E] hover:bg-[#1e293b] text-slate-200 border-[#243044]"
              }`}
              title="Сканировать чек или заказ-наряд"
            >
              <ScanLine aria-hidden="true" />
              <span className="hidden sm:inline">Сканер чеков</span>
            </button>

            {/* Service book official passport */}
            <button
              onClick={handleOpenServiceBook}
              className={`app-nav-utility px-2.5 py-1 rounded-lg text-xs font-medium transition flex items-center gap-1.5 cursor-pointer border ${
                theme === "light"
                  ? "bg-slate-100 hover:bg-slate-200 text-slate-700 border-slate-200"
                  : "bg-[#17202E] hover:bg-[#1e293b] text-slate-200 border-[#243044]"
              }`}
              title="Электронная сервисная книжка"
            >
              <FileText aria-hidden="true" />
              <span className="nav-secondary-label hidden md:inline">Сервисная книжка</span>
            </button>

            {/* Switch to Mobile App preview */}
            <button
              onClick={() => handleSetPlatform("mobile")}
              className={`app-nav-utility px-2.5 py-1 rounded-lg text-xs font-medium transition flex items-center gap-1.5 cursor-pointer border ${
                theme === "light"
                  ? "bg-slate-100 hover:bg-slate-200 text-slate-700 border-slate-200"
                  : "bg-[#17202E] hover:bg-[#1e293b] text-slate-200 border-[#243044]"
              }`}
              title="Переключить в режим мобильного приложения (iOS / Android)"
            >
              <Smartphone aria-hidden="true" />
              <span className="nav-secondary-label hidden lg:inline">Мобильное приложение</span>
            </button>

            {/* Install on PC / Download Desktop App */}
            <button
              onClick={() => {
                if (deferredInstallPrompt) {
                  deferredInstallPrompt.prompt();
                } else {
                  setShowInstallPcModal(true);
                }
              }}
              className={`app-nav-utility px-2.5 py-1 rounded-lg text-xs font-bold transition flex items-center gap-1.5 cursor-pointer border shadow-xs ${
                theme === "light"
                  ? "bg-brand-soft hover:bg-brand-soft-strong text-brand-hover border-brand-border"
                  : "bg-brand-strong/15 hover:bg-brand-strong/25 text-brand-light border-brand/30"
              }`}
              title="Установить Garage AI на компьютер (ПК) / Скачать как отдельное приложение"
            >
              <Download aria-hidden="true" className="w-3.5 h-3.5 text-brand-strong" />
              <span className="hidden sm:inline">Установить на ПК</span>
              <span className="sm:hidden">ПК</span>
            </button>

            {/* Theme Toggle Button: Светлая / Тёмная */}
            <div
              className={`flex items-center p-0.5 rounded-xl border text-xs shadow-xs transition-colors ${
                theme === "light"
                  ? "bg-slate-100 border-slate-300"
                  : "bg-[#17202E] border-[#243044]"
              }`}
            >
              <button
                id="theme-toggle-light" aria-pressed={theme === "light"}
                onClick={() => setTheme("light")}
                className={`app-theme-option px-2.5 py-1 rounded-lg font-bold flex items-center gap-1.5 transition cursor-pointer ${
                  theme === "light"
                    ? "bg-white text-slate-950 shadow-sm border border-slate-200"
                    : "text-slate-400 hover:text-slate-200"
                }`}
                title="Переключить на светлую тему"
              >
                <Sun aria-hidden="true" />
                <span className="hidden sm:inline">Светлая</span>
              </button>
              <button
                id="theme-toggle-dark" aria-pressed={theme === "dark"}
                onClick={() => setTheme("dark")}
                className={`app-theme-option px-2.5 py-1 rounded-lg font-bold flex items-center gap-1.5 transition cursor-pointer ${
                  theme === "dark"
                    ? "bg-brand-strong text-white shadow-sm"
                    : "text-slate-400 hover:text-slate-200"
                }`}
                title="Переключить на тёмную тему"
              >
                <Moon aria-hidden="true" />
                <span className="hidden sm:inline">Тёмная</span>
              </button>
            </div>
          </div>
        </div>
      </nav>

      {/* Main Container */}
      <main id="main-content" tabIndex={-1} className="app-main flex-1 w-full max-w-6xl mx-auto px-3 sm:px-6 pt-2 pb-24">
        {/* Car Header Hero */}
        <CarHeader
          vehicle={currentVehicle}
          allVehicles={vehicles}
          onSelectVehicle={(v) => setActiveVehicleId(v.id)}
          onUpdateMileage={handleUpdateMileage}
          onOpenVehicleModal={() => {
            setVehicleModalMode("edit");
            setShowVehicleModal(true);
          }}
          onOpenAddVehicle={() => {
            setVehicleModalMode("add");
            setShowVehicleModal(true);
          }}
          onOpenReminders={() => setShowRemindersModal(true)}
          onUpdateColor={handleUpdateVehicleColor}
          onUpdateModel3dUrl={handleUpdateVehicleModel3d}
          toFixTasks={toFixTasks}
          oemSchedules={oemSchedules}
          totalRecordsCount={currentRecords.length}
          compact={activeView !== "dashboard"}
          theme={theme}
        />

        {/* Dynamic View Rendering */}
        <div className="mt-5">
          {activeView === "dashboard" && vehicles.length === 0 && currentVehicle.id === "empty-garage" ? (
            <EmptyGarageState
              isDark={theme === "dark"}
              className="rounded-3xl border border-neutral-200/80 dark:border-[#243044] min-h-[420px]"
              onAddVehicle={() => {
                setVehicleModalMode("add");
                setShowVehicleModal(true);
              }}
              onLoadDemoGarage={!hasGarageAccess || cacheOwnerRef.current === "guest" ? handleLoadDemoGarage : undefined}
              onOpenScanReceipt={() => setShowScanReceiptModal(true)}
              onOpenAiDiagnostics={() => setShowAiMechanicModal(true)}
            />
          ) : activeView === "dashboard" && (
            <Dashboard
              vehicle={currentVehicle}
              serviceRecords={serviceRecords}
              fuelRecords={fuelRecords}
              toFixTasks={toFixTasks}
              oemSchedules={oemSchedules}
              onOpenAddService={() => {
                setServiceModalInitialData(undefined);
                setShowAddServiceModal(true);
              }}
              onOpenHistory={() => setActiveView("service_log")}
              onOpenAiDiagnostic={() => setShowAiMechanicModal(true)}
              onOpenExpenses={() => setActiveView("expenses")}
              onOpenScanReceipt={() => setShowScanReceiptModal(true)}
              onOpenOemSchedule={() => setActiveView("oem_schedule")}
              onOpenInventoryToFix={() => setActiveView("garage_inventory")}
              onOpenServiceBook={handleOpenServiceBook}
              onUpdateDrivingConditions={(conditions) => handleUpdateDrivingConditions(currentVehicle.id, conditions)}
              allowServerManuals={isOnline && hasGarageAccess && cacheOwner.startsWith("account:")}
            />
          )}

          {activeView === "service_log" && (
            <ServiceLogView
              vehicle={currentVehicle}
              records={serviceRecords}
              onAddRecord={() => {
                setServiceModalInitialData(undefined);
                setShowAddServiceModal(true);
              }}
              onScanReceipt={() => setShowScanReceiptModal(true)}
              onDeleteRecord={handleDeleteServiceRecord}
              onAskMechanic={(record) => {
                setAiMechanicServiceRecord(record);
                setShowAiMechanicModal(true);
              }}
            />
          )}

          {activeView === "oem_schedule" && (
            <OemScheduleView
              vehicle={currentVehicle}
              schedules={oemSchedules}
              onMarkDone={handleMarkOemDone}
              onAddScheduleItem={handleAddOemScheduleItem}
              onUpdateSchedules={handleSaveOemScheduleItems}
            />
          )}

          {activeView === "expenses" && (
            <ExpensesFuelView
              vehicle={currentVehicle}
              serviceRecords={serviceRecords}
              fuelRecords={fuelRecords}
              onAddFuelRecord={handleAddFuelRecord}
              onOpenAddService={() => {
                setServiceModalInitialData(undefined);
                setShowAddServiceModal(true);
              }}
            />
          )}

          {activeView === "garage_inventory" && (
            <GarageInventoryToFixView
              vehicle={currentVehicle}
              garageParts={garageParts}
              toFixTasks={toFixTasks}
              onAddPart={handleAddGaragePart}
              onUpdatePartStatus={(partId, status) => {
                const part = garageParts.find((item) => item.id === partId);
                if (!part) return;
                handleUpdateGaragePart({ ...part, status });
              }}
              onAddTask={handleCreateToFixTask}
              onCompleteTask={(taskId) => {
                const task = toFixTasks.find((t) => t.id === taskId);
                if (task) {
                  confirmVehicleCommand("Подтвердить завершение задачи «" + task.title + "» для автомобиля " + currentVehicle.make + " " + currentVehicle.model + "?", () => {
                    setServiceModalInitialData({
                      category: task.category || "ТО и замена жидкостей",
                      title: task.title,
                      description: task.description || task.title,
                      mileage: currentVehicle.currentMileage,
                    });
                    setShowAddServiceModal(true);
                  });
                }
              }}
              onInstallInService={handleInstallPartInService}
            />
          )}

          {activeView === "tuning" && (
            <TuningProjectView
              vehicle={currentVehicle}
              stages={tuningStages}
              onCreateStage={handleCreateTuningStage}
              onUpdateStage={handleUpdateTuningStage}
              onDeleteStage={handleDeleteTuningStage}
            />
          )}
        </div>
      </main>

      {/* Mobile Bottom Navigation Bar */}
      <nav
        className={`md:hidden fixed bottom-0 left-0 right-0 z-40 backdrop-blur-md px-2 py-1.5 flex items-center justify-around text-[10px] font-medium transition-colors shadow-2xl ${
          theme === "light"
            ? "bg-white/95 border-t border-slate-200 text-slate-500"
            : "bg-[#0D131D]/95 border-t border-[#243044] text-slate-400"
        }`}
      >
        <button
          aria-current={activeView === "dashboard" ? "page" : undefined} onClick={() => setActiveView("dashboard")}
          className={`flex flex-col items-center gap-1 p-1.5 rounded-xl transition ${
            activeView === "dashboard"
              ? theme === "light"
                ? "text-slate-900 font-bold"
                : "text-white font-bold"
              : theme === "light"
              ? "hover:text-slate-900"
              : "hover:text-neutral-200"
          }`}
        >
          <LayoutDashboard className="w-5 h-5" />
          <span>Главная</span>
        </button>

        <button
          aria-current={activeView === "service_log" ? "page" : undefined} onClick={() => setActiveView("service_log")}
          className={`flex flex-col items-center gap-1 p-1.5 rounded-xl transition ${
            activeView === "service_log"
              ? "text-brand-strong font-bold"
              : theme === "light"
              ? "hover:text-slate-900"
              : "hover:text-neutral-200"
          }`}
        >
          <Wrench className="w-5 h-5" />
          <span>Журнал</span>
        </button>

        <button
          onClick={() => {
            setServiceModalInitialData(undefined);
            setShowAddServiceModal(true);
          }}
          className="flex flex-col items-center justify-center -mt-5"
        >
          <div className="w-12 h-12 rounded-full bg-brand-strong text-white flex items-center justify-center shadow-lg shadow-brand-strong/40 active:scale-95 transition-transform">
            <Plus className="w-6 h-6" />
          </div>
          <span
            className={`text-[9px] font-bold mt-0.5 ${
              theme === "light" ? "text-slate-700" : "text-neutral-300"
            }`}
          >
            Ремонт
          </span>
        </button>

        <button
          aria-current={activeView === "expenses" ? "page" : undefined} onClick={() => setActiveView("expenses")}
          className={`flex flex-col items-center gap-1 p-1.5 rounded-xl transition ${
            activeView === "expenses"
              ? "text-emerald-500 font-bold"
              : theme === "light"
              ? "hover:text-slate-900"
              : "hover:text-neutral-200"
          }`}
        >
          <Wallet className="w-5 h-5" />
          <span>Расходы</span>
        </button>

        <button
          aria-current={activeView === "garage_inventory" ? "page" : undefined} onClick={() => setActiveView("garage_inventory")}
          className={`flex flex-col items-center gap-1 p-1.5 rounded-xl transition ${
            activeView === "garage_inventory"
              ? "text-blue-500 font-bold"
              : theme === "light"
              ? "hover:text-slate-900"
              : "hover:text-neutral-200"
          }`}
        >
          <Layers className="w-5 h-5" />
          <span>Гараж</span>
        </button>
      </nav>

      {/* Modals */}
      <Suspense fallback={null}>{renderAppModals()}</Suspense>
    </div>
  );
}
