---
name: garageai-design-system
description: >-
  GarageAI UI/UX Design System, Token Discipline, Contrast Audit, and Anti-Parrot Rules.
  Use when designing, reviewing, auditing, or modifying UI components, themes (light/dark),
  palettes, typography, or layout across desktop WebApp and MobileApp (only with explicit
  user consent for visual changes per AGENTS.md).
---

# GarageAI Design System & Audit Skill

## 1. Core Design Lock Rule (`AGENTS.md`)

- **NEVER** change visual styling, colors, CSS (`src/index.css`), typography weights/sizes, hover/shadow states, or layouts without the user's explicit consent for those specific visual changes.
- When fixing a bug in a UI component, preserve existing visual classes verbatim unless visual remediation was explicitly requested.

## 2. Canonical Color System (`docs/design/color-palette.json`)

Use **one cohesive surface system** and **one primary brand accent**:

### Brand Accent (Single Primary Accent)
- **Action / CTA / Active nav (Light):** `#B91C1C` (`bg-brand-strong`), hover `#991B1B` (`bg-brand-hover`) — AA contrast 6.47:1 with white text.
- **Mark / Icon / Active nav (Dark):** `#EF3038` (`brand`), text on dark `#F87171` (`text-brand-on-dark`).
- **Never** use orange, lime, violet, cyan, rose, or indigo as UI/button/card accents.

### Light Theme Surfaces
- Canvas (`--app-bg`): `#F4F5F8`
- Card (`--app-card`): `#FFFFFF`
- Subtle inset / input (`--app-subcard`): `#F8FAFC`
- Border (`--app-border`): `#E2E8F0`
- Text primary / secondary / muted: `#0F172A` / `#334155` / `#536171`

### Dark Theme Surfaces (Obsidian-Slate, NOT `#000000` or `neutral-950`)
- Canvas (`--app-bg`): `#0D131D`
- Card (`--app-card`): `#17202E`
- Elevated surface: `#1E293B`
- Border (`--app-border`): `#243044`
- Text primary / secondary / muted: `#F8FAFC` / `#CBD5E1` / `#94A3B8`

### Semantic Statuses (Strictly for status badges/feedback — max 1 status family per card)
- **Success:** `#047857` (light text) / `#34D399` (dark text) / `rgba(16,185,129,0.12)` surface
- **Warning:** `#B45309` (light text) / `#FBBF24` (dark text) / `rgba(245,158,11,0.12)` surface
- **Danger:** `#B91C1C` / `#EF3038` / `#F87171`
- **Info:** `#1D4ED8` / `#60A5FA` / `rgba(59,130,246,0.12)` surface

### Anti-Parrot Discipline
- Never place 3+ different chromatic accent icons/badges on the same neutral dashboard grid or modal header.
- Default decorative icons, secondary pills, and list icons use neutral slate (`text-slate-600 dark:text-slate-300`, `bg-neutral-100 dark:bg-[#1E293B]`), reserving red/emerald/amber strictly for the primary CTA or genuine semantic state.

## 3. Theme Parity Rule

- Every screen (`src/mobile/screens/*`, `src/components/*`, `src/web/*`) MUST support **both** Light and Dark themes (`bg-[#F4F5F8] dark:bg-[#0D131D]`, `bg-white dark:bg-[#17202E]`).
- Never hardcode `bg-neutral-950`, `bg-neutral-900`, or `text-white` on full-screen containers or light-context cards without `dark:` / `themeMode` polarity (the camera viewfinder mask is the sole intentional dark overlay exception).
- Never use `!important` overrides on `.app-main` that flatten `bg-neutral-100` -> `#FFFFFF` in Light mode.

## 4. Typography, Radii & Elevation Discipline

- **Font families:** `--app-font-family` (`"Segoe UI", Arial, sans-serif`) for all UI prose and labels; `font-mono` (`--app-font-mono`) strictly for numeric figures, currency, mileage, OBD/VIN/part codes, and tabular data.
- **Weights:** cap maximum boldness at `600` (`Semibold`) for `.font-bold`, `.font-extrabold`, `.font-black`, `strong`; use `500` for `.font-semibold`/medium labels and `400` for body copy. Never rely on `800`/`900` faux-bold weights on Windows Segoe UI / Cascadia Mono.
- **Size scale:** avoid arbitrary `text-[7px]`–`text-[9px]`; standardize on `12px` (`xs`), `14px` (`sm`), `16px` (`base`), `18px` (`lg`), `22px` (`xl`), `24px` (`2xl`).
- **Radii:** cards `rounded-2xl` / `rounded-3xl`, buttons & inputs `rounded-xl`, pills `rounded-full`.
- **Elevation:** reserve `shadow-sm` / `shadow-md` for primary interactive cards and hover states; keep nested subcards border-defined without heavy stacked shadows.

## 5. Audit & Verification Workflow

1. Check contrast and surface parity in both `html` (light) and `html.dark` (obsidian `#0D131D`).
2. Verify `npm run lint`, `npm test`, and live browser inspection with `0` console errors across both Web and Mobile views.
3. Deploy via `npm run cloudflare:deploy` and verify `/api/health` on apex & Worker URLs.
