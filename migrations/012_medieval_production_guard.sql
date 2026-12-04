-- Idempotency guard: one weekly production settlement per player and cycle.
CREATE TABLE IF NOT EXISTS game_medieval_production_runs (
  telegram_id BIGINT NOT NULL REFERENCES game_players(telegram_id) ON DELETE CASCADE,
  cycle_key TEXT NOT NULL,
  produced JSONB NOT NULL DEFAULT '{}'::jsonb,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (telegram_id, cycle_key)
);
