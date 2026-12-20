// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";

type Auth = { cookie: string; csrfToken: string };
let child: ChildProcessWithoutNullStreams | undefined;
let baseUrl = "";
let tempDir = "";
let childOutput = "";
let emailCaptureFile = "";

async function freePort(): Promise<number> {
  const server = net.createServer();
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Could not allocate test port");
  const port = address.port;
  await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  return port;
}

async function waitForServer(): Promise<void> {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (child?.exitCode !== null && child?.exitCode !== undefined) {
      throw new Error(`Test server exited early: ${childOutput}`);
    }
    try {
      const response = await fetch(`${baseUrl}/api/health`);
      if (response.ok) return;
    } catch {
      // The server has not started listening yet.
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error(`Test server did not become ready: ${childOutput}`);
}

async function register(username: string): Promise<Auth> {
  const email = `${username}@example.test`;
  const ipOctet = Array.from(username).reduce((sum, char) => (sum + char.charCodeAt(0)) % 240, 1);
  const testClientIp = `198.51.100.${ipOctet}`;
  const response = await fetch(`${baseUrl}/api/auth/register`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: baseUrl, "x-forwarded-for": testClientIp },
    body: JSON.stringify({ email, password: "TestPassword-123!" }),
  });
  const body = await response.json() as { pendingEmailVerification?: boolean; error?: string };
  if (response.status !== 202 || !body.pendingEmailVerification) {
    throw new Error(`Registration failed for ${username}: ${response.status} ${JSON.stringify(body)}`);
  }
  const lines = fs.existsSync(emailCaptureFile) ? fs.readFileSync(emailCaptureFile, "utf8").trim().split(/\r?\n/).filter(Boolean) : [];
  const captured = lines.map((line) => JSON.parse(line) as { email: string; code: string }).reverse().find((item) => item.email === email);
  if (!captured) throw new Error(`Registration did not capture an email code for ${username}`);
  const verified = await fetch(`${baseUrl}/api/auth/email/verify`, { method: "POST", headers: { "content-type": "application/json", origin: baseUrl, "x-forwarded-for": testClientIp }, body: JSON.stringify({ email, code: captured.code }) });
  const verifiedBody = await verified.json() as { session?: { csrfToken?: string }; error?: string };
  if (verified.status !== 200 || !verifiedBody.session?.csrfToken) throw new Error(`Email verification failed for ${username}: ${verified.status} ${JSON.stringify(verifiedBody)}`);
  const setCookie = verified.headers.get("set-cookie");
  if (!setCookie) throw new Error("Verification did not set a session cookie");
  return { cookie: setCookie.split(";")[0], csrfToken: verifiedBody.session.csrfToken };
}

async function request(auth: Auth, route: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  headers.set("cookie", auth.cookie);
  headers.set("origin", baseUrl);
  if (init.method && !["GET", "HEAD"].includes(init.method.toUpperCase())) {
    headers.set("x-csrf-token", auth.csrfToken);
  }
  return fetch(`${baseUrl}${route}`, { ...init, headers });
}

