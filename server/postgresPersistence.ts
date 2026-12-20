import fs from "node:fs/promises";
import crypto from "node:crypto";
import path from "node:path";
import postgres from "postgres";
import {
  cloneGarage,
  emptyGarage,
  UserAlreadyExistsError,
  type GarageData,
  type UserRecord,
} from "./store";
import type { SessionRecord } from "./security";
import {
  chunkManualPages,
  classifyManualVehicleScope,
  emptyManualSpecs,
  expandAutomotiveQuery,
  normalizeDimension,
  normalizeExtractedManualSpecs,
  prepareManualVehicleScope,
  type ExtractedManualSpecs,
  type IngestedManualRecord,
  type ManualChunkApplicability,
  type ManualChunkRecord,
  type ManualChunkSearchHit,
  type ManualChunkSearchParams,
  type ManualPageInput,
} from "./manualLibrary";

type Sql = ReturnType<typeof postgres>;

export class ConcurrentGarageUpdateError extends Error {
  constructor() {
    super("Garage changed concurrently; reload the latest data before retrying.");
    this.name = "ConcurrentGarageUpdateError";
  }
}

export interface PostgresPersistenceOptions {
  connectionString: string;
  /** Optional Cloud SQL socket or host override for managed runtimes. */
  host?: string;
  port?: number;
  maxConnections?: number;
  ssl?: "require" | false;
  migrationsDirectory?: string;
  runMigrations?: boolean;
}

const MIGRATION_FILES = [
  "001_initial_postgres.sql",
  "002_email_auth_challenges.sql",
  "003_email_verification_state.sql",
  "004_vehicle_manuals_rag.sql",
] as const;

/**
 * PostgreSQL repository primitives for the Cloud Run persistence cutover.
 *
 * The HTTP layer selects this adapter when DATABASE_URL is configured. Local
 * development without DATABASE_URL retains GarageStore for fast disposable runs.
 */
export class PostgresPersistence {
  private readonly sql: Sql;
  private initialized = false;

  constructor(private readonly options: PostgresPersistenceOptions) {
    if (!options.connectionString.trim()) {
      throw new Error("DATABASE_URL is required for PostgreSQL persistence");
    }
    this.sql = postgres(options.connectionString, {
      max: Math.max(1, Math.min(options.maxConnections ?? 5, 20)),
      ...(options.host?.trim() ? { host: options.host.trim() } : {}),
      ...(options.port && Number.isInteger(options.port) ? { port: options.port } : {}),
      connect_timeout: 10,
      idle_timeout: 20,
      max_lifetime: 60 * 30,
      prepare: false,
      ssl: options.ssl ?? false,
      onnotice: () => undefined,
    });
  }

  async initialize(): Promise<void> {
    if (this.initialized) return;
    if (this.options.runMigrations !== false) {
      // Serialize migration setup so concurrent local/test instances cannot race.
      await this.sql.begin(async (tx) => {
        await tx`SELECT pg_advisory_xact_lock(7461726167654149)`;
        const directory = this.options.migrationsDirectory ?? path.resolve(process.cwd(), "db/migrations");
        for (const filename of MIGRATION_FILES) {
          const migration = await fs.readFile(path.join(directory, filename), "utf8");
          await tx.unsafe(migration);
        }
      });
    } else {
      // Production runtime identities should not need DDL privileges. Apply
      // migrations from a controlled one-off job before deploying the revision.
      const rows = await this.sql`
        SELECT version FROM garageai_schema_migrations WHERE version = 3 LIMIT 1
      `;
      if (!rows[0]) throw new Error("PostgreSQL schema migration 003 is missing; run the controlled migration job first");
    }
    this.initialized = true;
  }

  private assertInitialized(): void {
    if (!this.initialized) throw new Error("PostgresPersistence.initialize() must complete before use");
  }

  async healthCheck(): Promise<void> {
    this.assertInitialized();
    await this.sql`SELECT 1`;
  }

  async getUserByName(username: string): Promise<UserRecord | undefined> {
    this.assertInitialized();
    const rows = await this.sql`
      SELECT id, username, email, to_char(email_verified_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "emailVerifiedAt", password_hash AS "passwordHash", to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "createdAt"
      FROM garageai_users
      WHERE username_normalized = ${username.trim().toLowerCase()}
      LIMIT 1
    `;
    return rows[0] as UserRecord | undefined;
  }

  async getUserByEmail(email: string): Promise<UserRecord | undefined> {
    this.assertInitialized();
    const rows = await this.sql`SELECT id, username, email, to_char(email_verified_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "emailVerifiedAt", password_hash AS "passwordHash", to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "createdAt" FROM garageai_users WHERE lower(btrim(email)) = ${email.trim().toLowerCase()} LIMIT 1`;
    return rows[0] as UserRecord | undefined;
  }

