import logging
import io
import os
import time
import threading
from .db import connect,seed_player,RESOURCES,UNITS,BUILDINGS,BUILDING_DAILY_INCOME,resource_label,unit_label,building_label,resource_unit,unit_count_unit,resource_sort_key,resource_importance,unit_sort_key,equipment_sort_key,EQUIPMENT_RECIPES,EQUIPMENT_LABELS,EQUIPMENT_UNITS,EQUIPMENT_EMOJI,EQUIPMENT_CATEGORY_LABELS
from telebot import types
import html
from .backup import create_backup, backup_directory, save_backup
from .public_order import calculate_public_effect

from .realms import REALMS, REALM_BY_ID, CONTINENTS, CONTINENT_BY_ID, regions_for, realms_for, REGION_NAMES, RULER_SUGGESTIONS
from .territories import areas_for, TERRAIN_LABELS
from .warfare import create_campaign, launch_campaign, set_defense, active_campaigns, cancel_campaigns_for_peace

SEARCH_WAITING = set()
_BACKUP_SCHEDULER_STARTED = False
LIST_CONTEXT = {}
MESSAGE_WAITING = {}
TRADE_WAITING = {}

TRADE_GOODS = tuple(key for key in RESOURCES if key not in {"money", "gold_coin"})


def publish_international(bot, message):
    """Publish a public game event to the single configured international channel."""
    try:
        with connect() as conn:
            row = conn.execute("SELECT value FROM kok_settings WHERE key='international_channel_id'").fetchone()
        channel_id = str(row['value']).strip() if row else ''
        if not channel_id:
            logging.warning("International channel is not configured; public event was not delivered")
            return False
        if not channel_id.lstrip('-').isdigit():
            channel_id = '@' + channel_id.strip().lstrip('@')
        bot.send_message(channel_id, message, parse_mode="HTML", disable_web_page_preview=True)
        return True
    except Exception:
        logging.exception("Could not publish game event to the international channel")
        return False


RESOURCE_EMOJIS = {
    "money": "🥈", "gold_coin": "🪙", "gold": "🟡", "raw_iron": "🪨", "iron": "⛓️", "stones": "🪨",
    "wood": "🪵", "food": "🌾", "meat": "🥩", "clothes": "🧵",
    "coal": "⚫", "silver": "⚪", "jewelry": "💎", "tools": "🔨", "fasteners": "🔩", "metal_parts": "⚙️", "copper": "🟠", "salt": "🧂", "gems": "💠", "lead": "⬛", "marble": "🏛️",
}
BUILDING_EMOJIS = {
    "stone_factory":"🪨", "wood_factory":"🪵", "iron_factory":"🔥", "iron_mine":"⛏️",
    "gold_mine":"🪙", "coal_mine":"⚫", "farm":"🌾", "animal_farm":"🐄",
    "clothes_factory":"🧵", "bank":"🏦", "blacksmith":"🔨",
    "goldsmith":"💎", "silversmith":"🥈",
}
UNIT_EMOJIS = {
    "swordsmen": "⚔️", "gunmen": "🔫", "cavalry_swordsmen": "🐎",
    "cavalry_gunmen": "🏇", "special_guard": "🛡️", "medium_cannons": "💣",
    "large_cannons": "💥", "small_ships": "⛵", "medium_ships": "🚢",
    "large_ships": "⛴️", "caravans": "🐪",
}

def resource_line(item):
    key = item["key"]
    emoji = RESOURCE_EMOJIS.get(key, "📦")
    return f"• {emoji} <b>{html.escape(resource_label(key))}</b> — <b>{item['amount']:,}</b> <i>{html.escape(resource_unit(key))} · اهمیت {resource_importance(key)}٪</i>"

def unit_line(item):
    key = item["key"]
    emoji = UNIT_EMOJIS.get(key, "⚔️")
    return f"• {emoji} <b>{html.escape(unit_label(key))}</b> — <b>{item['amount']:,}</b> <i>{html.escape(unit_count_unit(key))}</i>"



def country_status_text(conn, player):
    """Render the player's country dossier from live game tables and implemented rules."""
    resources = conn.execute("SELECT key,amount FROM kok_resources WHERE player_id=%s ORDER BY key", (player["id"],)).fetchall()
    stock = {row["key"]: int(row["amount"]) for row in resources}
    buildings = conn.execute("SELECT key,level FROM kok_buildings WHERE player_id=%s AND level>0 ORDER BY key", (player["id"],)).fetchall()
    units = conn.execute("SELECT key,amount FROM kok_units WHERE player_id=%s AND amount>0 ORDER BY key", (player["id"],)).fetchall()
    equipment = conn.execute("SELECT key,amount FROM kok_equipment WHERE player_id=%s AND amount>0 ORDER BY key", (player["id"],)).fetchall()
    daily_industry = sum(int(BUILDING_DAILY_INCOME.get(row["key"], 0)) * int(row["level"]) for row in buildings)
    tax_preview = calculate_public_effect(int(player["population"]), int(player["public_morale"]), stock, 0)
    daily_tax = int(tax_preview["tax_income"]) * 4
    daily_total = daily_industry + daily_tax
    cash, gold_coins, raw_gold = stock.get("money", 0), stock.get("gold_coin", 0), stock.get("gold", 0)
    lines = [
        "<b>🌐 شناسنامه و وضعیت جامع کشور</b>",
        f"🏳️ <b>کشور:</b> {html.escape(player['realm'])}",
        f"👑 <b>فرمانروا:</b> {html.escape(player['display_name'])}",
        f"🏛 <b>رضایت عمومی:</b> {int(player['public_morale'])}٪",
        f"👥 <b>جمعیت:</b> {int(player['population']):,} نفر",
        "",
        "<b>💰 اقتصاد و خزانه ملی</b>",
        f"• 🏦 <b>موجودی خزانه:</b> {cash:,} سکه نقره",
        f"• 🏭 <b>درآمد ساختمان‌ها و صنایع:</b> +{daily_industry:,} سکه نقره/روز",
        f"• 💰 <b>درآمد مالیاتی برآوردی:</b> +{daily_tax:,} سکه نقره/روز",
        f"• 🟢 <b>درآمد کل روزانه:</b> +{daily_total:,} سکه نقره/روز",
        f"  ↳ واریز هر ۶ ساعت: +{daily_total // 4:,} سکه نقره",
        f"• 🪙 <b>موجودی سکه طلا:</b> {gold_coins:,} عدد",
        f"• 🟡 <b>ذخیره طلای خام:</b> {raw_gold:,} گرم",
        "",
        "<b>🌾 منابع، ذخایر و مواد راهبردی</b>",
    ]
    non_currency = [row for row in resources if row["key"] not in {"money", "gold_coin"} and int(row["amount"]) > 0]
    if non_currency:
        for row in sorted(non_currency, key=lambda item: resource_sort_key(item["key"])):
            key = row["key"]
            lines.append(f"• {RESOURCE_EMOJIS.get(key, '📦')} <b>{html.escape(resource_label(key))}:</b> {int(row['amount']):,} {html.escape(resource_unit(key))}")
    else:
        lines.append("• هنوز ذخیره‌ای از منابع ثبت نشده است.")
    lines.extend(["", "<b>🏭 صنایع و ساختمان‌های فعال</b>"])
    if buildings:
        for row in buildings:
            key, level = row["key"], int(row["level"])
            daily = int(BUILDING_DAILY_INCOME.get(key, 0)) * level
            lines.append(f"• {BUILDING_EMOJIS.get(key, '🏗️')} <b>{html.escape(building_label(key))}</b> — سطح {level} | درآمد {daily:,} سکه نقره/روز")
    else:
        lines.append("• هنوز ساختمان فعالی ساخته نشده است.")
    lines.extend(["", "<b>⚔️ نیروی انسانی و توان نظامی</b>"])
    if units:
        lines.append(f"• 🪖 <b>مجموع نیروهای نظامی و پشتیبانی:</b> {sum(int(row['amount']) for row in units):,} واحد")
        for row in units:
            lines.append(f"  ↳ {unit_line(row)}")
    else:
        lines.append("• نیروی نظامی ثبت‌شده‌ای وجود ندارد.")
    if equipment:
        lines.append("• 🛡️ <b>تجهیزات و تسلیحات انبار:</b>")
        for row in equipment:
            key = row["key"]
            lines.append(f"  ↳ {EQUIPMENT_EMOJI.get(key, '📦')} <b>{html.escape(EQUIPMENT_LABELS.get(key, key))}:</b> {int(row['amount']):,} {html.escape(EQUIPMENT_UNITS.get(key, 'عدد'))}")
    else:
        lines.append("• تجهیزات ذخیره‌شده‌ای ثبت نشده است.")
    lines.extend([
        "",
        "ℹ️ درآمد مالیاتی بر اساس جمعیت و رضایت فعلی برآورد شده است.",
        "ℹ️ هزینه نگهداری ارتش، آمادگی رزمی، نشان‌ها و مأموریت‌ها در محاسبات فعلی بازی ثبت نمی‌شوند و برای جلوگیری از نمایش آمار ساختگی درج نشده‌اند.",
    ])
    return "\n".join(lines)

def styled_button(*args, **kwargs):
    """Apply Telegram's official inline-button palette by action semantics."""
    label = str(args[0] if args else kwargs.get("text", ""))
    callback = str(kwargs.get("callback_data") or "")
    action = (callback + " " + label).lower()
    danger_terms = ("reject", "decline", "delete", "remove", "cancel", "sanction", "disband", "ban", "رد", "حذف", "لغو", "اخراج", "تحریم", "انحلال")
    success_terms = ("approve", "accept", "confirm", "purchase", "buy", "build", "upgrade", "grant", "ally", "apply", "تأیید", "تایید", "پذیرش", "خرید", "ساخت", "ارتقا", "اعطا", "پیمان", "ثبت درخواست")
    if "style" not in kwargs:
        if any(term in action for term in danger_terms):
            kwargs["style"] = "danger"
        elif any(term in action for term in success_terms):
            kwargs["style"] = "success"
        elif callback.startswith(("g:economy", "g:market", "economy:", "build:view:")):
            kwargs["style"] = "success"
        elif callback.startswith(("g:army", "battle:", "war:")):
            kwargs["style"] = "danger"
        else:
            kwargs["style"] = "primary"
    return types.InlineKeyboardButton(*args, **kwargs)