describe("HTTP tenant isolation", { timeout: 60_000 }, () => {
  beforeAll(async () => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "garageai-http-isolation-"));
    emailCaptureFile = path.join(tempDir, "email-codes.ndjson");
    const port = await freePort();
    baseUrl = `http://127.0.0.1:${port}`;
    const spawned = spawn(
      process.execPath,
      ["node_modules/tsx/dist/cli.mjs", "server.ts"],
      {
        cwd: process.cwd(),
        env: {
          ...process.env,
          NODE_ENV: "test",
          DISABLE_HMR: "true",
          // The HTTP integration server uses disposable test files, never real production data.
          GARAGE_ALLOW_EPHEMERAL_STORAGE: "true",
          DATABASE_URL: "",
          PORT: String(port),
          GARAGE_DB_FILE: path.join(tempDir, "garage_store.json"),
          GARAGE_SESSIONS_FILE: path.join(tempDir, "sessions.json"),
          GARAGE_MANUALS_FILE: path.join(tempDir, "manuals-rag.json"),
          GEMINI_API_KEY: "",
          OPENROUTER_API_KEY: "",
          OPENROUTER_RECEIPT_API_KEY: "",
          OPENROUTER_DOCUMENT_API_KEY: "",
          GOOGLE_GENAI_USE_VERTEXAI: "false",
          GOOGLE_CLOUD_PROJECT: "",
          AGENTS_SERVICE_URL: "https://garageai-agents-test.example",
          AGENTS_API_TOKEN: "integration-test-token",
          AGENTS_ALLOWED_USERNAMES: "agent-proxy-validation@example.test",
          ALLOWED_ORIGINS: baseUrl,
          TRUSTED_PROXY_HOPS: "1",
          EMAIL_CODE_SECRET: "integration-test-email-secret",
          EMAIL_CODE_CAPTURE_FILE: emailCaptureFile,
          RESEND_API_KEY: "integration-test-resend-key",
          EMAIL_FROM: "GarageAI <test@example.test>",
        },
        stdio: ["pipe", "pipe", "pipe"],
      },
    );
    child = spawned;
    spawned.stdout.on("data", (chunk) => { childOutput += String(chunk); });
    spawned.stderr.on("data", (chunk) => { childOutput += String(chunk); });
    await waitForServer();
  }, 30_000);

  afterAll(async () => {
    if (child && child.exitCode === null) {
      child.kill("SIGTERM");
      await new Promise<void>((resolve) => {
        const timeout = setTimeout(() => {
          child?.kill("SIGKILL");
          resolve();
        }, 3_000);
        child?.once("exit", () => {
          clearTimeout(timeout);
          resolve();
        });
      });
    }
    if (tempDir) fs.rmSync(tempDir, { recursive: true, force: true });
  });


  it("binds exact estimate evidence to the explicitly confirmed vehicle in the session garage", async () => {
    const owner = await register("market-owner-spec");
    const other = await register("market-other-spec");
    const fixture = { make: "Toyota", model: "Corolla Cross", generation: "XG10", market: "US", year: 2023, currentMileage: 20_000,
      engine: "2.0L Dynamic Force Hybrid (196 hp)", transmission: "E-CVT", driveType: "AWD" };
    const json = (method: string, value: unknown) => ({ method, headers: { "content-type": "application/json" }, body: JSON.stringify(value) });
    const create = await request(owner, "/api/vehicles", json("POST", fixture));
    expect(create.status).toBe(201);
    const saved = await create.json() as { id: string; market?: string; confirmedMarket?: string };
    expect(saved).toMatchObject({ market: "US" });
    expect(saved).not.toHaveProperty("confirmedMarket");
    const audit = async (viewer: Auth, vehicle: object) => {
      const response = await request(viewer, "/api/ai/audit-estimate", json("POST", {
        vehicle, estimate: { title: "Топливный бак" },
      }));
      expect(response.status).toBe(200);
      return await response.json() as { verdict: string; mode: string };
    };
    const payload = { ...fixture, id: saved.id, confirmedMarket: "US" };
    expect(await audit(owner, payload)).toMatchObject({ mode: "catalog_only", verdict: expect.stringContaining("Нет проверенных фрагментов") });
    const vehiclePath = "/api/vehicles/" + saved.id;
    expect((await request(owner, vehiclePath, json("PUT", { market: "US", confirmedMarket: "RU" }))).status).toBe(400);
    const fix = await request(owner, vehiclePath, json("PUT", { market: "US", confirmedMarket: "US" }));
    expect(fix.status).toBe(200);
    expect(await fix.json()).toMatchObject({ market: "US", confirmedMarket: "US" });
    const directCreate = await request(owner, "/api/vehicles", json("POST", { ...fixture, confirmedMarket: "US" }));
    expect(directCreate.status).toBe(201);
    expect(await directCreate.json()).toMatchObject({ market: "US", confirmedMarket: "US" });
    const ownAudit = await audit(owner, { ...fixture, id: saved.id });
    expect(ownAudit).toMatchObject({ mode: "catalog_only", verdict: expect.stringContaining("временно недоступна") });
    for (const wrong of [
      { ...payload, id: undefined }, { ...payload, engine: "20L Dynamic Force Hybrid (196 hp)" },
      { ...payload, year: 2024 }, { ...payload, market: "CA" },
    ]) expect((await audit(owner, wrong)).verdict).toContain("Нет проверенных фрагментов");
    expect((await audit(other, payload)).verdict).toContain("Нет проверенных фрагментов");
    const mileage = await request(owner, vehiclePath, json("PUT", { currentMileage: 20_000 }));
    expect(await mileage.json()).toMatchObject({ market: "US", confirmedMarket: "US" });
    for (const declared of ["CA", "US", ""]) {
      const changed = await request(owner, vehiclePath, json("PUT", { market: declared }));
      expect(changed.status).toBe(200);
      const profile = await changed.json();
      expect(profile).not.toHaveProperty("confirmedMarket");
      if (declared) expect(profile).toMatchObject({ market: declared });
      else expect(profile).not.toHaveProperty("market");
    }
    expect((await audit(owner, payload)).verdict).toContain("Нет проверенных фрагментов");
    const imported = await request(other, "/api/backup/import", json("POST", { vehicles: [payload] }));
    expect(imported.status).toBe(200);
    const restoredVehicle = await (await request(other, vehiclePath)).json();
    expect(restoredVehicle).toMatchObject({ market: "US" });
    expect(restoredVehicle).not.toHaveProperty("confirmedMarket");
  });

  it("rejects invalid vehicle dates, years, mileage and VIN without changing the saved vehicle", async () => {
    const owner = await register("vehicle-field-bounds");
    const fixture = { make: "Nissan", model: "X-Trail", year: 2011, currentMileage: 0 };
    const json = (method: string, value: unknown) => ({ method, headers: { "content-type": "application/json" }, body: JSON.stringify(value) });
    for (const invalid of [
      { year: 1800 }, { year: new Date().getUTCFullYear() + 1 },
      { currentMileage: undefined }, { currentMileage: null }, { currentMileage: 20.5 }, { vin: "INVALID" },
    ]) expect((await request(owner, "/api/vehicles", json("POST", { ...fixture, ...invalid }))).status).toBe(400);
    const created = await request(owner, "/api/vehicles", json("POST", fixture));
    expect(created.status).toBe(201);
    const saved = await created.json();
    const path = "/api/vehicles/" + saved.id;
    for (const patch of [{ year: 1800 }, { currentMileage: null }, { currentMileage: 10_000_000 }, { vin: "INVALID" }]) {
      expect((await request(owner, path, json("PUT", patch))).status).toBe(400);
    }
    for (const mileage of [null, false, 1.5, "Infinity"]) {
      expect((await request(owner, path + "/mileage", json("PATCH", { mileage }))).status).toBe(400);
    }
    expect(await (await request(owner, path)).json()).toMatchObject({ year: 2011, currentMileage: 0 });

    const record = { vehicleId: saved.id, title: "Техническое обслуживание", date: "2026-02-28", mileage: 0 };
    const expensiveParts = [{ name: "Проверка лимита", quantity: 2, unitPrice: 1_000_000_000 }];
    expect((await request(owner, "/api/services", json("POST", { ...record, date: "2026-02-29" }))).status).toBe(400);
    expect((await request(owner, "/api/services", json("POST", { ...record, parts: expensiveParts }))).status).toBe(400);
    const service = await request(owner, "/api/services", json("POST", { ...record, laborCost: 300 }));
    expect(service.status).toBe(201);
    const servicePath = "/api/services/" + (await service.json()).id;
    expect((await request(owner, servicePath, json("PUT", { parts: expensiveParts }))).status).toBe(400);
    const updated = await request(owner, servicePath, json("PUT", { parts: [{ name: "Материал", quantity: 0.5, unitPrice: 200 }] }));
    expect(await updated.json()).toMatchObject({ totalCost: 400 });

    const fuel = await request(owner, "/api/fuel", json("POST", { vehicleId: saved.id, date: "2026-02-28", mileage: 0, liters: 0.5, pricePerLiter: 0 }));
    expect(fuel.status).toBe(201);
    expect(await fuel.json()).toMatchObject({ liters: 0.5, pricePerLiter: 0, totalCost: 0 });
  });

  it("keeps the public health response free of configuration and tenant details", async () => {
    const response = await fetch(`${baseUrl}/api/health`);
    expect(response.status).toBe(200);
    const health = await response.json() as Record<string, unknown>;
    expect(health).toEqual(expect.objectContaining({ status: "ok" }));
    expect(health).not.toHaveProperty("storageProvider");
    expect(health).not.toHaveProperty("hasApiKey");
    expect(health).not.toHaveProperty("hasAiConfigured");
    expect(health).not.toHaveProperty("hasGeminiConfigured");
    expect(health).not.toHaveProperty("vertexAiEnabled");
    expect(health).not.toHaveProperty("vehiclesCount");
    expect(health).not.toHaveProperty("lastUpdated");
  });

  it("replays confirmed receipt IDs once per owner, rejecting changed data without recording it", async () => {
    const alice = await register("scan-replay-alice");
    const bob = await register("scan-replay-bob");
    const post = (auth: Auth, route: string, value: unknown) => request(auth, route, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(value),
    });
    for (const owner of [alice, bob]) {
      const vehicle = await post(owner, "/api/vehicles", { id: "synthetic-car", make: "Test", model: "Receipt", year: 2020, currentMileage: 10 });
      expect(vehicle.status).toBe(201);
      const { id: vehicleId } = await vehicle.json();
      for (const [prefix, route] of [["srv", "/api/services"], ["fuel", "/api/fuel"]]) {
        const payload = { id: prefix + "-scan-00000000-0000-4000-8000-000000000001", vehicleId,
          date: "2026-01-02", mileage: 10, totalCost: 123, ...(prefix === "srv" ? { title: "Test" } : { liters: 1, pricePerLiter: 123 }) };
        expect((await post(owner, route, payload)).status).toBe(201);
        const duplicate = await post(owner, route, payload);
        expect(duplicate.status).toBe(200);
        expect((await duplicate.json()).id).toBe(payload.id);
        expect((await post(owner, route, { ...payload, totalCost: 444 })).status).toBe(409);
        const rows = await (await request(owner, route)).json();
        expect(rows.filter((r: any) => r.id === payload.id)).toHaveLength(1);
        expect(rows).toHaveLength(1);
      }
    }
  });

  it("rejects anonymous access to private garage routes", async () => {
    const response = await fetch(`${baseUrl}/api/vehicles`);
    expect(response.status).toBe(401);
  });

  it("uses email for password login and rejects an unknown legacy username", async () => {
    const owner = await register("email-only-login");

    const loginWithEmail = await fetch(baseUrl + "/api/auth/login", {
      method: "POST",
      headers: { origin: baseUrl, "content-type": "application/json", "x-forwarded-for": "198.51.100.36" },
      body: JSON.stringify({ email: " EMAIL-ONLY-LOGIN@example.test ", password: "TestPassword-123!" }),
    });
    expect(loginWithEmail.status).toBe(200);
    expect((await loginWithEmail.json() as { session?: { email?: string } }).session?.email).toBe("email-only-login@example.test");

    const loginWithoutEmail = await fetch(baseUrl + "/api/auth/login", {
      method: "POST",
      headers: { origin: baseUrl, "content-type": "application/json", "x-forwarded-for": "198.51.100.37" },
      body: JSON.stringify({ username: "email-only-login", password: "TestPassword-123!" }),
    });
    expect(loginWithoutEmail.status).toBe(401);
    expect(owner.cookie).toBeTruthy();
  });

  it("resets a password by email and revokes the previous session", async () => {
    const owner = await register("password-reset-owner");
    const requestReset = await fetch(baseUrl + "/api/auth/password/reset/request", {
      method: "POST",
      headers: { origin: baseUrl, "content-type": "application/json", "x-forwarded-for": "198.51.100.41" },
      body: JSON.stringify({ email: "password-reset-owner@example.test" }),
    });
    expect(requestReset.status).toBe(200);

    const lines = fs.readFileSync(emailCaptureFile, "utf8").trim().split(/\r?\n/).filter(Boolean);
    const resetMessage = lines.map((line) => JSON.parse(line) as { email: string; code: string }).reverse().find((item) => item.email === "password-reset-owner@example.test");
    expect(resetMessage).toBeDefined();

    const confirmReset = await fetch(baseUrl + "/api/auth/password/reset/confirm", {
      method: "POST",
      headers: { origin: baseUrl, "content-type": "application/json", "x-forwarded-for": "198.51.100.42" },
      body: JSON.stringify({ email: "password-reset-owner@example.test", code: resetMessage!.code, password: "ChangedPassword-456!" }),
    });
    expect(confirmReset.status).toBe(200);
    expect((await fetch(baseUrl + "/api/auth/session", { headers: { cookie: owner.cookie } })).status).toBe(401);

    const oldPasswordLogin = await fetch(baseUrl + "/api/auth/login", {
      method: "POST",
      headers: { origin: baseUrl, "content-type": "application/json", "x-forwarded-for": "198.51.100.43" },
      body: JSON.stringify({ email: "password-reset-owner@example.test", password: "TestPassword-123!" }),
    });
    expect(oldPasswordLogin.status).toBe(401);

    const newPasswordLogin = await fetch(baseUrl + "/api/auth/login", {
      method: "POST",
      headers: { origin: baseUrl, "content-type": "application/json", "x-forwarded-for": "198.51.100.44" },
      body: JSON.stringify({ email: "password-reset-owner@example.test", password: "ChangedPassword-456!" }),
    });
    expect(newPasswordLogin.status).toBe(200);
  });

  it("prevents one user from reading, updating, deleting, or exporting another user's records", async () => {
    const alice = await register("alice-test");
    const bob = await register("bob-test");

    const created = await request(alice, "/api/vehicles", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ make: "Toyota", model: "IsolationTest", year: 2020, currentMileage: 12000 }),
    });
    expect(created.status).toBe(201);
    const aliceVehicle = await created.json() as { id: string };

    const serviceResponse = await request(alice, "/api/services", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        vehicleId: aliceVehicle.id,
        title: "Private service record",
        date: "2026-10-01",
        mileage: 12000,
        description: "Isolation integration test",
      }),
    });
    expect(serviceResponse.status).toBe(201);
    const aliceService = await serviceResponse.json() as { id: string };

    const bobList = await request(bob, "/api/vehicles");
    expect(bobList.status).toBe(200);
    expect(await bobList.json()).toEqual([]);

    expect((await request(bob, `/api/vehicles/${aliceVehicle.id}`)).status).toBe(404);
    expect((await request(bob, `/api/vehicles/${aliceVehicle.id}`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ make: "Hijacked", model: "Vehicle" }),
    })).status).toBe(404);
    expect((await request(bob, `/api/vehicles/${aliceVehicle.id}`, { method: "DELETE" })).status).toBe(404);

    const bobServices = await request(bob, "/api/services");
    expect(bobServices.status).toBe(200);
    expect(await bobServices.json()).toEqual([]);
    expect((await request(bob, `/api/services/${aliceService.id}`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ title: "Hijacked service" }),
    })).status).toBe(404);
    expect((await request(bob, `/api/services/${aliceService.id}`, { method: "DELETE" })).status).toBe(404);

    const bobBackup = await request(bob, "/api/backup/export");
    expect(bobBackup.status).toBe(200);
    const backupText = await bobBackup.text();
    expect(backupText).not.toContain(aliceVehicle.id);
    expect(backupText).not.toContain(aliceService.id);
    expect(backupText).not.toContain("IsolationTest");
    expect(backupText).not.toContain("Private service record");

    const aliceList = await request(alice, "/api/vehicles");
    expect(aliceList.status).toBe(200);
    expect(await aliceList.json()).toEqual([expect.objectContaining({ id: aliceVehicle.id, model: "IsolationTest" })]);
    const aliceServices = await request(alice, "/api/services");
    expect(aliceServices.status).toBe(200);
    expect(await aliceServices.json()).toEqual([expect.objectContaining({ id: aliceService.id, title: "Private service record" })]);
  });

  it("exports only the requested owned vehicle and never falls back to the full garage for an invalid selection", async () => {
    const owner = await register("backup-scope-owner");
    const other = await register("backup-scope-other");

    for (const [auth, id] of [[owner, "backup-owned-a"], [owner, "backup-owned-b"], [other, "backup-foreign"]] as const) {
      const result = await request(auth, "/api/vehicles", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id, make: "Honda", model: "Civic", year: 2020, currentMileage: 1000 }),
      });
      expect(result.status).toBe(201);
    }

    const noSession = await fetch(`${baseUrl}/api/backup/export`);
    expect(noSession.status).toBe(401);
    expect(noSession.headers.get("cache-control")).toBe("no-store");

    const full = await request(owner, "/api/backup/export");
    expect(full.status).toBe(200);
    expect(full.headers.get("cache-control")).toBe("no-store");
    expect((await full.json()).vehicles.map((vehicle: { id: string }) => vehicle.id).sort()).toEqual(["backup-owned-a", "backup-owned-b"]);

    const selected = await request(owner, "/api/backup/export?vehicleId=backup-owned-a");
    expect(selected.status).toBe(200);
    expect(selected.headers.get("cache-control")).toBe("no-store");
    expect((await selected.json()).vehicles.map((vehicle: { id: string }) => vehicle.id)).toEqual(["backup-owned-a"]);

    for (const query of ["vehicleId=does-not-exist", "vehicleId=backup-foreign", "vehicleId=", "vehicleId=backup-owned-a&vehicleId=backup-owned-b", "vehicleId%5B%5D=backup-owned-a"]) {
      const response = await request(owner, `/api/backup/export?${query}`);
      expect(response.status).toBe(404);
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(response.headers.has("content-disposition")).toBe(false);
      expect(Object.keys(await response.json())).toEqual(["error"]);
    }
  });

  it("isolates all garage collections and rejects cross-user restore references", async () => {
    const owner = await register("resource-owner");
    const other = await register("resource-other");

    const vehicleResponse = await request(owner, "/api/vehicles", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id: "resource-owner-car", make: "Honda", model: "PrivateResourceTest", year: 2024, currentMileage: 1000 }),
    });
    expect(vehicleResponse.status).toBe(201);

    const reminder = await request(owner, "/api/reminders", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id: "owner-reminder", vehicleId: "resource-owner-car", kind: "osago", startDate: "2026-10-01", durationMonths: 12, price: 12000, notes: "Private reminder test" }),
    });
    expect(reminder.status).toBe(201);

    const fuel = await request(owner, "/api/fuel", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id: "owner-fuel", vehicleId: "resource-owner-car", date: "2026-10-02", mileage: 1000, liters: 30, pricePerLiter: 60, totalCost: 1800, station: "Private station test" }),
    });
    expect(fuel.status).toBe(201);

    const part = await request(owner, "/api/inventory", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id: "owner-part", vehicleId: "resource-owner-car", name: "Private brake pads", partNumber: "OWNER-TEST-001", quantity: 2 }),
    });
    expect(part.status).toBe(201);
    for (const update of [{ quantity: -1 }, { purchasePrice: -1 }, { purchaseDate: "not-a-date" }, { category: "unknown-category" }]) {
      const result = await request(owner, "/api/inventory/owner-part", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(update) });
      expect(result.status).toBe(400);
    }
    const fractional = await request(owner, "/api/inventory/owner-part", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ quantity: 0.5 }) });
    expect(fractional.status).toBe(200);
    expect(await fractional.json()).toMatchObject({ quantity: 0.5 });


    const task = await request(owner, "/api/to-fix", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id: "owner-task", vehicleId: "resource-owner-car", title: "Private repair task" }),
    });
    expect(task.status).toBe(201);

    const schedule = await request(owner, "/api/oem-schedule", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ vehicleId: "resource-owner-car", items: [{ id: "owner-oem", title: "Private service interval", intervalKm: 10000 }] }),
    });
    expect(schedule.status).toBe(201);
    const fractionalMonths = await request(owner, "/api/oem-schedule/owner-oem", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ intervalMonths: 1.5 }) });
    expect(fractionalMonths.status).toBe(400);


    const tuning = await request(owner, "/api/tuning", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id: "owner-tuning", vehicleId: "resource-owner-car", title: "Private tuning project" }),
    });
    expect(tuning.status).toBe(201);

    const otherDataResponse = await request(other, "/api/data");
    expect(otherDataResponse.status).toBe(200);
    const otherData = await otherDataResponse.json() as Record<string, unknown[]>;
    for (const key of ["vehicles", "reminders", "serviceRecords", "fuelRecords", "oemSchedules", "garageParts", "toFixTasks", "tuningStages"]) {
      expect(otherData[key], `other user should not see ${key}`).toEqual([]);
    }

    expect(await (await request(other, "/api/reminders")).json()).toEqual([]);
    expect(await (await request(other, "/api/fuel")).json()).toEqual([]);
    expect(await (await request(other, "/api/inventory")).json()).toEqual([]);
    expect(await (await request(other, "/api/to-fix")).json()).toEqual([]);
    expect(await (await request(other, "/api/oem-schedule")).json()).toEqual([]);
    expect(await (await request(other, "/api/tuning")).json()).toEqual([]);

    expect((await request(other, "/api/reminders/owner-reminder", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ kind: "osago", vehicleId: "resource-owner-car", startDate: "2026-10-01" }) })).status).toBe(404);
    expect((await request(other, "/api/reminders/owner-reminder", { method: "DELETE" })).status).toBe(404);
    expect((await request(other, "/api/fuel/owner-fuel", { method: "DELETE" })).status).toBe(404);
    expect((await request(other, "/api/inventory/owner-part", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ name: "Hijacked part" }) })).status).toBe(404);
    expect((await request(other, "/api/inventory/owner-part", { method: "DELETE" })).status).toBe(404);
    expect((await request(other, "/api/inventory/owner-part/install", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" })).status).toBe(404);
    expect((await request(other, "/api/to-fix/owner-task", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ title: "Hijacked task" }) })).status).toBe(404);
    expect((await request(other, "/api/to-fix/owner-task/complete", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" })).status).toBe(404);
    expect((await request(other, "/api/to-fix/owner-task", { method: "DELETE" })).status).toBe(404);
    expect((await request(other, "/api/oem-schedule/owner-oem", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ title: "Hijacked schedule" }) })).status).toBe(404);
    expect((await request(other, "/api/tuning/owner-tuning", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ title: "Hijacked tuning" }) })).status).toBe(404);
    expect((await request(other, "/api/tuning/owner-tuning", { method: "DELETE" })).status).toBe(404);
    expect((await request(other, "/api/stats/resource-owner-car")).status).toBe(404);

    const exportedOther = await request(other, "/api/backup/export");
    expect(exportedOther.status).toBe(200);
    const otherExport = await exportedOther.text();
    for (const privateValue of ["PrivateResourceTest", "Private reminder test", "Private station test", "Private brake pads", "Private repair task", "Private service interval", "Private tuning project"]) {
      expect(otherExport).not.toContain(privateValue);
    }

    const invalidRestore = await request(other, "/api/backup/import", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ vehicles: [], serviceRecords: [{ id: "stolen-service", vehicleId: "resource-owner-car" }] }),
    });
    expect(invalidRestore.status).toBe(400);

    const ownerDataResponse = await request(owner, "/api/data");
    expect(ownerDataResponse.status).toBe(200);
    const ownerData = await ownerDataResponse.json() as Record<string, Array<{ id?: string; title?: string; name?: string }>>;
    expect(ownerData.vehicles).toEqual([expect.objectContaining({ id: "resource-owner-car", model: "PrivateResourceTest" })]);
    expect(ownerData.reminders).toEqual([expect.objectContaining({ id: "owner-reminder" })]);
    expect(ownerData.fuelRecords).toEqual([expect.objectContaining({ id: "owner-fuel" })]);
    expect(ownerData.garageParts).toEqual([expect.objectContaining({ id: "owner-part" })]);
    expect(ownerData.toFixTasks).toEqual([expect.objectContaining({ id: "owner-task" })]);
    expect(ownerData.oemSchedules).toEqual([expect.objectContaining({ id: "owner-oem" })]);
    expect(ownerData.tuningStages).toEqual([expect.objectContaining({ id: "owner-tuning" })]);
  });

  it("restores a valid backup atomically for only the receiving user", async () => {
    const receiver = await register("restore-receiver");
    const unrelated = await register("restore-unrelated");
    const backup = {
      vehicles: [{ id: "restore-car", make: "Mazda", model: "RestoreIsolation", year: 2022, currentMileage: 1234 }],
      reminders: [{ id: "restore-reminder", vehicleId: "restore-car", kind: "osago", startDate: "2026-01-01", durationMonths: 12 }],
      serviceRecords: [{ id: "restore-service", vehicleId: "restore-car", title: "Restored service", date: "2026-01-01", mileage: 1234, description: "Backup restore test" }],
      fuelRecords: [],
      oemSchedules: [],
      garageParts: [],
      toFixTasks: [],
      tuningStages: [],
    };

    const response = await request(receiver, "/api/backup/import", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(backup),
    });
    expect(response.status).toBe(200);

    const receiverDataResponse = await request(receiver, "/api/data");
    expect(receiverDataResponse.status).toBe(200);
    const receiverData = await receiverDataResponse.json() as Record<string, Array<{ id?: string; model?: string; title?: string }>>;
    expect(receiverData.vehicles).toEqual([expect.objectContaining({ id: "restore-car", model: "RestoreIsolation" })]);
    expect(receiverData.reminders).toEqual([expect.objectContaining({ id: "restore-reminder" })]);
    expect(receiverData.serviceRecords).toEqual([expect.objectContaining({ id: "restore-service", title: "Restored service" })]);

    const unrelatedData = await (await request(unrelated, "/api/data")).json() as Record<string, unknown[]>;
    for (const key of ["vehicles", "reminders", "serviceRecords", "fuelRecords", "oemSchedules", "garageParts", "toFixTasks", "tuningStages"]) {
      expect(unrelatedData[key], `backup import must not change unrelated user's ${key}`).toEqual([]);
    }

    const invalid = await request(receiver, "/api/backup/import", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ vehicles: [], serviceRecords: [{ id: "orphan-service", vehicleId: "missing-vehicle" }] }),
    });
    expect(invalid.status).toBe(400);
    const afterInvalidData = await (await request(receiver, "/api/data")).json() as Record<string, Array<{ id?: string }>>;
    expect(afterInvalidData.vehicles).toEqual([expect.objectContaining({ id: "restore-car" })]);
    expect(afterInvalidData.serviceRecords).toEqual([expect.objectContaining({ id: "restore-service" })]);

    const exportResponse = await request(receiver, "/api/backup/export");
    expect(exportResponse.status).toBe(200);
    const exported = await exportResponse.json() as { vehicles: Array<{ id: string }> };
    expect(exported.vehicles).toEqual([expect.objectContaining({ id: "restore-car" })]);
  });

  it("blocks paid agent requests from users outside the configured allowlist", async () => {
    const unlisted = await register("unlisted-agent-user");
    const response = await request(unlisted, "/api/agents/run", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ task: "Review this project", agents: ["qa"] }),
    });
    expect(response.status).toBe(403);
  });

  it("validates agent proxy requests before contacting the private service", async () => {
    const owner = await register("agent-proxy-validation");
    const shortTask = await request(owner, "/api/agents/run", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ task: "x" }),
    });
    expect(shortTask.status).toBe(400);

    const emptySelection = await request(owner, "/api/agents/run", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ task: "Review this project", agents: [] }),
    });
    expect(emptySelection.status).toBe(400);

    const tooManyAgents = await request(owner, "/api/agents/run", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ task: "Review this project", agents: ["architect", "developer", "qa", "ops"] }),
    });
    expect(tooManyAgents.status).toBe(400);

    const unknownAgent = await request(owner, "/api/agents/run", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ task: "Review this project", agents: ["unknown-agent"] }),
    });
    expect(unknownAgent.status).toBe(400);
  });

  it("returns conflict when two registrations race for the same email", async () => {
    const createAccount = () => fetch(`${baseUrl}/api/auth/register`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: baseUrl, "x-forwarded-for": "198.51.100.77" },
      body: JSON.stringify({ email: "concurrent-signup@example.test", password: "TestPassword-123!" }),
    });

    const responses = await Promise.all([createAccount(), createAccount()]);
    expect(responses.map((response) => response.status).sort()).toEqual([202, 409]);
    const bodies = await Promise.all(responses.map((response) => response.json() as Promise<{ error?: string }>));
    expect(bodies.some((body) => body.error === "Пользователь с таким email уже существует")).toBe(true);
  });

  it("enforces five registrations per trusted client IP without resetting the bucket", async () => {
    const ip = "198.51.100.88";
    const create = (index: number) => fetch(`${baseUrl}/api/auth/register`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: baseUrl, "x-forwarded-for": ip },
      body: JSON.stringify({ email: `quota-${index}@example.test`, password: "TestPassword-123!" }),
    });
    const responses = await Promise.all([1, 2, 3, 4, 5].map(create));
    expect(responses.every((response) => response.status === 202)).toBe(true);
    const sixth = await create(6);
    expect(sixth.status).toBe(429);
  });

  it("validates public knowledge recommendation input and exposes instance-local refresh scope", async () => {
    const sources = await fetch(`${baseUrl}/api/knowledge/sources`);
    expect(sources.status).toBe(200);
    const sourceBody = await sources.json() as { statusScope?: string; sources?: Array<{ id: string; excerptCount?: number; availableForRecommendations?: boolean }> };
    expect(sourceBody.statusScope).toBe("instance-local");
    expect(sourceBody.sources?.find((source) => source.id === "source-nissan-xtrail-thailand-t32")).toMatchObject({ excerptCount: 5, availableForRecommendations: true });

    const nonFiniteMileage = await fetch(`${baseUrl}/api/knowledge/recommendations?vehicle=${encodeURIComponent(JSON.stringify({ currentMileage: "NaN" }))}`);
    expect(nonFiniteMileage.status).toBe(400);

    const unsupportedField = await fetch(`${baseUrl}/api/knowledge/recommendations?vehicle=${encodeURIComponent(JSON.stringify({ vin: "SHOULD_NOT_BE_ACCEPTED" }))}`);
    expect(unsupportedField.status).toBe(400);

    const unsupportedQuery = await fetch(`${baseUrl}/api/knowledge/recommendations?vin=SHOULD_NOT_BE_ACCEPTED`);
    expect(unsupportedQuery.status).toBe(400);

    const longQuery = await fetch(`${baseUrl}/api/knowledge/recommendations?q=${"x".repeat(201)}`);
    expect(longQuery.status).toBe(400);

    const valid = await fetch(`${baseUrl}/api/knowledge/recommendations?vehicle=${encodeURIComponent(JSON.stringify({ make: "Lada", model: "Vesta", currentMileage: 100000 }))}`);
    expect(valid.status).toBe(200);
    const validBody = await valid.json() as { recommendations?: Array<{ id: string }> };
    expect(validBody.recommendations?.some((item) => item.id === "rule-lada-manual")).toBe(true);
  });

  it("allows guest OCR requests to reach the local fallback instead of returning an auth error", async () => {
    const response = await fetch(`${baseUrl}/api/ai/scan-receipt`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: baseUrl },
      body: JSON.stringify({ imageBase64: "not-base64", mimeType: "image/jpeg" }),
    });
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "Некорректное base64-изображение" });
  });

  it("serves reviewed manual excerpts only for the exact supported vehicle configuration", async () => {
    const requestRecommendations = (vehicle: Record<string, unknown>) => fetch(
      `${baseUrl}/api/knowledge/recommendations?vehicle=${encodeURIComponent(JSON.stringify(vehicle))}&q=${encodeURIComponent("масла")}`,
    );
    const exact = await requestRecommendations({ make: "Nissan", model: "X-Trail", generation: "T32 (2013–2017)", market: "TH", year: 2014, engine: "2.0L MR20DD (144 л.с.)", transmission: "Вариатор CVT" });
    expect(exact.status).toBe(200);
    const exactBody = await exact.json() as { recommendations?: Array<{ id: string; evidenceType?: string; citation?: { locator?: string; documentHash?: string } }> };
    const excerpts = exactBody.recommendations?.filter((item) => item.evidenceType === "vehicle_document_excerpt") || [];
    expect(excerpts.map((item) => item.id)).toEqual([
      "kb-nissan-xtrail-t32-th-engine-oil-check",
      "kb-nissan-xtrail-t32-th-engine-oil-spec",
    ]);
    expect(excerpts[0].citation?.locator).toContain("8-10");
    expect(excerpts[0].citation?.documentHash).toMatch(/^[a-f0-9]{64}$/);

    for (const vehicle of [
      { make: "Nissan", model: "X-Trail", generation: "T31", market: "RU", year: 2008, engine: "MR20DE", transmission: "CVT" },
      { make: "Nissan", model: "X-Trail", generation: "T32", market: "RU", year: 2014, engine: "MR20DD", transmission: "CVT" },
      { make: "Nissan", model: "X-Trail", generation: "T32", market: "TH", year: 2015, engine: "MR20DD", transmission: "CVT" },
      { make: "Nissan", model: "X-Trail", generation: "T32", market: "TH", year: 2014, engine: "QR25DE", transmission: "CVT" },
      { make: "Nissan", model: "X-Trail", generation: "T32", market: "TH", year: 2014, engine: "MR20DD", transmission: "e-CVT" },
    ]) {
      const response = await requestRecommendations(vehicle);
      expect(response.status).toBe(200);
      const body = await response.json() as { recommendations?: Array<{ evidenceType?: string }> };
      expect(body.recommendations?.some((item) => item.evidenceType === "vehicle_document_excerpt")).toBe(false);
    }
  });

  it("does not drop records when one user creates vehicles concurrently", async () => {
    const owner = await register("concurrent-owner");
    const makeVehicleRequest = (model: string) => request(owner, "/api/vehicles", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ make: "Toyota", model, year: 2023, currentMileage: 5000 }),
    });

    const [first, second] = await Promise.all([
      makeVehicleRequest("ConcurrentCarA"),
      makeVehicleRequest("ConcurrentCarB"),
    ]);
    expect(first.status).toBe(201);
    expect(second.status).toBe(201);

    const listResponse = await request(owner, "/api/vehicles");
    expect(listResponse.status).toBe(200);
    const vehicles = await listResponse.json() as Array<{ model: string }>;
    expect(vehicles.map((item) => item.model)).toEqual(expect.arrayContaining(["ConcurrentCarA", "ConcurrentCarB"]));
    expect(vehicles).toHaveLength(2);
  });


  it("round-trips a valid backup and reset affects only the signed-in user's garage", async () => {
    const owner = await register("backup-roundtrip-owner");
    const other = await register("backup-roundtrip-other");

    const created = await request(owner, "/api/vehicles", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id: "backup-car", make: "Mazda", model: "BackupRoundTrip", year: 2022, currentMileage: 42000 }),
    });
    expect(created.status).toBe(201);

    const exportResponse = await request(owner, "/api/backup/export");
    expect(exportResponse.status).toBe(200);
    const backup = await exportResponse.json() as { vehicles: Array<{ id: string; model: string }> };
    expect(backup.vehicles).toEqual([expect.objectContaining({ id: "backup-car", model: "BackupRoundTrip" })]);

    const resetResponse = await request(owner, "/api/backup/reset", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{}",
    });
    expect(resetResponse.status).toBe(200);
    expect(await (await request(owner, "/api/vehicles")).json()).toEqual([]);
    expect(await (await request(other, "/api/vehicles")).json()).toEqual([]);

    const importResponse = await request(owner, "/api/backup/import", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(backup),
    });
    expect(importResponse.status).toBe(200);
    expect(await (await request(owner, "/api/vehicles")).json()).toEqual([
      expect.objectContaining({ id: "backup-car", model: "BackupRoundTrip" }),
    ]);
    expect(await (await request(other, "/api/vehicles")).json()).toEqual([]);
  });

  it("requires CSRF and the current password before deleting an account and its sessions", async () => {
    const owner = await register("delete-account-owner");
    const password = "TestPassword-123!";

    const missingCsrf = await fetch(`${baseUrl}/api/auth/account`, {
      method: "DELETE",
      headers: { cookie: owner.cookie, origin: baseUrl, "content-type": "application/json" },
      body: JSON.stringify({ password }),
    });
    expect(missingCsrf.status).toBe(403);

    const wrongPassword = await request(owner, "/api/auth/account", {
      method: "DELETE",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ password: "not-the-current-password" }),
    });
    expect(wrongPassword.status).toBe(403);

    const deleted = await request(owner, "/api/auth/account", {
      method: "DELETE",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ password }),
    });
    expect(deleted.status).toBe(200);
    expect(await deleted.json()).toEqual({ success: true });
    expect((await fetch(`${baseUrl}/api/auth/session`, { headers: { cookie: owner.cookie } })).status).toBe(401);

    const loginAfterDeletion = await fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: { origin: baseUrl, "content-type": "application/json" },
      body: JSON.stringify({ email: "delete-account-owner@example.test", password }),
    });
    expect(loginAfterDeletion.status).toBe(401);
  });

  it("isolates ingested PDF manuals, recommendations, and estimate audits by tenant", async () => {
    const owner = await register("manual-rag-owner");
    const other = await register("manual-rag-other");

    // Anonymous requests must fail closed
    expect((await fetch(`${baseUrl}/api/manuals`)).status).toBe(401);
    expect((await fetch(`${baseUrl}/api/ai/manual-recommendations`, { method: "POST" })).status).toBe(401);
    expect((await fetch(`${baseUrl}/api/ai/audit-estimate`, { method: "POST" })).status).toBe(401);

    const ingestRes = await request(owner, "/api/manuals/ingest", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        vehicle: { make: "Subaru", model: "Forester", year: 2020, engine: "2.5L FB25" },
        title: "Forester 2020 Owner Manual",
        fileName: "forester.pdf",
        pages: [
          {
            pageNumber: 312,
            text: "Моторное масло и объёмы: для двигателя FB25 применяется синтетическое масло 0W-20 API SP, заправочный объём 4.8 литра.",
          },
        ],
      }),
    });
    expect(ingestRes.status).toBe(201);
    const { manual } = await ingestRes.json() as { manual: { id: string; title: string } };
    expect(manual.title).toBe("Forester 2020 Owner Manual");

    // Owner sees manual in list and in catalog_only recommendations & audit
    const ownerList = await (await request(owner, "/api/manuals?make=Subaru&model=Forester")).json() as { manuals: Array<{ id: string }> };
    expect(ownerList.manuals.map((m) => m.id)).toContain(manual.id);

    const ownerRecs = await (
      await request(owner, "/api/ai/manual-recommendations", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          vehicle: { make: "Subaru", model: "Forester", year: 2020, currentMileage: 45000 },
          question: "какое масло 0W-20",
        }),
      })
    ).json() as { mode: string; recommendations: Array<{ citation: string | null }> };
    expect(ownerRecs.mode).toBe("catalog_only");
    expect(ownerRecs.recommendations.some((r) => r.citation?.includes("Forester 2020 Owner Manual"))).toBe(true);

    const ownerAudit = await (
      await request(owner, "/api/ai/audit-estimate", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          vehicle: { make: "Subaru", model: "Forester", year: 2020, currentMileage: 45000 },
          estimate: {
            serviceCenter: "СТО Север",
            totalCost: 9000,
            works: [{ description: "Замена масла 0W-20", cost: 2000 }],
            parts: [{ name: "Масло 0W-20", unitPrice: 7000 }],
          },
        }),
      })
    ).json() as { manualReferences: string[] };
    expect(ownerAudit.manualReferences).toContain("Forester 2020 Owner Manual · Стр. 312");

    // Owner can inspect chunks & run OBD-II fallback diagnostics grounded in own manual
    const ownerChunksRes = await request(owner, `/api/manuals/${manual.id}/chunks?q=масло`);
    expect(ownerChunksRes.status).toBe(200);
    const ownerChunks = await ownerChunksRes.json() as { chunks: Array<{ pageNumber: number }> };
    expect(ownerChunks.chunks.some((c) => c.pageNumber === 312)).toBe(true);
    expect((await request(other, `/api/manuals/${manual.id}/chunks`)).status).toBe(404);

    const ownerDiagRes = await request(owner, "/api/ai/diagnose", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        make: "Subaru",
        model: "Forester",
        year: 2020,
        symptoms: "Моторное масло и ошибка P0420",
        conditionTags: ["На горячую"],
      }),
    });
    expect(ownerDiagRes.status).toBe(200);
    const ownerDiag = await ownerDiagRes.json() as {
      analysisMode?: string;
      detectedObdCodes?: string[];
      knowledgeSources?: Array<{ documentName?: string }>;
    };
    expect(ownerDiag.analysisMode).toBe("knowledge_fallback");
    expect(ownerDiag.detectedObdCodes).toEqual(["P0420"]);
    expect(ownerDiag.knowledgeSources?.some((s) => s.documentName === "Forester 2020 Owner Manual")).toBe(true);

    const mixedRiskRes = await request(owner, "/api/ai/diagnose", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        vehicle: { make: "Subaru", model: "Forester", year: 2020, market: "RU" },
        problemDescription: "P0420 P0300",
      }),
    });
    expect(mixedRiskRes.status).toBe(200);
    const mixedRisk = await mixedRiskRes.json() as {
      analysisMode: string; urgency: string; safetyAssessment: string;
      diagnosticSteps: string[]; nhtsaSafetyContext?: unknown;
    };
    expect(mixedRisk.analysisMode).toBe("knowledge_fallback");
    expect(mixedRisk.urgency).toBe("high");
    expect(mixedRisk.safetyAssessment).toContain("остановитесь в безопасном месте");
    expect(mixedRisk.diagnosticSteps).toEqual([mixedRisk.safetyAssessment]);
    expect(mixedRisk.nhtsaSafetyContext).toBeUndefined();

    // Other tenant CANNOT see owner's manual or delete it
    const otherList = await (await request(other, "/api/manuals")).json() as { manuals: Array<{ id: string }> };
    expect(otherList.manuals).toEqual([]);
    const otherDiag = await (
      await request(other, "/api/ai/diagnose", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          make: "Subaru",
          model: "Forester",
          year: 2020,
          symptoms: "Моторное масло P0420",
        }),
      })
    ).json() as { knowledgeSources?: Array<{ documentName?: string }> };
    expect(otherDiag.knowledgeSources?.some((s) => s.documentName === "Forester 2020 Owner Manual")).toBe(false);
    const otherAudit = await (
      await request(other, "/api/ai/audit-estimate", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          vehicle: { make: "Subaru", model: "Forester", year: 2020 },
          estimate: { title: "Замена масла", totalCost: 5000 },
        }),
      })
    ).json() as { manualReferences: string[] };
    expect(otherAudit.manualReferences).toEqual([]);

    expect((await request(other, `/api/manuals/${manual.id}`, { method: "DELETE" })).status).toBe(404);
    expect((await request(owner, `/api/manuals/${manual.id}`, { method: "DELETE" })).status).toBe(200);
  });

});
