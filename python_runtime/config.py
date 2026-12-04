"""Environment configuration shared with the existing Railway deployment.

This module deliberately keeps the current project's variable names. It does
not read secrets from source files and never writes configuration back to the
environment or to disk.
"""
from __future__ import annotations

import os
from dataclasses import dataclass
from typing import Mapping


_TRUE = {"1", "true", "yes", "on"}
_FALSE = {"0", "false", "no", "off"}


def _bool(value: str | None, default: bool) -> bool:
    if value is None or not value.strip():
        return default
    normalized = value.strip().lower()
    if normalized in _TRUE:
        return True
    if normalized in _FALSE:
        return False
    raise ValueError("Expected a boolean environment value")


def _required(env: Mapping[str, str], key: str, *, fallback: str | None = None) -> str:
    value = env.get(key)
    if (value is None or not value.strip()) and fallback:
        value = env.get(fallback)
    if value is None or not value.strip():
        raise ValueError(f"{key} is required")
    return value.strip()


@dataclass(frozen=True)
class Settings:
    app_env: str
    bot_token: str
    database_url: str
    owner_telegram_id: int
    port: int
    database_ssl: str
    telegram_gateway_token: str | None
    web_admin_session_secret: str | None
    public_base_url: str | None
    bot_username: str | None
    news_channel_id: str | None
    war_channel_id: str | None
    backup_enabled: bool
    backup_interval_hours: float
    backup_admin_ids: tuple[int, ...]
    backup_passphrase: str | None
    backup_dir: str | None
    backup_keep: int
    openai_api_key: str | None
    openai_model: str | None
    gemini_api_key: str | None
    gemini_model: str | None


def load_settings(env: Mapping[str, str] | None = None) -> Settings:
    """Load settings from Railway/host environment variables.

    In test mode the existing TEST_* variables take precedence, matching the
    Node.js entrypoint. Production variable names remain unchanged.
    """
    source = os.environ if env is None else env
    app_env = (source.get("APP_ENV") or "production").strip().lower()
    if app_env not in {"production", "test"}:
        raise ValueError("APP_ENV must be either production or test")

    token_key = "TEST_BOT_TOKEN" if app_env == "test" else "BOT_TOKEN"
    database_key = "TEST_DATABASE_URL" if app_env == "test" else "DATABASE_URL"
    owner_key = "TEST_OWNER_TELEGRAM_ID" if app_env == "test" else "OWNER_TELEGRAM_ID"

    bot_token = _required(source, token_key)
    database_url = _required(source, database_key)
    owner_raw = _required(source, owner_key, fallback="ADMIN_ID" if app_env == "production" else None)
    try:
        owner_id = int(owner_raw)
    except (TypeError, ValueError) as exc:
        raise ValueError(f"{owner_key} must be a numeric Telegram user ID") from exc
    if owner_id <= 0:
        raise ValueError(f"{owner_key} must be a positive Telegram user ID")

    if app_env == "test":
        if source.get("DATABASE_URL") and database_url == source.get("DATABASE_URL"):
            raise ValueError("Test mode must use a separate TEST_DATABASE_URL")
        if not source.get("TEST_OWNER_TELEGRAM_ID"):
            raise ValueError("TEST_OWNER_TELEGRAM_ID is required in test mode")

    ssl_mode = (source.get("DATABASE_SSL") or "auto").strip().lower()
    if ssl_mode not in {"auto", "true", "1", "require", "false", "0", "disable"}:
        raise ValueError("DATABASE_SSL must be auto, true, false, or require")

    try:
        port = int(source.get("PORT") or "3000")
        interval = float(source.get("BACKUP_INTERVAL_HOURS") or "6")
        keep = int(source.get("BACKUP_KEEP") or "8")
    except ValueError as exc:
        raise ValueError("PORT, BACKUP_INTERVAL_HOURS and BACKUP_KEEP must be numeric") from exc
    if not 1 <= port <= 65535 or interval <= 0 or keep < 1:
        raise ValueError("PORT, BACKUP_INTERVAL_HOURS or BACKUP_KEEP is out of range")

    backup_ids: set[int] = {owner_id}
    if app_env != "test":
        for raw in (source.get("BACKUP_ADMIN_IDS") or "").split(","):
            raw = raw.strip()
            if raw:
                try:
                    parsed = int(raw)
                except ValueError as exc:
                    raise ValueError("BACKUP_ADMIN_IDS must contain comma-separated numeric IDs") from exc
                if parsed > 0:
                    backup_ids.add(parsed)

    news_channel = (source.get("NEWS_CHANNEL_ID") or source.get("CHANNEL_ID") or "").strip() or None
    war_channel = (source.get("WAR_CHANNEL_ID") or "").strip() or news_channel

    return Settings(
        app_env=app_env,
        bot_token=bot_token,
        database_url=database_url,
        owner_telegram_id=owner_id,
        port=port,
        database_ssl=ssl_mode,
        telegram_gateway_token=(source.get("TELEGRAM_GATEWAY_TOKEN") or "").strip() or None,
        web_admin_session_secret=(source.get("WEB_ADMIN_SESSION_SECRET") or "").strip() or None,
        public_base_url=(source.get("PUBLIC_BASE_URL") or "").strip() or None,
        bot_username=(source.get("BOT_USERNAME") or "").strip().lstrip("@") or None,
        news_channel_id=news_channel,
        war_channel_id=war_channel,
        backup_enabled=_bool(source.get("BACKUP_ENABLED"), True),
        backup_interval_hours=interval,
        backup_admin_ids=tuple(sorted(backup_ids)),
        backup_passphrase=(source.get("BACKUP_PASSPHRASE") or "").strip() or None,
        backup_dir=(source.get("BACKUP_DIR") or "").strip() or None,
        backup_keep=keep,
        openai_api_key=(source.get("OPENAI_API_KEY") or "").strip() or None,
        openai_model=(source.get("OPENAI_MODEL") or "").strip() or None,
        gemini_api_key=(source.get("GEMINI_API_KEY") or "").strip() or None,
        gemini_model=(source.get("GEMINI_MODEL") or "").strip() or None,
    )
