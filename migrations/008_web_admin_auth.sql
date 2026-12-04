CREATE TABLE IF NOT EXISTS game_web_admin_auth (
  telegram_id BIGINT PRIMARY KEY,
  password_salt TEXT,
  password_hash TEXT,
  password_failures INTEGER NOT NULL DEFAULT 0 CHECK (password_failures >= 0),
  password_locked_until TIMESTAMPTZ,
  otp_hash TEXT,
  otp_purpose TEXT CHECK (otp_purpose IN ('login','reset')),
  otp_expires_at TIMESTAMPTZ,
  otp_failures INTEGER NOT NULL DEFAULT 0 CHECK (otp_failures >= 0),
  otp_locked_until TIMESTAMPTZ,
  session_token_hash TEXT,
  session_expires_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS game_web_admin_auth_session_idx
  ON game_web_admin_auth(session_expires_at);