  async getUserById(id: string): Promise<UserRecord | undefined> {
    this.assertInitialized();
    const rows = await this.sql`
      SELECT id, username, email, to_char(email_verified_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "emailVerifiedAt", password_hash AS "passwordHash", to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "createdAt"
      FROM garageai_users
      WHERE id = ${id}
      LIMIT 1
    `;
    return rows[0] as UserRecord | undefined;
  }

  async updatePassword(userId: string, passwordHash: string): Promise<boolean> {
    this.assertInitialized();
    const rows = await this.sql`UPDATE garageai_users SET password_hash = ${passwordHash} WHERE id = ${userId} RETURNING id`;
    return Boolean(rows[0]);
  }

  async revokeUserSessions(userId: string, now = Date.now()): Promise<void> {
    this.assertInitialized();
    await this.sql`UPDATE garageai_sessions SET revoked_at_ms = ${now} WHERE user_id = ${userId} AND revoked_at_ms IS NULL`;
  }

  async listUsers(): Promise<UserRecord[]> {
    this.assertInitialized();
    const rows = await this.sql`
      SELECT id, username, email, to_char(email_verified_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "emailVerifiedAt", password_hash AS "passwordHash", to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "createdAt"
      FROM garageai_users
      ORDER BY created_at, id
    `;
    return rows as unknown as UserRecord[];
  }

  async countUsers(): Promise<number> {
    this.assertInitialized();
    const rows = await this.sql`SELECT count(*)::integer AS count FROM garageai_users`;
    return Number(rows[0]?.count ?? 0);
  }

  async createUser(username: string, passwordHash: string, id: string, email?: string): Promise<UserRecord> {
    // Legacy repository callers represent already trusted/imported accounts.
    return this.createUserWithEmailState(username, passwordHash, id, email, email ? new Date().toISOString() : undefined);
  }

  async createUserWithEmailState(username: string, passwordHash: string, id: string, email?: string, emailVerifiedAt?: string | null): Promise<UserRecord> {
    this.assertInitialized();
    try {
      return await this.sql.begin(async (tx) => {
        const rows = await tx`
          INSERT INTO garageai_users (id, username, email, email_verified_at, password_hash)
          VALUES (${id}, ${username.trim()}, ${email ?? null}, ${email ? emailVerifiedAt ?? null : null}, ${passwordHash})
          RETURNING id, username, email, to_char(email_verified_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "emailVerifiedAt", password_hash AS "passwordHash", to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "createdAt"
        `;
        await tx`
          INSERT INTO garageai_garages (user_id, data)
          VALUES (${id}, ${tx.json(JSON.parse(JSON.stringify(emptyGarage())))})
        `;
        return rows[0] as UserRecord;
      });
    } catch (error) {
      if (isUniqueViolation(error)) throw new UserAlreadyExistsError();
      throw error;
    }
  }

  async markEmailVerified(userId: string, verifiedAt = new Date().toISOString()): Promise<boolean> {
    this.assertInitialized();
    const rows = await this.sql`UPDATE garageai_users SET email_verified_at = ${verifiedAt} WHERE id = ${userId} AND email IS NOT NULL RETURNING id`;
    return Boolean(rows[0]);
  }

  /** Foreign-key cascades delete the garage, sessions and email challenges atomically. */
  async deleteUser(userId: string): Promise<boolean> {
    this.assertInitialized();
    const rows = await this.sql`
      DELETE FROM garageai_users
      WHERE id = ${userId}
      RETURNING id
    `;
    return Boolean(rows[0]);
  }
  async createEmailChallenge(record: import("./store").EmailAuthChallengeRecord): Promise<void> {
    this.assertInitialized();
    await this.sql.begin(async (tx) => {
      await tx`UPDATE garageai_email_auth_challenges SET consumed_at_ms = ${record.createdAtMs} WHERE user_id = ${record.userId} AND consumed_at_ms IS NULL`;
      await tx`INSERT INTO garageai_email_auth_challenges (id, user_id, code_hash, expires_at_ms, attempts, consumed_at_ms, created_at_ms) VALUES (${record.id}, ${record.userId}, ${record.codeHash}, ${record.expiresAtMs}, 0, NULL, ${record.createdAtMs})`;
    });
  }

  async consumeEmailChallenge(userId: string, challengeId: string, now = Date.now()): Promise<void> {
    this.assertInitialized();
    await this.sql`
      UPDATE garageai_email_auth_challenges
      SET consumed_at_ms = ${now}
      WHERE id = ${challengeId} AND user_id = ${userId} AND consumed_at_ms IS NULL
    `;
  }

