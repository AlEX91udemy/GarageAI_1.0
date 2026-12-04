---
name: garageai-ai-rag-ocr
description: >-
  GarageAI AI Mechanic, OBD-II dictionary, PDF manual RAG pipeline, OEM schedule
  grounding, and Receipt/Document OCR engineering and verification rules. Use when
  modifying or debugging diagnostics, manual ingestion, search, recommendations, or OCR.
---

# GarageAI AI, RAG & OCR Engineering Skill

## 1. Tenant Isolation & Guest Mode Boundaries

- Keep guest/local mode (`cacheOwner === "guest"`) strictly separated from authenticated per-user garages.
- Components that load private server resources (`GET /api/manuals`, `GET /api/manuals/:id/chunks`) must honor `allowServerManuals` and never fire background authenticated fetches with `401` in guest mode.
- Always enforce session auth, CSRF protection, rate limits, and payload size caps on `/api/ai/*`, `/api/manuals/*`, and `/api/data`.
- Never log API keys, session tokens, email auth codes, VINs, license plates, or user garage JSON.

## 2. Diagnostic & OBD-II Architecture

- Single source of truth for client instant preview and server fallback: `src/utils/obdInput.ts` (`DIAGNOSTIC_CONDITION_CHIPS`, `extractObdCodes`, `parseObdCodesFromInput`, `lookupObdCodes`).
- Server diagnostic enrichment (`server/diagnosticSupport.ts`): combines OBD-II dictionary entries with manual FTS excerpts and builds grounded fallback responses when AI keys are absent or unavailable.
- Never invent ungrounded vehicle prices, fake OEM part numbers, or fake confidence scores.

## 3. Manual RAG & Bilingual Search

- Manual indexing & search (`server/manualLibrary.ts`, `server/postgresPersistence.ts`) supports bilingual RU <-> EN automotive synonym expansion (e.g. `brake`, `oil`, `coolant`, `spark`, `timing`, `belt`, `sensor`).
- Inspectable chunks endpoint: `GET /api/manuals/:id/chunks` feeds `KnowledgeRecommendationsPanel.tsx`, including the `"Спросить по фрагменту"` CTA.
- OEM schedule (`OemScheduleView.tsx`) distinguishes `"По инструкции OEM"` (`manual_grounded`) from `"Общая оценка AI"`.

## 4. Document & Receipt OCR

- Scanner flow (`ReceiptScannerModal.tsx`, `ScanReceiptScreen.tsx`, `server/documentOcr.ts`) supports cloud AI OCR with deterministic local Tesseract fallback (`source=local-tesseract`).
- Reversal/refund receipts and unverified barcodes must not be silently turned into fake expense entries or fabricated catalog prices.
