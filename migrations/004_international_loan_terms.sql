ALTER TABLE game_international_loans
  ADD COLUMN IF NOT EXISTS interest_pct NUMERIC(7,3) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS due_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS paid_amount BIGINT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS exempt_until TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS forgiven_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'active',
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

UPDATE game_international_loans
SET due_at = COALESCE(due_at, created_at + INTERVAL '30 days'),
    status = CASE WHEN status IS NULL OR status = '' THEN 'active' ELSE status END
WHERE due_at IS NULL;

CREATE INDEX IF NOT EXISTS game_international_loans_player_status_idx
  ON game_international_loans(player_id, status, due_at);
