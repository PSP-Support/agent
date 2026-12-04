from .db import connect,seed_player,RESOURCES,UNITS,BUILDINGS
from telebot import types
import html

REALMS=["پادشاهی انگلستان","پادشاهی فرانسه","امپراتوری مقدس روم","امپراتوری بیزانس","سلطنت عثمانی","پادشاهی کاستیا","پادشاهی لهستان","شاهنشاهی ایران","سلطنت مصر","پادشاهی مجارستان"]

def register(bot, owner_id):
    def main(chat_id, user_id, message_id=None):
        kb=types.InlineKeyboardMarkup(row_width=2)
        for label,data in [("🏰 قلمرو من","realm"),("📊 خزانه و دارایی","stats"),("🏗 ساخت‌وساز","build"),("⚔️ سپاه","army"),("🤝 دیپلماسی","diplomacy"),("💱 بازار و تجارت","market")]: kb.add(types.InlineKeyboardButton(label,callback_data="g:"+data))
        if user_id==owner_id: kb.add(types.InlineKeyboardButton("♛ فرماندهی کل / مدیریت","admin:home"))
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
                if m.from_user.id==owner_id: kb.add(types.InlineKeyboardButton("♛ ورود به فرماندهی کل",callback_data="admin:home"))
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
    def admin_menu(chat_id, message_id=None, page="home"):
        if page=="home":
            kb=types.InlineKeyboardMarkup(row_width=2)
            items=[("📊 داشبورد و آمار","overview"),("👥 مدیریت بازیکنان","players"),("🏰 قلمروها","realms"),("⚔️ نبردها","battles"),("🤝 دیپلماسی","diplomacy"),("💱 بازار و تجارت","market"),("🌍 رویدادهای جهانی","events"),("⚙️ تنظیمات بازی","settings"),("📑 گزارش‌ها","reports"),("🔐 امنیت سامانه","security")]
            for label,key in items: kb.add(types.InlineKeyboardButton(label,callback_data="admin:"+key))
            text="♛ <b>فرماندهی کل پادشاهی‌ها</b>\nپنل اختصاصی مالک بازی"
        else:
            kb=types.InlineKeyboardMarkup(row_width=1)
            back_page = "players" if page.startswith("player:") else "home"
            back=types.InlineKeyboardButton("🔙 بازگشت به مرحله قبل",callback_data="admin:"+back_page)
            with connect() as c:
                if page in ("overview","reports"):
                    s=c.execute("SELECT (SELECT count(*) FROM kok_players) players,(SELECT count(*) FROM kok_offers WHERE status='open') offers,(SELECT count(*) FROM kok_battles) battles,(SELECT count(*) FROM kok_relations WHERE status='pending') diplomacy").fetchone()
                    text=("📊 <b>داشبورد مدیریتی</b>\n" if page=="overview" else "📑 <b>گزارش وضعیت بازی</b>\n")+f"👥 بازیکنان: {s['players']}\n🏪 پیشنهادهای فعال: {s['offers']}\n⚔️ نبردهای ثبت‌شده: {s['battles']}\n🤝 درخواست‌های دیپلماتیک: {s['diplomacy']}"
                elif page in ("players","realms"):
                    rows=c.execute("SELECT telegram_id,username,display_name,realm,created_at FROM kok_players ORDER BY id DESC LIMIT 25").fetchall()
                    text=("👥 <b>آخرین بازیکنان</b>\n" if page=="players" else "🏰 <b>قلمروهای ثبت‌شده</b>\n")
                    text += ("\n".join(f"• {html.escape(str(x['display_name']))} — {html.escape(str(x['realm']))}\n  @{html.escape(str(x['username'] or 'ندارد'))} | ID: <code>{x['telegram_id']}</code>" for x in rows) if rows else "هنوز بازیکنی ثبت نشده است.")
                    if page == "players":
                        for x in rows:
                            kb.add(types.InlineKeyboardButton("👤 " + str(x["display_name"])[:35], callback_data=f"admin:player:{x['telegram_id']}"))
                elif page.startswith("player:"):
                    try: target_id=int(page.split(":",1)[1])
                    except ValueError: target_id=0
                    player=c.execute("SELECT id,telegram_id,username,display_name,realm FROM kok_players WHERE telegram_id=%s",(target_id,)).fetchone()
                    if not player:
                        text="بازیکن موردنظر پیدا نشد."
                    else:
                        resources=c.execute("SELECT key,amount FROM kok_resources WHERE player_id=%s ORDER BY key",(player["id"],)).fetchall()
                        units=c.execute("SELECT key,amount FROM kok_units WHERE player_id=%s ORDER BY key",(player["id"],)).fetchall()
                        text="👤 <b>پرونده بازیکن</b>\n"+f"فرمانروا: {html.escape(player['display_name'])}\nقلمرو: {html.escape(player['realm'])}\nشناسه تلگرام: <code>{player['telegram_id']}</code>\nنام کاربری: @{html.escape(player['username'] or 'ندارد')}\n\n💰 <b>منابع</b>\n"+"\n".join(f"• {html.escape(x['key'])}: {x['amount']:,}" for x in resources)+"\n\n⚔️ <b>نیروها</b>\n"+"\n".join(f"• {html.escape(x['key'])}: {x['amount']:,}" for x in units)
                elif page=="battles":
                    rows=c.execute("SELECT id,attacker,defender,result,created_at FROM kok_battles ORDER BY id DESC LIMIT 20").fetchall()
                    text="⚔️ <b>سوابق نبردها</b>\n"+("\n".join(f"#{x['id']} | مهاجم: {x['attacker']} | مدافع: {x['defender']} | {x['created_at']:%Y-%m-%d}" for x in rows) if rows else "هنوز نبردی ثبت نشده است.")
                elif page=="diplomacy":
                    rows=c.execute("SELECT r.id,a.realm source,b.realm target,r.kind,r.status FROM kok_relations r JOIN kok_players a ON a.id=r.from_player JOIN kok_players b ON b.id=r.to_player ORDER BY r.id DESC LIMIT 20").fetchall()
                    text="🤝 <b>روابط و درخواست‌های دیپلماتیک</b>\n"+("\n".join(f"#{x['id']} {html.escape(x['source'])} ← {html.escape(x['target'])} | {x['kind']} | {x['status']}" for x in rows) if rows else "درخواستی ثبت نشده است.")
                elif page=="market":
                    rows=c.execute("SELECT o.id,p.realm,o.resource,o.quantity,o.price,o.status FROM kok_offers o JOIN kok_players p ON p.id=o.seller_id ORDER BY o.id DESC LIMIT 20").fetchall()
                    text="💱 <b>بازار و تجارت</b>\n"+("\n".join(f"#{x['id']} {html.escape(x['realm'])}: {x['resource']} ×{x['quantity']} | {x['price']} | {x['status']}" for x in rows) if rows else "پیشنهاد تجاری ثبت نشده است.")
                elif page=="settings":
                    rows=c.execute("SELECT key,value FROM kok_settings ORDER BY key LIMIT 50").fetchall()
                    text="⚙️ <b>تنظیمات ذخیره‌شده</b>\n"+("\n".join(f"• <code>{html.escape(x['key'])}</code> = {html.escape(x['value'])}" for x in rows) if rows else "هنوز تنظیم اختصاصی ثبت نشده است.")
                    text+="\n\nبرای تغییر تنظیمات پیشرفته از پنل وب مالک استفاده کنید."
                elif page=="events":
                    rows=c.execute("SELECT key,value FROM kok_settings WHERE key LIKE 'event.%' ORDER BY key LIMIT 20").fetchall()
                    text="🌍 <b>رویدادهای جهانی</b>\n"+("\n".join(f"• {html.escape(x['key'][6:])}: {html.escape(x['value'])}" for x in rows) if rows else "رویداد فعالی ثبت نشده است. رویدادها هنوز از پنل قابل ایجاد نیستند.")
                else:
                    text="🔐 <b>امنیت سامانه</b>\nدسترسی مدیریت فقط برای شناسه مالک تنظیم‌شده در OWNER_TELEGRAM_ID مجاز است.\nورود پنل وب با کد یک‌بارمصرف /admincode انجام می‌شود."
            kb.add(back)
        if message_id:
            try: bot.edit_message_text(text,chat_id,message_id,reply_markup=kb,parse_mode="HTML"); return
            except Exception: pass
        bot.send_message(chat_id,text,reply_markup=kb,parse_mode="HTML")

    @bot.message_handler(commands=["admin"])
    def admin_command(m):
        if m.from_user.id!=owner_id: return
        admin_menu(m.chat.id)

    @bot.callback_query_handler(func=lambda q: q.data.startswith("admin:"))
    def admin_callback(q):
        if q.from_user.id!=owner_id:
            bot.answer_callback_query(q.id,"دسترسی فقط برای مالک بازی مجاز است.",show_alert=True)
            return
        page=q.data.split(":",1)[1]
        allowed={"home","overview","players","realms","battles","diplomacy","market","events","settings","reports","security"}
        valid_player_page = page.startswith("player:") and page.split(":",1)[1].isdigit()
        if page not in allowed and not valid_player_page:
            bot.answer_callback_query(q.id,"بخش نامعتبر است.",show_alert=True)
            return
        bot.answer_callback_query(q.id)
        admin_menu(q.message.chat.id,q.message.message_id,page)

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
