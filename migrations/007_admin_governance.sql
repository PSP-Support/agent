CREATE TABLE IF NOT EXISTS game_admin_roles (
  telegram_id BIGINT PRIMARY KEY,
  role TEXT NOT NULL CHECK (role IN ('executive','observer')),
  active BOOLEAN NOT NULL DEFAULT TRUE,
  assigned_by BIGINT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS game_admin_roles_active_idx
  ON game_admin_roles(active, role);

CREATE TABLE IF NOT EXISTS game_admin_audit (
  id BIGSERIAL PRIMARY KEY,
  actor_telegram_id BIGINT NOT NULL,
  action TEXT NOT NULL,
  target_telegram_id BIGINT,
  target_country_id TEXT,
  success BOOLEAN NOT NULL DEFAULT TRUE,
  details JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS game_admin_audit_created_idx
  ON game_admin_audit(created_at DESC);

CREATE TABLE IF NOT EXISTS game_admin_security (
  telegram_id BIGINT PRIMARY KEY,
  failed_attempts INTEGER NOT NULL DEFAULT 0 CHECK (failed_attempts >= 0),
  locked_until TIMESTAMPTZ,
  code_hash TEXT,
  code_expires_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
