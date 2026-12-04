import threading
import telebot
from waitress import serve
from .config import load
from .db import initialize
from .game import register
from .admin import create_app

def main():
    s=load(); initialize()
    bot=telebot.TeleBot(s.token,parse_mode="HTML",threaded=True,num_threads=8)
    register(bot,s.owner_id)
    threading.Thread(target=lambda:bot.infinity_polling(skip_pending=True,timeout=30,long_polling_timeout=25),daemon=True,name="telegram-polling").start()
    serve(create_app(),host="0.0.0.0",port=s.port,threads=8)
if __name__=="__main__": main()
