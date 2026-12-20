import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { existsSync } from "node:fs";
import { mkdtemp, readdir, rmdir, unlink } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
assert.equal(existsSync(join(root, ".env")), false, "Use a separate checkout with no .env");
assert.ok(existsSync(join(root, "dist/server.cjs")), "Build GarageAI first: npm run build");

async function getLoopbackPort() {
  const net = createServer();
  net.listen(0, "127.0.0.1");
  await once(net, "listening");
  const { port } = net.address();
  await new Promise((resolve, reject) => net.close(error => error ? reject(error) : resolve()));
  return port;
}

const port = await getLoopbackPort();
const base = "http://127.0.0.1:" + port;
const dataDir = await mkdtemp(join(tmpdir(), "garageai-qa-"));
const platformEnv = /^(PATH|PATHEXT|SYSTEMROOT|WINDIR|COMSPEC|SYSTEMDRIVE|TMP|TEMP|TMPDIR|HOME|USERPROFILE|LOCALAPPDATA|APPDATA|HOMEDRIVE|HOMEPATH|LANG|LC_ALL)$/i;
const env = {
  ...Object.fromEntries(Object.entries(process.env).filter(([key]) => platformEnv.test(key))),
  NODE_ENV: "development",
  GARAGE_DEMO_LOOPBACK: "1",
  PORT: String(port),
  GARAGE_DB_FILE: join(dataDir, "garage_store.json"),
  GARAGE_SESSIONS_FILE: join(dataDir, "sessions.json"),
};
let child;
let childExit;
async function request(path, { data, sequenceAuth, method = data ? "POST" : "GET" } = {}) {
  const headers = { origin: base };
  if (data) headers["content-type"] = "application/json";
  if (sequenceAuth) Object.assign(headers, sequenceAuth);
  return fetch(base + path, { method, headers,
    redirect: "error", signal: AbortSignal.timeout(8_000), ...(data ? { body: JSON.stringify(data) } : {}) });
}

