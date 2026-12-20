import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "./App";
import { ProfileScreen } from "./mobile/screens/ProfileScreen";
import { ACTIVE_USER_KEY, invalidateSessionView, login, restoreSession } from "./api";

type Surface = { vehicles: { id: string }[]; syncStatus: string; onOpenScanVehicleDocumentShortcut?: () => void; onAuthSuccess(): void; onLogout(): Promise<boolean> };
let surface: Surface;
vi.mock("./mobile/MobileApp", () => ({
  MobileApp: (props: Surface) => {
    surface = props;
    return <output>{props.syncStatus}:{props.vehicles.map(v => v.id).join(",")}</output>;
  },
}));

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const session = (owner: string) => ({ username: owner, csrfToken: "fixture-" + owner });
const key = (scope: string) => "garagehub:" + scope + ":vehicles";
const seed = (scope: string, id: string) => localStorage.setItem(key(scope), JSON.stringify([{ id }]));
const fetcher = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>();
let container: HTMLDivElement, root: Root;

async function mount() {
  await act(async () => { root.render(<App />); });
  await act(async () => { await vi.dynamicImportSettled(); });
}

beforeEach(() => {
  invalidateSessionView();
  localStorage.clear();
  history.replaceState(null, "", "/?view=mobile");
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", fetcher);
  vi.stubGlobal("alert", vi.fn());
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  fetcher.mockReset();
});

