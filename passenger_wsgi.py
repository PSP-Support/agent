"""Passenger/WSGI entry point for cPanel shared hosting.

Passenger serves the Flask admin/health app. A PostgreSQL advisory lock ensures
only one Passenger worker runs Telegram polling and game schedulers at a time.
"""
import logging
import threading
import time

import telebot

from medieval_app.admin import create_app
from medieval_app.config import load
from medieval_app.db import connect, initialize
from medieval_app.economy import scheduler_loop
from medieval_app.game import publish_international, register
from medieval_app.warfare import process_due, process_route_milestones

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s %(levelname)s %(name)s: %(message)s",
)

_settings = load()
initialize()

_bot = telebot.TeleBot(
    _settings.token,
    parse_mode="HTML",
    threaded=True,
    num_threads=8,
)
register(_bot, _settings.owner_id)

# cPanel Passenger expects a WSGI callable named "application".
application = create_app(_bot)

_stop_event = threading.Event()
_lock_connection = None


def _poll_forever():
    while not _stop_event.is_set():
        try:
            logging.info("Starting Telegram polling under cPanel Passenger")
            _bot.infinity_polling(
                skip_pending=True,
                timeout=30,
                long_polling_timeout=25,
                logger_level=logging.INFO,
            )
            if not _stop_event.is_set():
                logging.warning("Telegram polling stopped; retrying")
        except Exception:
            logging.exception("Telegram polling crashed; retrying")
        _stop_event.wait(5)


def _warfare_loop():
    while not _stop_event.is_set():
        try:
            with connect() as conn:
                route_events = process_route_milestones(conn)
                battle_results = process_due(conn)
            for event in route_events:
                publish_international(_bot, event["message"])
            for result in battle_results:
                publish_international(
                    _bot,
                    "🏁 <b>گزارش نهایی نبرد</b>\\n" + result["message"],
                )
                for telegram_id in (result["attacker_tg"], result["defender_tg"]):
                    try:
                        _bot.send_message(
                            telegram_id,
                            result["message"],
                            parse_mode="HTML",
                        )
                    except Exception:
                        logging.exception(
                            "Could not deliver battle result for campaign %s",
                            result["campaign_id"],
                        )
        except Exception:
            logging.exception("Warfare scheduler iteration failed")
        _stop_event.wait(30)


def _start_background_workers():
    global _lock_connection
    try:
        # Keep this session open for the lifetime of the process. PostgreSQL
        # releases the advisory lock automatically if Passenger stops the app.
        _lock_connection = connect()
        _lock_connection.autocommit = True
        row = _lock_connection.execute(
            "SELECT pg_try_advisory_lock(%s) AS acquired",
            (741202612,),
        ).fetchone()
        if not row or not row["acquired"]:
            logging.info(
                "Another Passenger worker owns the bot polling lock; "
                "this worker will serve web requests only."
            )
            _lock_connection.close()
            _lock_connection = None
            return

        workers = (
            ("telegram-polling", _poll_forever),
            ("six-hour-economy", lambda: scheduler_loop(_bot, _stop_event)),
            ("warfare-scheduler", _warfare_loop),
        )
        for name, target in workers:
            threading.Thread(
                target=target,
                name=name,
                daemon=True,
            ).start()
        logging.info("cPanel background workers started")
    except Exception:
        logging.exception("Could not start cPanel background workers")
        if _lock_connection is not None:
            try:
                _lock_connection.close()
            except Exception:
                pass
            _lock_connection = None


_start_background_workers()