  async verifyEmailChallenge(userId: string, code: string, secret: string, now = Date.now(), maxAttempts = 5, purpose: "login" | "password_reset" = "login"): Promise<boolean> {
    this.assertInitialized();
    return this.sql.begin(async (tx) => {
      const idPattern = purpose === "password_reset" ? "email-reset-%" : "email-challenge-%";
      const rows = await tx`SELECT id, code_hash, attempts, expires_at_ms FROM garageai_email_auth_challenges WHERE user_id = ${userId} AND id LIKE ${idPattern} AND consumed_at_ms IS NULL ORDER BY created_at_ms DESC LIMIT 1 FOR UPDATE`;
      const row = rows[0];
      if (!row || Number(row.expires_at_ms) <= now || Number(row.attempts) >= maxAttempts) return false;
      const { hashEmailCode } = await import("./emailCodeAuth");
      const accepted = row.code_hash === hashEmailCode(String(row.id), code, secret);
      await tx`UPDATE garageai_email_auth_challenges SET attempts = attempts + 1, consumed_at_ms = CASE WHEN ${accepted} THEN ${now} ELSE consumed_at_ms END WHERE id = ${row.id}`;
      return accepted;
    }) as Promise<boolean>;
  }

  async resetPasswordWithEmailChallenge(userId: string, code: string, secret: string, passwordHash: string, now = Date.now(), maxAttempts = 5): Promise<boolean> {
    this.assertInitialized();
    return this.sql.begin(async (tx) => {
      const rows = await tx`SELECT id, code_hash, attempts, expires_at_ms FROM garageai_email_auth_challenges WHERE user_id = ${userId} AND id LIKE 'email-reset-%' AND consumed_at_ms IS NULL ORDER BY created_at_ms DESC LIMIT 1 FOR UPDATE`;
      const row = rows[0];
      if (!row || Number(row.expires_at_ms) <= now || Number(row.attempts) >= maxAttempts) return false;
      const { hashEmailCode } = await import("./emailCodeAuth");
      const accepted = row.code_hash === hashEmailCode(String(row.id), code, secret);
      if (!accepted) {
        await tx`UPDATE garageai_email_auth_challenges SET attempts = attempts + 1 WHERE id = ${row.id}`;
        return false;
      }
      const updated = await tx`UPDATE garageai_users SET password_hash = ${passwordHash} WHERE id = ${userId} RETURNING id`;
      if (!updated[0]) return false;
      await tx`UPDATE garageai_email_auth_challenges SET attempts = attempts + 1, consumed_at_ms = ${now} WHERE id = ${row.id}`;
      await tx`UPDATE garageai_sessions SET revoked_at_ms = ${now} WHERE user_id = ${userId} AND revoked_at_ms IS NULL`;
      return true;
    }) as Promise<boolean>;
  }

  async snapshotForUser(userId: string, create = false): Promise<GarageData> {
    const result = await this.snapshotForUserWithRevision(userId, create);
    return result.garage;
  }

  async snapshotForUserWithRevision(userId: string, create = false): Promise<{ garage: GarageData; revision: number }> {
    this.assertInitialized();
    if (create) {
      await this.sql`
        INSERT INTO garageai_garages (user_id, data)
        SELECT id, ${this.sql.json(JSON.parse(JSON.stringify(emptyGarage())))}
        FROM garageai_users WHERE id = ${userId}
        ON CONFLICT (user_id) DO NOTHING
      `;
    }
    const rows = await this.sql`
      SELECT data, revision FROM garageai_garages WHERE user_id = ${userId} LIMIT 1
    `;
    if (!rows[0]) return { garage: emptyGarage(), revision: 0 };
    return { garage: normalizeGarage(rows[0].data), revision: Number(rows[0].revision) };
  }

  async commitGarageVersioned(
    userId: string,
    snapshot: GarageData,
    expectedRevision: number,
  ): Promise<{ garage: GarageData; revision: number }> {
    this.assertInitialized();
    const committed = normalizeGarage(cloneGarage(snapshot));
    committed.lastUpdated = new Date().toISOString();
    const rows = await this.sql`
      UPDATE garageai_garages
      SET data = ${this.sql.json(JSON.parse(JSON.stringify(committed)))},
          updated_at = now(),
          revision = revision + 1
      WHERE user_id = ${userId} AND revision = ${expectedRevision}
      RETURNING data, revision
    `;
    if (!rows[0]) {
      const owners = await this.sql`SELECT 1 FROM garageai_users WHERE id = ${userId} LIMIT 1`;
      if (!owners[0]) throw new Error("Cannot persist garage: owner account does not exist");
      throw new ConcurrentGarageUpdateError();
    }
    return { garage: normalizeGarage(rows[0].data), revision: Number(rows[0].revision) };
  }

  async flush(): Promise<void> {
    // PostgreSQL writes are committed before the method resolves.
  }

  async run<T>(userId: string, mutator: (garage: GarageData) => T | Promise<T>): Promise<T> {
    this.assertInitialized();
    return await this.sql.begin(async (tx) => {
      const rows = await tx`
        SELECT g.data
        FROM garageai_garages g
        JOIN garageai_users u ON u.id = g.user_id
        WHERE g.user_id = ${userId}
        FOR UPDATE OF g
      `;
      if (!rows[0]) throw new Error("Garage owner account does not exist");
      const draft = normalizeGarage(rows[0].data);
      const result = await mutator(draft);
      draft.lastUpdated = new Date().toISOString();
      await tx`
        UPDATE garageai_garages
        SET data = ${tx.json(JSON.parse(JSON.stringify(normalizeGarage(draft))))}, updated_at = now(), revision = revision + 1
        WHERE user_id = ${userId}
      `;
      return result;
    }) as T;
  }

