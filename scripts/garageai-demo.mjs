/**
 * Starts an isolated demo on this computer only. No production config is inherited.
 * From the repository root: node scripts/garageai-demo.mjs
 */
import { spawn } from "node:child_process";
import { mkdirSync, existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
if (existsSync(path.join(root, ".env"))) {
  console.error("Use a separate GarageAI worktree without a .env file for the demo.");
  process.exit(1);
}
if (!existsSync(path.join(root, "dist", "server.cjs"))) {
  console.error("Build the demo first: npm ci (if needed), then npm run build.");
  process.exit(1);
}

const requestedPort = process.argv[2] ?? "3210";
if (!/^\d{4,5}$/.test(requestedPort) || Number(requestedPort) < 1024 || Number(requestedPort) > 65535) {
  console.error("Choose a local port between 1024 and 65535.");
  process.exit(1);
}
const garage = path.join(root, "artifacts", "demo", requestedPort === "3210" ? "local-garage" : "local-garage-" + requestedPort);
mkdirSync(garage, { recursive: true });
const platformEnvironment = new Set([
  "PATH", "PATHEXT", "SYSTEMROOT", "WINDIR", "COMSPEC",
  "SYSTEMDRIVE", "TMP", "TEMP", "TMPDIR", "HOME", "USERPROFILE",
  "LOCALAPPDATA", "APPDATA", "HOMEDRIVE", "HOMEPATH", "LANG", "LC_ALL",
]);
const env = Object.fromEntries(
  Object.entries(process.env).filter(([key]) => platformEnvironment.has(key.toUpperCase())),
);
Object.assign(env, {
  NODE_ENV: "development",
  GARAGE_DEMO_LOOPBACK: "1",
  PORT: requestedPort,
  GARAGE_DB_FILE: path.join(garage, "garage_store.json"),
  GARAGE_SESSIONS_FILE: path.join(garage, "sessions.json"),
});

const child = spawn(process.execPath, ["dist/server.cjs"], {
  cwd: root, env, stdio: "inherit", windowsHide: true,
});
child.once("error", (error) => { console.error(error.message); process.exitCode = 1; });
child.once("exit", (code) => { process.exitCode = code ?? 1; });
for (const signal of ["SIGINT", "SIGTERM"]) {
  process.once(signal, () => { if (!child.killed) child.kill(signal); });
}
