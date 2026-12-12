-- Persistent medieval warfare campaigns. Additive and safe for existing game data.
CREATE TABLE IF NOT EXISTS kok_war_campaigns (
 id BIGSERIAL PRIMARY KEY,
 attacker_id BIGINT NOT NULL REFERENCES kok_players(id) ON DELETE CASCADE,
 defender_id BIGINT NOT NULL REFERENCES kok_players(id) ON DELETE CASCADE,
 target_realm_id TEXT NOT NULL,
 area_key TEXT NOT NULL,
 status TEXT NOT NULL DEFAULT 'preparing' CHECK(status IN ('preparing','marching','resolved','cancelled')),
 units JSONB NOT NULL DEFAULT '{}'::jsonb,
 equipment JSONB NOT NULL DEFAULT '{}'::jsonb,
 defense_units JSONB NOT NULL DEFAULT '{}'::jsonb,
 food_sent BIGINT NOT NULL DEFAULT 0 CHECK(food_sent>=0),
 departed_at TIMESTAMPTZ, eta TIMESTAMPTZ, resolved_at TIMESTAMPTZ,
 result JSONB NOT NULL DEFAULT '{}'::jsonb,
 public_milestone SMALLINT NOT NULL DEFAULT 0 CHECK(public_milestone BETWEEN 0 AND 3),
 created_at TIMESTAMPTZ NOT NULL DEFAULT now(), updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 CHECK(attacker_id<>defender_id)
);
ALTER TABLE kok_war_campaigns ADD COLUMN IF NOT EXISTS defense_front TEXT NOT NULL DEFAULT 'core';
CREATE INDEX IF NOT EXISTS kok_war_campaigns_due_idx ON kok_war_campaigns(status,eta) WHERE status='marching';
CREATE INDEX IF NOT EXISTS kok_war_campaigns_players_idx ON kok_war_campaigns(attacker_id,defender_id,status,created_at DESC);
CREATE TABLE IF NOT EXISTS kok_war_area_control (
 realm_id TEXT NOT NULL, area_key TEXT NOT NULL,
 owner_player_id BIGINT REFERENCES kok_players(id) ON DELETE SET NULL,
 captured_at TIMESTAMPTZ, campaign_id BIGINT REFERENCES kok_war_campaigns(id) ON DELETE SET NULL,
 PRIMARY KEY(realm_id,area_key)
);
CREATE TABLE IF NOT EXISTS kok_war_events (
 id BIGSERIAL PRIMARY KEY, campaign_id BIGINT NOT NULL REFERENCES kok_war_campaigns(id) ON DELETE CASCADE,
 event_key TEXT NOT NULL, message TEXT NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 published_at TIMESTAMPTZ, UNIQUE(campaign_id,event_key)
);