  async getSession(tokenHash: string): Promise<SessionRecord | undefined> {
    this.assertInitialized();
    const rows = await this.sql`
      SELECT token_hash AS "tokenHash", csrf_secret AS "csrfSecret",
             user_id AS "userId", created_at_ms::float8 AS "createdAt",
             expires_at_ms::float8 AS "expiresAt", revoked_at_ms::float8 AS "revokedAt"
      FROM garageai_sessions
      WHERE token_hash = ${tokenHash}
        AND expires_at_ms > ${Date.now()}
        AND revoked_at_ms IS NULL
      LIMIT 1
    `;
    return rows[0] as SessionRecord | undefined;
  }

  async putSession(session: SessionRecord): Promise<void> {
    this.assertInitialized();
    await this.sql`
      INSERT INTO garageai_sessions
        (token_hash, user_id, csrf_secret, created_at_ms, expires_at_ms, revoked_at_ms)
      VALUES
        (${session.tokenHash}, ${session.userId}, ${session.csrfSecret},
         ${session.createdAt}, ${session.expiresAt}, ${session.revokedAt ?? null})
      ON CONFLICT (token_hash) DO UPDATE SET
        user_id = EXCLUDED.user_id,
        csrf_secret = EXCLUDED.csrf_secret,
        created_at_ms = EXCLUDED.created_at_ms,
        expires_at_ms = EXCLUDED.expires_at_ms,
        revoked_at_ms = EXCLUDED.revoked_at_ms
    `;
  }

  async rotateSession(previousTokenHash: string, session: SessionRecord, now = Date.now()): Promise<void> {
    this.assertInitialized();
    await this.sql.begin(async (tx) => {
      const previous = await tx`
        UPDATE garageai_sessions SET revoked_at_ms = ${now}
        WHERE token_hash = ${previousTokenHash} AND revoked_at_ms IS NULL
        RETURNING user_id
      `;
      if (!previous[0] || previous[0].user_id !== session.userId) {
        throw new Error("Session rotation rejected because the previous session is no longer active");
      }
      await tx`
        INSERT INTO garageai_sessions
          (token_hash, user_id, csrf_secret, created_at_ms, expires_at_ms, revoked_at_ms)
        VALUES
          (${session.tokenHash}, ${session.userId}, ${session.csrfSecret},
           ${session.createdAt}, ${session.expiresAt}, NULL)
      `;
    });
  }

  async revokeSession(tokenHash: string, now = Date.now()): Promise<void> {
    this.assertInitialized();
    await this.sql`
      UPDATE garageai_sessions SET revoked_at_ms = ${now}
      WHERE token_hash = ${tokenHash} AND revoked_at_ms IS NULL
    `;
  }

  async consumeRateLimit(
    scope: string,
    bucketKey: string,
    limit: number,
    windowMs: number,
    now = Date.now(),
  ): Promise<{ allowed: boolean; count: number; retryAfterMs: number }> {
    this.assertInitialized();
    if (!scope.trim() || scope.length > 64 || !bucketKey.trim() || bucketKey.length > 512) {
      throw new Error("Invalid rate-limit key");
    }
    if (!Number.isSafeInteger(limit) || limit < 1 || !Number.isSafeInteger(windowMs) || windowMs < 1) {
      throw new Error("Invalid rate-limit policy");
    }
    const rows = await this.sql`
      INSERT INTO garageai_rate_limits (scope, bucket_key, window_started_ms, hit_count, updated_at)
      VALUES (${scope}, ${bucketKey}, ${now}, 1, now())
      ON CONFLICT (scope, bucket_key) DO UPDATE SET
        window_started_ms = CASE
          WHEN garageai_rate_limits.window_started_ms + ${windowMs} <= ${now} THEN ${now}
          ELSE garageai_rate_limits.window_started_ms
        END,
        hit_count = CASE
          WHEN garageai_rate_limits.window_started_ms + ${windowMs} <= ${now} THEN 1
          ELSE LEAST(garageai_rate_limits.hit_count + 1, ${limit} + 1)
        END,
        updated_at = now()
      RETURNING window_started_ms, hit_count
    `;
    const startedAt = Number(rows[0].window_started_ms);
    const count = Number(rows[0].hit_count);
    return {
      allowed: count <= limit,
      count,
      retryAfterMs: Math.max(0, startedAt + windowMs - now),
    };
  }

