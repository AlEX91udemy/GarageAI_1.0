// Runtime-compatible wrapper so both `npx tsx scripts/migrate-postgres.ts` and
// `node scripts/migrate-postgres.mjs` work identically inside Cloud Run images.
import "./migrate-postgres.mjs";
