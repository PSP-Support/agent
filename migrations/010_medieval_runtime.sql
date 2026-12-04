-- Additive medieval game data model.
-- Existing game_* rows and columns are deliberately untouched. Python test
-- bootstrap seeds per-player values only in APP_ENV=test.
CREATE TABLE IF NOT EXISTS game_medieval_resources (
  telegram_id BIGINT NOT NULL REFERENCES game_players(telegram_id) ON DELETE CASCADE,
  resource_key TEXT NOT NULL,
  amount BIGINT NOT NULL DEFAULT 0 CHECK (amount >= 0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (telegram_id, resource_key)
);

CREATE TABLE IF NOT EXISTS game_medieval_units (
  telegram_id BIGINT NOT NULL REFERENCES game_players(telegram_id) ON DELETE CASCADE,
  unit_key TEXT NOT NULL,
  quantity BIGINT NOT NULL DEFAULT 0 CHECK (quantity >= 0),
  damaged BIGINT NOT NULL DEFAULT 0 CHECK (damaged >= 0 AND damaged <= quantity),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (telegram_id, unit_key)
);

CREATE TABLE IF NOT EXISTS game_medieval_buildings (
  telegram_id BIGINT NOT NULL REFERENCES game_players(telegram_id) ON DELETE CASCADE,
  building_key TEXT NOT NULL,
  level INTEGER NOT NULL DEFAULT 0 CHECK (level >= 0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (telegram_id, building_key)
);

CREATE TABLE IF NOT EXISTS game_medieval_asset_catalog (
  asset_key TEXT PRIMARY KEY,
  category TEXT NOT NULL CHECK (category IN ('resource','unit','building','naval','trade')),
  title_fa TEXT NOT NULL,
  base_cost BIGINT NOT NULL DEFAULT 0 CHECK (base_cost >= 0),
  resource_costs JSONB NOT NULL DEFAULT '{}'::jsonb,
  enabled BOOLEAN NOT NULL DEFAULT TRUE,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS game_medieval_trade_offers (
  id BIGSERIAL PRIMARY KEY,
  seller_id BIGINT NOT NULL REFERENCES game_players(telegram_id) ON DELETE CASCADE,
  buyer_id BIGINT REFERENCES game_players(telegram_id) ON DELETE SET NULL,
  offer_resource TEXT NOT NULL,
  quantity BIGINT NOT NULL CHECK (quantity > 0),
  unit_price BIGINT NOT NULL CHECK (unit_price >= 0),
  status TEXT NOT NULL DEFAULT 'open'
    CHECK (status IN ('open','accepted','cancelled','expired','completed')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS game_medieval_trade_offers_open_idx
  ON game_medieval_trade_offers(status, offer_resource, created_at DESC);

CREATE TABLE IF NOT EXISTS game_medieval_convoys (
  id BIGSERIAL PRIMARY KEY,
  offer_id BIGINT NOT NULL REFERENCES game_medieval_trade_offers(id) ON DELETE RESTRICT,
  sender_id BIGINT NOT NULL REFERENCES game_players(telegram_id) ON DELETE RESTRICT,
  recipient_id BIGINT NOT NULL REFERENCES game_players(telegram_id) ON DELETE RESTRICT,
  transport TEXT NOT NULL CHECK (transport IN ('sea','land')),
  route JSONB NOT NULL DEFAULT '[]'::jsonb,
  current_leg INTEGER NOT NULL DEFAULT 0 CHECK (current_leg >= 0),
  status TEXT NOT NULL DEFAULT 'scheduled'
    CHECK (status IN ('scheduled','in_transit','arrived','cancelled','lost')),
  departure_at TIMESTAMPTZ,
  eta TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS game_medieval_convoys_active_idx
  ON game_medieval_convoys(status, eta);

CREATE TABLE IF NOT EXISTS game_medieval_trade_settings (
  setting_key TEXT PRIMARY KEY,
  setting_value BIGINT NOT NULL CHECK (setting_value >= 0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS game_medieval_audit (
  id BIGSERIAL PRIMARY KEY,
  actor_telegram_id BIGINT,
  target_telegram_id BIGINT,
  action TEXT NOT NULL,
  details JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