  /** Consume multiple buckets as one decision so rejected identity limits do not burn IP attempts. */
  async consumeRateLimitsAtomically(
    policies: Array<{ scope: string; bucketKey: string; limit: number; windowMs: number }>,
    now = Date.now(),
  ): Promise<boolean> {
    this.assertInitialized();
    if (!policies.length) throw new Error("At least one rate-limit policy is required");
    for (const policy of policies) {
      if (!policy.scope.trim() || policy.scope.length > 64 || !policy.bucketKey.trim() || policy.bucketKey.length > 512) {
        throw new Error("Invalid rate-limit key");
      }
      if (!Number.isSafeInteger(policy.limit) || policy.limit < 1 || !Number.isSafeInteger(policy.windowMs) || policy.windowMs < 1) {
        throw new Error("Invalid rate-limit policy");
      }
    }
    return this.sql.begin(async (tx) => {
      const decisions: boolean[] = [];
      for (const policy of policies) {
        const rows = await tx`
          SELECT window_started_ms, hit_count
          FROM garageai_rate_limits
          WHERE scope = ${policy.scope} AND bucket_key = ${policy.bucketKey}
          FOR UPDATE
        `;
        const row = rows[0];
        const expired = row ? Number(row.window_started_ms) + policy.windowMs <= now : true;
        const count = expired ? 0 : Number(row.hit_count);
        decisions.push(count < policy.limit);
      }
      if (decisions.some((allowed) => !allowed)) return false;
      for (const policy of policies) {
        await tx`
          INSERT INTO garageai_rate_limits (scope, bucket_key, window_started_ms, hit_count, updated_at)
          VALUES (${policy.scope}, ${policy.bucketKey}, ${now}, 1, now())
          ON CONFLICT (scope, bucket_key) DO UPDATE SET
            window_started_ms = CASE
              WHEN garageai_rate_limits.window_started_ms + ${policy.windowMs} <= ${now} THEN ${now}
              ELSE garageai_rate_limits.window_started_ms
            END,
            hit_count = CASE
              WHEN garageai_rate_limits.window_started_ms + ${policy.windowMs} <= ${now} THEN 1
              ELSE garageai_rate_limits.hit_count + 1
            END,
            updated_at = now()
        `;
      }
      return true;
    });
  }

  async resetRateLimit(scope: string, bucketKey: string): Promise<void> {
    this.assertInitialized();
    await this.sql`
      DELETE FROM garageai_rate_limits WHERE scope = ${scope} AND bucket_key = ${bucketKey}
    `;
  }

  async deleteOldRateLimits(now = Date.now(), maxAgeMs = 24 * 60 * 60 * 1000): Promise<number> {
    this.assertInitialized();
    const cutoff = new Date(now - maxAgeMs);
    const result = await this.sql`
      DELETE FROM garageai_rate_limits WHERE updated_at < ${cutoff}
    `;
    return result.count;
  }

  async deleteExpiredSessions(now = Date.now()): Promise<number> {
    this.assertInitialized();
    const result = await this.sql`
      DELETE FROM garageai_sessions
      WHERE expires_at_ms <= ${now}
         OR (revoked_at_ms IS NOT NULL AND revoked_at_ms <= ${now})
    `;
    return result.count;
  }

  async hasVehicleManualTables(): Promise<boolean> {
    this.assertInitialized();
    try {
      const rows = await this.sql`
        SELECT to_regclass('garageai_vehicle_manuals') AS manuals_table,
               to_regclass('garageai_vehicle_manual_chunks') AS chunks_table
      `;
      return Boolean(rows[0]?.manuals_table && rows[0]?.chunks_table);
    } catch {
      return false;
    }
  }

