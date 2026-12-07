import fs from "node:fs/promises";
import path from "node:path";
import postgres from "postgres";

const MIGRATION_FILES = [
  "001_initial_postgres.sql",
  "002_email_auth_challenges.sql",
  "003_email_verification_state.sql",
  "004_vehicle_manuals_rag.sql",
];

/**
 * Applies reviewed PostgreSQL SQL migrations inside a single advisory-locked
 * transaction. Runs cleanly inside both local/CI Node and slim Cloud Run images.
 */
export async function runPostgresMigrations() {
  const connectionString = process.env.DATABASE_URL?.trim();
  if (!connectionString) throw new Error("DATABASE_URL is required");

  const host = process.env.DATABASE_HOST?.trim() || undefined;
  const portRaw = Number(process.env.DATABASE_PORT || 5432);
  const port = host && Number.isInteger(portRaw) && portRaw > 0 ? portRaw : undefined;
  const ssl = process.env.DATABASE_SSL === "true" ? "require" : false;

  const sql = postgres(connectionString, {
    ...(host ? { host } : {}),
    ...(port ? { port } : {}),
    max: 1,
    connect_timeout: 10,
    idle_timeout: 20,
    prepare: false,
    ssl,
    onnotice: () => undefined,
  });

  try {
    const migrationsDir = path.resolve(process.cwd(), "db/migrations");
    await sql.begin(async (tx) => {
      await tx`SELECT pg_advisory_xact_lock(7461726167654149)`;
      for (const filename of MIGRATION_FILES) {
        const migrationSql = await fs.readFile(path.join(migrationsDir, filename), "utf8");
        await tx.unsafe(migrationSql);
      }
    });
    const rows = await sql`SELECT max(version)::integer AS version FROM garageai_schema_migrations`;
    const version = Number(rows[0]?.version ?? 0);
    console.log(JSON.stringify({ status: "migrations-completed", schemaVersion: version }));
  } finally {
    await sql.end({ timeout: 5 });
  }
}

runPostgresMigrations().catch((error) => {
  // Do not dump connection configuration or SQL parameters into CI/terminal logs.
  console.error("PostgreSQL migration failed:", error instanceof Error ? error.message : "unknown error");
  process.exitCode = 1;
});
