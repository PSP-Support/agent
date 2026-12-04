# شاه شاهان | Shah Shahan
A historical Telegram strategy and national-governance game set in 1914.

## Run on Railway

Required environment variables:

- `BOT_TOKEN`: Telegram bot token from BotFather
- `DATABASE_URL`: Railway PostgreSQL connection string
- `OWNER_TELEGRAM_ID`: numeric Telegram ID of the international organization/admin
- `TELEGRAM_GATEWAY_TOKEN`: official Telegram Gateway API token for web-admin verification codes
- `WEB_ADMIN_SESSION_SECRET`: strong random secret (at least 32 characters) for admin sessions and encryption of the stored phone number
- `PORT`: optional; Railway provides this automatically

The service starts with `npm start` and exposes a simple HTTP health response while the Telegram bot runs in long polling mode. Run only one polling instance per bot token.

## Web administration login

The web administration panel authenticates the chief administrator with the Telegram Login Widget and then sends a six-digit code through the official Telegram Gateway `Verification Codes` chat. On first login, the administrator must enter their own Telegram-linked phone number in E.164 format and explicitly consent to its use for verification. The number is encrypted in PostgreSQL. Codes expire after three minutes; three failed code attempts trigger a 15-minute lock. Set `TELEGRAM_GATEWAY_TOKEN` and `WEB_ADMIN_SESSION_SECRET` in the hosting environment before enabling this login flow. Gateway delivery is subject to Telegram's account balance and pricing; testing to the Gateway account owner's own phone number is free.

The web panel includes chief-admin workflows for country-request review with channel membership lookup, player dossiers and account controls, treasury/resource grants, adjustments and loans, construction, domestic production and equipment repair, military operations and strategic deployments, diplomacy and sanctions, trade offers and contracts, stock/commodity and weapon markets, seasons, managed-channel announcements, maintenance mode, AI writing, audit history, and backup/restore. Its action forms use the game's existing resource costs and state tables where those rules apply. The interface includes mobile-specific navigation, stacked action cards, and touch-friendly controls. These capabilities are implemented in the repository; live Railway and browser-device verification must still be completed after deployment.

## Gameplay

- Choose a historical country and confirm its 1914 ruler.
- Manage national treasury, taxes, tariffs, industry, agriculture, population services, wages, army and navy.
- The national financial model calculates daily income and expenses.
- Each three-hour settlement pays one eighth of the current daily net balance, up to eight settlements per day; overdue settlements are capped at seven days.
- Review financial records in the ledger.
- Trade resources between player countries and send diplomatic alliance proposals.

Player-facing gameplay remains available through Telegram inline buttons; the web panel provides corresponding chief-administrator controls for managing game state.

## Data

The game uses PostgreSQL tables created automatically at startup. Player state, ledger entries, relations and market offers are persisted in the database.

## AI writing assistant

Players can use the Telegram menu button **✍️ دبیرخانه هوشمند** or `/writer` to draft official statements, diplomatic letters, roleplay texts, formalize messages, and edit Persian writing. Configure `GEMINI_API_KEY` and optionally `GEMINI_MODEL` in the hosting environment. The default model is `gemini-3.5-flash-lite`, which is available in Gemini's free tier with usage limits; availability and limits can change. Free-tier requests may be used by Google to improve its products. The bot applies a 20-request daily limit per user and a 12-second cooldown. Text is sent to the configured model provider and is not automatically published in the game.

## Hosting and backups

- Automatic database backups are enabled by default and run every six hours.
- Backups are sent to `OWNER_TELEGRAM_ID` and optional `BACKUP_ADMIN_IDS`.
- Set `BACKUP_PASSPHRASE` to encrypt backups with AES-256-GCM; keep the passphrase separate from the backup files.
- `BACKUP_DIR` can keep local backup copies. On Railway, use a persistent volume if you need local copies to survive redeployments.
- Send `/backup` in the private chat with the bot for an immediate backup.
- To restore, run the bot once on the target database so the current schema is created, then send a backup file in the owner's private chat and follow the two confirmation steps. Large files can be restored using the CLI described in `HOSTING.fa.md`.
- Restore replaces all game data. A safety backup must be sent or saved locally before the restore proceeds.

See `HOSTING.fa.md`, `env.example` and `docker-compose.yml` for the host setup.

## Economy migration

The economy ×1000 migration is intentionally gated. Do not set `APPLY_ECONOMY_SCALE_1000=true` until a restorable PostgreSQL backup exists and `npm run migration:preflight` succeeds against the target database.

## Note

This is a fresh core rewrite. Legacy company/tycoon modules have been removed from the active source.
