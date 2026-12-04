CREATE TABLE IF NOT EXISTS game_managed_chats (
  chat_id BIGINT PRIMARY KEY,
  title TEXT NOT NULL,
  username TEXT,
  chat_type TEXT NOT NULL CHECK (chat_type IN ('channel','group','supergroup')),
  mandatory BOOLEAN NOT NULL DEFAULT FALSE,
  enabled BOOLEAN NOT NULL DEFAULT TRUE,
  invite_link TEXT,
  added_by BIGINT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS game_managed_chats_enabled_mandatory_idx
  ON game_managed_chats(enabled, mandatory);