describe("GarageAI account/guest session boundaries", () => {
  it.each(["network", "503", "malformed"])("does not mistake stored identity for a verified cookie on cold start: %s", async (failure) => {
    localStorage.setItem(ACTIVE_USER_KEY, "alice");
    seed("account:alice", "private-a");
    seed("guest", "local-guest");
    fetcher.mockImplementation(async () => {
      if (failure === "network") throw new TypeError("disconnected");
      return failure === "503" ? json({}, 503) : json({ csrfToken: "no-identity" });
    });
    await mount();
    expect(container.textContent).toContain("Повторить проверку");
    expect(container.textContent).not.toContain("private-a");
    expect(localStorage.getItem(ACTIVE_USER_KEY)).toBe("alice");
    expect(localStorage.getItem(key("account:alice"))).toContain("private-a");
    expect(localStorage.getItem(key("guest"))).toContain("local-guest");
    expect(fetcher.mock.calls.map(([url]) => url)).not.toContain("/api/data");
  });

  it("recovers a locked cold start from the retry button without discarding the private cache", async () => {
    localStorage.setItem(ACTIVE_USER_KEY, "alice");
    seed("account:alice", "kept-car");
    fetcher.mockImplementation(async () => json({}, 503));
    await mount();
    expect(container.textContent).toContain("Повторить проверку");
    fetcher.mockImplementation(async url => url.endsWith("/session") ? json(session("alice")) : json({}, 503));
    await act(async () => { container.querySelector("button")!.click(); await vi.dynamicImportSettled(); });
    expect(container.textContent).toBe("offline:kept-car");
  });

  it("never labels an offline web profile as synced", async () => {
    history.replaceState(null, "", "/?view=web");
    fetcher.mockImplementation(async () => json({}, 503));
    await mount();
    expect(container.querySelector("#web-scan-vehicle-document")).toBeNull();
    const profile = [...container.querySelectorAll("button")].find(b => b.textContent?.trim() === "Профиль");
    expect(profile, container.textContent || "empty view").toBeDefined();
    act(() => profile!.click());
    expect(container.textContent).toContain("Офлайн • синхронизация не подтверждена");
    expect(container.textContent).not.toContain("Синхронизировано с сервером");
  });

  it.each(["web", "mobile"])("opens the shared vehicle document scanner from a verified %s garage", async (view) => {
    history.replaceState(null, "", "/?view=" + view);
    fetcher.mockImplementation(async url => url.endsWith("/session") ? json(session("alice")) : json({ vehicles: [] }));
    await mount();

    if (view === "web") {
      const shortcut = container.querySelector<HTMLButtonElement>("#web-scan-vehicle-document");
      expect(shortcut?.textContent?.trim()).toBe("Сканировать СТС / ПТС");
      await act(async () => { shortcut!.click(); await vi.dynamicImportSettled(); });
    } else {
      expect(surface.onOpenScanVehicleDocumentShortcut).toBeTypeOf("function");
      await act(async () => { surface.onOpenScanVehicleDocumentShortcut?.(); await vi.dynamicImportSettled(); });
    }

    expect(container.textContent).toContain("Сканирование авто-документа");
    expect(fetcher.mock.calls.map(([url]) => url)).not.toContain("/api/ai/scan-vehicle-document");
  });

  it("uses only the guest snapshot on an explicit 401", async () => {
    localStorage.setItem(ACTIVE_USER_KEY, "alice");
    seed("account:alice", "private-a");
    seed("guest", "guest-car");
    fetcher.mockImplementation(async () => json({}, 401));
    await mount();
    expect(container.textContent).toBe("guest:guest-car");
    expect(surface.onOpenScanVehicleDocumentShortcut).toBeUndefined();
    expect(localStorage.getItem(ACTIVE_USER_KEY)).toBeNull();
    expect(localStorage.getItem(key("account:alice"))).toContain("private-a");
  });

  it("keeps a local-only guest usable when the API is offline", async () => {
    seed("guest", "guest-car");
    fetcher.mockImplementation(async () => { throw new Error("offline"); });
    await mount();
    expect(container.textContent).toBe("offline:guest-car");
    expect(localStorage.getItem(ACTIVE_USER_KEY)).toBeNull();
  });

  it("restores only the verified owner's snapshot if the data endpoint is offline", async () => {
    localStorage.setItem(ACTIVE_USER_KEY, "alice");
    seed("account:alice", "private-a");
    seed("account:bob", "private-b");
    fetcher.mockImplementation(async (url) => url.endsWith("/session") ? json(session("bob")) : json({}, 503));
    await mount();
    expect(container.textContent).toBe("offline:private-b");
    expect(localStorage.getItem(ACTIVE_USER_KEY)).toBe("bob");
    expect(localStorage.getItem(key("account:alice"))).toContain("private-a");
  });

  it("preserves owner, CSRF, data and UI on failed logout; restores the guest only on success", async () => {
    seed("guest", "guest-car");
    let status = 503;
    fetcher.mockImplementation(async (url) => url.endsWith("/session") ? json(session("alice")) :
      url.endsWith("/logout") ? json({ success: status === 200 }, status) : json({ vehicles: [{ id: "alice-car" }] }));
    await mount();
    await act(async () => { expect(await surface.onLogout()).toBe(false); });
    expect(container.textContent).toBe("error:alice-car");
    expect(window.alert).toHaveBeenCalledOnce();
    expect(localStorage.getItem(ACTIVE_USER_KEY)).toBe("alice");
    expect(localStorage.getItem(key("account:alice"))).toContain("alice-car");
    status = 200;
    await act(async () => { expect(await surface.onLogout()).toBe(true); });
    expect(container.textContent).toBe("guest:guest-car");
    expect(localStorage.getItem(ACTIVE_USER_KEY)).toBeNull();
    expect(localStorage.getItem(key("account:alice"))).toBeNull();
    for (const [, init] of fetcher.mock.calls.filter(([url]) => url.endsWith("/logout"))) {
      expect(new Headers(init?.headers).get("x-csrf-token")).toBe("fixture-alice");
    }
  });

  it("never relabels the first owner's vehicle while a new owner's data request is pending or unavailable", async () => {
    let count = 0, finish!: (value: Response) => void;
    fetcher.mockImplementation(async (url) => {
      if (url.endsWith("/session")) return json(session("alice"));
      if (url.endsWith("/login")) return json({ session: session("bob") });
      if (++count === 1) return json({ vehicles: [{ id: "alice-car" }] });
      return new Promise<Response>(resolve => { finish = resolve; });
    });
    await mount();
    expect(container.textContent).toBe("synced:alice-car");
    await act(async () => {
      await login("b@example.test", "fixture");
      void surface.onAuthSuccess();
    });
    expect(container.textContent).toBe("loading:");
    expect(localStorage.getItem(key("account:bob"))).not.toContain("alice-car");
    await act(async () => finish(json({}, 503)));
    expect(container.textContent).toBe("offline:");
    expect(localStorage.getItem(key("account:alice"))).toContain("alice-car");
  });

  it("removes a rendered owner's garage when a second session reader discovers expiration", async () => {
    seed("guest", "local");
    fetcher.mockImplementation(async url => url.endsWith("/session") ? json(session("alice")) : json({ vehicles: [{ id: "alice-car" }] }));
    await mount();
    expect(container.textContent).toBe("synced:alice-car");
    fetcher.mockImplementation(async () => json({}, 401));
    await act(async () => { await restoreSession(); });
    expect(container.textContent).toBe("guest:local");
  });

  it("locks the previous snapshot when another tab switches accounts and its cookie cannot be verified", async () => {
    fetcher.mockImplementation(async url => url.endsWith("/session") ? json(session("alice")) : json({ vehicles: [{ id: "alice-car" }] }));
    await mount();
    expect(container.textContent).toBe("synced:alice-car");
    seed("account:bob", "bob-car");
    fetcher.mockImplementation(async () => json({}, 503));
    await act(async () => {
      localStorage.setItem(ACTIVE_USER_KEY, "bob");
      window.dispatchEvent(new StorageEvent("storage", { key: ACTIVE_USER_KEY, oldValue: "alice", newValue: "bob" }));
    });
    expect(container.textContent).toContain("Повторить проверку");
    expect(container.textContent).not.toContain("alice-car");
    expect(localStorage.getItem(key("account:bob"))).toContain("bob-car");
    expect(localStorage.getItem(ACTIVE_USER_KEY)).toBe("bob");
  });

  it("keeps the actual profile signed in when the logout callback reports failure", async () => {
    fetcher.mockImplementation(async () => json(session("alice")));
    const leave = vi.fn().mockResolvedValue(false);
    await act(async () => root.render(<ProfileScreen vehicles={[]} serviceRecords={[]} garageParts={[]}
      onNavigate={() => {}} onOpenBackup={() => {}} onLogout={leave} syncStatus="synced" />));
    const logoutButton = () => [...container.querySelectorAll("button")].find(b => b.textContent?.includes("Выйти из аккаунта"));
    expect(logoutButton()).toBeDefined();
    await act(async () => logoutButton()!.click());
    expect(leave).toHaveBeenCalledOnce();
    expect(logoutButton()).toBeDefined();
    expect(container.textContent).not.toContain("Гостевой профиль");
  });

  it("does not fall back to private data when the cookie expires between session and data", async () => {
    seed("account:alice", "private-a"); seed("guest", "guest-car");
    fetcher.mockImplementation(async url => url.endsWith("/session") ? json(session("alice")) : json({}, 401));
    await mount();
    expect(container.textContent).toBe("guest:guest-car");
    expect(localStorage.getItem(ACTIVE_USER_KEY)).toBeNull();
  });
});
