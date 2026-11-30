import fs from "node:fs";
import path from "node:path";

const schemaPath = path.resolve("db/migrations/001_initial_postgres.sql");
const sql = fs.readFileSync(schemaPath, "utf8");
const verificationMigration = fs.readFileSync(path.resolve("db/migrations/003_email_verification_state.sql"), "utf8");
const manualsMigration = fs.readFileSync(path.resolve("db/migrations/004_vehicle_manuals_rag.sql"), "utf8");
const required = [
  /CREATE TABLE IF NOT EXISTS garageai_users/i,
  /username_normalized text GENERATED ALWAYS AS \(lower\(btrim\(username\)\)\) STORED/i,
  /garageai_users_username_normalized_uq/i,
  /CREATE TABLE IF NOT EXISTS garageai_garages/i,
  /user_id text PRIMARY KEY REFERENCES garageai_users\(id\) ON DELETE CASCADE/i,
  /jsonb_typeof\(data\) = 'object'/i,
  /revision bigint NOT NULL DEFAULT 0/i,
  /garageai_garages_revision_nonnegative CHECK \(revision >= 0\)/i,
  /CREATE TABLE IF NOT EXISTS garageai_sessions/i,
  /token_hash char\(64\) PRIMARY KEY/i,
  /user_id text NOT NULL REFERENCES garageai_users\(id\) ON DELETE CASCADE/i,
  /expires_at_ms bigint NOT NULL/i,
  /revoked_at_ms bigint/i,
  /CREATE TABLE IF NOT EXISTS garageai_rate_limits/i,
  /PRIMARY KEY \(scope, bucket_key\)/i,
  /hit_count integer NOT NULL DEFAULT 0/i,
  /garageai_rate_limits_count_nonnegative CHECK \(hit_count >= 0\)/i,
  /INSERT INTO garageai_schema_migrations/i,
  /ON CONFLICT \(version\) DO NOTHING/i,
];

const missing = required.filter((pattern) => !pattern.test(sql));
if (!/email_verified_at timestamptz/i.test(verificationMigration) || !/VALUES\s*\(3\)/i.test(verificationMigration)) missing.push(/003_email_verification_state/);
if (
  !/CREATE TABLE IF NOT EXISTS garageai_vehicle_manuals/i.test(manualsMigration) ||
  !/CREATE TABLE IF NOT EXISTS garageai_vehicle_manual_chunks/i.test(manualsMigration) ||
  !/VALUES\s*\(4\)/i.test(manualsMigration)
) {
  missing.push(/004_vehicle_manuals_rag/);
}
if (missing.length) {
  console.error("PostgreSQL schema contract failed; missing requirements:");
  for (const pattern of missing) console.error(`- ${pattern}`);
  process.exitCode = 1;
} else {
  console.log("PostgreSQL schema contract passed.");
}
