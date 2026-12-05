import logging
import html
import threading
import time
import os

import telebot
from waitress import serve

from .config import load
from .db import initialize, connect
from .game import register
from .admin import create_app
from .economy import scheduler_loop


def _poll_forever(bot, stop_event):
    """Keep Telegram polling alive if the polling worker exits unexpectedly."""
    while not stop_event.is_set():
        try:
            logging.info("Starting Telegram polling")
            bot.infinity_polling(
                skip_pending=True,
                timeout=30,
                long_polling_timeout=25,
                logger_level=logging.INFO,
            )
            if not stop_event.is_set():
                logging.warning("Telegram polling stopped unexpectedly; retrying")
        except Exception:
            logging.exception("Telegram polling crashed; retrying")
        stop_event.wait(5)



def notify_version_change(bot):
    """Notify players and opted-in channels once when a deployed build changes."""
    version = (os.getenv("APP_VERSION") or os.getenv("RAILWAY_GIT_COMMIT_SHA") or os.getenv("GITHUB_SHA") or "").strip()
    if not version:
        logging.info("No deployment version supplied; automatic update notice is idle")
        return
    with connect() as c:
        previous = c.execute("SELECT value FROM kok_settings WHERE key='last_notified_app_version'").fetchone()
        if previous is None:
            c.execute("INSERT INTO kok_settings(key,value) VALUES('last_notified_app_version',%s) ON CONFLICT(key) DO NOTHING", (version,))
            logging.info("Stored initial app version without sending a first-run update notice")
            return
        if previous["value"] == version:
            return
        configured = c.execute("SELECT value FROM kok_settings WHERE key='update_announcement'").fetchone()
        message = configured["value"] if configured and configured["value"].strip() else "بازی به‌روزرسانی شد. برای مشاهده تغییرات وارد منوی بازی شوید."
        recipients = c.execute("SELECT telegram_id FROM kok_players ORDER BY id").fetchall()
        channels = c.execute("SELECT channel_id FROM kok_channels WHERE enabled=TRUE AND auto_publish=TRUE").fetchall()
        c.execute("UPDATE kok_settings SET value=%s WHERE key='last_notified_app_version'", (version,))
        c.execute("INSERT INTO kok_audit(actor,action,detail) VALUES(%s,'release.auto_notice',%s::jsonb)",
                  (load().owner_id, __import__("json").dumps({"version":version,"recipients":len(recipients),"channels":len(channels)})))
    notice = "🔔 <b>بازی شاه شاهان به‌روزرسانی شد</b>\n\n" + html.escape(message)
    for player in recipients:
        try:
            bot.send_message(int(player["telegram_id"]), notice, parse_mode="HTML")
        except Exception:
            logging.exception("Could not send automatic update notice to player %s", player["telegram_id"])
    for channel in channels:
        try:
            bot.send_message(channel["channel_id"], notice, parse_mode="HTML")
        except Exception:
            logging.exception("Could not publish automatic update notice to channel %s", channel["channel_id"])
    logging.info("Automatic update notice sent for version %s", version)


def main():
    logging.basicConfig(
        level=logging.INFO,
        format="%(asctime)s %(levelname)s %(name)s: %(message)s",
    )
    stop_event = threading.Event()

    try:
        settings = load()
        logging.info("Configuration loaded; initializing database")
        initialize()

        bot = telebot.TeleBot(
            settings.token,
            parse_mode="HTML",
            threaded=True,
            num_threads=8,
        )
        app = create_app(bot)
        register(bot, settings.owner_id)

        polling_thread = threading.Thread(
            target=_poll_forever,
            args=(bot, stop_event),
            daemon=True,
            name="telegram-polling",
        )
        polling_thread.start()

        economy_thread = threading.Thread(
            target=scheduler_loop,
            args=(bot, stop_event),
            daemon=True,
            name="six-hour-economy",
        )
        economy_thread.start()
        notify_version_change(bot)

        logging.info("Starting web server on 0.0.0.0:%s", settings.port)
        serve(app, host="0.0.0.0", port=settings.port, threads=8)
    except Exception:
        logging.exception("Application startup or web server failed")
        raise
    finally:
        stop_event.set()
        try:
            bot.stop_polling()
        except (NameError, Exception):
            pass


if __name__ == "__main__":
    main()
