ALTER TABLE game_managed_chats
  ADD COLUMN IF NOT EXISTS is_news_channel BOOLEAN NOT NULL DEFAULT FALSE;

CREATE UNIQUE INDEX IF NOT EXISTS game_managed_chats_single_news_channel_idx
  ON game_managed_chats(is_news_channel)
  WHERE is_news_channel = TRUE;
