from .db import connect,seed_player,RESOURCES,UNITS,BUILDINGS
from telebot import types
import html

REALMS=["پادشاهی انگلستان","پادشاهی فرانسه","امپراتوری مقدس روم","امپراتوری بیزانس","سلطنت عثمانی","پادشاهی کاستیا","پادشاهی لهستان","شاهنشاهی ایران","سلطنت مصر","پادشاهی مجارستان"]

def register(bot, owner_id):
    def main(chat_id, user_id, message_id=None):
        kb=types.InlineKeyboardMarkup(row_width=2)
        for label,data in [("🏰 قلمرو من","realm"),("📊 خزانه و دارایی","stats"),("🏗 ساخت‌وساز","build"),("⚔️ سپاه","army"),("🤝 دیپلماسی","diplomacy"),("💱 بازار و تجارت","market")]: kb.add(types.InlineKeyboardButton(label,callback_data="g:"+data))
        kb.add(types.InlineKeyboardButton("🔄 تازه‌سازی","home"))
        txt="🏰 <b>فرمانروایی قرون‌وسطایی</b>\nاز اینجا قلمرو خود را اداره کنید."
        if message_id:
            try: bot.edit_message_text(txt,chat_id,message_id,reply_markup=kb,parse_mode="HTML"); return
            except Exception: pass
        bot.send_message(chat_id,txt,reply_markup=kb,parse_mode="HTML")
    @bot.message_handler(commands=["start","menu"])
    def start(m):
        with connect() as c:
            p=c.execute("SELECT id FROM kok_players WHERE telegram_id=%s",(m.from_user.id,)).fetchone()
            if not p:
                kb=types.InlineKeyboardMarkup(row_width=2)
                for i,name in enumerate(REALMS): kb.add(types.InlineKeyboardButton(name,callback_data=f"pick:{i}"))
                bot.send_message(m.chat.id,"برای آغاز فرمانروایی، قلمرو خود را برگزینید:",reply_markup=kb)
                return
        main(m.chat.id,m.from_user.id)
    @bot.message_handler(commands=["admincode"])
    def admin_code(m):
        if m.from_user.id!=owner_id: return
        import secrets,hashlib
        code=f"{secrets.randbelow(1000000):06d}"
        with connect() as c:
            c.execute("INSERT INTO kok_otp(owner_id,code_hash,expires_at,attempts) VALUES(%s,%s,now()+interval '5 minutes',0) ON CONFLICT(owner_id) DO UPDATE SET code_hash=EXCLUDED.code_hash,expires_at=EXCLUDED.expires_at,attempts=0",(owner_id,hashlib.sha256(code.encode()).hexdigest()))
        bot.send_message(owner_id,f"🔐 کد ورود پنل مدیریت: <code>{code}</code>\nاعتبار: ۵ دقیقه",parse_mode="HTML")
    @bot.callback_query_handler(func=lambda q: q.data=="home")
    def home(q): bot.answer_callback_query(q.id); main(q.message.chat.id,q.from_user.id,q.message.message_id)
    @bot.callback_query_handler(func=lambda q: q.data.startswith("pick:"))
    def pick(q):
        idx=int(q.data.split(":")[1]); realm=REALMS[idx]
        with connect() as c:
            p=c.execute("INSERT INTO kok_players(telegram_id,username,display_name,realm) VALUES(%s,%s,%s,%s) ON CONFLICT(telegram_id) DO UPDATE SET last_seen=now() RETURNING id",(q.from_user.id,q.from_user.username,q.from_user.first_name or "فرمانروا",realm)).fetchone()
            seed_player(c,p["id"])
        bot.answer_callback_query(q.id,"قلمرو شما ثبت شد.")
        main(q.message.chat.id,q.from_user.id,q.message.message_id)
    @bot.callback_query_handler(func=lambda q: q.data.startswith("g:"))
    def game(q):
        bot.answer_callback_query(q.id)
        key=q.data[2:]
        with connect() as c:
            p=c.execute("SELECT * FROM kok_players WHERE telegram_id=%s",(q.from_user.id,)).fetchone()
            if not p: main(q.message.chat.id,q.from_user.id); return
            pid=p["id"]
            if key in ("realm","stats"):
                r=c.execute("SELECT key,amount FROM kok_resources WHERE player_id=%s ORDER BY key",(pid,)).fetchall()
                u=c.execute("SELECT key,amount FROM kok_units WHERE player_id=%s ORDER BY key",(pid,)).fetchall()
                txt=f"🏰 <b>{html.escape(p['realm'])}</b>\n👑 {html.escape(p['display_name'])}\n\n💰 منابع:\n"+"\n".join(f"• {x['key']}: {x['amount']:,}" for x in r)+"\n\n⚔️ سپاه:\n"+"\n".join(f"• {x['key']}: {x['amount']:,}" for x in u)
            elif key=="build":
                kb=types.InlineKeyboardMarkup(row_width=2)
                for b in BUILDINGS: kb.add(types.InlineKeyboardButton(b.replace("_"," ").title(),callback_data="up:"+b))
                kb.add(types.InlineKeyboardButton("🔙 بازگشت",callback_data="home"))
                bot.edit_message_text("🏗 <b>کارگاه‌های قلمرو</b>\nبرای ارتقای ساختمان انتخاب کنید:",q.message.chat.id,q.message.message_id,reply_markup=kb,parse_mode="HTML"); return
            elif key=="army": txt="⚔️ <b>سپاه قلمرو</b>\nموجودی نیروها در بخش دارایی نمایش داده می‌شود. آموزش نیرو از اردوگاه‌های مربوط انجام می‌شود."
            elif key=="diplomacy":
                others=c.execute("SELECT id,realm FROM kok_players WHERE id<>%s ORDER BY realm LIMIT 30",(pid,)).fetchall()
                kb=types.InlineKeyboardMarkup(row_width=1)
                for x in others: kb.add(types.InlineKeyboardButton("🤝 "+x["realm"],callback_data=f"ally:{x['id']}"))
                kb.add(types.InlineKeyboardButton("🔙 بازگشت",callback_data="home"))
                bot.edit_message_text("🤝 <b>درخواست پیمان با قلمروها</b>",q.message.chat.id,q.message.message_id,reply_markup=kb,parse_mode="HTML"); return
            elif key=="market":
                offers=c.execute("SELECT o.id,p.realm,o.resource,o.quantity,o.price FROM kok_offers o JOIN kok_players p ON p.id=o.seller_id WHERE o.status='open' ORDER BY o.id DESC LIMIT 20").fetchall()
                txt="💱 <b>بازار آزاد</b>\n"+("\n".join(f"#{x['id']} {x['realm']} — {x['resource']} ×{x['quantity']} — {x['price']}" for x in offers) if offers else "هنوز پیشنهادی ثبت نشده است.")
            else: txt="بخش موردنظر در دسترس نیست."
        kb=types.InlineKeyboardMarkup(); kb.add(types.InlineKeyboardButton("🔙 بازگشت به منوی اصلی",callback_data="home"))
        bot.edit_message_text(txt,q.message.chat.id,q.message.message_id,reply_markup=kb,parse_mode="HTML")
    @bot.callback_query_handler(func=lambda q: q.data.startswith("up:"))
    def upgrade(q):
        name=q.data[3:]
        try:
            with connect() as c:
                p=c.execute("SELECT id FROM kok_players WHERE telegram_id=%s",(q.from_user.id,)).fetchone()
                if not p: raise ValueError("ابتدا قلمرو انتخاب کنید.")
                costs,product,output=BUILDINGS[name]
                for resource,cost in costs.items():
                    row=c.execute("UPDATE kok_resources SET amount=amount-%s WHERE player_id=%s AND key=%s AND amount>=%s RETURNING amount",(cost,p["id"],resource,cost)).fetchone()
                    if not row: raise ValueError("منابع کافی نیست؛ عملیات انجام نشد.")
                lvl=c.execute("INSERT INTO kok_buildings(player_id,key,level) VALUES(%s,%s,1) ON CONFLICT(player_id,key) DO UPDATE SET level=kok_buildings.level+1 RETURNING level",(p["id"],name)).fetchone()["level"]
            bot.answer_callback_query(q.id,f"ارتقا به سطح {lvl} انجام شد.")
            game(q)
        except Exception as e: bot.answer_callback_query(q.id,str(e)[:180],show_alert=True)
    @bot.callback_query_handler(func=lambda q: q.data.startswith("ally:"))
    def ally(q):
        target=int(q.data.split(":")[1])
        with connect() as c:
            p=c.execute("SELECT id FROM kok_players WHERE telegram_id=%s",(q.from_user.id,)).fetchone()
            if not p: bot.answer_callback_query(q.id,"ابتدا قلمرو بسازید.",show_alert=True); return
            c.execute("INSERT INTO kok_relations(from_player,to_player,kind) VALUES(%s,%s,'alliance') ON CONFLICT DO NOTHING",(p["id"],target))
        bot.answer_callback_query(q.id,"درخواست پیمان ارسال شد.")
        kb=types.InlineKeyboardMarkup(); kb.add(types.InlineKeyboardButton("🔙 بازگشت",callback_data="home"))
        bot.edit_message_text("📜 درخواست پیمان ثبت شد و در انتظار پاسخ است.",q.message.chat.id,q.message.message_id,reply_markup=kb)