def register(bot, owner_id):
    def membership_gate(chat_id, user_id):
        if user_id == owner_id:
            return False
        with connect() as c:
            required = c.execute("SELECT channel_id,title,invite_url FROM kok_channels WHERE enabled=TRUE AND force_join=TRUE ORDER BY id").fetchall()
        missing = []
        unverifiable = []
        for channel in required:
            # Repair common username typos in existing database rows:
            # "channel@" and "channel" both become "@channel".
            raw_channel_id = str(channel["channel_id"] or "").strip()
            if raw_channel_id.lstrip("-").isdigit():
                channel_id = int(raw_channel_id)
            else:
                username = raw_channel_id.strip().strip("@").strip()
                channel_id = "@" + username if username else raw_channel_id
            channel = dict(channel)
            channel["channel_id"] = str(channel_id)
            try:
                member = bot.get_chat_member(channel_id, user_id)
                status = str(getattr(member, "status", "")).lower()
                is_member = status in {"member", "administrator", "creator"} or (
                    status == "restricted" and bool(getattr(member, "is_member", False))
                )
                if not is_member:
                    missing.append(channel)
                    logging.warning(
                        "User %s is not a member of required channel %r (Telegram status=%s)",
                        user_id, channel["channel_id"], status or "unknown"
                    )
                    if owner_id:
                        try:
                            bot.send_message(
                                owner_id,
                                "ℹ️ نتیجه بررسی عضویت کانال\n"
                                f"شناسه کانال: {channel['channel_id']}\n"
                                f"کاربر: {user_id}\n"
                                f"وضعیت برگشتی تلگرام: {status or 'نامشخص'}"
                            )
                        except Exception:
                            logging.exception("Could not send non-member diagnostic to owner")
            except Exception as exc:
                # Expose Telegram API failures to the owner instead of hiding them.
                logging.exception("Membership check failed for channel %r and user %s",
                                  channel["channel_id"], user_id)
                unverifiable.append(channel)
                if owner_id:
                    try:
                        bot.send_message(owner_id,
                            "⚠️ خطای بررسی عضویت کانال\n"
                            f"شناسه کانال: {channel['channel_id']}\n"
                            f"کاربر: {user_id}\n"
                            f"خطای تلگرام: {type(exc).__name__}: {exc}")
                    except Exception:
                        logging.exception("Could not send membership diagnostic to owner")
        if not missing and not unverifiable:
            return False
        kb = types.InlineKeyboardMarkup(row_width=1)
        for channel in missing + unverifiable:
            raw_id = str(channel["channel_id"]).strip()
            url = channel["invite_url"] or ("https://t.me/" + raw_id.lstrip("@") if raw_id.startswith("@") else "")
            if url:
                kb.add(types.InlineKeyboardButton("📢 عضویت در " + (channel["title"] or "کانال"), url=url))
        kb.add(styled_button("🔄 بررسی عضویت", callback_data="membership:check"))
        message = "🔒 <b>برای ورود به بازی، ابتدا در کانال‌های زیر عضو شوید.</b>\nپس از عضویت، دکمه بررسی عضویت را بزنید."
        if unverifiable:
            message += "\n\n⚠️ <b>بررسی عضویت در یکی از کانال‌ها ممکن نیست.</b> مدیر بودن ربات در کانال و درست بودن شناسه کانال را بررسی کنید؛ سپس دوباره تلاش کنید."
        bot.send_message(chat_id, message, reply_markup=kb, parse_mode="HTML")
        return True

    def main(chat_id, user_id, message_id=None):
        if membership_gate(chat_id, user_id):
            return
        # Never expose the realm-management menu before an application is approved.
        with connect() as c:
            player=c.execute("SELECT id,realm,display_name FROM kok_players WHERE telegram_id=%s",(user_id,)).fetchone()
            pending=c.execute("SELECT id FROM kok_applications WHERE telegram_id=%s AND status='pending' ORDER BY id DESC LIMIT 1",(user_id,)).fetchone() if not player else None
        if not player:
            if pending:
                text="📜 <b>درخواست فرمانروایی شما در انتظار بررسی مالک است.</b>\nپس از تأیید، دسترسی به منوهای بازی فعال می‌شود."
                if message_id:
                    try:
                        bot.edit_message_text(text,chat_id,message_id,parse_mode="HTML")
                        return
                    except Exception:
                        pass
                bot.send_message(chat_id,text,parse_mode="HTML")
            else:
                realm_menu(chat_id,user_id,message_id)
            return
        kb=types.InlineKeyboardMarkup(row_width=2)
        main_items = [
            ("🏰 قلمرو من","realm"),("📊 خزانه و دارایی","stats"),
            ("🏭 توسعه اقتصادی","economy"),("⚔️ سپاه","army"),
            ("🕊️ دیپلماسی","diplomacy"),
            ("💱 بازار و تجارت","market")
        ]
        for i in range(0, len(main_items), 2):
            pair = main_items[i:i+2]
            kb.row(*[
                styled_button(label,callback_data="g:"+data)
                for label,data in pair
            ])
        if user_id==owner_id:
            kb.row(
                styled_button("♛ فرماندهی کل / مدیریت",callback_data="admin:home"),
                styled_button("🔄 تازه‌سازی منو",callback_data="home")
            )
        else:
            kb.add(styled_button("🔄 تازه‌سازی منو",callback_data="home"))
        txt=f"🏰 <b>فرمانروایی قرون‌وسطایی</b>\n👑 {html.escape(player['display_name'])} — {html.escape(player['realm'])}\nاز اینجا قلمرو خود را اداره کنید."
        if message_id:
            try: bot.edit_message_text(txt,chat_id,message_id,reply_markup=kb,parse_mode="HTML"); return
            except Exception: pass
        bot.send_message(chat_id,txt,reply_markup=kb,parse_mode="HTML")
    def bottom_keyboard(user_id):
        keyboard = types.ReplyKeyboardMarkup(
            row_width=2,
            resize_keyboard=True,
            is_persistent=True,
            input_field_placeholder="انتخاب بخش موردنظر…",
        )
        keyboard.row(
            types.KeyboardButton("🏰 شروع بازی"),
            types.KeyboardButton("📊 وضعیت قلمرو"),
        )
        if user_id == owner_id:
            keyboard.row(types.KeyboardButton("♛ فرماندهی کل"))
        return keyboard

    @bot.message_handler(commands=["start","menu"])
    def start(m):
        try:
            # Keep membership checks inside this handler's error boundary.
            if membership_gate(m.chat.id, m.from_user.id):
                return
            with connect() as c:
                p=c.execute("SELECT id FROM kok_players WHERE telegram_id=%s",(m.from_user.id,)).fetchone()
                if not p:
                    pending=c.execute("SELECT id,status FROM kok_applications WHERE telegram_id=%s AND status='pending' ORDER BY id DESC LIMIT 1",(m.from_user.id,)).fetchone()
                    if pending:
                        bot.send_message(m.chat.id,"📜 درخواست فرمانروایی شما در انتظار بررسی مالک است. پس از بررسی، نتیجه برایتان ارسال می‌شود.")
                        return
                    realm_menu(m.chat.id,m.from_user.id)
                    return
            bot.send_message(
                m.chat.id,
                "منوی سریع بازی فعال شد؛ برای ورود به بخش‌ها از دکمه‌های پایین استفاده کنید.",
                reply_markup=bottom_keyboard(m.from_user.id),
            )
            main(m.chat.id,m.from_user.id)
        except Exception:
            import logging, traceback
            error_text=traceback.format_exc()
            logging.exception("Telegram /start handler failed for user_id=%s",m.from_user.id)
            # Send diagnostic details only to the configured owner, never to ordinary players.
            try:
                if owner_id:
                    bot.send_message(owner_id,"🛠 خطای اجرای /start\nکاربر: "+str(m.from_user.id)+"\n\n"+error_text[-3000:])
            except Exception:
                logging.exception("Could not deliver /start diagnostic to owner")
            try:
                bot.send_message(m.chat.id,"⚠️ هنگام باز کردن بازی مشکلی پیش آمد. گزارش خطا برای مالک بازی ارسال شد.")
            except Exception:
                logging.exception("Could not send /start error message")

    @bot.message_handler(commands=["status"])
    def player_status(m):
        if membership_gate(m.chat.id,m.from_user.id):
            return
        try:
            with connect() as c:
                p=c.execute("SELECT id,realm,display_name,population,public_morale FROM kok_players WHERE telegram_id=%s",(m.from_user.id,)).fetchone()
                if not p:
                    pending=c.execute("SELECT id FROM kok_applications WHERE telegram_id=%s AND status='pending' ORDER BY id DESC LIMIT 1",(m.from_user.id,)).fetchone()
                    if pending:
                        bot.send_message(m.chat.id,"📜 درخواست فرمانروایی شما هنوز در انتظار تأیید مالک است.")
                    else:
                        bot.send_message(m.chat.id,"🏰 هنوز قلمرویی برای شما ثبت نشده است. برای آغاز بازی /start را بفرستید.")
                    return
                status_text=country_status_text(c,p)
            bot.send_message(m.chat.id,status_text,parse_mode="HTML",disable_web_page_preview=True)
        except Exception:
            import logging
            logging.exception("Telegram /status handler failed for user_id=%s",m.from_user.id)
            bot.send_message(m.chat.id,"⚠️ دریافت وضعیت ممکن نشد. لطفاً کمی بعد دوباره تلاش کنید.")
    def admin_menu(chat_id, message_id=None, page="home"):
        if page=="home":
            kb=types.InlineKeyboardMarkup(row_width=2)
            items=[("📊 داشبورد و آمار","overview"),("📨 درخواست‌های فرمانروایی","applications"),("👥 مدیریت بازیکنان","players"),("🏰 قلمروها","realms"),("⚔️ نبردها","battles"),("🤝 دیپلماسی","diplomacy"),("💱 بازار و تجارت","market"),("🌍 رویدادهای جهانی","events"),("💾 پشتیبان‌گیری و بازیابی","backup"),("⚙️ تنظیمات بازی","settings"),("📑 گزارش‌ها","reports"),("🔐 امنیت سامانه","security")]
            for label,key in items: kb.add(styled_button(label,callback_data="admin:"+key))
            text="♛ <b>فرماندهی کل پادشاهی‌ها</b>\nپنل اختصاصی مالک بازی"
        else:
            kb=types.InlineKeyboardMarkup(row_width=1)
            back_page = "players" if page.startswith("player:") else "home"
            back=styled_button("🔙 بازگشت به مرحله قبل",callback_data="admin:"+back_page)
            with connect() as c:
                if page in ("overview","reports"):
                    s=c.execute("SELECT (SELECT count(*) FROM kok_players) players,(SELECT count(*) FROM kok_offers WHERE status='open') offers,(SELECT count(*) FROM kok_battles) battles,(SELECT count(*) FROM kok_relations WHERE status='pending') diplomacy").fetchone()
                    text=("📊 <b>داشبورد مدیریتی</b>\n" if page=="overview" else "📑 <b>گزارش وضعیت بازی</b>\n")+f"👥 بازیکنان: {s['players']}\n🏪 پیشنهادهای فعال: {s['offers']}\n⚔️ نبردهای ثبت‌شده: {s['battles']}\n🤝 درخواست‌های دیپلماتیک: {s['diplomacy']}"
                elif page=="applications":
                    rows=c.execute("SELECT id,telegram_id,display_name,realm_name,created_at FROM kok_applications WHERE status='pending' ORDER BY created_at LIMIT 30").fetchall()
                    text="📨 <b>درخواست‌های در انتظار بررسی</b>\n"+("\n".join("#"+str(x["id"])+" | "+html.escape(x["realm_name"])+" | "+html.escape(x["display_name"])+" | <code>"+str(x["telegram_id"])+"</code>" for x in rows) if rows else "درخواست بازی جدیدی وجود ندارد.")
                    for x in rows:
                        kb.add(styled_button("بررسی درخواست #"+str(x["id"]),callback_data="admin:application:view:"+str(x["id"])))
                elif page in ("players","realms"):
                    rows=c.execute("SELECT telegram_id,username,display_name,realm,created_at FROM kok_players ORDER BY id DESC LIMIT 25").fetchall()
                    text=("👥 <b>آخرین بازیکنان</b>\n" if page=="players" else "🏰 <b>قلمروهای ثبت‌شده</b>\n")
                    text += ("\n".join(f"• {html.escape(str(x['display_name']))} — {html.escape(str(x['realm']))}\n  @{html.escape(str(x['username'] or 'ندارد'))} | ID: <code>{x['telegram_id']}</code>" for x in rows) if rows else "هنوز بازیکنی ثبت نشده است.")
                    if page == "players":
                        for x in rows:
                            kb.add(styled_button("👤 " + str(x["display_name"])[:35], callback_data=f"admin:player:{x['telegram_id']}"))
                elif page.startswith("player:"):
                    try: target_id=int(page.split(":",1)[1])
                    except ValueError: target_id=0
                    player=c.execute("SELECT id,telegram_id,username,display_name,realm FROM kok_players WHERE telegram_id=%s",(target_id,)).fetchone()
                    if not player:
                        text="بازیکن موردنظر پیدا نشد."
                    else:
                        resources=c.execute("SELECT key,amount FROM kok_resources WHERE player_id=%s ORDER BY key",(player["id"],)).fetchall()
                        units=c.execute("SELECT key,amount FROM kok_units WHERE player_id=%s ORDER BY key",(player["id"],)).fetchall()
                        text="👤 <b>پرونده بازیکن</b>\n"+f"فرمانروا: {html.escape(player['display_name'])}\nقلمرو: {html.escape(player['realm'])}\nشناسه تلگرام: <code>{player['telegram_id']}</code>\nنام کاربری: @{html.escape(player['username'] or 'ندارد')}\n\n💰 <b>منابع</b>\n"+"\n".join(resource_line(x) for x in resources)+"\n\n⚔️ <b>نیروها</b>\n"+"\n".join(unit_line(x) for x in units)
                elif page=="battles":
                    rows=c.execute("SELECT id,attacker,defender,result,created_at FROM kok_battles ORDER BY id DESC LIMIT 20").fetchall()
                    text="⚔️ <b>سوابق نبردها</b>\n"+("\n".join(f"#{x['id']} | مهاجم: {x['attacker']} | مدافع: {x['defender']} | {x['created_at']:%Y-%m-%d}" for x in rows) if rows else "هنوز نبردی ثبت نشده است.")
                elif page=="diplomacy":
                    rows=c.execute("SELECT r.id,a.realm source,b.realm target,r.kind,r.status FROM kok_relations r JOIN kok_players a ON a.id=r.from_player JOIN kok_players b ON b.id=r.to_player ORDER BY r.id DESC LIMIT 20").fetchall()
                    text="🤝 <b>روابط و درخواست‌های دیپلماتیک</b>\n"+("\n".join(f"#{x['id']} {html.escape(x['source'])} ← {html.escape(x['target'])} | {x['kind']} | {x['status']}" for x in rows) if rows else "درخواستی ثبت نشده است.")
                elif page=="market":
                    rows=c.execute("SELECT o.id,p.realm,o.resource,o.quantity,o.price,o.status FROM kok_offers o JOIN kok_players p ON p.id=o.seller_id ORDER BY o.id DESC LIMIT 20").fetchall()
                    text="💱 <b>بازار و تجارت</b>\n"+("\n".join(f"#{x['id']} {html.escape(x['realm'])}: {resource_label(x['resource'])} ×{x['quantity']} {resource_unit(x['resource'])} | {x['price']} سکه نقره | {x['status']}" for x in rows) if rows else "پیشنهاد تجاری ثبت نشده است.")
                elif page=="backup":
                    text="💾 <b>پشتیبان‌گیری شاه شاهان</b>\nاز اطلاعات بازی و پنل، نسخه کامل و فشرده تهیه می‌شود.\n\nبکاپ شامل تمام جدول‌های کاربری دیتابیس است: اطلاعات بازی، قلمروها، منابع، نیروها، دیپلماسی، بازار، تنظیمات، کانال‌ها و گزارش‌های مدیریتی.\nرمزگذاری: "+("فعال 🔐" if os.getenv("BACKUP_PASSPHRASE") else "غیرفعال ⚠️")
                    kb.add(styled_button("📄 JSON استاندارد",callback_data="admin:backup:format:json"))
                    kb.add(styled_button("📦 JSON فشرده",callback_data="admin:backup:format:json.gz"))
                    kb.add(styled_button("🧾 SQL استاندارد",callback_data="admin:backup:format:sql"))
                    kb.add(styled_button("🗜️ SQL فشرده",callback_data="admin:backup:format:sql.gz"))
                elif page=="settings":
                    rows=c.execute("SELECT key,value FROM kok_settings ORDER BY key LIMIT 50").fetchall()
                    text="⚙️ <b>تنظیمات ذخیره‌شده</b>\n"+("\n".join(f"• <code>{html.escape(x['key'])}</code> = {html.escape(x['value'])}" for x in rows) if rows else "هنوز تنظیم اختصاصی ثبت نشده است.")
                    text+="\n\nبرای تغییر تنظیمات پیشرفته از پنل وب مالک استفاده کنید."
                elif page=="events":
                    rows=c.execute("SELECT key,value FROM kok_settings WHERE key LIKE 'event.%' ORDER BY key LIMIT 20").fetchall()
                    text="🌍 <b>رویدادهای جهانی</b>\n"+("\n".join(f"• {html.escape(x['key'][6:])}: {html.escape(x['value'])}" for x in rows) if rows else "رویداد فعالی ثبت نشده است. رویدادها هنوز از پنل قابل ایجاد نیستند.")
                else:
                    text="🔐 <b>امنیت سامانه</b>\nدسترسی مدیریت فقط برای شناسه مالک تنظیم‌شده در OWNER_TELEGRAM_ID مجاز است.\nورود پنل وب با کد رسمی Telegram Gateway انجام می‌شود."
            kb.add(back)
        if message_id:
            try: bot.edit_message_text(text,chat_id,message_id,reply_markup=kb,parse_mode="HTML"); return
            except Exception: pass
        bot.send_message(chat_id,text,reply_markup=kb,parse_mode="HTML")

    @bot.message_handler(commands=["backup"])
    def backup_command(m):
        if m.from_user.id!=owner_id:
            return
        try:
            bot.reply_to(m,"⏳ در حال تهیه بکاپ کامل بازی…")
            passphrase=os.getenv("BACKUP_PASSPHRASE") or None
            with connect() as c:
                payload,meta=create_backup(c,passphrase=passphrase,compress=True)
            keep=max(1,int(os.getenv("BACKUP_KEEP","8") or 8))
            try:
                save_backup(backup_directory(),meta["filename"],payload,keep)
                local_status="ذخیره محلی: موفق"
            except OSError:
                logging.exception("Could not save manual Telegram backup locally")
                local_status="ذخیره محلی: ناموفق؛ فایل تلگرام ارسال می‌شود"
            document=io.BytesIO(payload); document.name=meta["filename"]
            bot.send_document(m.chat.id,document,caption=f"💾 بکاپ کامل شاه شاهان\nبازیکنان: {meta['players']} · جدول‌ها: {meta['tableCount']} · ردیف‌ها: {meta['totalRows']}\nرمزگذاری: {'فعال' if meta['encrypted'] else 'غیرفعال'}\n{local_status}")
        except Exception as exc:
            logging.exception("Manual /backup command failed")
            bot.reply_to(m,"❌ تهیه بکاپ ناموفق بود: "+str(exc)[:250])

    @bot.message_handler(commands=["admin"])
    def admin_command(m):
        if m.from_user.id!=owner_id: return
        admin_menu(m.chat.id)

    @bot.callback_query_handler(func=lambda q: q.data.startswith("admin:") and not q.data.startswith("admin:application:"))
    def admin_callback(q):
        if q.from_user.id!=owner_id:
            bot.answer_callback_query(q.id,"دسترسی فقط برای مالک بازی مجاز است.",show_alert=True)
            return
        page=q.data.split(":",1)[1]
        if page.startswith("backup:format:"):
            selected=page.split(":",2)[2]
            if selected not in {"json","json.gz","sql","sql.gz"}:
                bot.answer_callback_query(q.id,"قالب نامعتبر است.",show_alert=True)
                return
            fmt="sql" if selected.startswith("sql") else "json"
            compressed=selected.endswith(".gz")
            bot.answer_callback_query(q.id,"در حال تهیه نسخه پشتیبان…")
            try:
                passphrase=os.getenv("BACKUP_PASSPHRASE") or None
                with connect() as c:
                    payload,meta=create_backup(c,passphrase=passphrase,compress=compressed,format=fmt)
                keep=max(1,int(os.getenv("BACKUP_KEEP","8") or 8))
                try:
                    save_backup(backup_directory(),meta["filename"],payload,keep)
                    local_status="موفق"
                except OSError:
                    logging.exception("Could not save manual Telegram backup locally")
                    local_status="ناموفق"
                document=io.BytesIO(payload); document.name=meta["filename"]
                caption="💾 <b>بکاپ کامل شاه شاهان</b>\n📂 قالب: "+selected+"\n👥 بازیکنان: "+str(meta["players"])+"\n📚 جدول‌ها: "+str(meta["tableCount"])+"\n🧾 ردیف‌ها: "+str(meta["totalRows"])+"\n📦 حجم: "+format(meta["size"],",")+" بایت\n🔐 رمزگذاری: "+("فعال" if meta["encrypted"] else "غیرفعال")+"\n💽 ذخیره محلی: "+local_status
                bot.send_document(owner_id,document,caption=caption,parse_mode="HTML")
                admin_menu(q.message.chat.id,q.message.message_id,"backup")
            except Exception as exc:
                logging.exception("Manual Telegram backup failed")
                bot.send_message(owner_id,"❌ تهیه بکاپ ناموفق بود: "+html.escape(str(exc)[:250]),parse_mode="HTML")
            return
        allowed={"home","overview","applications","players","realms","battles","diplomacy","market","events","backup","settings","reports","security"}
        valid_player_page = page.startswith("player:") and page.split(":",1)[1].isdigit()
        if page not in allowed and not valid_player_page:
            bot.answer_callback_query(q.id,"بخش نامعتبر است.",show_alert=True)
            return
        bot.answer_callback_query(q.id)
        admin_menu(q.message.chat.id,q.message.message_id,page)

    @bot.callback_query_handler(func=lambda q: q.data=="home")
    def home(q): bot.answer_callback_query(q.id); main(q.message.chat.id,q.from_user.id,q.message.message_id)

    @bot.callback_query_handler(func=lambda q: q.data=="membership:check")
    def membership_check(q):
        bot.answer_callback_query(q.id)
        if not membership_gate(q.message.chat.id,q.from_user.id):
            main(q.message.chat.id,q.from_user.id,q.message.message_id)
    def realm_menu(chat_id,user_id,message_id=None,continent=None,region=None,page=0):
        kb=types.InlineKeyboardMarkup(row_width=2)
        if continent is None:
            text="🌍 <b>انتخاب قاره</b>\nقلمروهای جهان در سال ۱۴۰۰ میلادی"
            for key,label in CONTINENTS:
                kb.add(styled_button(label,callback_data="sel:c:"+key))
            if user_id==owner_id:
                kb.add(styled_button("♛ فرماندهی کل / مدیریت",callback_data="admin:home"))
        elif region is None:
            text="🗺 <b>انتخاب منطقه</b>"
            for key,label in regions_for(continent):
                kb.add(styled_button(label,callback_data=f"sel:r:{continent}:{key}"))
            kb.add(styled_button("🔙 بازگشت به قاره‌ها",callback_data="sel:back"))
        else:
            rows=realms_for(continent,region); pages=max(1,(len(rows)+7)//8); page=max(0,min(page,pages-1));
            LIST_CONTEXT[user_id]=(continent,region,page)
            text=f"🏰 <b>{REGION_NAMES[continent][region]}</b>\nصفحه {page+1} از {pages}\nبرای مشاهده مشخصات انتخاب کنید:"
            for realm in rows[page*8:(page+1)*8]:
                kb.add(styled_button(realm["name"],callback_data="sel:d:"+realm["id"]))
            nav=[]
            if page>0: nav.append(styled_button("◀️ قبلی",callback_data=f"sel:p:{continent}:{region}:{page-1}"))
            if page<pages-1: nav.append(styled_button("بعدی ▶️",callback_data=f"sel:p:{continent}:{region}:{page+1}"))
            if nav: kb.row(*nav)
            kb.add(styled_button("🔎 جستجوی قلمرو",callback_data="sel:search"))
            kb.add(styled_button("🔙 بازگشت به مناطق",callback_data=f"sel:c:{continent}"))
        if message_id:
            try: bot.edit_message_text(text,chat_id,message_id,reply_markup=kb,parse_mode="HTML"); return
            except Exception: pass
        bot.send_message(chat_id,text,reply_markup=kb,parse_mode="HTML")

    @bot.callback_query_handler(func=lambda q: q.data.startswith("sel:"))
    def realm_select(q):
        if membership_gate(q.message.chat.id,q.from_user.id):
            bot.answer_callback_query(q.id)
            return
        parts=q.data.split(":")
        if parts[1]=="prev":
            SEARCH_WAITING.discard(q.from_user.id)
            RULER_WAITING.pop(q.from_user.id,None)
            context=LIST_CONTEXT.get(q.from_user.id)
            bot.answer_callback_query(q.id)
            if context: realm_menu(q.message.chat.id,q.from_user.id,q.message.message_id,continent=context[0],region=context[1],page=context[2])
            else: realm_menu(q.message.chat.id,q.from_user.id,q.message.message_id)
            return
        if parts[1]=="back": realm_menu(q.message.chat.id,q.from_user.id,q.message.message_id); bot.answer_callback_query(q.id); return
        if parts[1]=="c": realm_menu(q.message.chat.id,q.from_user.id,q.message.message_id,continent=parts[2]); bot.answer_callback_query(q.id); return
        if parts[1]=="r": realm_menu(q.message.chat.id,q.from_user.id,q.message.message_id,continent=parts[2],region=parts[3]); bot.answer_callback_query(q.id); return
        if parts[1]=="p": realm_menu(q.message.chat.id,q.from_user.id,q.message.message_id,continent=parts[2],region=parts[3],page=int(parts[4])); bot.answer_callback_query(q.id); return
        if parts[1]=="search":
            SEARCH_WAITING.add(q.from_user.id)
            bot.answer_callback_query(q.id)
            kb=types.InlineKeyboardMarkup()
            kb.add(styled_button("🔙 بازگشت به فهرست",callback_data="sel:prev"))
            bot.send_message(q.message.chat.id,"نام قلمرو را برای جستجو بفرستید:",reply_markup=kb)
            return
        if parts[1]=="d":
            realm=REALM_BY_ID.get(parts[2])
            if not realm: bot.answer_callback_query(q.id,"قلمرو نامعتبر است.",show_alert=True); return
            kb=types.InlineKeyboardMarkup(row_width=1)
            kb.add(styled_button("👑 انتخاب نام پیشنهادی",callback_data="ruler:suggest:"+realm["id"]))
            kb.add(styled_button("✍️ وارد کردن نام دلخواه",callback_data="ruler:custom:"+realm["id"]))
            kb.add(styled_button("🔙 بازگشت به فهرست",callback_data="sel:prev"))
            bot.answer_callback_query(q.id)
            bot.edit_message_text(f"🏰 <b>{realm['name']}</b>\nنوع حکومت: {realm['type']}\nپایتخت: {realm['capital']}\n\nوضعیت سیاسی در ۱۴۰۰: {realm['historical_status']}\n\nنام فرمانروای خود را انتخاب کنید:",q.message.chat.id,q.message.message_id,reply_markup=kb,parse_mode="HTML")

    @bot.callback_query_handler(func=lambda q: q.data.startswith("ruler:"))
    def ruler_select(q):
        if membership_gate(q.message.chat.id,q.from_user.id):
            bot.answer_callback_query(q.id)
            return
        _,mode,rid=q.data.split(":",2); realm=REALM_BY_ID.get(rid)
        if not realm: bot.answer_callback_query(q.id,"قلمرو نامعتبر است.",show_alert=True); return
        if mode=="custom":
            SEARCH_WAITING.discard(q.from_user.id)
            bot.answer_callback_query(q.id)
            kb=types.InlineKeyboardMarkup()
            kb.add(styled_button("🔙 بازگشت",callback_data="sel:prev"))
            bot.send_message(q.message.chat.id,"نام فرمانروای دلخواه را در یک پیام بفرستید. (حداکثر ۴۰ نویسه)",reply_markup=kb)
            RULER_WAITING[q.from_user.id]=rid
            return
        suggestions=RULER_SUGGESTIONS[realm["continent"]]
        kb=types.InlineKeyboardMarkup(row_width=1)
        for name in suggestions: kb.add(styled_button(name,callback_data=f"apply:{rid}:{name}"))
        kb.add(styled_button("🔙 بازگشت",callback_data=f"sel:d:{rid}"))
        bot.answer_callback_query(q.id)
        bot.edit_message_text("👑 <b>نام فرمانروا را برگزینید</b>\nاین‌ها پیشنهادهای نمونه‌اند؛ می‌توانید نام دلخواه هم وارد کنید.",q.message.chat.id,q.message.message_id,reply_markup=kb,parse_mode="HTML")

    RULER_WAITING={}
    def submit_application(chat_id,user,realm_id,ruler_name,message_id=None):
        realm=REALM_BY_ID[realm_id]
        with connect() as c:
            existing=c.execute("SELECT id FROM kok_players WHERE telegram_id=%s",(user.id,)).fetchone()
            if existing: return False
            pending=c.execute("SELECT id FROM kok_applications WHERE telegram_id=%s AND status='pending' LIMIT 1",(user.id,)).fetchone()
            if pending: return False
            c.execute("INSERT INTO kok_applications(telegram_id,username,display_name,realm_id,realm_name,status) VALUES(%s,%s,%s,%s,%s,'pending')",(user.id,user.username,ruler_name,realm_id,realm["name"]))
        kb=types.InlineKeyboardMarkup()
        kb.add(styled_button("🔙 بازگشت به انتخاب قاره",callback_data="sel:back"))
        bot.send_message(chat_id,"📜 درخواست شما برای مالک بازی ارسال شد. پس از تأیید، فرمانروایی آغاز می‌شود.",reply_markup=kb)
        try:
            ak=types.InlineKeyboardMarkup()
            ak.row(styled_button("✅ تأیید",callback_data="admin:application:approve:"+str(user.id)),styled_button("❌ رد",callback_data="admin:application:reject:"+str(user.id)))
            bot.send_message(owner_id,f"📨 <b>درخواست جدید فرمانروایی</b>\nقلمرو: {html.escape(realm['name'])}\nفرمانروا: {html.escape(ruler_name)}\nشناسه تلگرام: <code>{user.id}</code>\nنام کاربری: @{html.escape(user.username or 'ندارد')}",reply_markup=ak,parse_mode="HTML")
        except Exception: pass
        return True

    @bot.callback_query_handler(func=lambda q: q.data.startswith("apply:"))
    def apply_suggested(q):
        if membership_gate(q.message.chat.id,q.from_user.id):
            bot.answer_callback_query(q.id)
            return
        _,rid,ruler=q.data.split(":",2)
        ok=submit_application(q.message.chat.id,q.from_user,rid,ruler,q.message.message_id)
        bot.answer_callback_query(q.id,"درخواست ارسال شد." if ok else "برای شما قبلاً قلمرو ثبت شده است.",show_alert=not ok)

    @bot.message_handler(func=lambda m: m.from_user and m.from_user.id in RULER_WAITING, content_types=["text"])
    def custom_ruler(m):
        if membership_gate(m.chat.id,m.from_user.id):
            return
        rid=RULER_WAITING.pop(m.from_user.id,None)
        name=(m.text or "").strip()
        if not name or len(name)>40:
            bot.send_message(m.chat.id,"نام باید بین ۱ تا ۴۰ نویسه باشد. دوباره تلاش کنید.")
            RULER_WAITING[m.from_user.id]=rid
            return
        ok=submit_application(m.chat.id,m.from_user,rid,name)
        if not ok: bot.send_message(m.chat.id,"برای شما قبلاً قلمرو ثبت شده است.")

    @bot.message_handler(func=lambda m: m.from_user and m.from_user.id in SEARCH_WAITING, content_types=["text"])
    def realm_search(m):
        if membership_gate(m.chat.id,m.from_user.id):
            return
        SEARCH_WAITING.discard(m.from_user.id)
        query=(m.text or "").strip().casefold()
        matches=[x for x in REALMS if query in x["name"].casefold()][:8]
        kb=types.InlineKeyboardMarkup(row_width=1)
        for x in matches: kb.add(styled_button(x["name"],callback_data="sel:d:"+x["id"]))
        kb.add(styled_button("🔙 بازگشت به قاره‌ها",callback_data="sel:back"))
        bot.send_message(m.chat.id,"🔎 <b>نتایج جستجو</b>\n"+("\n".join(x["name"] for x in matches) if matches else "قلمرویی پیدا نشد."),reply_markup=kb,parse_mode="HTML")

    @bot.callback_query_handler(func=lambda q: q.data.startswith("admin:application:view:"))
    def application_view(q):
        if q.from_user.id!=owner_id:
            bot.answer_callback_query(q.id,"فقط مالک مجاز است.",show_alert=True); return
        app_id=int(q.data.rsplit(":",1)[1])
        with connect() as c:
            row=c.execute("SELECT * FROM kok_applications WHERE id=%s AND status='pending'",(app_id,)).fetchone()
        if not row:
            bot.answer_callback_query(q.id,"درخواست پیدا نشد.",show_alert=True); return
        kb=types.InlineKeyboardMarkup()
        kb.row(styled_button("✅ تأیید",callback_data="admin:application:approve:"+str(row["telegram_id"])),styled_button("❌ رد",callback_data="admin:application:reject:"+str(row["telegram_id"])))
        kb.add(styled_button("🔙 بازگشت",callback_data="admin:applications"))
        bot.answer_callback_query(q.id)
        text="📨 <b>بررسی درخواست</b>\nقلمرو: "+html.escape(row["realm_name"])+"\nفرمانروا: "+html.escape(row["display_name"])+"\nشناسه تلگرام: <code>"+str(row["telegram_id"])+"</code>\nنام کاربری: @"+html.escape(row["username"] or "ندارد")
        bot.edit_message_text(text,q.message.chat.id,q.message.message_id,reply_markup=kb,parse_mode="HTML")
    @bot.callback_query_handler(func=lambda q: q.data.startswith("admin:application:"))
    def application_decision(q):
        if q.from_user.id!=owner_id:
            bot.answer_callback_query(q.id,"فقط مالک مجاز است.",show_alert=True); return
        _,_,action,tid=q.data.split(":")
        tid=int(tid)
        with connect() as c:
            app=c.execute("SELECT * FROM kok_applications WHERE telegram_id=%s AND status='pending' ORDER BY id DESC LIMIT 1",(tid,)).fetchone()
            if not app:
                bot.answer_callback_query(q.id,"درخواست فعال پیدا نشد.",show_alert=True); return
            if action=="approve":
                p=c.execute("INSERT INTO kok_players(telegram_id,username,display_name,realm) VALUES(%s,%s,%s,%s) ON CONFLICT(telegram_id) DO NOTHING RETURNING id",(app["telegram_id"],app["username"],app["display_name"],app["realm_name"])).fetchone()
                if not p:
                    c.execute("UPDATE kok_applications SET status='rejected',reviewed_at=now() WHERE id=%s",(app["id"],))
                    bot.answer_callback_query(q.id,"این بازیکن قبلاً قلمرو دارد.",show_alert=True); return
                seed_player(c,p["id"],app["realm_id"])
                c.execute("UPDATE kok_applications SET status='approved',reviewed_at=now() WHERE id=%s",(app["id"],))
                result="درخواست شما تأیید شد؛ فرمانروایی آغاز شد."
            elif action=="reject":
                c.execute("UPDATE kok_applications SET status='rejected',reviewed_at=now() WHERE id=%s",(app["id"],))
                result="درخواست شما رد شد. می‌توانید دوباره همین قلمرو یا قلمرو دیگری را درخواست کنید."
            else:
                bot.answer_callback_query(q.id,"عملیات نامعتبر است.",show_alert=True); return
        bot.answer_callback_query(q.id,"انجام شد.")
        try: bot.send_message(tid,"📜 "+result)
        except Exception: pass
        bot.edit_message_text("📜 <b>درخواست بررسی شد.</b>\n"+result,q.message.chat.id,q.message.message_id,parse_mode="HTML")
        if action=="approve": main(tid,tid)

    @bot.callback_query_handler(func=lambda q: q.data.startswith("g:"))
    def game(q):
        if membership_gate(q.message.chat.id,q.from_user.id):
            bot.answer_callback_query(q.id)
            return
        bot.answer_callback_query(q.id)
        key=q.data[2:]
        with connect() as c:
            p=c.execute("SELECT * FROM kok_players WHERE telegram_id=%s",(q.from_user.id,)).fetchone()
            if not p:
                pending=c.execute(
                    "SELECT id FROM kok_applications WHERE telegram_id=%s AND status='pending' ORDER BY id DESC LIMIT 1",
                    (q.from_user.id,),
                ).fetchone()
                if pending:
                    bot.edit_message_text(
                        "📜 <b>درخواست فرمانروایی شما در انتظار بررسی مالک است.</b>\nپس از تأیید، دسترسی به منوهای بازی فعال می‌شود.",
                        q.message.chat.id,q.message.message_id,parse_mode="HTML",
                    )
                else:
                    logging.warning("Game callback received from unregistered Telegram user_id=%s data=%s",q.from_user.id,q.data)
                    realm_menu(q.message.chat.id,q.from_user.id,q.message.message_id)
                return
            pid=p["id"]
            if key == "stats":
                txt=country_status_text(c,p)
            elif key=="realm":
                kb=types.InlineKeyboardMarkup(row_width=1)
                kb.add(styled_button("🗺️ اطلاعات قلمرو من؛ نواحی و مرزبندی",callback_data="g:territories"))
                kb.add(styled_button("⚔️ عملیات نظامی و لشگرکشی",callback_data="g:operations"))
                kb.add(styled_button("🔙 بازگشت به منوی اصلی",callback_data="home"))
                txt=(
                    "<b>🏰 شناسنامه قلمرو</b>\n\n"
                    f"🏳️ <b>نام کشور:</b> {html.escape(p['realm'])}\n"
                    f"👑 <b>فرمانروا:</b> {html.escape(p['display_name'])}\n"
                    f"👥 <b>جمعیت کشور:</b> {int(p['population']):,} نفر\n"
                    f"🏛 <b>رضایت عمومی:</b> {int(p['public_morale'])}٪\n\n"
                    "<i>از گزینه‌های زیر برای مشاهده اطلاعات جغرافیایی یا ورود به عملیات نظامی استفاده کنید.</i>"
                )
                bot.edit_message_text(txt,q.message.chat.id,q.message.message_id,reply_markup=kb,parse_mode="HTML"); return
            elif key=="territories":
                realm_id=next((rid for rid,info in REALM_BY_ID.items() if info["name"]==p["realm"]),None)
                realm_info=REALM_BY_ID.get(realm_id,{})
                areas=areas_for(realm_id) if realm_id else []
                controls={}
                if realm_id:
                    control_rows=c.execute(
                        """SELECT w.area_key,p.realm FROM kok_war_area_control w
                        LEFT JOIN kok_players p ON p.id=w.owner_player_id WHERE w.realm_id=%s""",
                        (realm_id,)
                    ).fetchall()
                    controls={row["area_key"]:row["realm"] or "بدون مالک ثبت‌شده" for row in control_rows}
                lines=[
                    "🗺️ <b>اطلاعات قلمرو من</b>",
                    f"🏰 قلمرو: <b>{html.escape(p['realm'])}</b>",
                    f"🏛️ پایتخت تاریخی ثبت‌شده: <b>{html.escape(realm_info.get('capital','نامشخص'))}</b>",
                    "",
                    "<b>نواحی عملیاتی تقریبی</b>",
                ]
                for area in areas:
                    terrain=TERRAIN_LABELS.get(area["terrain"],"ترکیبی")
                    capital_note=(" · پیرامون پایتخت" if area["capital"] else "")
                    area_key=area["id"].split(":")[-1]
                    owner_note=(" · کنترل فعلی: "+html.escape(controls[area_key])) if area_key in controls else " · کنترل اولیه: قلمرو اصلی"
                    lines.append(f"• {html.escape(area['name'])} — {html.escape(terrain)}{capital_note}{owner_note}")
                lines.extend([
                    "",
                    "⚠️ <b>دقت داده‌ها:</b> این نواحی، تقسیم‌بندی عملیاتی تقریبی برای گیم‌پلی هستند و مرز اداری قطعی سال ۱۴۰۰ محسوب نمی‌شوند.",
                    "همسایگی و مسیرهای واقعی باید جداگانه با داده جغرافیایی تکمیل شوند؛ در حال حاضر مسیر یا مرز قطعی برای این نواحی ادعا نمی‌شود.",
                ])
                kb=types.InlineKeyboardMarkup(row_width=1)
                kb.add(styled_button("⚔️ عملیات نظامی و لشگرکشی",callback_data="g:operations"))
                kb.add(styled_button("🔙 بازگشت به قلمرو من",callback_data="g:realm"))
                bot.edit_message_text("\n".join(lines),q.message.chat.id,q.message.message_id,reply_markup=kb,parse_mode="HTML"); return
            elif key=="economy":
                kb=types.InlineKeyboardMarkup(row_width=2)
                kb.add(styled_button("⛏️ معادن",callback_data="economy:mines"))
                kb.add(styled_button("🏭 کارگاه‌ها",callback_data="economy:workshops"))
                kb.add(styled_button("🔙 بازگشت به منوی اصلی",callback_data="home"))
                bot.edit_message_text(
                    "🏭 <b>توسعه اقتصادی قلمرو</b>\n"
                    "ابتدا معادن یا کارگاه‌ها را انتخاب کنید.",
                    q.message.chat.id,q.message.message_id,reply_markup=kb,parse_mode="HTML"
                ); return
            elif key=="army":
                units=c.execute("SELECT key,amount FROM kok_units WHERE player_id=%s ORDER BY key",(pid,)).fetchall()
                equipment=c.execute("SELECT key,amount FROM kok_equipment WHERE player_id=%s ORDER BY key",(pid,)).fetchall()
                unit_text="\n".join(unit_line(x) for x in units)
                equipment_text="\n".join(f"{EQUIPMENT_EMOJI.get(x['key'],'📦')} <b>{html.escape(EQUIPMENT_LABELS.get(x['key'],x['key']))}</b>: <b>{x['amount']:,}</b> <i>{EQUIPMENT_UNITS.get(x['key'],'عدد')}</i>" for x in equipment if x["amount"]) or "تجهیزاتی در انبار نیست."
                txt=f"<b>⚔️ سپاه قلمرو</b>\n\n<b>نیروهای آماده</b>\n<blockquote>{unit_text}</blockquote>\n\n<b>🛡️ تجهیزات انبار</b>\n<blockquote>{equipment_text}</blockquote>"
                kb=types.InlineKeyboardMarkup()
                kb.add(styled_button("🛠️ تولید تجهیزات سپاه",callback_data="equipment:home:army"))
                kb.add(styled_button("🔙 بازگشت به منوی اصلی",callback_data="home"))
                bot.edit_message_text(txt,q.message.chat.id,q.message.message_id,reply_markup=kb,parse_mode="HTML"); return
            elif key=="operations":
                others=c.execute("SELECT id,realm FROM kok_players WHERE id<>%s ORDER BY realm LIMIT 30",(pid,)).fetchall()
                active_rows=c.execute("SELECT from_player,to_player FROM kok_relations WHERE kind='war' AND status='active' AND (from_player=%s OR to_player=%s)",(pid,pid)).fetchall()
                active_targets={int(x["to_player"] if int(x["from_player"])==int(pid) else x["from_player"]) for x in active_rows}
                campaign_rows=active_campaigns(c,int(pid))
                kb=types.InlineKeyboardMarkup(row_width=1)
                for x in others:
                    is_active=int(x["id"]) in active_targets
                    label=("🕊️ اعلام صلح · " if is_active else "⚔️ اعلام جنگ · ")+x["realm"]
                    action="peace" if is_active else "war"
                    kb.add(styled_button(label,callback_data=f"{action}:{x['id']}"))
                    if is_active:
                        kb.add(styled_button("🗺️ انتخاب ناحیه برای لشگرکشی · "+x["realm"],callback_data=f"campaign:choose:{x['id']}"))
                kb.add(styled_button("🔙 بازگشت به منوی اصلی",callback_data="home"))
                active_count=len(active_targets)
                campaign_summary="\n".join(
                    f"• لشگرکشی #{x['id']} · {html.escape(x['attacker_realm'])} ← {html.escape(x['defender_realm'])} · وضعیت: {'در حال حرکت' if x['status']=='marching' else 'در انتظار اعزام'}"
                    for x in campaign_rows
                ) or "لشگرکشی فعالی ثبت نشده است."
                txt=("⚔️ <b>عملیات نظامی و لشگرکشی</b>\n\n"
                     "۱) اعلام جنگ\n۲) انتخاب ناحیه هدف\n۳) تعیین درصد اعزام نیرو و تجهیزات\n"
                     "۴) حرکت سپاه و فرصت آرایش دفاعی مدافع\n۵) محاسبه نبرد پس از رسیدن سپاه\n\n"
                     f"🔥 جنگ‌های فعال: <b>{active_count}</b>\n"
                     f"🚩 <b>لشگرکشی‌های فعال</b>\n{campaign_summary}\n\n"
                     "زمان سفر برآورد درون‌بازی است؛ داده‌های نواحی فعلی تقریبی‌اند.")
                bot.edit_message_text(txt,q.message.chat.id,q.message.message_id,reply_markup=kb,parse_mode="HTML"); return
            elif key=="diplomacy":
                others=c.execute("SELECT id,realm FROM kok_players WHERE id<>%s ORDER BY realm LIMIT 30",(pid,)).fetchall()
                kb=types.InlineKeyboardMarkup(row_width=1)
                for x in others:
                    kb.add(styled_button("🤝 درخواست پیمان · "+x["realm"],callback_data=f"ally:{x['id']}"))
                    kb.add(styled_button("📨 پیام خصوصی · "+x["realm"],callback_data=f"msg:private:{x['id']}"))
                kb.add(styled_button("📢 پیام بین‌المللی",callback_data="msg:international"))
                kb.add(styled_button("🔙 بازگشت به منوی اصلی",callback_data="home"))
                bot.edit_message_text("🕊️ <b>دیپلماسی قلمروها</b>\n\nدر این بخش پیمان‌ها، توافق‌های سیاسی و پیام‌های دیپلماتیک مدیریت می‌شوند.\nاعلان جنگ و پایان جنگ در بخش جداگانه «عملیات نظامی» قرار دارد.",q.message.chat.id,q.message.message_id,reply_markup=kb,parse_mode="HTML"); return
            elif key=="market":
                trade_rows=c.execute("""SELECT t.id,t.proposer_id,t.target_id,t.give_resource,t.give_quantity,t.want_resource,t.want_quantity,t.status,
                    a.realm proposer_realm,b.realm target_realm
                    FROM kok_trade_offers t JOIN kok_players a ON a.id=t.proposer_id JOIN kok_players b ON b.id=t.target_id
                    WHERE t.status='pending' AND (t.proposer_id=%s OR t.target_id=%s)
                    ORDER BY t.created_at DESC LIMIT 10""",(pid,pid)).fetchall()
                old_offers=c.execute("SELECT o.id,p.realm,o.resource,o.quantity,o.price FROM kok_offers o JOIN kok_players p ON p.id=o.seller_id WHERE o.status='open' ORDER BY o.id DESC LIMIT 10").fetchall()
                txt="<b>💱 بازار و مبادلات قلمروها</b>\nکالا در برابر کالا؛ پس از پذیرش طرف مقابل، هر دو انتقال به‌صورت هم‌زمان انجام می‌شود.\n\n"
                txt += "<b>📨 پیشنهادهای مبادله در انتظار</b>\n"
                txt += "\n".join(f"#{x['id']} · {html.escape(x['proposer_realm'])}: {resource_label(x['give_resource'])} ×{x['give_quantity']:,} ↔ {resource_label(x['want_resource'])} ×{x['want_quantity']:,} · {'دریافتی' if x['target_id']==pid else 'ارسالی'}" for x in trade_rows) if trade_rows else "پیشنهاد مبادله فعالی ندارید."
                kb=types.InlineKeyboardMarkup(row_width=1)
                kb.add(styled_button("🤝 ثبت پیشنهاد مبادله کالا",callback_data="trade:new"))
                for x in trade_rows[:6]:
                    if x["target_id"]==pid:
                        kb.row(styled_button("✅ پذیرش #"+str(x["id"]),callback_data="trade:accept:"+str(x["id"])),styled_button("❌ رد #"+str(x["id"]),callback_data="trade:reject:"+str(x["id"])))
                    else:
                        kb.add(styled_button("↩️ لغو پیشنهاد #"+str(x["id"]),callback_data="trade:withdraw:"+str(x["id"])))
                kb.add(styled_button("🛡️ تجهیزات و ملزومات سپاه",callback_data="equipment:home"))
                kb.add(styled_button("🔙 بازگشت به منوی اصلی",callback_data="home"))
                bot.edit_message_text(txt,q.message.chat.id,q.message.message_id,reply_markup=kb,parse_mode="HTML"); return
            else: txt="بخش موردنظر در دسترس نیست."
        kb=types.InlineKeyboardMarkup(); kb.add(styled_button("🔙 بازگشت به منوی اصلی",callback_data="home"))
        bot.edit_message_text(txt,q.message.chat.id,q.message.message_id,reply_markup=kb,parse_mode="HTML")
    @bot.callback_query_handler(func=lambda q: q.data.startswith("equipment:home"))
    def equipment_home(q):
        if membership_gate(q.message.chat.id,q.from_user.id):
            bot.answer_callback_query(q.id)
            return
        bot.answer_callback_query(q.id)
        kb=types.InlineKeyboardMarkup(row_width=2)
        origin=q.data.split(":")[2] if len(q.data.split(":"))>2 else "market"
        for key,label in EQUIPMENT_CATEGORY_LABELS.items():
            kb.add(styled_button(label,callback_data="equipment:cat:"+key+":"+origin))
        kb.add(styled_button("🔙 بازگشت",callback_data="g:army" if origin=="army" else "g:market"))
        bot.edit_message_text("<b>🛡️ زرادخانه و ملزومات سپاه</b>\nدسته تجهیزات را انتخاب کنید؛ مواد اولیه از انبار قلمرو کسر می‌شود.",q.message.chat.id,q.message.message_id,reply_markup=kb,parse_mode="HTML")

    @bot.callback_query_handler(func=lambda q: q.data.startswith("equipment:cat:"))
    def equipment_category(q):
        if membership_gate(q.message.chat.id,q.from_user.id):
            bot.answer_callback_query(q.id)
            return
        parts=q.data.split(":")
        category=parts[2]
        origin=parts[3] if len(parts)>3 else "market"
        items=[key for key,(group,_costs,_amount) in EQUIPMENT_RECIPES.items() if group==category]
        if not items:
            bot.answer_callback_query(q.id,"این دسته تجهیزات ندارد.",show_alert=True); return
        with connect() as c:
            player=c.execute("SELECT id FROM kok_players WHERE telegram_id=%s",(q.from_user.id,)).fetchone()
            inventory={x["key"]:x["amount"] for x in c.execute("SELECT key,amount FROM kok_equipment WHERE player_id=%s",(player["id"],)).fetchall()} if player else {}
        kb=types.InlineKeyboardMarkup(row_width=2)
        for i in range(0,len(items),2):
            kb.row(*[styled_button(f"{EQUIPMENT_EMOJI[key]} {EQUIPMENT_LABELS[key]} · {inventory.get(key,0)}",callback_data="equipment:view:"+key+":"+origin) for key in items[i:i+2]])
        kb.add(styled_button("🔙 بازگشت به دسته‌ها",callback_data="equipment:home:"+origin))
        bot.answer_callback_query(q.id)
        bot.edit_message_text(f"<b>{EQUIPMENT_CATEGORY_LABELS[category]}</b>\nموجودی انبار کنار نام هر وسیله آمده است.",q.message.chat.id,q.message.message_id,reply_markup=kb,parse_mode="HTML")

    @bot.callback_query_handler(func=lambda q: q.data.startswith("equipment:view:"))
    def equipment_details(q):
        if membership_gate(q.message.chat.id,q.from_user.id):
            bot.answer_callback_query(q.id)
            return
        parts=q.data.split(":")
        key=parts[2]
        origin=parts[3] if len(parts)>3 else "market"
        if key not in EQUIPMENT_RECIPES:
            bot.answer_callback_query(q.id,"تجهیز پیدا نشد.",show_alert=True); return
        category,costs,output=EQUIPMENT_RECIPES[key]
        with connect() as c:
            player=c.execute("SELECT id FROM kok_players WHERE telegram_id=%s",(q.from_user.id,)).fetchone()
            if not player:
                bot.answer_callback_query(q.id,"قلمرو شما ثبت نشده است.",show_alert=True); return
            stock={x["key"]:int(x["amount"]) for x in c.execute("SELECT key,amount FROM kok_resources WHERE player_id=%s",(player["id"],)).fetchall()}
            row=c.execute("SELECT amount FROM kok_equipment WHERE player_id=%s AND key=%s",(player["id"],key)).fetchone()
        costs_text="\n".join(f"• {RESOURCE_EMOJIS.get(r,'📦')} <b>{resource_label(r)}</b>: <b>{stock.get(r,0):,}</b> / <b>{v:,}</b> <i>{resource_unit(r)}</i>"+(f" — کسری <b>{v-stock.get(r,0):,}</b>" if stock.get(r,0)<v else " — ✅ کافی") for r,v in costs.items())
        text=f"<b>{EQUIPMENT_EMOJI[key]} {EQUIPMENT_LABELS[key]}</b>\n📦 موجودی انبار: <b>{row['amount'] if row else 0:,}</b> <i>{EQUIPMENT_UNITS[key]}</i>\n🏭 تولید در هر نوبت: <b>+{output:,}</b> <i>{EQUIPMENT_UNITS[key]}</i>\n\n<b>🧾 مواد اولیه هر نوبت</b>\n<blockquote>{costs_text}</blockquote>"
        kb=types.InlineKeyboardMarkup()
        kb.add(styled_button("🏭 تولید یک نوبت",callback_data="equipment:make:"+key+":"+origin))
        kb.add(styled_button("🔙 بازگشت به دسته",callback_data="equipment:cat:"+category+":"+origin))
        bot.answer_callback_query(q.id)
        bot.edit_message_text(text,q.message.chat.id,q.message.message_id,reply_markup=kb,parse_mode="HTML")

    @bot.callback_query_handler(func=lambda q: q.data.startswith("equipment:make:"))
    def equipment_produce(q):
        if membership_gate(q.message.chat.id,q.from_user.id):
            bot.answer_callback_query(q.id)
            return
        parts=q.data.split(":")
        key=parts[2]
        origin=parts[3] if len(parts)>3 else "market"
        if key not in EQUIPMENT_RECIPES:
            bot.answer_callback_query(q.id,"تجهیز نامعتبر است.",show_alert=True); return
        category,costs,output=EQUIPMENT_RECIPES[key]
        try:
            with connect() as c:
                player=c.execute("SELECT id FROM kok_players WHERE telegram_id=%s FOR UPDATE",(q.from_user.id,)).fetchone()
                if not player: raise ValueError("قلمرو ثبت نشده است.")
                stock={x["key"]:int(x["amount"]) for x in c.execute("SELECT key,amount FROM kok_resources WHERE player_id=%s FOR UPDATE",(player["id"],)).fetchall()}
                shortages=[(r,v-stock.get(r,0)) for r,v in costs.items() if stock.get(r,0)<v]
                if shortages:
                    detail="\n".join(f"• {resource_label(r)}: کسری <b>{missing:,}</b> <i>{resource_unit(r)}</i>" for r,missing in shortages)
                    raise ValueError("مواد اولیه کافی نیست:\n"+detail)
                for resource,amount in costs.items():
                    c.execute("UPDATE kok_resources SET amount=amount-%s WHERE player_id=%s AND key=%s",(amount,player["id"],resource))
                c.execute("INSERT INTO kok_equipment(player_id,key,amount) VALUES(%s,%s,%s) ON CONFLICT(player_id,key) DO UPDATE SET amount=kok_equipment.amount+EXCLUDED.amount",(player["id"],key,output))
                total=c.execute("SELECT amount FROM kok_equipment WHERE player_id=%s AND key=%s",(player["id"],key)).fetchone()["amount"]
            bot.answer_callback_query(q.id,"تولید با موفقیت انجام شد.")
            kb=types.InlineKeyboardMarkup()
            kb.add(styled_button("🔙 بازگشت به تجهیزات",callback_data="equipment:cat:"+category+":"+origin))
            bot.edit_message_text(f"✅ <b>{EQUIPMENT_LABELS[key]}</b> تولید شد.\nمقدار تولید: <b>+{output:,}</b> <i>{EQUIPMENT_UNITS[key]}</i>\nموجودی انبار: <b>{total:,}</b> <i>{EQUIPMENT_UNITS[key]}</i>",q.message.chat.id,q.message.message_id,reply_markup=kb,parse_mode="HTML")
        except Exception as exc:
            message=str(exc)
            if message.startswith("مواد اولیه کافی نیست:"):
                bot.answer_callback_query(q.id,"منابع کافی نیست؛ جزئیات کسری در پیام نمایش داده می‌شود.",show_alert=True)
                bot.send_message(q.message.chat.id,"⚠️ <b>تولید انجام نشد</b>\n"+message.split("\n",1)[1],parse_mode="HTML")
            else:
                bot.answer_callback_query(q.id,message[:180],show_alert=True)

    @bot.callback_query_handler(func=lambda q: q.data in ("economy:mines","economy:workshops"))
    def economy_category(q):
        if membership_gate(q.message.chat.id,q.from_user.id):
            bot.answer_callback_query(q.id)
            return
        category=q.data.split(":",1)[1]
        groups = {
            "mines": ("gold_mine","silver_mine","iron_mine","copper_mine","coal_mine","salt_mine","gem_mine","lead_mine","stone_quarry","marble_quarry"),
            "workshops": ("stone_factory","wood_factory","iron_factory","farm","animal_farm","clothes_factory","bank","blacksmith"),
        }
        labels = {
            "gold_mine":"🪙 معدن طلا", "silver_mine":"🥈 معدن نقره",
            "iron_mine":"⛓️ معدن آهن", "copper_mine":"🟠 معدن مس",
            "coal_mine":"⚫ معدن زغال‌سنگ", "salt_mine":"🧂 معدن نمک",
            "gem_mine":"💎 معدن سنگ‌های قیمتی", "lead_mine":"⬛ معدن سرب",
            "stone_quarry":"🪨 معدن سنگ", "marble_quarry":"🏛️ معدن مرمر",
            "stone_factory":"🪨 کارگاه سنگ‌بری", "wood_factory":"🪵 کارگاه چوب‌بری",
            "iron_factory":"🔥 کوره آهن‌گدازی", "farm":"🌾 مزرعه غلات",
            "animal_farm":"🐄 دامداری", "clothes_factory":"🧵 کارگاه پارچه‌بافی",
            "bank":"🏦 خزانه‌داری", "blacksmith":"🔨 کارگاه آهنگری",
            
        }
        if category not in groups:
            bot.answer_callback_query(q.id,"دسته نامعتبر است.",show_alert=True)
            return
        kb=types.InlineKeyboardMarkup(row_width=2)
        items = groups[category]
        for i in range(0, len(items), 2):
            pair = items[i:i+2]
            kb.row(*[
                styled_button(labels[key],callback_data="build:view:"+key)
                for key in pair
            ])
        kb.add(styled_button("🔙 بازگشت به توسعه اقتصادی",callback_data="g:economy"))
        title="⛏️ <b>معادن قلمرو</b>" if category=="mines" else "🏭 <b>کارگاه‌های قلمرو</b>"
        bot.answer_callback_query(q.id)
        bot.edit_message_text(title+"\nواحد موردنظر را انتخاب کنید تا هزینه، تولید و درآمد آن را ببینید.",
                              q.message.chat.id,q.message.message_id,reply_markup=kb,parse_mode="HTML")

    @bot.callback_query_handler(func=lambda q: q.data.startswith("build:view:"))
    def building_details(q):
        if membership_gate(q.message.chat.id,q.from_user.id):
            bot.answer_callback_query(q.id)
            return
        name=q.data.split(":",2)[2]
        economic_buildings = {
            "stone_factory", "wood_factory", "iron_factory", "gold_mine",
            "farm", "animal_farm", "clothes_factory", "bank",
            "coal_mine", "blacksmith",
            "iron_mine", "silver_mine", "copper_mine", "salt_mine",
            "gem_mine", "lead_mine", "stone_quarry", "marble_quarry",
        }
        if name not in economic_buildings or name not in BUILDINGS:
            bot.answer_callback_query(q.id,"ساختمان پیدا نشد.",show_alert=True); return
        costs,product,output=BUILDINGS[name]
        with connect() as c:
            player=c.execute("SELECT id FROM kok_players WHERE telegram_id=%s",(q.from_user.id,)).fetchone()
            if not player:
                bot.answer_callback_query(q.id,"ابتدا قلمرو خود را ایجاد کنید.",show_alert=True); return
            row=c.execute("SELECT level FROM kok_buildings WHERE player_id=%s AND key=%s",(player["id"],name)).fetchone()
            level=int(row["level"]) if row else 0
            stock_rows=c.execute("SELECT key,amount FROM kok_resources WHERE player_id=%s",(player["id"],)).fetchall()
            stock={x["key"]:int(x["amount"]) for x in stock_rows}
            mine_row=c.execute("SELECT level FROM kok_buildings WHERE player_id=%s AND key='iron_mine'",(player["id"],)).fetchone()
            furnace_row=c.execute("SELECT level FROM kok_buildings WHERE player_id=%s AND key='iron_factory'",(player["id"],)).fetchone()
            mine_level=int(mine_row["level"]) if mine_row else 0
            furnace_level=int(furnace_row["level"]) if furnace_row else 0
        is_unit=product in UNIT_EMOJIS
        product_name=unit_label(product) if is_unit else resource_label(product)
        product_emoji=UNIT_EMOJIS.get(product,"⚔️") if is_unit else RESOURCE_EMOJIS.get(product,"📦")
        cash_per_level=BUILDING_DAILY_INCOME.get(name,0)//4
        gold_per_level=cash_per_level//10
        cash_current=cash_per_level*level
        gold_current=gold_per_level*level
        cost_lines="\n".join(
            f"• {RESOURCE_EMOJIS.get(key, '📦')} <b>{html.escape(resource_label(key))}</b>: "
            f"<b>{stock.get(key,0):,}</b> از <b>{amount:,}</b> <i>{html.escape(resource_unit(key))}</i>"
            + (f" — <b>کسری: {amount-stock.get(key,0):,}</b>" if stock.get(key,0)<amount else " — ✅ کافی")
            for key,amount in costs.items()
        )
        production_lines=""
        if product != "money":
            production_lines=(f"\n🏭 تولید در هر ۶ ساعت برای هر سطح: {product_emoji} <b>{html.escape(product_name)} +{output:,}</b> <i>{html.escape(unit_count_unit(product) if is_unit else resource_unit(product))}</i>"
                              f"\n📈 تولید در سطح فعلی: <b>+{output*level:,}</b> <i>{html.escape(unit_count_unit(product) if is_unit else resource_unit(product))}</i>")
        if name == "iron_factory":
            production_lines += "\n🔥 فرآوری هر نوبت برای هر سطح: مصرف ۱٬۲۰۰ تن سنگ‌آهن خام + ۳۰۰ تن زغال‌سنگ ← تولید ۱٬۰۰۰ تن آهن خالص"
        elif name == "iron_mine":
            production_lines += "\n⛏️ خروجی این معدن سنگ‌آهن خام است؛ برای تبدیل آن به آهن خالص باید کوره آهن‌گدازی ساخته شود."
        text=(f"🏗 <b>{html.escape(building_label(name))}</b>\n"
              f"📶 سطح فعلی: <b>{level}</b>\n"
              f"🥈 درآمد نقره در هر ۶ ساعت برای هر سطح: <b>+{cash_per_level:,}</b> <i>سکه نقره</i>\n"
              f"🪙 درآمد طلا در هر ۶ ساعت برای هر سطح: <b>+{gold_per_level:,}</b> <i>سکه طلا</i>\n"
              f"💵 درآمد نقره در سطح فعلی: <b>+{cash_current:,}</b> <i>سکه نقره</i>\n"
              f"💵 درآمد طلا در سطح فعلی: <b>+{gold_current:,}</b> <i>سکه طلا</i>"
              f"{production_lines}\n\n"
              f"\n\n<b>🧾 منابع موردنیاز برای ایجاد / ارتقا</b>\n<blockquote>{cost_lines}</blockquote>")
        if name == "bank" and level > 0:
            text += "\n\n✅ خزانه‌داری قبلاً ساخته شده و امکان ساخت یا ارتقای مجدد آن وجود ندارد."
        kb=types.InlineKeyboardMarkup(row_width=1)
        if name == "iron_factory" and mine_level < 1:
            kb.add(styled_button("🔒 ابتدا معدن آهن را بسازید",callback_data="build:view:iron_mine"))
        elif name == "blacksmith" and mine_level < 1:
            kb.add(styled_button("🔒 ابتدا معدن آهن را بسازید",callback_data="build:view:iron_mine"))
        elif name == "blacksmith" and furnace_level < 1:
            kb.add(styled_button("🔒 ابتدا کوره آهن‌گدازی را بسازید",callback_data="build:view:iron_factory"))
        elif not (name == "bank" and level > 0):
            kb.add(styled_button("⬆️ ارتقا / ساخت این ساختمان",callback_data="up:"+name))
        if name == "blacksmith" and level > 0:
            kb.add(styled_button("⚙️ تنظیم محصولات آهنگری",callback_data="forge:home"))
        is_mine=name in {"gold_mine","coal_mine","iron_mine","silver_mine","copper_mine","salt_mine","gem_mine","lead_mine","stone_quarry","marble_quarry"}
        kb.add(styled_button("🔙 بازگشت به "+("معادن" if is_mine else "کارگاه‌ها"),callback_data="economy:mines" if is_mine else "economy:workshops"))
        bot.answer_callback_query(q.id)
        bot.edit_message_text(text,q.message.chat.id,q.message.message_id,reply_markup=kb,parse_mode="HTML")


    FORGE_PRODUCTS = {
        "sword": ("⚔️ شمشیر", {"iron": 20, "wood": 5, "coal": 2}, 10),
        "tools": ("🔨 ابزار آهنی", {"iron": 12, "wood": 3, "coal": 5}, 10),
        "fasteners": ("🔩 پیچ، مهره و بست فلزی", {"iron": 12, "coal": 4}, 20),
        "metal_parts": ("⚙️ قطعات فلزی صنعتی", {"iron": 12, "copper": 8, "coal": 6}, 8),
    }

    def show_forge(chat_id, message_id, user_id):
        with connect() as conn:
            player=conn.execute("SELECT id FROM kok_players WHERE telegram_id=%s",(user_id,)).fetchone()
            if not player:
                bot.send_message(chat_id,"ابتدا قلمرو خود را ثبت کنید."); return
            level_row=conn.execute("SELECT level FROM kok_buildings WHERE player_id=%s AND key='blacksmith'",(player["id"],)).fetchone()
            level=int(level_row["level"]) if level_row else 0
            selected=conn.execute("SELECT slot,product_key FROM kok_blacksmith_products WHERE player_id=%s ORDER BY slot",(player["id"],)).fetchall()
        if level < 1:
            bot.send_message(chat_id,"ابتدا کارگاه آهنگری را بسازید."); return
        slots={int(x["slot"]):x["product_key"] for x in selected}
        lines=["🔨 <b>تنظیم کارگاه آهنگری</b>",f"سطح کارگاه: <b>{level}</b>","در هر دوره ۶ ساعته، از هر محصول انتخاب‌شده به تعداد سطح کارگاه یک نوبت تولید می‌شود.",""]
        kb=types.InlineKeyboardMarkup(row_width=1)
        for slot in (1,2,3):
            product=slots.get(slot)
            label=FORGE_PRODUCTS[product][0] if product else "⏸️ غیرفعال"
            lines.append(f"جایگاه {slot}: <b>{label}</b>")
            kb.add(styled_button(f"⚙️ تنظیم جایگاه {slot}",callback_data=f"forge:slot:{slot}"))
        kb.add(styled_button("🔙 بازگشت به کارگاه‌ها",callback_data="economy:workshops"))
        text="\n".join(lines)
        try: bot.edit_message_text(text,chat_id,message_id,reply_markup=kb,parse_mode="HTML")
        except Exception: bot.send_message(chat_id,text,reply_markup=kb,parse_mode="HTML")

    @bot.callback_query_handler(func=lambda q: q.data=="forge:home")
    def forge_home(q):
        if membership_gate(q.message.chat.id,q.from_user.id):
            bot.answer_callback_query(q.id); return
        bot.answer_callback_query(q.id)
        show_forge(q.message.chat.id,q.message.message_id,q.from_user.id)

    @bot.callback_query_handler(func=lambda q: q.data.startswith("forge:slot:"))
    def forge_slot(q):
        if membership_gate(q.message.chat.id,q.from_user.id):
            bot.answer_callback_query(q.id); return
        try: slot=int(q.data.rsplit(":",1)[1])
        except ValueError:
            bot.answer_callback_query(q.id,"جایگاه نامعتبر است.",show_alert=True); return
        if slot not in (1,2,3):
            bot.answer_callback_query(q.id,"جایگاه نامعتبر است.",show_alert=True); return
        with connect() as conn:
            player=conn.execute("SELECT id FROM kok_players WHERE telegram_id=%s",(q.from_user.id,)).fetchone()
            owned=conn.execute("SELECT level FROM kok_buildings WHERE player_id=%s AND key='blacksmith'",(player["id"],)).fetchone() if player else None
            chosen=conn.execute("SELECT product_key FROM kok_blacksmith_products WHERE player_id=%s AND slot=%s",(player["id"],slot)).fetchone() if player else None
        if not owned or int(owned["level"])<1:
            bot.answer_callback_query(q.id,"کارگاه آهنگری ساخته نشده است.",show_alert=True); return
        kb=types.InlineKeyboardMarkup(row_width=1)
        for key,(label,recipe,output) in FORGE_PRODUCTS.items():
            kb.add(styled_button(f"{label} · تولید {output} عدد",callback_data=f"forge:set:{slot}:{key}"))
        if chosen:
            kb.add(styled_button("🗑️ خالی‌کردن این جایگاه",callback_data=f"forge:clear:{slot}"))
        kb.add(styled_button("🔙 بازگشت به تنظیم آهنگری",callback_data="forge:home"))
        bot.answer_callback_query(q.id)
        bot.edit_message_text(f"جایگاه {slot} را برای تولید کدام محصول تنظیم می‌کنید؟",q.message.chat.id,q.message.message_id,reply_markup=kb)

    @bot.callback_query_handler(func=lambda q: q.data.startswith("forge:set:"))
    def forge_set(q):
        if membership_gate(q.message.chat.id,q.from_user.id):
            bot.answer_callback_query(q.id); return
        try:
            _,_,slot,key=q.data.split(":")
            slot=int(slot)
        except ValueError:
            bot.answer_callback_query(q.id,"درخواست نامعتبر است.",show_alert=True); return
        if slot not in (1,2,3) or key not in FORGE_PRODUCTS:
            bot.answer_callback_query(q.id,"محصول نامعتبر است.",show_alert=True); return
        label,recipe,output=FORGE_PRODUCTS[key]
        with connect() as conn:
            player=conn.execute("SELECT id FROM kok_players WHERE telegram_id=%s",(q.from_user.id,)).fetchone()
            if not player:
                bot.answer_callback_query(q.id,"قلمرو پیدا نشد.",show_alert=True); return
            owned=conn.execute("SELECT level FROM kok_buildings WHERE player_id=%s AND key='blacksmith'",(player["id"],)).fetchone()
            if not owned or int(owned["level"])<1:
                bot.answer_callback_query(q.id,"کارگاه آهنگری ساخته نشده است.",show_alert=True); return
            duplicate=conn.execute("SELECT slot FROM kok_blacksmith_products WHERE player_id=%s AND product_key=%s AND slot<>%s",(player["id"],key,slot)).fetchone()
            if duplicate:
                bot.answer_callback_query(q.id,"این محصول در جایگاه دیگری تنظیم شده است.",show_alert=True); return
            conn.execute("INSERT INTO kok_blacksmith_products(player_id,slot,product_key) VALUES(%s,%s,%s) ON CONFLICT(player_id,slot) DO UPDATE SET product_key=EXCLUDED.product_key",(player["id"],slot,key))
        cost_text="، ".join(f"{amount:,} {resource_label(res)}" for res,amount in recipe.items())
        bot.answer_callback_query(q.id,"محصول این جایگاه ذخیره شد.")
        bot.send_message(q.message.chat.id,f"✅ {label} برای جایگاه {slot} تنظیم شد.\nمواد اولیه هر نوبت: {cost_text}\nخروجی هر نوبت: {output:,} عدد")

    @bot.callback_query_handler(func=lambda q: q.data.startswith("forge:clear:"))
    def forge_clear(q):
        if membership_gate(q.message.chat.id,q.from_user.id):
            bot.answer_callback_query(q.id); return
        try: slot=int(q.data.rsplit(":",1)[1])
        except ValueError:
            bot.answer_callback_query(q.id,"جایگاه نامعتبر است.",show_alert=True); return
        with connect() as conn:
            player=conn.execute("SELECT id FROM kok_players WHERE telegram_id=%s",(q.from_user.id,)).fetchone()
            if player: conn.execute("DELETE FROM kok_blacksmith_products WHERE player_id=%s AND slot=%s",(player["id"],slot))
        bot.answer_callback_query(q.id,"جایگاه خالی شد.")
        show_forge(q.message.chat.id,q.message.message_id,q.from_user.id)

    @bot.callback_query_handler(func=lambda q: q.data.startswith("up:"))
    def upgrade(q):
        if membership_gate(q.message.chat.id,q.from_user.id):
            bot.answer_callback_query(q.id)
            return
        name=q.data[3:]
        economic_buildings = {
            "stone_factory", "wood_factory", "iron_factory", "gold_mine",
            "farm", "animal_farm", "clothes_factory", "bank",
            "coal_mine", "blacksmith",
            "iron_mine", "silver_mine", "copper_mine", "salt_mine",
            "gem_mine", "lead_mine", "stone_quarry", "marble_quarry",
        }
        try:
            if name not in economic_buildings:
                raise ValueError("این واحد در بخش توسعه اقتصادی قرار ندارد.")
            with connect() as c:
                p=c.execute("SELECT id FROM kok_players WHERE telegram_id=%s FOR UPDATE",(q.from_user.id,)).fetchone()
                if not p: raise ValueError("ابتدا قلمرو انتخاب کنید.")
                if name == "iron_factory":
                    mine=c.execute("SELECT level FROM kok_buildings WHERE player_id=%s AND key='iron_mine' FOR UPDATE",(p["id"],)).fetchone()
                    if not mine or int(mine["level"])<1:
                        raise ValueError("برای ساخت کوره آهن‌گدازی، ابتدا باید معدن آهن را بسازید.")
                if name == "blacksmith":
                    mine=c.execute("SELECT level FROM kok_buildings WHERE player_id=%s AND key='iron_mine' FOR UPDATE",(p["id"],)).fetchone()
                    if not mine or int(mine["level"])<1:
                        raise ValueError("برای ساخت کارگاه آهنگری، ابتدا باید معدن آهن را بسازید.")
                    furnace=c.execute("SELECT level FROM kok_buildings WHERE player_id=%s AND key='iron_factory' FOR UPDATE",(p["id"],)).fetchone()
                    if not furnace or int(furnace["level"])<1:
                        raise ValueError("برای ساخت کارگاه آهنگری، ابتدا باید کوره آهن‌گدازی را بسازید.")
                current=c.execute("SELECT level FROM kok_buildings WHERE player_id=%s AND key=%s FOR UPDATE",(p["id"],name)).fetchone()
                current_level=int(current["level"]) if current else 0
                if name == "bank" and current_level >= 1:
                    raise ValueError("این ساختمان فقط یک‌بار قابل ساخت است و امکان ساخت یا ارتقای مجدد ندارد.")
                costs,product,output=BUILDINGS[name]
                stock_rows=c.execute("SELECT key,amount FROM kok_resources WHERE player_id=%s",(p["id"],)).fetchall()
                stock={x["key"]:int(x["amount"]) for x in stock_rows}
                shortages=[(resource,cost-stock.get(resource,0)) for resource,cost in costs.items() if stock.get(resource,0)<cost]
                if shortages:
                    details="\n".join(
                        f"• {RESOURCE_EMOJIS.get(resource,'📦')} <b>{resource_label(resource)}</b>: کسری <b>{missing:,}</b> <i>{resource_unit(resource)}</i>"
                        for resource,missing in shortages
                    )
                    raise ValueError("منابع برای ایجاد / ارتقا کافی نیست:\n"+details)
                for resource,cost in costs.items():
                    c.execute("UPDATE kok_resources SET amount=amount-%s WHERE player_id=%s AND key=%s",(cost,p["id"],resource))
                lvl=c.execute("INSERT INTO kok_buildings(player_id,key,level) VALUES(%s,%s,1) ON CONFLICT(player_id,key) DO UPDATE SET level=kok_buildings.level+1 RETURNING level",(p["id"],name)).fetchone()["level"]
            bot.answer_callback_query(q.id,f"ارتقا به سطح {lvl} انجام شد.")
            kb=types.InlineKeyboardMarkup()
            is_mine=name in {"gold_mine","coal_mine","iron_mine","silver_mine","copper_mine","salt_mine","gem_mine","lead_mine","stone_quarry","marble_quarry"}
            kb.add(styled_button("🔙 بازگشت به "+("معادن" if is_mine else "کارگاه‌ها"),callback_data="economy:mines" if is_mine else "economy:workshops"))
            cash_per_level=BUILDING_DAILY_INCOME.get(name,0)//4
            success_text=(f"✅ <b>{html.escape(building_label(name))}</b> با موفقیت به سطح <b>{lvl}</b> رسید.\n"
                          f"🥈 درآمد نقره در هر ۶ ساعت: <b>+{cash_per_level*lvl:,}</b> <i>سکه نقره</i>\n"
                          f"🪙 درآمد طلا در هر ۶ ساعت: <b>+{(cash_per_level//10)*lvl:,}</b> <i>سکه طلا</i>")
            if product != "money":
                success_text += f"\n🏭 تولید در هر ۶ ساعت: <b>+{output*lvl:,}</b> <i>{unit_count_unit(product) if product in UNIT_EMOJIS else resource_unit(product)}</i>"
            bot.edit_message_text(success_text,q.message.chat.id,q.message.message_id,reply_markup=kb,parse_mode="HTML")
        except Exception as e:
            message=str(e)
            if message.startswith("منابع برای ایجاد / ارتقا کافی نیست:"):
                bot.answer_callback_query(q.id,"منابع کافی نیست؛ جزئیات کسری در پیام نمایش داده می‌شود.",show_alert=True)
                try:
                    bot.send_message(q.message.chat.id,"⚠️ <b>منابع موردنیاز تأمین نشده است</b>\n"+message.split("\n",1)[1],parse_mode="HTML")
                except Exception:
                    pass
            else:
                bot.answer_callback_query(q.id,message[:180],show_alert=True)
    def trade_resource_keyboard(prefix, user_id, page_title, exclude_key=None):
        with connect() as conn:
            player=conn.execute("SELECT id FROM kok_players WHERE telegram_id=%s",(user_id,)).fetchone()
            stock={x["key"]:int(x["amount"]) for x in conn.execute("SELECT key,amount FROM kok_resources WHERE player_id=%s",(player["id"],)).fetchall()} if player else {}
        kb=types.InlineKeyboardMarkup(row_width=2)
        for i in range(0,len(TRADE_GOODS),2):
            pair=TRADE_GOODS[i:i+2]
            pair=tuple(key for key in pair if key != exclude_key)
            if pair:
                kb.row(*[styled_button(f"{RESOURCE_EMOJIS.get(k,'📦')} {resource_label(k)}",callback_data=f"{prefix}:{k}") for k in pair])
        kb.add(styled_button("🔙 لغو و بازگشت به بازار",callback_data="trade:cancel"))
        return kb,stock

    @bot.callback_query_handler(func=lambda q: q.data == "trade:new")
    def trade_new(q):
        if membership_gate(q.message.chat.id,q.from_user.id):
            bot.answer_callback_query(q.id); return
        with connect() as conn:
            me=conn.execute("SELECT id FROM kok_players WHERE telegram_id=%s",(q.from_user.id,)).fetchone()
            targets=conn.execute("SELECT id,realm FROM kok_players WHERE id<>%s ORDER BY realm LIMIT 40",(me["id"],)).fetchall() if me else []
        if not me:
            bot.answer_callback_query(q.id,"ابتدا قلمرو خود را ثبت کنید.",show_alert=True); return
        if not targets:
            bot.answer_callback_query(q.id,"هنوز قلمرو دیگری برای مبادله ثبت نشده است.",show_alert=True); return
        kb=types.InlineKeyboardMarkup(row_width=2)
        for target in targets:
            kb.add(styled_button("🏰 "+target["realm"],callback_data="trade:target:"+str(target["id"])))
        kb.add(styled_button("🔙 بازگشت به بازار",callback_data="g:market"))
        bot.answer_callback_query(q.id)
        bot.edit_message_text("<b>🤝 انتخاب قلمرو طرف مبادله</b>\nقلمرویی را انتخاب کنید که می‌خواهید پیشنهاد کالا برایش بفرستید.",q.message.chat.id,q.message.message_id,reply_markup=kb,parse_mode="HTML")

    @bot.callback_query_handler(func=lambda q: q.data.startswith("trade:target:"))
    def trade_target(q):
        try: target_id=int(q.data.rsplit(":",1)[1])
        except ValueError:
            bot.answer_callback_query(q.id,"قلمرو نامعتبر است.",show_alert=True); return
        with connect() as conn:
            me=conn.execute("SELECT id FROM kok_players WHERE telegram_id=%s",(q.from_user.id,)).fetchone()
            target=conn.execute("SELECT id,realm FROM kok_players WHERE id=%s",(target_id,)).fetchone()
        if not me or not target or me["id"]==target_id:
            bot.answer_callback_query(q.id,"قلمرو مقصد معتبر نیست.",show_alert=True); return
        TRADE_WAITING[q.from_user.id]={"step":"give_qty","target_id":target_id}
        kb,stock=trade_resource_keyboard("trade:give",q.from_user.id,"کالای ارسالی")
        bot.answer_callback_query(q.id)
        bot.edit_message_text(f"🏰 <b>مقصد: {html.escape(target['realm'])}</b>\n\n<b>📦 کالایی را که می‌دهید انتخاب کنید</b>",q.message.chat.id,q.message.message_id,reply_markup=kb,parse_mode="HTML")

    @bot.callback_query_handler(func=lambda q: q.data.startswith("trade:give:"))
    def trade_give_resource(q):
        key=q.data.rsplit(":",1)[1]
        state=TRADE_WAITING.get(q.from_user.id)
        if not state or state.get("step")!="give_qty" or key not in TRADE_GOODS:
            bot.answer_callback_query(q.id,"این مرحله منقضی شده است؛ دوباره پیشنهاد بسازید.",show_alert=True); return
        state["give_resource"]=key
        state["step"]="give_amount"
        bot.answer_callback_query(q.id)
        bot.send_message(q.message.chat.id,f"📦 چه تعداد <b>{html.escape(resource_label(key))}</b> برای مبادله می‌دهید؟\nفقط عدد را ارسال کنید.",parse_mode="HTML")

    @bot.callback_query_handler(func=lambda q: q.data.startswith("trade:want:"))
    def trade_want_resource(q):
        key=q.data.rsplit(":",1)[1]
        state=TRADE_WAITING.get(q.from_user.id)
        if not state or state.get("step")!="want_resource" or key not in TRADE_GOODS or key==state.get("give_resource"):
            bot.answer_callback_query(q.id,"کالای درخواستی باید با کالای ارسالی متفاوت باشد.",show_alert=True); return
        state["want_resource"]=key
        state["step"]="want_amount"
        bot.answer_callback_query(q.id)
        bot.send_message(q.message.chat.id,f"📦 در برابر آن چه تعداد <b>{html.escape(resource_label(key))}</b> می‌خواهید؟\nفقط عدد را ارسال کنید.",parse_mode="HTML")

    @bot.callback_query_handler(func=lambda q: q.data == "trade:send")
    def trade_send_offer(q):
        state=TRADE_WAITING.get(q.from_user.id)
        if not state or state.get("step")!="confirm":
            bot.answer_callback_query(q.id,"پیشنهاد آماده نیست؛ دوباره اقدام کنید.",show_alert=True); return
        try:
            with connect() as conn:
                sender=conn.execute("SELECT id,realm,display_name FROM kok_players WHERE telegram_id=%s FOR UPDATE",(q.from_user.id,)).fetchone()
                target=conn.execute("SELECT id,telegram_id,realm FROM kok_players WHERE id=%s",(state["target_id"],)).fetchone()
                if not sender or not target or sender["id"]==target["id"]:
                    raise ValueError("قلمرو مقصد دیگر معتبر نیست.")
                stock=conn.execute("SELECT amount FROM kok_resources WHERE player_id=%s AND key=%s FOR UPDATE",(sender["id"],state["give_resource"])).fetchone()
                if not stock or int(stock["amount"])<state["give_quantity"]:
                    raise ValueError("موجودی کالای ارسالی برای ثبت پیشنهاد کافی نیست.")
                if state["give_resource"] == state["want_resource"]:
                    raise ValueError("کالای ارسالی و درخواستی نمی‌توانند یکسان باشند.")
                offer=conn.execute("""INSERT INTO kok_trade_offers(proposer_id,target_id,give_resource,give_quantity,want_resource,want_quantity)
                    VALUES(%s,%s,%s,%s,%s,%s) RETURNING id""",(sender["id"],target["id"],state["give_resource"],state["give_quantity"],state["want_resource"],state["want_quantity"])).fetchone()
            TRADE_WAITING.pop(q.from_user.id,None)
            text=(f"📨 <b>پیشنهاد مبادله جدید</b>\n🏰 از: <b>{html.escape(sender['realm'])}</b>\n"
                  f"📤 ارائه می‌دهد: <b>{state['give_quantity']:,}</b> {html.escape(resource_label(state['give_resource']))}\n"
                  f"📥 درخواست دارد: <b>{state['want_quantity']:,}</b> {html.escape(resource_label(state['want_resource']))}\n\n"
                  "با پذیرش، هر دو کالا به‌صورت هم‌زمان منتقل می‌شوند.")
            kb=types.InlineKeyboardMarkup(row_width=2)
            kb.row(styled_button("✅ پذیرش مبادله",callback_data="trade:accept:"+str(offer["id"])),styled_button("❌ رد پیشنهاد",callback_data="trade:reject:"+str(offer["id"])))
            kb.add(styled_button("🔙 بازگشت به بازار",callback_data="g:market"))
            try:
                bot.send_message(int(target["telegram_id"]),text,reply_markup=kb,parse_mode="HTML")
                bot.send_message(q.message.chat.id,"✅ پیشنهاد مبادله برای فرمانروای مقصد ارسال شد.")
            except Exception:
                logging.exception("Could not notify trade offer recipient")
                bot.send_message(q.message.chat.id,"✅ پیشنهاد ثبت شد؛ اما اطلاع‌رسانی خصوصی به مقصد ناموفق بود. پیشنهاد در بخش بازار او نیز نمایش داده می‌شود.")
            bot.answer_callback_query(q.id,"پیشنهاد ثبت شد.")
            sender_kb=types.InlineKeyboardMarkup()
            sender_kb.add(styled_button("🔙 بازگشت به بازار",callback_data="g:market"))
            bot.edit_message_text("✅ <b>پیشنهاد مبادله ثبت شد</b>\nپس از پذیرش طرف مقابل، انتقال هر دو کالا انجام می‌شود.",q.message.chat.id,q.message.message_id,reply_markup=sender_kb,parse_mode="HTML")
        except Exception as exc:
            bot.answer_callback_query(q.id,str(exc)[:180],show_alert=True)

    @bot.callback_query_handler(func=lambda q: q.data.startswith("trade:accept:"))
    def trade_accept(q):
        try: offer_id=int(q.data.rsplit(":",1)[1])
        except ValueError:
            bot.answer_callback_query(q.id,"شناسه پیشنهاد نامعتبر است.",show_alert=True); return
        try:
            with connect() as conn:
                offer=conn.execute("SELECT * FROM kok_trade_offers WHERE id=%s FOR UPDATE",(offer_id,)).fetchone()
                if not offer or offer["status"]!="pending":
                    raise ValueError("این پیشنهاد دیگر فعال نیست.")
                players=conn.execute("SELECT id,telegram_id,realm FROM kok_players WHERE id=ANY(%s) ORDER BY id FOR UPDATE",([offer["proposer_id"],offer["target_id"]],)).fetchall()
                by_id={int(x["id"]):x for x in players}
                if q.from_user.id!=int(by_id[int(offer["target_id"])]["telegram_id"]):
                    raise ValueError("فقط فرمانروای مقصد می‌تواند پیشنهاد را بپذیرد.")
                keys=[offer["give_resource"],offer["want_resource"]]
                stocks=conn.execute("SELECT player_id,key,amount FROM kok_resources WHERE player_id=ANY(%s) AND key=ANY(%s) ORDER BY player_id,key FOR UPDATE",([offer["proposer_id"],offer["target_id"]],keys)).fetchall()
                stock_map={(int(x["player_id"]),x["key"]):int(x["amount"]) for x in stocks}
                give_have=stock_map.get((int(offer["proposer_id"]),offer["give_resource"]),0)
                want_have=stock_map.get((int(offer["target_id"]),offer["want_resource"]),0)
                insufficient = give_have<int(offer["give_quantity"]) or want_have<int(offer["want_quantity"])
                if insufficient:
                    conn.execute("UPDATE kok_trade_offers SET status='expired',decided_at=now() WHERE id=%s",(offer_id,))
                else:
                    conn.execute("UPDATE kok_resources SET amount=amount-%s WHERE player_id=%s AND key=%s",(offer["give_quantity"],offer["proposer_id"],offer["give_resource"]))
                    conn.execute("UPDATE kok_resources SET amount=amount-%s WHERE player_id=%s AND key=%s",(offer["want_quantity"],offer["target_id"],offer["want_resource"]))
                    conn.execute("INSERT INTO kok_resources(player_id,key,amount) VALUES(%s,%s,%s) ON CONFLICT(player_id,key) DO UPDATE SET amount=kok_resources.amount+EXCLUDED.amount",(offer["proposer_id"],offer["want_resource"],offer["want_quantity"]))
                    conn.execute("INSERT INTO kok_resources(player_id,key,amount) VALUES(%s,%s,%s) ON CONFLICT(player_id,key) DO UPDATE SET amount=kok_resources.amount+EXCLUDED.amount",(offer["target_id"],offer["give_resource"],offer["give_quantity"]))
                    conn.execute("UPDATE kok_trade_offers SET status='accepted',decided_at=now() WHERE id=%s",(offer_id,))
                sender=by_id[int(offer["proposer_id"])]
                target=by_id[int(offer["target_id"])]
            if insufficient:
                raise ValueError("موجودی یکی از دو قلمرو برای انجام مبادله کافی نیست؛ پیشنهاد منقضی شد.")
            publish_international(bot,f"💱 <b>مبادله اقتصادی انجام شد</b>\n🏰 {html.escape(sender['realm'])} و {html.escape(target['realm'])}\n📦 {offer['give_quantity']:,} {html.escape(resource_label(offer['give_resource']))} در برابر {offer['want_quantity']:,} {html.escape(resource_label(offer['want_resource']))} مبادله شد.")
            bot.send_message(int(sender["telegram_id"]),f"✅ پیشنهاد مبادله شما با قلمرو <b>{html.escape(target['realm'])}</b> پذیرفته شد و کالاها منتقل شدند.",parse_mode="HTML")
            bot.send_message(int(target["telegram_id"]),f"✅ مبادله با قلمرو <b>{html.escape(sender['realm'])}</b> انجام شد و کالاها به انبار شما افزوده شدند.",parse_mode="HTML")
            bot.answer_callback_query(q.id,"مبادله با موفقیت انجام شد.")
            try: bot.edit_message_reply_markup(q.message.chat.id,q.message.message_id,reply_markup=None)
            except Exception: pass
        except Exception as exc:
            bot.answer_callback_query(q.id,str(exc)[:180],show_alert=True)

    @bot.callback_query_handler(func=lambda q: q.data.startswith("trade:reject:"))
    def trade_reject(q):
        try: offer_id=int(q.data.rsplit(":",1)[1])
        except ValueError:
            bot.answer_callback_query(q.id,"شناسه پیشنهاد نامعتبر است.",show_alert=True); return
        with connect() as conn:
            row=conn.execute("""UPDATE kok_trade_offers t SET status='rejected',decided_at=now()
                FROM kok_players p WHERE t.id=%s AND t.status='pending' AND t.target_id=p.id AND p.telegram_id=%s
                RETURNING t.proposer_id,t.give_resource,t.give_quantity,t.want_resource,t.want_quantity""",(offer_id,q.from_user.id)).fetchone()
            if not row:
                bot.answer_callback_query(q.id,"پیشنهاد پیدا نشد یا اجازه رد آن را ندارید.",show_alert=True); return
            sender=conn.execute("SELECT telegram_id,realm FROM kok_players WHERE id=%s",(row["proposer_id"],)).fetchone()
            target=conn.execute("SELECT realm FROM kok_players WHERE telegram_id=%s",(q.from_user.id,)).fetchone()
        try: bot.send_message(int(sender["telegram_id"]),f"❌ پیشنهاد مبادله شما از سوی قلمرو <b>{html.escape(target['realm'])}</b> رد شد.",parse_mode="HTML")
        except Exception: pass
        bot.answer_callback_query(q.id,"پیشنهاد رد شد.")
        try: bot.edit_message_reply_markup(q.message.chat.id,q.message.message_id,reply_markup=None)
        except Exception: pass

    @bot.callback_query_handler(func=lambda q: q.data.startswith("trade:withdraw:"))
    def trade_withdraw(q):
        try: offer_id=int(q.data.rsplit(":",1)[1])
        except ValueError:
            bot.answer_callback_query(q.id,"شناسه پیشنهاد نامعتبر است.",show_alert=True); return
        with connect() as conn:
            row=conn.execute("""UPDATE kok_trade_offers t SET status='cancelled',decided_at=now()
                FROM kok_players p WHERE t.id=%s AND t.status='pending' AND t.proposer_id=p.id AND p.telegram_id=%s
                RETURNING t.target_id""",(offer_id,q.from_user.id)).fetchone()
            if not row:
                bot.answer_callback_query(q.id,"فقط فرستنده می‌تواند پیشنهاد فعال را لغو کند.",show_alert=True); return
        bot.answer_callback_query(q.id,"پیشنهاد لغو شد.")
        try: bot.edit_message_reply_markup(q.message.chat.id,q.message.message_id,reply_markup=None)
        except Exception: pass

    @bot.callback_query_handler(func=lambda q: q.data == "trade:cancel")
    def trade_cancel(q):
        TRADE_WAITING.pop(q.from_user.id,None)
        bot.answer_callback_query(q.id,"فرآیند مبادله لغو شد.")
        main(q.message.chat.id,q.from_user.id,q.message.message_id)

    @bot.message_handler(func=lambda m: bool(m.text) and m.from_user.id in TRADE_WAITING, content_types=["text"])
    def trade_amount_input(m):
        state=TRADE_WAITING.get(m.from_user.id)
        if not state: return
        raw=m.text.strip().replace(",","").replace("٬","")
        try: amount=int(raw)
        except ValueError:
            bot.send_message(m.chat.id,"⚠️ فقط عدد صحیح مثبت ارسال کنید.")
            return
        if amount<1 or amount>1_000_000_000:
            bot.send_message(m.chat.id,"⚠️ مقدار باید بین ۱ تا یک میلیارد باشد.")
            return
        if state["step"]=="give_amount":
            with connect() as conn:
                player=conn.execute("SELECT id FROM kok_players WHERE telegram_id=%s",(m.from_user.id,)).fetchone()
                stock=conn.execute("SELECT amount FROM kok_resources WHERE player_id=%s AND key=%s",(player["id"],state["give_resource"])).fetchone() if player else None
            if not stock or int(stock["amount"])<amount:
                bot.send_message(m.chat.id,"⚠️ این مقدار از موجودی فعلی شما بیشتر است؛ مقدار کمتری وارد کنید.")
                return
            state["give_quantity"]=amount
            state["step"]="want_resource"
            kb,stock=trade_resource_keyboard("trade:want",m.from_user.id,"کالای درخواستی",exclude_key=state["give_resource"])
            bot.send_message(m.chat.id,"📥 <b>اکنون کالایی را که در برابر آن می‌خواهید انتخاب کنید.</b>",reply_markup=kb,parse_mode="HTML")
        elif state["step"]=="want_amount":
            state["want_quantity"]=amount
            state["step"]="confirm"
            with connect() as conn:
                target=conn.execute("SELECT realm FROM kok_players WHERE id=%s",(state["target_id"],)).fetchone()
            summary=(f"📜 <b>بررسی پیشنهاد مبادله</b>\n🏰 مقصد: <b>{html.escape(target['realm'] if target else 'نامشخص')}</b>\n"
                     f"📤 می‌دهید: <b>{state['give_quantity']:,}</b> {html.escape(resource_label(state['give_resource']))}\n"
                     f"📥 می‌خواهید: <b>{state['want_quantity']:,}</b> {html.escape(resource_label(state['want_resource']))}\n\n"
                     "با ثبت پیشنهاد، کالا هنوز از انبار شما کم نمی‌شود؛ انتقال فقط پس از پذیرش مقصد انجام خواهد شد.")
            kb=types.InlineKeyboardMarkup(row_width=2)
            kb.row(styled_button("📨 ثبت پیشنهاد",callback_data="trade:send"),styled_button("❌ لغو",callback_data="trade:cancel"))
            bot.send_message(m.chat.id,summary,reply_markup=kb,parse_mode="HTML")

    @bot.callback_query_handler(func=lambda q: q.data.startswith("msg:cancel"))
    def cancel_diplomacy_message(q):
        MESSAGE_WAITING.pop(q.from_user.id, None)
        bot.answer_callback_query(q.id, "ارسال پیام لغو شد.")
        main(q.message.chat.id, q.from_user.id, q.message.message_id)

    @bot.callback_query_handler(func=lambda q: q.data.startswith("msg:private:"))
    def begin_private_diplomacy_message(q):
        if membership_gate(q.message.chat.id, q.from_user.id):
            bot.answer_callback_query(q.id)
            return
        try:
            target_id = int(q.data.rsplit(":", 1)[1])
            with connect() as conn:
                sender = conn.execute("SELECT id,realm,display_name FROM kok_players WHERE telegram_id=%s", (q.from_user.id,)).fetchone()
                target = conn.execute("SELECT id,telegram_id,realm,display_name FROM kok_players WHERE id=%s", (target_id,)).fetchone()
            if not sender or not target or sender['id'] == target['id']:
                bot.answer_callback_query(q.id, "قلمرو مقصد معتبر نیست.", show_alert=True)
                return
            MESSAGE_WAITING[q.from_user.id] = {"mode": "private", "target_id": target_id}
            kb = types.InlineKeyboardMarkup()
            kb.add(styled_button("🔙 لغو و بازگشت", callback_data="msg:cancel"))
            bot.answer_callback_query(q.id)
            bot.send_message(q.message.chat.id, f"📨 پیام خصوصی برای <b>{html.escape(target['realm'])}</b>\nمتن پیام خود را ارسال کنید. این پیام فقط به فرمانروای همین قلمرو فرستاده می‌شود.", reply_markup=kb, parse_mode="HTML")
        except Exception:
            logging.exception("Could not start private diplomacy message")
            bot.answer_callback_query(q.id, "شروع پیام خصوصی ناموفق بود.", show_alert=True)

    @bot.callback_query_handler(func=lambda q: q.data == "msg:international")
    def begin_international_message(q):
        if membership_gate(q.message.chat.id, q.from_user.id):
            bot.answer_callback_query(q.id)
            return
        with connect() as conn:
            sender = conn.execute("SELECT id,realm FROM kok_players WHERE telegram_id=%s", (q.from_user.id,)).fetchone()
            channel = conn.execute("SELECT value FROM kok_settings WHERE key='international_channel_id'").fetchone()
        if not sender:
            bot.answer_callback_query(q.id, "ابتدا قلمرو خود را ثبت کنید.", show_alert=True)
            return
        if not channel or not str(channel['value']).strip():
            bot.answer_callback_query(q.id, "کانال بین‌المللی هنوز در پنل مدیریت تنظیم نشده است.", show_alert=True)
            return
        MESSAGE_WAITING[q.from_user.id] = {"mode": "international"}
        kb = types.InlineKeyboardMarkup()
        kb.add(styled_button("🔙 لغو و بازگشت", callback_data="msg:cancel"))
        bot.answer_callback_query(q.id)
        bot.send_message(q.message.chat.id, "📢 <b>پیام بین‌المللی</b>\nمتن اطلاعیه یا پیام عمومی خود را بفرستید. این پیام با نام قلمرو شما در کانال مشترک منتشر می‌شود.", reply_markup=kb, parse_mode="HTML")

    @bot.message_handler(func=lambda m: bool(m.text) and m.from_user.id in MESSAGE_WAITING, content_types=["text"])
    def send_diplomacy_message(m):
        state = MESSAGE_WAITING.pop(m.from_user.id, None)
        if not state:
            return
        body = m.text.strip()
        if not body or len(body) > 3000:
            bot.send_message(m.chat.id, "⚠️ متن پیام باید بین ۱ تا ۳۰۰۰ نویسه باشد. دوباره از منوی دیپلماسی اقدام کنید.")
            return
        with connect() as conn:
            sender = conn.execute("SELECT id,realm,display_name FROM kok_players WHERE telegram_id=%s", (m.from_user.id,)).fetchone()
            target = None
            if state['mode'] == 'private':
                target = conn.execute("SELECT telegram_id,realm,display_name FROM kok_players WHERE id=%s", (state['target_id'],)).fetchone()
        if not sender:
            bot.send_message(m.chat.id, "قلمرو فرستنده پیدا نشد.")
            return
        safe_body = html.escape(body)
        if state['mode'] == 'private':
            if not target:
                bot.send_message(m.chat.id, "قلمرو مقصد دیگر در دسترس نیست.")
                return
            outgoing = ("📨 <b>پیام خصوصی دیپلماتیک</b>\n"
                        f"🏰 فرستنده: <b>{html.escape(sender['realm'])}</b>\n"
                        f"👑 فرمانروا: {html.escape(sender['display_name'])}\n\n{safe_body}")
            try:
                bot.send_message(int(target['telegram_id']), outgoing, parse_mode="HTML", disable_web_page_preview=True)
                bot.send_message(m.chat.id, f"✅ پیام خصوصی فقط برای فرمانروای <b>{html.escape(target['realm'])}</b> ارسال شد.", parse_mode="HTML")
            except Exception:
                logging.exception("Private diplomacy delivery failed to target player")
                bot.send_message(m.chat.id, "❌ ارسال پیام انجام نشد. ممکن است فرمانروای مقصد هنوز ربات را شروع نکرده یا ربات را مسدود کرده باشد.")
        else:
            outgoing = ("📢 <b>پیام بین‌المللی</b>\n"
                        f"🏰 قلمرو فرستنده: <b>{html.escape(sender['realm'])}</b>\n"
                        f"👑 فرمانروا: {html.escape(sender['display_name'])}\n\n{safe_body}")
            if publish_international(bot, outgoing):
                bot.send_message(m.chat.id, "✅ پیام شما در کانال بین‌المللی بازی منتشر شد.")
            else:
                bot.send_message(m.chat.id, "❌ انتشار پیام انجام نشد. تنظیم کانال و دسترسی انتشار ربات را در پنل بررسی کنید.")

    @bot.callback_query_handler(func=lambda q: q.data.startswith("campaign:choose:"))
    def choose_campaign_area(q):
        if membership_gate(q.message.chat.id,q.from_user.id):
            bot.answer_callback_query(q.id); return
        target=int(q.data.split(":")[2])
        with connect() as c:
            player=c.execute("SELECT id FROM kok_players WHERE telegram_id=%s",(q.from_user.id,)).fetchone()
            target_player=c.execute("SELECT id,realm FROM kok_players WHERE id=%s",(target,)).fetchone()
        if not player or not target_player:
            bot.answer_callback_query(q.id,"قلمرو پیدا نشد.",show_alert=True); return
        realm_id=next((rid for rid,info in REALM_BY_ID.items() if info["name"]==target_player["realm"]),None)
        areas=areas_for(realm_id) if realm_id else []
        if not areas:
            bot.answer_callback_query(q.id,"اطلاعات نواحی این قلمرو در دسترس نیست.",show_alert=True); return
        kb=types.InlineKeyboardMarkup(row_width=1)
        for area in areas:
            kb.add(styled_button("🗺️ "+area["name"]+" · "+TERRAIN_LABELS.get(area["terrain"],"ناهمگون"),
                                 callback_data=f"campaign:area:{target}:{area['id'].split(':')[-1]}"))
        kb.add(styled_button("🔙 بازگشت به عملیات نظامی",callback_data="g:operations"))
        bot.answer_callback_query(q.id)
        bot.edit_message_text(
            f"🗺️ <b>انتخاب ناحیه لشگرکشی</b>\nقلمرو مقصد: <b>{html.escape(target_player['realm'])}</b>\n"
            "نواحی فعلی تقسیم‌بندی عملیاتی تقریبی‌اند و مرز اداری قطعی تاریخی نیستند.",
            q.message.chat.id,q.message.message_id,reply_markup=kb,parse_mode="HTML")

    @bot.callback_query_handler(func=lambda q: q.data.startswith("campaign:area:"))
    def create_campaign_from_area(q):
        if membership_gate(q.message.chat.id,q.from_user.id):
            bot.answer_callback_query(q.id); return
        _,_,target_raw,area_key=q.data.split(":",3)
        target=int(target_raw)
        with connect() as c:
            player=c.execute("SELECT id FROM kok_players WHERE telegram_id=%s",(q.from_user.id,)).fetchone()
            target_player=c.execute("SELECT id,realm FROM kok_players WHERE id=%s",(target,)).fetchone()
            if not player or not target_player:
                bot.answer_callback_query(q.id,"قلمرو پیدا نشد.",show_alert=True); return
            realm_id=next((rid for rid,info in REALM_BY_ID.items() if info["name"]==target_player["realm"]),None)
            if not realm_id or not any(a["id"]==f"{realm_id}:{area_key}" for a in areas_for(realm_id)):
                bot.answer_callback_query(q.id,"ناحیه انتخاب‌شده معتبر نیست.",show_alert=True); return
            try:
                campaign_id=create_campaign(c,int(player["id"]),target,realm_id,area_key)
            except ValueError as exc:
                bot.answer_callback_query(q.id,str(exc),show_alert=True); return
        kb=types.InlineKeyboardMarkup(row_width=1)
        for pct in (25,50,100):
            kb.add(styled_button(f"⚔️ اعزام {pct}٪ از نیروهای رزمی و تجهیزات",callback_data=f"campaign:launch:{campaign_id}:{pct}"))
        kb.add(styled_button("🔙 بازگشت به انتخاب ناحیه",callback_data=f"campaign:choose:{target}"))
        bot.answer_callback_query(q.id,"طرح لشگرکشی ثبت شد.")
        bot.edit_message_text(
            f"⚔️ <b>آماده‌سازی لشگرکشی #{campaign_id}</b>\n"
            f"مقصد: <b>{html.escape(target_player['realm'])}</b>\n"
            f"ناحیه: <b>{html.escape(next(a['name'] for a in areas_for(realm_id) if a['id']==f'{realm_id}:{area_key}'))}</b>\n\n"
            "درصد اعزام را انتخاب کنید. نیرو و تجهیزات فقط پس از تأیید اعزام از انبار کسر می‌شوند؛ آذوقه نیز همراه سپاه ارسال می‌شود.",
            q.message.chat.id,q.message.message_id,reply_markup=kb,parse_mode="HTML")

    @bot.callback_query_handler(func=lambda q: q.data.startswith("campaign:launch:"))
    def launch_campaign_callback(q):
        if membership_gate(q.message.chat.id,q.from_user.id):
            bot.answer_callback_query(q.id); return
        _,_,campaign_raw,pct_raw=q.data.split(":")
        campaign_id,pct=int(campaign_raw),int(pct_raw)
        try:
            with connect() as c:
                player=c.execute("SELECT id,realm FROM kok_players WHERE telegram_id=%s",(q.from_user.id,)).fetchone()
                if not player:
                    bot.answer_callback_query(q.id,"قلمرو ثبت نشده است.",show_alert=True); return
                launched=launch_campaign(c,campaign_id,int(player["id"]),pct)
                campaign=c.execute(
                    "SELECT c.*,d.telegram_id defender_tg,d.realm defender_realm FROM kok_war_campaigns c "
                    "JOIN kok_players d ON d.id=c.defender_id WHERE c.id=%s",(campaign_id,)).fetchone()
        except ValueError as exc:
            bot.answer_callback_query(q.id,str(exc),show_alert=True); return
        defense_kb=types.InlineKeyboardMarkup(row_width=3)
        fronts=(("core","مرکز"),("north","شمال"),("south","جنوب"),("east","شرق"),("west","غرب"))
        for front_key,front_label in fronts:
            for defense_pct in (25,50,100):
                defense_kb.add(styled_button(f"🛡️ {front_label} · {defense_pct}٪",callback_data=f"defend:{campaign_id}:{front_key}:{defense_pct}"))
        defense_kb.add(styled_button("🔙 بازگشت به قلمرو من",callback_data="g:realm"))
        try:
            bot.send_message(int(campaign["defender_tg"]),
                f"🚨 <b>گزارش دیده‌بانان مرزی</b>\nسپاه {html.escape(player['realm'])} به سوی ناحیه شما حرکت کرده است.\n"
                f"⏳ زمان تخمینی رسیدن: <b>{launched['days']} روز درون‌بازی</b>\n"
                "برای دفاع، میزان نیروهای رزمی مستقر را انتخاب کنید.",
                reply_markup=defense_kb,parse_mode="HTML")
        except Exception:
            logging.exception("Could not notify defender about incoming campaign %s",campaign_id)
        publish_international(bot,
            f"🛡️ <b>خبر لشگرکشی</b>\nسپاه {html.escape(player['realm'])} به سوی یکی از نواحی قلمرو {html.escape(campaign['defender_realm'])} حرکت کرد.")
        bot.answer_callback_query(q.id,"لشگرکشی آغاز شد؛ نیرو، تجهیزات و آذوقه از انبار کسر شدند.",show_alert=True)
        kb=types.InlineKeyboardMarkup()
        kb.add(styled_button("⚔️ مشاهده عملیات نظامی",callback_data="g:operations"))
        kb.add(styled_button("🔙 بازگشت به قلمرو من",callback_data="g:realm"))
        bot.edit_message_text(
            f"🚩 <b>سپاه در راه است</b>\nشناسه لشگرکشی: <code>#{campaign_id}</code>\n"
            f"⏳ زمان تخمینی حرکت: <b>{launched['days']} روز درون‌بازی</b>\n"
            f"🪖 تعداد نیرو: <b>{sum(launched['units'].values()):,}</b>\n"
            f"🌾 آذوقه همراه: <b>{launched['food']:,}</b>\n"
            "نتیجه نبرد پس از رسیدن سپاه و اجرای پردازش زمان‌بندی‌شده ثبت می‌شود.",
            q.message.chat.id,q.message.message_id,reply_markup=kb,parse_mode="HTML")

    @bot.callback_query_handler(func=lambda q: q.data.startswith("defend:"))
    def defend_campaign_callback(q):
        if membership_gate(q.message.chat.id,q.from_user.id):
            bot.answer_callback_query(q.id); return
        _,campaign_raw,front_key,pct_raw=q.data.split(":")
        try:
            with connect() as c:
                player=c.execute("SELECT id,realm FROM kok_players WHERE telegram_id=%s",(q.from_user.id,)).fetchone()
                if not player:
                    bot.answer_callback_query(q.id,"قلمرو ثبت نشده است.",show_alert=True); return
                forces=set_defense(c,int(campaign_raw),int(player["id"]),int(pct_raw),front_key)
        except ValueError as exc:
            bot.answer_callback_query(q.id,str(exc),show_alert=True); return
        bot.answer_callback_query(q.id,"آرایش دفاعی ثبت شد.")
        bot.edit_message_text(
            f"🛡️ <b>آرایش دفاعی ثبت شد</b>\nموضع: <b>{front_key}</b>\nنیروهای مستقر: <b>{sum(forces.values()):,}</b>\n"
            "نیروها تا پایان نبرد در موضع دفاعی باقی می‌مانند.",
            q.message.chat.id,q.message.message_id,parse_mode="HTML")

    @bot.callback_query_handler(func=lambda q: q.data.startswith("war:"))
    def declare_war(q):
        if membership_gate(q.message.chat.id,q.from_user.id):
            bot.answer_callback_query(q.id)
            return
        target=int(q.data.split(":",1)[1])
        with connect() as c:
            player=c.execute("SELECT id,realm FROM kok_players WHERE telegram_id=%s",(q.from_user.id,)).fetchone()
            if not player:
                bot.answer_callback_query(q.id,"ابتدا قلمرو خود را ثبت کنید.",show_alert=True); return
            if target==player["id"]:
                bot.answer_callback_query(q.id,"نمی‌توانید به قلمرو خود اعلام جنگ کنید.",show_alert=True); return
            target_player=c.execute("SELECT id,realm,telegram_id FROM kok_players WHERE id=%s",(target,)).fetchone()
            if not target_player:
                bot.answer_callback_query(q.id,"قلمرو هدف پیدا نشد.",show_alert=True); return
            c.execute("INSERT INTO kok_relations(from_player,to_player,kind,status) VALUES(%s,%s,'war','active') ON CONFLICT(from_player,to_player,kind) DO UPDATE SET status='active'",(player["id"],target))
        publish_international(bot, f"⚔️ <b>خبر فوری جنگ</b>\n🏰 {html.escape(player['realm'])} علیه {html.escape(target_player['realm'])} اعلام جنگ کرد.")
        try:
            bot.send_message(int(target_player['telegram_id']), f"⚔️ <b>اعلام جنگ</b>\nقلمرو <b>{html.escape(player['realm'])}</b> علیه قلمرو شما اعلام جنگ کرد.", parse_mode="HTML")
        except Exception:
            logging.info("Could not privately notify defender about war declaration")
        bot.answer_callback_query(q.id,"اعلام جنگ ثبت شد؛ اکنون ناحیه لشگرکشی را انتخاب کنید.",show_alert=True)
        realm_id=next((rid for rid,info in REALM_BY_ID.items() if info["name"]==target_player["realm"]),None)
        areas=areas_for(realm_id) if realm_id else []
        area_kb=types.InlineKeyboardMarkup(row_width=1)
        for area in areas:
            area_kb.add(styled_button("🗺️ "+area["name"],callback_data=f"campaign:area:{target}:{area['id'].split(':')[-1]}"))
        area_kb.add(styled_button("🔙 بازگشت به عملیات نظامی",callback_data="g:operations"))
        bot.edit_message_text(
            f"⚔️ <b>اعلام جنگ ثبت شد</b>\nقلمرو مقصد: <b>{html.escape(target_player['realm'])}</b>\n"
            "برای آغاز لشگرکشی، ناحیه هدف را انتخاب کنید. نواحی عملیاتی تقریبی هستند.",
            q.message.chat.id,q.message.message_id,reply_markup=area_kb,parse_mode="HTML")

    @bot.callback_query_handler(func=lambda q: q.data.startswith("peace:"))
    def declare_peace(q):
        if membership_gate(q.message.chat.id,q.from_user.id):
            bot.answer_callback_query(q.id)
            return
        target=int(q.data.split(":",1)[1])
        with connect() as c:
            player=c.execute("SELECT id,realm FROM kok_players WHERE telegram_id=%s",(q.from_user.id,)).fetchone()
            if not player:
                bot.answer_callback_query(q.id,"قلمرو ثبت نشده است.",show_alert=True); return
            target_player=c.execute("SELECT id,realm,telegram_id FROM kok_players WHERE id=%s",(target,)).fetchone()
            if not target_player:
                bot.answer_callback_query(q.id,"قلمرو مقصد پیدا نشد.",show_alert=True); return
            ended=c.execute("UPDATE kok_relations SET status='ended' WHERE kind='war' AND status='active' AND ((from_player=%s AND to_player=%s) OR (from_player=%s AND to_player=%s)) RETURNING id",(player["id"],target,target,player["id"])).fetchall()
            cancelled_campaigns=cancel_campaigns_for_peace(c,int(player["id"]),target) if ended else 0
        if ended:
            publish_international(bot, f"🕊️ <b>خبر صلح</b>\n🏰 جنگ میان {html.escape(player['realm'])} و {html.escape(target_player['realm'])} پایان یافت.")
            try:
                bot.send_message(int(target_player['telegram_id']), f"🕊️ جنگ میان قلمرو <b>{html.escape(player['realm'])}</b> و قلمرو شما پایان یافت.", parse_mode="HTML")
            except Exception:
                logging.info("Could not privately notify ruler about peace")
            bot.answer_callback_query(q.id,"صلح ثبت و خبر آن در کانال بین‌المللی منتشر شد.")
        else:
            bot.answer_callback_query(q.id,"جنگ فعالی میان این دو قلمرو پیدا نشد.",show_alert=True)

    @bot.callback_query_handler(func=lambda q: q.data.startswith("ally:"))
    def ally(q):
        if membership_gate(q.message.chat.id,q.from_user.id):
            bot.answer_callback_query(q.id)
            return
        target=int(q.data.split(":")[1])
        with connect() as c:
            p=c.execute("SELECT id,realm,display_name FROM kok_players WHERE telegram_id=%s",(q.from_user.id,)).fetchone()
            if not p: bot.answer_callback_query(q.id,"ابتدا قلمرو بسازید.",show_alert=True); return
            target_player=c.execute("SELECT id,telegram_id,realm FROM kok_players WHERE id=%s",(target,)).fetchone()
            if not target_player: bot.answer_callback_query(q.id,"قلمرو مقصد پیدا نشد.",show_alert=True); return
            c.execute("INSERT INTO kok_relations(from_player,to_player,kind) VALUES(%s,%s,'alliance') ON CONFLICT DO NOTHING",(p["id"],target))
        try:
            bot.send_message(int(target_player['telegram_id']), f"🤝 <b>درخواست پیمان</b>\nقلمرو <b>{html.escape(p['realm'])}</b> درخواست پیمان با شما را ثبت کرد.", parse_mode="HTML")
        except Exception:
            logging.info("Could not privately notify alliance request recipient")
        bot.answer_callback_query(q.id,"درخواست پیمان ثبت و به‌صورت خصوصی اطلاع‌رسانی شد.")
        kb=types.InlineKeyboardMarkup(); kb.add(styled_button("🔙 بازگشت",callback_data="home"))
        bot.edit_message_text("📜 درخواست پیمان ثبت شد و در انتظار پاسخ است.",q.message.chat.id,q.message.message_id,reply_markup=kb)

    
    @bot.message_handler(func=lambda m: bool(m.text) and m.text in {
        "🏰 شروع بازی", "📊 وضعیت قلمرو", "♛ فرماندهی کل"
    }, content_types=["text"])
    def bottom_menu_action(m):
        if m.text == "🏰 شروع بازی":
            start(m)
        elif m.text == "📊 وضعیت قلمرو":
            player_status(m)
        elif m.text == "♛ فرماندهی کل":
            if m.from_user.id == owner_id:
                admin_command(m)
            else:
                bot.send_message(m.chat.id, "⛔ این بخش فقط برای مالک بازی فعال است.")
    global _BACKUP_SCHEDULER_STARTED
    if not _BACKUP_SCHEDULER_STARTED and os.getenv("BACKUP_ENABLED", "true").lower() != "false":
        _BACKUP_SCHEDULER_STARTED = True
        interval_hours = max(0.1, float(os.getenv("BACKUP_INTERVAL_HOURS", "6") or 6))
        def scheduled_backups():
            while True:
                time.sleep(interval_hours * 3600)
                lock_conn = None
                locked = False
                try:
                    lock_conn = connect()
                    locked = bool(lock_conn.execute("SELECT pg_try_advisory_lock(192837465)").fetchone()["pg_try_advisory_lock"])
                    lock_conn.commit()
                    if not locked:
                        continue
                    passphrase = os.getenv("BACKUP_PASSPHRASE") or None
                    with connect() as backup_conn:
                        payload, meta = create_backup(backup_conn, passphrase=passphrase, compress=True)
                    keep = max(1, int(os.getenv("BACKUP_KEEP", "8") or 8))
                    local_status = "موفق"
                    try:
                        save_backup(backup_directory(), meta["filename"], payload, keep)
                    except OSError:
                        logging.exception("Automatic backup local save failed")
                        local_status = "ناموفق"
                    try:
                        document = io.BytesIO(payload); document.name = meta["filename"]
                        bot.send_document(owner_id, document, caption=f"⏰ <b>پشتیبان خودکار شاه شاهان</b>\n👥 بازیکنان: {meta['players']} · جدول‌ها: {meta['tableCount']} · ردیف‌ها: {meta['totalRows']}\n🔐 رمزگذاری: {'فعال' if meta['encrypted'] else 'غیرفعال'}\n💽 ذخیره محلی: {local_status}")
                    except Exception:
                        logging.exception("Automatic backup Telegram delivery failed; local copy remains saved")
                except Exception:
                    logging.exception("Automatic backup failed")
                finally:
                    if lock_conn is not None:
                        try:
                            if locked:
                                lock_conn.execute("SELECT pg_advisory_unlock(192837465)")
                                lock_conn.commit()
                        except Exception:
                            pass
                        lock_conn.close()
        threading.Thread(target=scheduled_backups, name="kok-backup-scheduler", daemon=True).start()