  async ingestVehicleManual(input: {
    userId: string | null;
    make: string;
    model: string;
    generation?: string | null;
    yearFrom?: number | null;
    yearTo?: number | null;
    engine?: string | null;
    transmission?: string | null;
    title: string;
    fileName?: string | null;
    pages: ManualPageInput[];
    structuredSpecs?: ExtractedManualSpecs;
  }): Promise<IngestedManualRecord> {
    this.assertInitialized();
    const makeNorm = normalizeDimension(input.make);
    const modelNorm = normalizeDimension(input.model);
    if (!makeNorm || !modelNorm) {
      throw new Error("Укажите марку и модель автомобиля для индексации инструкции.");
    }
    const combinedText = input.pages
      .map((p) => `${p.pageNumber}:${typeof p.text === "string" ? p.text.trim() : ""}`)
      .join("\n");
    if (combinedText.trim().length < 50) {
      throw new Error("В PDF не найден текстовый слой для индексации.");
    }
    const documentHash = crypto.createHash("sha256").update(combinedText).digest("hex");

    const existingRows = input.userId
      ? await this.sql`
          SELECT id, user_id, make_norm, model_norm, generation_norm, year_from, year_to, engine_norm, transmission_norm, title, file_name, document_hash, page_count, structured_specs,
                 to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS created_at
          FROM garageai_vehicle_manuals
          WHERE user_id = ${input.userId} AND document_hash = ${documentHash}
          LIMIT 1
        `
      : await this.sql`
          SELECT id, user_id, make_norm, model_norm, generation_norm, year_from, year_to, engine_norm, transmission_norm, title, file_name, document_hash, page_count, structured_specs,
                 to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS created_at
          FROM garageai_vehicle_manuals
          WHERE user_id IS NULL AND document_hash = ${documentHash}
          LIMIT 1
        `;
    if (existingRows[0]) {
      const row = existingRows[0];
      const countRows = await this.sql`SELECT count(*)::int AS cnt FROM garageai_vehicle_manual_chunks WHERE manual_id = ${row.id}`;
      return {
        id: String(row.id),
        userId: row.user_id ? String(row.user_id) : null,
        make: input.make.trim(),
        model: input.model.trim(),
        makeNorm: String(row.make_norm),
        modelNorm: String(row.model_norm),
        generationNorm: row.generation_norm ? String(row.generation_norm) : null,
        yearFrom: row.year_from != null ? Number(row.year_from) : null,
        yearTo: row.year_to != null ? Number(row.year_to) : null,
        engineNorm: row.engine_norm ? String(row.engine_norm) : null,
        transmissionNorm: row.transmission_norm ? String(row.transmission_norm) : null,
        title: String(row.title),
        fileName: row.file_name ? String(row.file_name) : null,
        documentHash: String(row.document_hash),
        pageCount: Number(row.page_count),
        chunkCount: Number(countRows[0]?.cnt ?? 0),
        structuredSpecs: normalizeExtractedManualSpecs(row.structured_specs),
        createdAt: String(row.created_at),
      };
    }

    const manualId = `man_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`;
    const chunks = chunkManualPages(manualId, input.pages);
    if (chunks.length === 0) {
      throw new Error("Не удалось извлечь текстовые фрагменты из инструкции.");
    }
    const specs = input.structuredSpecs ?? emptyManualSpecs();
    const title = (input.title || `${input.make} ${input.model} Manual`).trim().slice(0, 180);
    const fileName = input.fileName ? input.fileName.trim().slice(0, 140) : null;
    const createdAt = new Date().toISOString();

    await this.sql.begin(async (tx) => {
      await tx`
        INSERT INTO garageai_vehicle_manuals (
          id, user_id, make_norm, model_norm, generation_norm, year_from, year_to,
          engine_norm, transmission_norm, title, file_name, document_hash, page_count, structured_specs
        ) VALUES (
          ${manualId}, ${input.userId}, ${makeNorm}, ${modelNorm},
          ${normalizeDimension(input.generation) || null},
          ${typeof input.yearFrom === "number" && Number.isInteger(input.yearFrom) ? input.yearFrom : null},
          ${typeof input.yearTo === "number" && Number.isInteger(input.yearTo) ? input.yearTo : null},
          ${normalizeDimension(input.engine) || null},
          ${normalizeDimension(input.transmission) || null},
          ${title}, ${fileName}, ${documentHash}, ${input.pages.length}, ${JSON.stringify(specs)}::jsonb
        )
      `;
      for (const chunk of chunks) {
        await tx`
          INSERT INTO garageai_vehicle_manual_chunks (id, manual_id, page_number, section_title, content, keywords)
          VALUES (${chunk.id}, ${manualId}, ${chunk.pageNumber}, ${chunk.sectionTitle}, ${chunk.content}, ${chunk.keywords})
        `;
      }
    });

    return {
      id: manualId,
      userId: input.userId,
      make: input.make.trim(),
      model: input.model.trim(),
      makeNorm,
      modelNorm,
      generationNorm: normalizeDimension(input.generation) || null,
      yearFrom: typeof input.yearFrom === "number" && Number.isInteger(input.yearFrom) ? input.yearFrom : null,
      yearTo: typeof input.yearTo === "number" && Number.isInteger(input.yearTo) ? input.yearTo : null,
      engineNorm: normalizeDimension(input.engine) || null,
      transmissionNorm: normalizeDimension(input.transmission) || null,
      title,
      fileName,
      documentHash,
      pageCount: input.pages.length,
      chunkCount: chunks.length,
      structuredSpecs: specs,
      createdAt,
    };
  }

