---
name: garageai-release-deploy
description: >-
  GarageAI build, verification, Windows Git/Vitest path rules, Cloudflare Worker
  deployment, and Cloud Run/Cloud SQL release protocol. Use when running tests,
  typechecks, release-readiness, committing with Git, or deploying builds to
  Cloudflare Workers or Cloud Run.
---

# GarageAI Release & Verification Skill

## 1. Windows Environment Rules (`AGENTS.md`)

- **Git commands:** Always wrap Git inside Windows PowerShell so Hermes/Git-Bash permissions do not fail:
  `powershell.exe -NoProfile -Command "git -C 'C:/Users/user/Documents/ChatGPT/авто/repo-GarageAI_1.0' <subcommand>"`
- **Vitest / Vite canonical root:** Because `C:\Users\user\Documents\ChatGPT` resolves via a junction to `E:\ChatGPT`, always run `npm test`, `npm run build`, `npm run cloudflare:deploy`, and `npm run release:readiness` from the canonical drive path:
  `cmd /c "cd /d E:\ChatGPT\авто\repo-GarageAI_1.0 && ..."`

## 2. Standard Validation Commands

1. TypeScript check: `npm run lint` (`tsc --noEmit`)
2. Unit & integration tests: `npm test` (sequential `vitest run --environment happy-dom --maxWorkers=1`)
3. Environment contract: `npm run config:check`
4. Production readiness matrix:
   `cmd /c "cd /d E:\ChatGPT\авто\repo-GarageAI_1.0 && set GARAGE_PUBLIC_URL=https://garageai.site && npm run release:readiness"`

## 3. Cloudflare Worker Deployment (`AGENTS.md`)

After every user-facing frontend or asset change:
1. Run `cmd /c "cd /d E:\ChatGPT\авто\repo-GarageAI_1.0 && npm run cloudflare:deploy"`.
2. Record the new **Current Version ID**.
3. Verify `/api/health` on all active endpoints:
   - `https://garageai.site/api/health`
   - `https://garageai-1-0.sambur91.workers.dev/api/health`
   - `http://localhost:3005/api/health` (when local dev server is running)

## 4. Cloud Run & Cloud SQL Production Gate Rules

- Cloud SQL Unix socket: `/cloudsql/garage-ai-512223:europe-west1:garageai-postgres`; keep `DATABASE_AUTO_MIGRATE=false` and `GARAGE_POSTGRES_READY=true`.
- Deploy backend image with `--no-traffic`, verify `/api/health` and anonymous `401` `/api/data`, check logs, then shift traffic while retaining rollback revision.
- Delete temporary one-off Cloud Run Jobs immediately after capturing read-only evidence; never log secrets, emails, VINs, plates, or user payloads.
