import logging
import html
import threading
import time
import os

import telebot
from waitress import serve

from .config import load
from .db import initialize, connect
from .game import register, publish_international
from .warfare import process_due, process_route_milestones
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
    """Notify only the owner when a new deployed build is detected."""
    version = (os.getenv("APP_VERSION") or os.getenv("RAILWAY_GIT_COMMIT_SHA") or os.getenv("GITHUB_SHA") or "").strip()
    if not version:
        logging.info("No deployment version supplied; automatic update notice is idle")
        return
    owner_id = load().owner_id
    with connect() as c:
        previous = c.execute("SELECT value FROM kok_settings WHERE key='last_notified_app_version'").fetchone()
        if previous is None:
            c.execute("INSERT INTO kok_settings(key,value) VALUES('last_notified_app_version',%s) ON CONFLICT(key) DO NOTHING", (version,))
            logging.info("Stored initial app version without sending a first-run update notice")
            return
        if previous["value"] == version:
            return
        c.execute("UPDATE kok_settings SET value=%s WHERE key='last_notified_app_version'", (version,))
        c.execute("INSERT INTO kok_audit(actor,action,detail) VALUES(%s,'release.owner_notice',%s::jsonb)",
                  (owner_id, __import__("json").dumps({"version":version,"recipient":"owner_only"})))
    short_version = version[:8]
    notice = (
        "🔔 <b>نسخه جدید شاه شاهان مستقر شد</b>\n\n"
        "به‌روزرسانی جدید با موفقیت راه‌اندازی شد.\n"
        f"شناسه نسخه: <code>{html.escape(short_version)}</code>\n\n"
        "این پیام فقط برای مدیر اصلی ارسال شده است؛ هیچ پیام خودکاری برای بازیکنان یا کانال‌ها منتشر نشد.\n"
        "اگر لازم بود، متن اطلاعیه بازیکنان را از بخش «اطلاعیه به‌روزرسانی» پنل آماده و جداگانه در کانال عمومی منتشر کنید."
    )
    try:
        bot.send_message(int(owner_id), notice, parse_mode="HTML")
        logging.info("Private deployment notice sent to owner for version %s", version)
    except Exception:
        logging.exception("Could not send private deployment notice to owner %s", owner_id)



def warfare_scheduler_loop(bot, stop_event):
    """Advance march narratives and resolve due battles from PostgreSQL."""
    while not stop_event.is_set():
        try:
            with connect() as conn:
                route_events = process_route_milestones(conn)
                battle_results = process_due(conn)
            for event in route_events:
                publish_international(bot, event["message"])
            for result in battle_results:
                publish_international(bot, "🏁 <b>گزارش نهایی نبرد</b>\\n" + result["message"])
                for telegram_id in (result["attacker_tg"], result["defender_tg"]):
                    try:
                        bot.send_message(telegram_id, result["message"], parse_mode="HTML")
                    except Exception:
                        logging.exception("Could not privately deliver battle result for campaign %s",
                                          result["campaign_id"])
        except Exception:
            logging.exception("Warfare scheduler iteration failed")
        stop_event.wait(30)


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

        warfare_thread = threading.Thread(
            target=warfare_scheduler_loop,
            args=(bot, stop_event),
            daemon=True,
            name="warfare-scheduler",
        )
        warfare_thread.start()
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