  async listVehicleManuals(filter: { userId: string | null; make?: string; model?: string }): Promise<IngestedManualRecord[]> {
    this.assertInitialized();
    const makeNorm = normalizeDimension(filter.make);
    const modelNorm = normalizeDimension(filter.model);
    const rows = await this.sql`
      SELECT m.id, m.user_id, m.make_norm, m.model_norm, m.generation_norm, m.year_from, m.year_to,
             m.engine_norm, m.transmission_norm, m.title, m.file_name, m.document_hash, m.page_count, m.structured_specs,
             to_char(m.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS created_at,
             (SELECT count(*)::int FROM garageai_vehicle_manual_chunks c WHERE c.manual_id = m.id) AS chunk_count
      FROM garageai_vehicle_manuals m
      WHERE (m.user_id IS NULL OR m.user_id = ${filter.userId})
        AND (${makeNorm} = '' OR m.make_norm = ${makeNorm})
        AND (${modelNorm} = '' OR m.model_norm = ${modelNorm})
      ORDER BY m.created_at DESC
    `;
    return rows.map((row) => ({
      id: String(row.id),
      userId: row.user_id ? String(row.user_id) : null,
      make: String(row.make_norm),
      model: String(row.model_norm),
      makeNorm: String(row.make_norm),
      modelNorm: String(row.model_norm),
      generationNorm: row.generation_norm ? String(row.generation_norm) : null,
      yearFrom: row.year_from != null ? Number(row.year_from) : null,
      yearTo: row.year_to != null ? Number(row.year_to) : null,
      engineNorm: row.engine_norm ? String(row.engine_norm) : null,
      transmissionNorm: row.transmission_norm ? String(row.transmission_norm) : null,
      title: String(row.title),
      fileName: row.file_name ? String(row.file_name) : null,
      documentHash: String(row.document_hash),
      pageCount: Number(row.page_count),
      chunkCount: Number(row.chunk_count ?? 0),
      structuredSpecs: normalizeExtractedManualSpecs(row.structured_specs),
      createdAt: String(row.created_at),
    }));
  }

  async deleteVehicleManual(userId: string, manualId: string): Promise<boolean> {
    this.assertInitialized();
    const result = await this.sql`
      DELETE FROM garageai_vehicle_manuals
      WHERE id = ${manualId} AND user_id = ${userId}
    `;
    return result.count > 0;
  }

  async searchVehicleManualChunks(params: ManualChunkSearchParams): Promise<ManualChunkSearchHit[]> {
    this.assertInitialized();
    const makeNorm = normalizeDimension(params.make);
    const modelNorm = normalizeDimension(params.model);
    const query = params.query.trim();
    const { primary, expanded } = expandAutomotiveQuery(query);
    if (!makeNorm || !modelNorm || primary.length === 0) return [];

    const scope = prepareManualVehicleScope(params);
    const limit = Math.max(1, Math.min(params.limit ?? 6, 12));
    const bilingualOrQuery = [...primary, ...expanded].slice(0, 12).join(" OR ");
    const primaryLike = `%${primary[0]}%`;
    const synonymLike = expanded[0] ? `%${expanded[0]}%` : primaryLike;

    // Select only visible metadata first, so exact eligibility can use the same matcher as JSON.
    // Exclude mismatches before ranking or LIMIT, not just from the final results.
    const manualRows = await this.sql`
      SELECT id, year_from, year_to, engine_norm, transmission_norm
      FROM garageai_vehicle_manuals
      WHERE (user_id IS NULL OR user_id = ${params.userId})
        AND make_norm = ${makeNorm} AND model_norm = ${modelNorm}
    `;
    const eligibility = new Map<string, ManualChunkApplicability>();
    for (const row of manualRows) {
      const applicability = classifyManualVehicleScope({
        yearFrom: row.year_from == null ? null : Number(row.year_from),
        yearTo: row.year_to == null ? null : Number(row.year_to),
        engineNorm: row.engine_norm == null ? null : String(row.engine_norm),
        transmissionNorm: row.transmission_norm == null ? null : String(row.transmission_norm),
      }, scope);
      if (applicability) eligibility.set(String(row.id), applicability);
    }
    if (!eligibility.size) return [];
    const eligibleIds = [...eligibility.keys()];
    const matchingIds = eligibleIds.filter((id) => eligibility.get(id) === "matched_dimensions");

    const rows = await this.sql`
      WITH ranked AS (
        SELECT c.id, c.manual_id, m.title AS manual_title, m.document_hash, c.page_number, c.section_title, c.content, m.structured_specs,
               (
                 ts_rank(c.search_tsv, plainto_tsquery('russian', ${query}))
                 + ts_rank(to_tsvector('simple', coalesce(c.section_title, '') || ' ' || c.content), websearch_to_tsquery('simple', ${bilingualOrQuery}))
                 + CASE WHEN c.content ILIKE ${primaryLike} OR coalesce(c.section_title, '') ILIKE ${primaryLike} THEN 0.25 ELSE 0 END
                 + CASE WHEN c.content ILIKE ${synonymLike} OR coalesce(c.section_title, '') ILIKE ${synonymLike} THEN 0.15 ELSE 0 END
               ) AS rank
        FROM garageai_vehicle_manual_chunks c
        JOIN garageai_vehicle_manuals m ON m.id = c.manual_id
        WHERE (m.user_id IS NULL OR m.user_id = ${params.userId})
          AND m.make_norm = ${makeNorm} AND m.model_norm = ${modelNorm}
          AND m.id IN (SELECT jsonb_array_elements_text(${JSON.stringify(eligibleIds)}::jsonb))
      )
      SELECT * FROM ranked
      WHERE rank > 0
      ORDER BY (manual_id IN (SELECT jsonb_array_elements_text(${JSON.stringify(matchingIds)}::jsonb))) DESC, rank DESC, page_number ASC, id ASC
      LIMIT ${limit}
    `;

    const hits: ManualChunkSearchHit[] = [];
    for (const row of rows) {
      const manualId = String(row.manual_id);
      const applicability = eligibility.get(manualId);
      const score = Number(row.rank);
      if (!applicability || !Number.isFinite(score) || score <= 0) continue;
      hits.push({
        manualId,
        manualTitle: String(row.manual_title),
        documentHash: String(row.document_hash),
        pageNumber: Number(row.page_number),
        sectionTitle: row.section_title ? String(row.section_title) : null,
        content: String(row.content),
        score,
        applicability,
        structuredSpecs: normalizeExtractedManualSpecs(row.structured_specs),
      });
    }
    return hits;
  }

