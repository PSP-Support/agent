"""PostgreSQL connection pool for the staged Python runtime.

It consumes the exact production/test DATABASE_URL and DATABASE_SSL variables
used by the existing Node.js application. Pool creation is explicit; importing
this module never opens a connection or starts a bot.
"""
from __future__ import annotations

from urllib.parse import parse_qs, urlparse


def sslmode_for_settings(settings) -> str | None:
    configured = str(getattr(settings, "database_ssl", "auto")).lower()
    if configured in {"true", "1", "require"}:
        return "require"
    if configured in {"false", "0", "disable"}:
        return "disable"
    parsed = urlparse(settings.database_url)
    query_ssl = parse_qs(parsed.query).get("sslmode", [""])[0].lower()
    if query_ssl == "require" or "railway" in (parsed.hostname or "").lower() or "rlwy.net" in (parsed.hostname or "").lower():
        return "require"
    return None


def create_pool(settings, *, min_size: int = 1, max_size: int = 5, open_pool: bool = False):
    """Create, but by default do not open, a psycopg connection pool."""
    if min_size < 1 or max_size < min_size:
        raise ValueError("Invalid PostgreSQL pool size")
    from psycopg.rows import dict_row
    from psycopg_pool import ConnectionPool

    kwargs = {"row_factory": dict_row, "connect_timeout": 10}
    sslmode = sslmode_for_settings(settings)
    if sslmode:
        kwargs["sslmode"] = sslmode
    return ConnectionPool(
        conninfo=settings.database_url,
        kwargs=kwargs,
        min_size=min_size,
        max_size=max_size,
        open=open_pool,
    )
