CREATE TABLE IF NOT EXISTS game_seasons (
  id BIGSERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','finished')),
  starts_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  ends_at TIMESTAMPTZ,
  created_by BIGINT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  finished_at TIMESTAMPTZ
);

CREATE UNIQUE INDEX IF NOT EXISTS game_seasons_one_active_idx
  ON game_seasons ((status)) WHERE status = 'active';

CREATE TABLE IF NOT EXISTS game_season_players (
  season_id BIGINT NOT NULL REFERENCES game_seasons(id) ON DELETE CASCADE,
  telegram_id BIGINT NOT NULL,
  player_name TEXT NOT NULL,
  username TEXT,
  country_id TEXT,
  joined_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  baseline JSONB NOT NULL DEFAULT '{}'::jsonb,
  scores JSONB NOT NULL DEFAULT '{}'::jsonb,
  total_score NUMERIC(6,2),
  rank INTEGER,
  snapshot_at TIMESTAMPTZ,
  PRIMARY KEY (season_id, telegram_id)
);

CREATE INDEX IF NOT EXISTS game_season_players_ranking_idx
  ON game_season_players(season_id, total_score DESC NULLS LAST, rank);
CREATE INDEX IF NOT EXISTS game_seasons_archive_idx
  ON game_seasons(status, finished_at DESC);