  async getVehicleManualChunks(params: {
    userId: string | null;
    manualId: string;
    query?: string;
    limit?: number;
  }): Promise<ManualChunkRecord[] | null> {
    this.assertInitialized();
    const accessRows = await this.sql`
      SELECT id FROM garageai_vehicle_manuals
      WHERE id = ${params.manualId} AND (user_id IS NULL OR user_id = ${params.userId})
      LIMIT 1
    `;
    if (accessRows.length === 0) return null;

    const limit = Math.max(1, Math.min(params.limit ?? 8, 20));
    const trimmed = (params.query || "").trim();
    if (!trimmed) {
      const rows = await this.sql`
        SELECT id, manual_id, page_number, section_title, content, keywords
        FROM garageai_vehicle_manual_chunks
        WHERE manual_id = ${params.manualId}
        ORDER BY page_number ASC, id ASC
        LIMIT ${limit}
      `;
      return rows.map((row) => ({
        id: String(row.id),
        manualId: String(row.manual_id),
        pageNumber: Number(row.page_number),
        sectionTitle: row.section_title ? String(row.section_title) : null,
        content: String(row.content),
        keywords: Array.isArray(row.keywords) ? row.keywords.map(String) : [],
      }));
    }

    const { primary, expanded } = expandAutomotiveQuery(trimmed);
    if (primary.length === 0) return [];
    const bilingualOrQuery = [...primary, ...expanded].slice(0, 12).join(" OR ");
    const primaryLike = `%${primary[0]}%`;

    const rows = await this.sql`
      WITH ranked AS (
        SELECT c.id, c.manual_id, c.page_number, c.section_title, c.content, c.keywords,
               (
                 ts_rank(c.search_tsv, plainto_tsquery('russian', ${trimmed}))
                 + ts_rank(to_tsvector('simple', coalesce(c.section_title, '') || ' ' || c.content), websearch_to_tsquery('simple', ${bilingualOrQuery}))
                 + CASE WHEN c.content ILIKE ${primaryLike} OR coalesce(c.section_title, '') ILIKE ${primaryLike} THEN 0.25 ELSE 0 END
               ) AS rank
        FROM garageai_vehicle_manual_chunks c
        JOIN garageai_vehicle_manuals m ON m.id = c.manual_id
        WHERE c.manual_id = ${params.manualId}
          AND (m.user_id IS NULL OR m.user_id = ${params.userId})
      )
      SELECT * FROM ranked
      WHERE rank > 0
      ORDER BY rank DESC, page_number ASC, id ASC
      LIMIT ${limit}
    `;
    return rows.filter((row) => Number.isFinite(Number(row.rank)) && Number(row.rank) > 0).map((row) => ({
      id: String(row.id),
      manualId: String(row.manual_id),
      pageNumber: Number(row.page_number),
      sectionTitle: row.section_title ? String(row.section_title) : null,
      content: String(row.content),
      keywords: Array.isArray(row.keywords) ? row.keywords.map(String) : [],
    }));
  }

  async close(): Promise<void> {
    await this.sql.end({ timeout: 5 });
    this.initialized = false;
  }
}

function normalizeGarage(value: unknown): GarageData {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("Invalid garage JSON object in PostgreSQL");
  }
  const source = value as Record<string, unknown>;
  const garage = emptyGarage();
  const keys: Array<keyof Omit<GarageData, "lastUpdated">> = [
    "vehicles", "reminders", "serviceRecords", "fuelRecords",
    "oemSchedules", "garageParts", "toFixTasks", "tuningStages",
  ];
  for (const key of keys) {
    if (!Array.isArray(source[key])) throw new Error(`Invalid garage collection: ${key}`);
    garage[key] = source[key] as unknown[];
  }
  if (typeof source.lastUpdated === "string") garage.lastUpdated = source.lastUpdated;
  return garage;
}

function isUniqueViolation(error: unknown): boolean {
  return Boolean(error && typeof error === "object" && "code" in error && (error as { code?: unknown }).code === "23505");
}
