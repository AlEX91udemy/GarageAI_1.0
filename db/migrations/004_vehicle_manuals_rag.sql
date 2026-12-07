-- GarageAI PostgreSQL schema migration 004: Vehicle Manuals & RAG Chunks.
-- Apply with a controlled migration job. Safe to re-run (IF NOT EXISTS).

CREATE TABLE IF NOT EXISTS garageai_vehicle_manuals (
  id text PRIMARY KEY,
  user_id text REFERENCES garageai_users(id) ON DELETE CASCADE,
  make_norm text NOT NULL,
  model_norm text NOT NULL,
  generation_norm text,
  year_from integer,
  year_to integer,
  engine_norm text,
  transmission_norm text,
  title text NOT NULL,
  file_name text,
  document_hash char(64) NOT NULL,
  page_count integer NOT NULL DEFAULT 0,
  structured_specs jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT garageai_vehicle_manuals_make_nonempty CHECK (length(btrim(make_norm)) BETWEEN 1 AND 80),
  CONSTRAINT garageai_vehicle_manuals_model_nonempty CHECK (length(btrim(model_norm)) BETWEEN 1 AND 120),
  CONSTRAINT garageai_vehicle_manuals_pages_nonnegative CHECK (page_count >= 0)
);

CREATE INDEX IF NOT EXISTS garageai_vehicle_manuals_lookup_idx
  ON garageai_vehicle_manuals (make_norm, model_norm);

CREATE INDEX IF NOT EXISTS garageai_vehicle_manuals_user_idx
  ON garageai_vehicle_manuals (user_id);

CREATE UNIQUE INDEX IF NOT EXISTS garageai_vehicle_manuals_user_hash_uq
  ON garageai_vehicle_manuals (coalesce(user_id, '__global__'), document_hash);

CREATE TABLE IF NOT EXISTS garageai_vehicle_manual_chunks (
  id text PRIMARY KEY,
  manual_id text NOT NULL REFERENCES garageai_vehicle_manuals(id) ON DELETE CASCADE,
  page_number integer NOT NULL,
  section_title text,
  content text NOT NULL,
  keywords text[] NOT NULL DEFAULT '{}',
  search_tsv tsvector GENERATED ALWAYS AS (
    to_tsvector('russian', coalesce(section_title, '') || ' ' || content)
  ) STORED,
  CONSTRAINT garageai_vehicle_manual_chunks_page_positive CHECK (page_number >= 1)
);

CREATE INDEX IF NOT EXISTS garageai_vehicle_manual_chunks_manual_idx
  ON garageai_vehicle_manual_chunks (manual_id, page_number);

CREATE INDEX IF NOT EXISTS garageai_vehicle_manual_chunks_tsv_idx
  ON garageai_vehicle_manual_chunks USING gin (search_tsv);

INSERT INTO garageai_schema_migrations (version)
VALUES (4)
ON CONFLICT (version) DO NOTHING;
