import logging
import threading
import time

import telebot
from waitress import serve

from .config import load
from .db import initialize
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

        # Build the web app before starting the bot worker. A web/configuration
        # startup error must not leave a daemon polling thread running alone.
        app = create_app()

        bot = telebot.TeleBot(
            settings.token,
            parse_mode="HTML",
            threaded=True,
            num_threads=8,
        )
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
