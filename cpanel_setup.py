#!/usr/bin/env python3
"""One-shot preflight and database initializer for King of Kings on cPanel.

Run this with the Python application's virtualenv using cPanel's Run Script.
It never prints credentials and does not overwrite or create a .env file.
"""
import os
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))


def stop(message, code=1):
    print(f"ERROR: {message}")
    raise SystemExit(code)


required = ("BOT_TOKEN", "DATABASE_URL", "OWNER_TELEGRAM_ID", "WEB_ADMIN_SESSION_SECRET")
missing = [key for key in required if not os.getenv(key, "").strip()]
if missing:
    stop("Missing environment variables: " + ", ".join(missing))

token = os.environ["BOT_TOKEN"].strip()
if ":" not in token or len(token) < 30:
    stop("BOT_TOKEN format does not look valid.")

try:
    owner_id = int(os.environ["OWNER_TELEGRAM_ID"])
    if owner_id <= 0:
        raise ValueError()
except ValueError:
    stop("OWNER_TELEGRAM_ID must be a positive numeric Telegram ID.")

if len(os.environ["WEB_ADMIN_SESSION_SECRET"].strip()) < 32:
    stop("WEB_ADMIN_SESSION_SECRET must contain at least 32 characters.")

if not (ROOT / "medieval_app" / "__init__.py").is_file():
    stop("Wrong Application root: medieval_app/__init__.py was not found beside this script.")

if not (ROOT / "requirements.txt").is_file():
    stop("requirements.txt was not found beside this script.")

try:
    from medieval_app.config import load
    from medieval_app.db import connect, initialize

    load()
    print("Configuration: OK")

    with connect() as conn:
        row = conn.execute(
            "SELECT current_database() AS db, current_user AS db_user, version() AS version"
        ).fetchone()
        print(f"PostgreSQL connection: OK ({row['db']}, user {row['db_user']})")

    print("Initializing game database schema...")
    initialize()
    with connect() as conn:
        tables = conn.execute(
            """
            SELECT count(*) AS n
            FROM information_schema.tables
            WHERE table_schema='public' AND table_name LIKE 'kok_%'
            """
        ).fetchone()["n"]
    print(f"Database initialization: OK ({tables} kok_* tables found)")
    print("Preflight completed successfully.")
    print("Next: return to cPanel > Setup Python App and click RESTART.")
except SystemExit:
    raise
except Exception as exc:
    stop(f"{type(exc).__name__}: {exc}")