try {
  child = spawn(process.execPath, ["dist/server.cjs"], { cwd: root, env, windowsHide: true });
  childExit = new Promise(resolve => {
    child.once("close", resolve);
    child.once("error", resolve);
  });
  const control = AbortSignal.timeout(15_000);
  await new Promise((resolve, reject) => {
    let output = "";
    child.stdout.on("data", chunk => {
      output = (output + chunk.toString()).slice(-1024);
      if (output.includes("Garage AI Server running on " + base)) resolve();
    });
    child.stderr.resume(); // Never print server diagnostics or account material.
    childExit.then(() => reject(new Error("Isolated GarageAI failed to start")));
    control.addEventListener("abort", () => reject(new Error("Isolated GarageAI startup timeout")), { once: true });
  });

  assert.equal((await request("/api/health")).status, 200);
  assert.equal((await request("/api/data")).status, 401, "anonymous garage");

  const auth = await request("/api/auth/register", { data: {
    email: "qa-" + randomBytes(10).toString("hex") + "@example.test",
    password: randomBytes(24).toString("base64url"),
  } });
  assert.equal(auth.status, 201, "isolated local registration");
  console.log("PASS: registration on the isolated local API.");
  const sequenceAuth = {
    cookie: auth.headers.getSetCookie().map(value => value.split(";", 1)[0]).join("; "),
    "x-csrf-token": (await auth.json()).session.csrfToken,
  };
  assert.ok(sequenceAuth.cookie, "local session cookie");
  const create = await request("/api/vehicles", { sequenceAuth,
    data: { make: "LADA", model: "Granta", year: 2024, currentMileage: 0, market: "RU", confirmedMarket: "RU", bodyType: "sedan" } });
  assert.equal(create.status, 201, "stored series profile");
  const record = await create.json();
  assert.equal(record.engine, "", "no invented engine");
  assert.equal(record.transmission, "", "no invented transmission");
  assert.equal(record.driveType, undefined, "no invented drivetrain");
  assert.equal(record.fuelType, undefined, "no invented fuel");
  assert.equal((await request("/api/vehicles", { sequenceAuth, data: { make: "LADA", model: "Granta", currentMileage: 0 } })).status, 400, "no invented year");
  const document = { registrationDate: "2020-03-15", stsIssueDate: "2020-03-23", enginePowerHp: 106, ownerName: "caller-data", rawText: "caller-data" };
  const docCreate = await request("/api/vehicles", { sequenceAuth, data: { make: "LADA", model: "Vesta", year: 2020, currentMileage: 0, registrationData: document } });
  assert.equal(docCreate.status, 201);
  const docVehicle = await docCreate.json();
  const docPath = "/api/vehicles/" + encodeURIComponent(docVehicle.id);
  const updated = await request(docPath, { sequenceAuth, method: "PUT",
    data: { registrationData: { enginePowerKw: 78, stsIssueDate: "2020-02-31", rawText: "caller-data" } } });
  assert.equal(updated.status, 200);
  const reloaded = await request(docPath, { sequenceAuth });
  assert.equal(reloaded.status, 200);
  assert.deepEqual((await reloaded.json()).registrationData, { enginePowerHp: 106, enginePowerKw: 78, registrationDate: "2020-03-15", stsIssueDate: "2020-03-23" }, "confirmed document fields survive an update and reload, owner fields do not");
  const vehicle = { id: record.id, make: record.make, model: record.model, year: record.year, market: record.market };
  async function diagnose(problemDescription, profile = vehicle) {
    const response = await request("/api/ai/diagnose", { sequenceAuth, data: { problemDescription, vehicle: profile } });
    assert.equal(response.status, 200, "diagnostics endpoint");
    const result = await response.json();
    assert.equal(result.analysisMode, "knowledge_fallback");
    assert.ok(result.knowledgeSources.every(x => x.evidenceType !== "vehicle_document_excerpt"), "no exact repair claims in local mode");
    return result;
  }

  const matrix = [
    ["import / unverified manufacturer code", {make:"Toyota",model:"Camry",year:2020,market:"JP"}, "На экране сканера код C1201.", "unknown"],
    ["import / unclear symptom", {make:"Renault",model:"Logan",year:2013,market:"RU"}, "Иногда машина ведёт себя необычно.", "uncertain"],
    ["import / brake loss", {make:"Kia",model:"Rio",year:2017,market:"RU"}, "Педаль тормоза провалилась, машина не тормозит.", "stop"],
    ["domestic / steering loss", vehicle, "Руль перестал поворачиваться на ходу.", "stop"],
    ["wrong make on saved id", {...vehicle, make:"Toyota",model:"Corolla"}, "Как проверить уровень масла?", "scope"],
    ["wrong model on saved id", {...vehicle, model:"Vesta"}, "Как проверить уровень масла?", "scope"],
  ];
  for (const [label, profile, symptom, expected] of matrix) {
    const out = await diagnose(symptom, profile);
    const copy = [out.primaryDiagnosis, out.summary, out.safetyAssessment, out.mechanicTip, ...out.diagnosticSteps].join(" ");
    assert.deepEqual(out.detectedObdCodes ?? [], expected === "unknown" ? ["C1201"] : [], label + ": only reported codes");
    if (expected === "stop") {
      assert.equal(out.urgency, "high", label);
      assert.match(out.safetyAssessment, /остановитесь/i, label);
      assert.deepEqual(out.diagnosticSteps, [out.safetyAssessment], label + ": no conflicting DIY steps");
    } else if (expected === "unknown") {
      assert.match(out.summary, /точная расшифровка не подтверждена/i, label);
    } else if (expected === "uncertain") {
      assert.match(copy, /не подтвержден|нельзя подтвердить/i, label);
      assert.match(copy, /уточн|нужны|опиш|счита|проверк/i, label + ": next evidence needed");
    } else {
      assert.ok(!out.knowledgeSources.some(x => x.sourceUrl?.includes("lada_granta_re_24_06_24.pdf")), label + ": no cross-vehicle manual");
    }
    console.log("PASS matrix: " + label);
  }

  const havalResponse = await request("/api/vehicles", { sequenceAuth,
    data: { make: "HAVAL", model: "Jolion", year: 2025, currentMileage: 0, market: "RU", confirmedMarket: "RU" } });
  assert.equal(havalResponse.status, 201);
  const hv = await havalResponse.json();
  const haval = { id: hv.id, make: hv.make, model: hv.model, market: hv.market, year: hv.year };
  const tpms = await diagnose("Загорелся индикатор TPMS", haval);
  assert.ok(tpms.knowledgeSources.some(x => x.sourceUrl?.endsWith("JOLION_16423845261441749620.pdf#page=136")), "matched HAVAL manual page");
  const noHaval = await diagnose("Загорелся индикатор TPMS", { ...haval, market: "EU" });
  assert.ok(!noHaval.knowledgeSources.some(x => x.sourceUrl?.includes("JOLION_16423845261441749620.pdf")), "no HAVAL page for another market");
  console.log("PASS matrix: HAVAL Jolion RU source, no cross-market reuse.");

  const nissanResponse = await request("/api/vehicles", { sequenceAuth,
    data: { make: "Nissan", model: "Murano", year: 2023, currentMileage: 0, market: "US", confirmedMarket: "US" } });
  assert.equal(nissanResponse.status, 201);
  const nv = await nissanResponse.json();
  const nissan = { id: nv.id, make: nv.make, model: nv.model, market: nv.market, year: nv.year };
  const nissanPage = await diagnose("Где проверить давление в шинах?", nissan);
  assert.ok(nissanPage.knowledgeSources.some(x => x.sourceUrl?.endsWith("2023-nissan-murano-owner-manual.pdf#page=521")), "matched US Nissan manual page");
  const noNissan = await diagnose("Где проверить давление в шинах?", { ...nissan, market: "RU" });
  assert.ok(!noNissan.knowledgeSources.some(x => x.sourceUrl?.includes("2023-nissan-murano-owner-manual.pdf")), "no Nissan US page for another market");
  console.log("PASS matrix: Nissan Murano US source, no cross-market reuse.");

  const level = await diagnose("Как проверить уровень масла?");
  assert.ok(level.knowledgeSources.some(x => x.sourceUrl?.endsWith("lada_granta_re_24_06_24.pdf#page=119")), "matching OEM page");
  assert.ok(level.diagnosticSteps.some(x => x.includes("на ровной площадке")), "verified routine guidance");
  for (const profile of [{ ...vehicle, year: 2025 }, { ...vehicle, market: "EU" }, { ...vehicle, id: "missing-card" }]) {
    const out = await diagnose("Как проверить уровень масла?", profile);
    assert.ok(!out.knowledgeSources.some(x => x.sourceUrl?.includes("lada_granta_re_24_06_24.pdf")), "no stale/unconfirmed series page");
  }
  for (const symptom of ["Загорелась красная маслёнка", "Стрелка температуры ушла в красную зону", "Руль перестал поворачиваться"]) {
    const urgent = await diagnose(symptom);
    assert.equal(urgent.urgency, "high", "safety escalation");
    assert.match(urgent.safetyAssessment, /остановитесь/i);
    assert.deepEqual(urgent.diagnosticSteps, [urgent.safetyAssessment]);
  }
  const unknownCode = await diagnose("Ошибку C1201 показал сканер.");
  assert.deepEqual(unknownCode.detectedObdCodes, ["C1201"], "only provided DTC");
  assert.match(unknownCode.summary, /точная расшифровка не подтверждена/i);
  console.log("PASS: garage isolation; no invented profile fields; approved document fields persist; official series page; three scope denials; three urgent warnings; unverified DTC.");
  if (process.argv.includes("--browser")) {
    const { chromium } = await import("@playwright/test");
    const accessibility = process.argv.includes("--accessibility");
    const axeViolations = [];
    const AxeBuilder = accessibility ? (await import("@axe-core/playwright")).default : null;
    const auditAccessibility = async (label, page, scope) => {
      if (!AxeBuilder) return;
      const builder = new AxeBuilder({ page });
      if (scope) builder.include(scope);
      const { violations } = await builder.analyze();
      const summary = violations.map(({ id, impact, nodes }) => ({ id, impact, nodeCount: nodes.length }));
      axeViolations.push(...summary);
      console.log("A11Y " + label + ": " + JSON.stringify(summary));
    };
    const browser = await chromium.launch({ channel: "msedge", headless: true });
    try {
      const context = await browser.newContext({ serviceWorkers: "block", viewport: { width: 1440, height: 1000 } });
      await context.route("**/*", route => route.request().url().startsWith(base + "/") ? route.continue() : route.abort());
      await context.addCookies(sequenceAuth.cookie.split("; ").map(pair => {
        const separator = pair.indexOf("=");
        return { name: pair.slice(0, separator), value: pair.slice(separator + 1), url: base };
      }));
      const page = await context.newPage();
      await page.goto(base + "/app", { waitUntil: "domcontentloaded" });
      const inFirstViewport = async (target) => {
        await target.waitFor({ timeout: 15_000 });
        return target.evaluate(el => { const r = el.getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight && r.height >= 44; });
      };
      assert.equal(await inFirstViewport(page.locator("#web-describe-symptom")), true);
      assert.equal(await inFirstViewport(page.locator("#web-scan-vehicle-document")), true);
      await page.locator("#web-describe-symptom").click();
      const dialog = page.getByRole("dialog", { name: "AI-диагностика" });
      await dialog.locator("textarea").first().fill("Как проверить уровень масла?");
      await dialog.getByRole("button", { name: "Провести диагностику" }).click();
      await dialog.locator('a[href$="lada_granta_re_24_06_24.pdf#page=119"]').waitFor({ timeout: 15_000 });
      await dialog.getByText("Что делать сейчас", { exact: true }).waitFor();
      await dialog.getByRole("heading", { name: "Источники", exact: true }).waitFor();
      await auditAccessibility("desktop diagnostic result", page, '[role="dialog"]');
      console.log("PASS: both primary actions are above the fold and the result separates actions from sources on desktop.");
      await dialog.getByRole("button", { name: "Закрыть", exact: true }).last().click();
      await page.getByRole("button", { name: "Главная", exact: true }).first().click();
      await page.locator("#web-scan-vehicle-document").click();
      const scanner = page.getByRole("dialog", { name: "Сканирование авто-документа" });
      await scanner.getByRole("button", { name: /Назад/ }).waitFor();
      await auditAccessibility("desktop scanner", page, '[role="dialog"]');
      await page.keyboard.press("Shift+Tab");
      assert.equal(await scanner.getByRole("button", { name: "Проверить", exact: true }).evaluate(el => el === document.activeElement), true, "scanner wraps focus");
      await page.keyboard.press("Escape");
      await scanner.waitFor({ state: "hidden" });
      const parent = page.getByRole("dialog", { name: "Автомобили", exact: true });
      await parent.waitFor();
      await page.waitForFunction(() => document.activeElement?.getAttribute("data-modal-trigger") === "vehicle-sts");
      await page.keyboard.press("Escape");
      await parent.waitFor({ state: "hidden" });
      console.log("PASS: scanner keyboard focus stays in the scanner, then returns to its form.");

      const {default: sharp} = await import("sharp");
      const oversized = await sharp(randomBytes(1800 * 1600 * 3), { raw: { width: 1800, height: 1600, channels: 3 } }).png({ compressionLevel: 0 }).toBuffer();
      assert.ok(oversized.length > 7_000_000, "large synthetic transport fixture");
      let sentPhoto;
      await page.route("**/api/ai/scan-vehicle-document", async route => {
        sentPhoto = route.request().postDataJSON();
        await route.fulfill({ json: { documentType: "unknown" } });
      });
      await page.locator("#web-scan-vehicle-document").click();
      await scanner.locator('input[accept*="application/pdf"]').setInputFiles({ name: "transport-fixture.png", mimeType: "image/png", buffer: oversized });
      await scanner.getByRole("button", { name: "Распознать и заполнить данные" }).click({ timeout: 15_000 });
      await scanner.getByRole("alert").waitFor();
      assert.equal(sentPhoto?.mimeType, "image/jpeg");
      assert.ok(sentPhoto.imageBase64.length <= 9_000_000, "photo fits the receiving API payload cap");
      assert.match(sentPhoto.imageBase64, /^data:image\/jpeg;base64,/);
      await page.unroute("**/api/ai/scan-vehicle-document");
      console.log("PASS: a large synthetic PNG was downscaled in the browser to the OCR upload cap.");

      await page.setViewportSize({ width: 360, height: 740 });
      await page.goto(base + "/app?view=mobile", { waitUntil: "domcontentloaded" });
      assert.equal(await inFirstViewport(page.locator("#home-btn-describe-symptom")), true);
      assert.equal(await inFirstViewport(page.locator("#home-btn-scan-vehicle-document")), true);
      await page.locator("#home-btn-describe-symptom").click();
      await page.locator("textarea").first().fill("Загорелась красная маслёнка");
      await page.getByRole("button", { name: "Проверить через AI-механика" }).click();
      await page.getByText("Что делать сейчас", { exact: true }).waitFor();
      await page.getByRole("heading", { name: "Источники", exact: true }).waitFor();
      await page.getByRole("alert").filter({ hasText: "Срочная проверка" }).waitFor();
      await page.locator('a[href$="lada_granta_re_24_06_24.pdf#page=55"]').waitFor({ timeout: 15_000 });
      console.log("PASS: primary actions above the fold at 360×740, urgent result and official source shown (browser viewport, not a physical phone).");
      await auditAccessibility("mobile urgent result", page);
      assert.equal(axeViolations.length, 0, "Fix the accessibility violations reported by axe.");
      if (process.argv.includes("--public-ocr")) {
        const sample = await fetch("https://upload.wikimedia.org/wikipedia/commons/0/0d/Svidetelstvo_Volga_2001.jpeg", {
          redirect: "error", signal: AbortSignal.timeout(20_000),
          headers: { "user-agent": "GarageAI local document regression check (public Wikimedia sample)" },
        });
        assert.ok(sample.ok, "public reference photo download");
        const contents = Buffer.from(await sample.arrayBuffer());
        assert.ok(contents.length > 10_000 && contents.length < 2_000_000, "expected public reference image size");
        const scannerContext = await browser.newContext({ serviceWorkers: "block", viewport: { width: 1440, height: 1000 } });
        await scannerContext.route("**/*", route => route.request().url().startsWith(base + "/") ? route.continue() : route.abort());
        const account = await scannerContext.request.post(base + "/api/auth/register", { data: {
          email: "qa-" + randomBytes(10).toString("hex") + "@example.test",
          password: randomBytes(24).toString("base64url"),
        } });
        assert.equal(account.status(), 201);
        const scanPage = await scannerContext.newPage();
        let garageWrites = 0;
        scanPage.on("request", r => {
          if (r.url().startsWith(base + "/api/vehicles") && r.method() !== "GET") garageWrites++;
        });
        await scanPage.goto(base + "/app", { waitUntil: "domcontentloaded" });
        await scanPage.locator("#web-scan-vehicle-document").click({ timeout: 15_000 });
        const freshScanner = scanPage.getByRole("dialog", { name: "Сканирование авто-документа" });
        await freshScanner.locator('input[accept*="application/pdf"]').setInputFiles({ name: "public-sample.jpg", mimeType: "image/jpeg", buffer: contents });
        const resultReady = scanPage.waitForResponse(r => r.url() === base + "/api/ai/scan-vehicle-document" && r.request().method() === "POST", { timeout: 90_000 });
        await freshScanner.getByRole("button", { name: "Распознать и заполнить данные" }).click({ timeout: 15_000 });
        const reply = await resultReady;
        assert.equal(reply.status(), 200);
        const result = await reply.json();
        assert.equal(result.make, "ГАЗ");
        assert.equal(result.model, "3110");
        assert.equal(result.year, 2001);
        assert.equal(Boolean(result.vin), false, "do not return VIN from the layout-specific fallback");
        assert.equal(Object.hasOwn(result, "rawText"), false, "do not return raw text");
        await freshScanner.getByRole("button", { name: "Заполнить автомобиль", exact: true }).click();
        await freshScanner.waitFor({ state: "hidden" });
        assert.equal(await scanPage.locator("select.vehicle-year-field").inputValue(), "2001");
        assert.equal(garageWrites, 0, "recognized values remain only in the editable draft");
        console.log("PASS: public GAZ STS, correct make/model/year and no VIN or automatic garage write.");
      }

    } finally { await browser.close(); }
  }
} finally {
  if (child && childExit) {
    child.kill();
    await childExit;
  }
  // The directory is exclusively this process's mkdtemp result. Don't recurse or follow directories.
  for (const item of await readdir(dataDir, { withFileTypes: true })) {
    if (!item.isFile()) throw new Error("Unexpected item in isolated GarageAI test directory");
    await unlink(join(dataDir, item.name));
  }
  await rmdir(dataDir);
}
