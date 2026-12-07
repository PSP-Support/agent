"""Six-hourly building production and treasury settlement for the live medieval app."""
from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo
import html
import json
import logging

from psycopg.types.json import Jsonb
from .db import BUILDINGS, BUILDING_DAILY_INCOME, connect, resource_label, unit_label, building_label, resource_unit, unit_count_unit, resource_sort_key, resource_importance, unit_sort_key, EQUIPMENT_LABELS, EQUIPMENT_UNITS, EQUIPMENT_EMOJI
from .public_order import calculate_public_effect

IRAN_TZ = ZoneInfo("Asia/Tehran")

UNIT_KEYS = {
    "swordsmen", "gunmen", "cavalry_swordsmen", "cavalry_gunmen",
    "special_guard", "medium_cannons", "large_cannons",
    "small_ships", "medium_ships", "large_ships", "caravans",
}
RESOURCE_EMOJI = {
    "money": "🥈", "gold_coin": "🪙", "gold": "🟡", "iron": "⛓️", "stones": "🪨",
    "wood": "🪵", "food": "🌾", "meat": "🥩", "clothes": "🧵",
    "coal": "⚫", "silver": "⚪", "jewelry": "💎", "tools": "🔨", "fasteners": "🔩", "metal_parts": "⚙️",
    "copper": "🟠", "salt": "🧂", "gems": "💠", "lead": "⬛", "marble": "🏛️",
}
UNIT_EMOJI = {
    "swordsmen": "⚔️", "gunmen": "🔫", "cavalry_swordsmen": "🐎",
    "cavalry_gunmen": "🏇", "special_guard": "🛡️", "medium_cannons": "💣",
    "large_cannons": "💥", "small_ships": "⛵", "medium_ships": "🚢",
    "large_ships": "⛴️", "caravans": "🐪",
}



def gold_coin_income(silver_income):
    """Gold coin deposits are one tenth of the silver-coin amount."""
    return max(0, int(silver_income)) // 10


def current_cycle(now=None):
    """Return the current six-hour settlement boundary based on Iran local time, stored in UTC."""
    now = now or datetime.now(timezone.utc)
    iran_now = now.astimezone(IRAN_TZ)
    iran_start = iran_now.replace(hour=(iran_now.hour // 6) * 6, minute=0, second=0, microsecond=0)
    return iran_start.astimezone(timezone.utc)


def settle_cycle(conn, cycle_start):
    """Credit each player's active buildings exactly once for this six-hour window."""
    players = conn.execute(
        "SELECT id,telegram_id,display_name,realm,population,public_morale FROM kok_players ORDER BY id"
    ).fetchall()
    settled = 0
    for player in players:
        # During the one-time switch from UTC windows, do not credit a second
        # settlement if this player was already paid later inside the same
        # Iran-local six-hour window under the previous schedule.
        already_paid_in_window = conn.execute(
            """SELECT 1 FROM kok_settlement_runs
               WHERE player_id=%s AND cycle_start>%s AND cycle_start<%s
               LIMIT 1""",
            (player["id"], cycle_start, cycle_start + timedelta(hours=6)),
        ).fetchone()
        if already_paid_in_window:
            continue
        inserted = conn.execute(
            """INSERT INTO kok_settlement_runs(player_id,cycle_start,report)
               VALUES(%s,%s,'{}'::jsonb)
               ON CONFLICT(player_id,cycle_start) DO NOTHING
               RETURNING id""",
            (player["id"], cycle_start),
        ).fetchone()
        if not inserted:
            continue

        money_row = conn.execute(
            "SELECT amount FROM kok_resources WHERE player_id=%s AND key='money'",
            (player["id"],),
        ).fetchone()
        money_before = int(money_row["amount"]) if money_row else 0
        gold_row = conn.execute("SELECT amount FROM kok_resources WHERE player_id=%s AND key='gold_coin'", (player["id"],)).fetchone()
        gold_before = int(gold_row["amount"]) if gold_row else 0
        buildings = conn.execute(
            "SELECT key,level FROM kok_buildings WHERE player_id=%s AND level>0 ORDER BY key",
            (player["id"],),
        ).fetchall()
        resources_added, units_added, building_rows = {}, {}, []
        cash_income = 0
        gold_building_income = 0
        for building in buildings:
            name = building["key"]
            level = int(building["level"])
            definition = BUILDINGS.get(name)
            if not definition:
                continue
            _costs, product, output_per_level = definition
            amount = int(output_per_level) * level
            building_cash = (int(BUILDING_DAILY_INCOME.get(name, 0)) * level) // 4
            cash_income += building_cash
            building_gold = gold_coin_income(building_cash)
            gold_building_income += building_gold
            if product != "money" and name != "blacksmith":
                target = units_added if product in UNIT_KEYS else resources_added
                target[product] = target.get(product, 0) + amount
            else:
                amount = 0
            building_rows.append({
                "key": name, "level": level, "product": product,
                "amount": amount, "cash_income": building_cash,
                "gold_income": building_gold,
            })

        # Configurable forge production: consume a full recipe or skip it.
        forge_rows = conn.execute(
            "SELECT b.level,p.slot,p.product_key FROM kok_buildings b "
            "JOIN kok_blacksmith_products p ON p.player_id=b.player_id "
            "WHERE b.player_id=%s AND b.key='blacksmith' AND b.level>0 ORDER BY p.slot",
            (player["id"],),
        ).fetchall()
        forge_recipes = {
            "tools": ({"iron": 12, "wood": 3, "coal": 5}, 10),
            "fasteners": ({"iron": 12, "coal": 4}, 20),
            "metal_parts": ({"iron": 12, "copper": 8, "coal": 6}, 8),
        }
        for forge in forge_rows:
            recipe, output = forge_recipes[forge["product_key"]]
            batches = int(forge["level"])
            stocks = conn.execute(
                "SELECT key,amount FROM kok_resources WHERE player_id=%s AND key=ANY(%s) FOR UPDATE",
                (player["id"], list(recipe)),
            ).fetchall()
            available = {row["key"]: int(row["amount"]) for row in stocks}
            if any(available.get(key, 0) < amount * batches for key, amount in recipe.items()):
                continue
            for key, amount in recipe.items():
                conn.execute("UPDATE kok_resources SET amount=amount-%s WHERE player_id=%s AND key=%s",
                             (amount * batches, player["id"], key))
            produced = output * batches
            resources_added[forge["product_key"]] = resources_added.get(forge["product_key"], 0) + produced
        for key, amount in resources_added.items():
            conn.execute(
                """INSERT INTO kok_resources(player_id,key,amount) VALUES(%s,%s,%s)
                   ON CONFLICT(player_id,key) DO UPDATE
                   SET amount=kok_resources.amount+EXCLUDED.amount""",
                (player["id"], key, amount),
            )
        for key, amount in units_added.items():
            conn.execute(
                """INSERT INTO kok_units(player_id,key,amount) VALUES(%s,%s,%s)
                   ON CONFLICT(player_id,key) DO UPDATE
                   SET amount=kok_units.amount+EXCLUDED.amount""",
                (player["id"], key, amount),
            )
        # Apply population needs after this cycle's production is credited.
        stock_rows = conn.execute(
            "SELECT key,amount FROM kok_resources WHERE player_id=%s",
            (player["id"],),
        ).fetchall()
        stock = {row["key"]: int(row["amount"]) for row in stock_rows}
        battle_row = conn.execute(
            "SELECT count(*) AS total FROM kok_battles WHERE (attacker=%s OR defender=%s) AND created_at >= %s AND created_at < %s",
            (player["id"], player["id"], cycle_start, cycle_start + timedelta(hours=6)),
        ).fetchone()
        war_row = conn.execute(
            "SELECT count(DISTINCT CASE WHEN from_player=%s THEN to_player ELSE from_player END) AS total FROM kok_relations WHERE kind='war' AND status='active' AND (from_player=%s OR to_player=%s)",
            (player["id"], player["id"], player["id"]),
        ).fetchone()
        conflict_count = int(battle_row["total"]) + int(war_row["total"])
        public_effect = calculate_public_effect(
            player["population"], player["public_morale"], stock, conflict_count
        )
        public_effect["battle_count"] = int(battle_row["total"])
        public_effect["war_count"] = int(war_row["total"])
        for key, amount in public_effect["consumed"].items():
            conn.execute(
                "UPDATE kok_resources SET amount=GREATEST(0,amount-%s) WHERE player_id=%s AND key=%s",
                (amount, player["id"], key),
            )
        conn.execute(
            "UPDATE kok_players SET population=%s,public_morale=%s WHERE id=%s",
            (public_effect["population_after"], public_effect["morale_after"], player["id"]),
        )
        tax_income = public_effect["tax_income"]
        tax_gold_income = gold_coin_income(tax_income)
        total_cash_income = cash_income + tax_income
        total_gold_income = gold_building_income + tax_gold_income
        conn.execute(
            "INSERT INTO kok_resources(player_id,key,amount) VALUES(%s,'money',%s) "
            "ON CONFLICT(player_id,key) DO UPDATE SET amount=kok_resources.amount+EXCLUDED.amount",
            (player["id"], total_cash_income),
        )
        conn.execute(
            "INSERT INTO kok_resources(player_id,key,amount) VALUES(%s,'gold_coin',%s) "
            "ON CONFLICT(player_id,key) DO UPDATE SET amount=kok_resources.amount+EXCLUDED.amount",
            (player["id"], total_gold_income),
        )
        report = {
            "telegram_id": player["telegram_id"],
            "display_name": player["display_name"],
            "realm": player["realm"],
            "cycle_start": cycle_start.isoformat(),
            "money_before": money_before,
            "money_added": total_cash_income,
            "building_income": cash_income,
            "tax_income": tax_income,
            "money_after": money_before + total_cash_income,
            "gold_coin_before": gold_before,
            "gold_coin_added": total_gold_income,
            "gold_coin_after": gold_before + total_gold_income,
            "building_gold_income": gold_building_income,
            "tax_gold_income": tax_gold_income,
            "resources_added": resources_added,
            "public_effect": public_effect,
            "units_added": units_added,
            "buildings": building_rows,
        }
        conn.execute(
            "UPDATE kok_settlement_runs SET report=%s WHERE id=%s",
            (Jsonb(report), inserted["id"]),
        )
        settled += 1
    return settled


def _render_report(report):
    start_utc = datetime.fromisoformat(report["cycle_start"])
    if start_utc.tzinfo is None:
        start_utc = start_utc.replace(tzinfo=timezone.utc)
    start = start_utc.astimezone(IRAN_TZ)
    end = (start_utc + timedelta(hours=6)).astimezone(IRAN_TZ)
    lines = [
        "<b>🏰 گزارش رسمی درآمد و تولید قلمرو</b>",
        f"👑 فرمانروا: <b>{html.escape(report['display_name'])}</b>",
        f"🏰 قلمرو: <b>{html.escape(report['realm'])}</b>",
        f"🗓 بازه تسویه (به‌وقت ایران): <b>{start:%Y-%m-%d %H:%M} تا {end:%H:%M}</b>",
        "",
        "<b>💰 وضعیت خزانه</b>",
        "<blockquote>",
        f"• موجودی پیش از واریز: <b>{report['money_before']:,}</b> <i>سکه نقره</i>",
        f"• درآمد ساختمان‌ها: <b>+{report.get('building_income', report['money_added']):,}</b> <i>سکه نقره</i>",
        f"• مالیات دریافتی: <b>+{report.get('tax_income', 0):,}</b> <i>سکه نقره</i>",
        f"• مبلغ واریزی نقره: <b>+{report['money_added']:,}</b> <i>سکه نقره</i>",
        f"• موجودی نهایی نقره: <b>{report['money_after']:,}</b> <i>سکه نقره</i>",
        f"• درآمد سکه طلا: <b>+{report.get('gold_coin_added',0):,}</b> <i>سکه طلا</i>",
        f"• موجودی پیشین سکه طلا: <b>{report.get('gold_coin_before',0):,}</b>",
        f"• موجودی نهایی سکه طلا: <b>{report.get('gold_coin_after',0):,}</b> <i>سکه طلا</i>",
        "</blockquote>",
        "",
        "<b>📦 منابع تولیدشده در این دوره</b>",
        "<blockquote>",
    ]
    resources = report.get("resources_added", {})
    if resources:
        for key, amount in sorted(resources.items(), key=lambda item: resource_sort_key(item[0])):
            lines.append(f"• {RESOURCE_EMOJI.get(key, '📦')} <b>{html.escape(resource_label(key))}</b>: <b>+{amount:,}</b> <i>{html.escape(resource_unit(key))} · اهمیت {resource_importance(key)}٪</i>")
    else:
        lines.append("• در این دوره منبعی تولید نشد.")
    lines.extend(["</blockquote>", "", "<b>⚔️ نیروهای آموزش‌دیده / تجهیزات تولیدشده</b>", "<blockquote>"])
    units = report.get("units_added", {})
    if units:
        for key, amount in sorted(units.items(), key=lambda item: unit_sort_key(item[0])):
            lines.append(f"• {UNIT_EMOJI.get(key, '⚔️')} <b>{html.escape(unit_label(key))}</b>: <b>+{amount:,}</b> <i>{html.escape(unit_count_unit(key))}</i>")
    else:
        lines.append("• در این دوره نیروی تازه‌ای تولید نشد.")
    lines.extend(["</blockquote>", "", "<b>🏛 رضایت عمومی و وضعیت مردم</b>", "<blockquote>"])
    effect = report.get("public_effect", {})
    if effect:
        lines.append(f"• رضایت عمومی: <b>{effect.get('morale_before', 0)}٪ ← {effect.get('morale_after', 0)}٪</b>")
        lines.append(f"• جمعیت: <b>{effect.get('population_before', 0):,}</b> ← <b>{effect.get('population_after', 0):,}</b> نفر")
        lines.append(f"• درآمد مالیاتی: <b>+{effect.get('tax_income', 0):,}</b> <i>سکه نقره</i>")
        if effect.get("war_count"):
            lines.append(f"• جنگ‌های فعال: <b>{effect['war_count']}</b> مورد")
        if effect.get("battle_count"):
            lines.append(f"• نبردهای این دوره: <b>{effect['battle_count']}</b> مورد")
        consumed = effect.get("consumed", {})
        if consumed:
            lines.append("<b>📉 مصرف ضروری این دوره</b>")
            for key, amount in consumed.items():
                lines.append(f"• {html.escape(resource_label(key))}: <b>-{amount:,}</b> <i>{html.escape(resource_unit(key))}</i>")
        shortages = effect.get("shortages", {})
        if shortages:
            lines.append("<b>⚠️ کمبودهای معیشتی</b>")
            for key, item in shortages.items():
                lines.append(f"• {html.escape(resource_label(key))}: کسری <b>{item['missing']:,}</b> <i>{html.escape(resource_unit(key))}</i>")
        if effect.get("population_loss"):
            lines.append(f"• کاهش جمعیت به‌دلیل رضایت زیر ۵۰٪: <b>{effect['population_loss']:,}</b> نفر")
    else:
        lines.append("• گزارش رضایت عمومی در دسترس نیست.")
    lines.extend(["</blockquote>", "", "<b>🏗 جزئیات ساختمان‌های فعال</b>", "<blockquote>"])
    buildings = report.get("buildings", [])
    if buildings:
        for item in buildings:
            product_label = unit_label(item["product"]) if item["product"] in UNIT_KEYS else resource_label(item["product"])
            product_unit = unit_count_unit(item["product"]) if item["product"] in UNIT_KEYS else resource_unit(item["product"])
            details = [f"خزانه: <b>+{item.get('cash_income', 0):,}</b> <i>سکه نقره</i>", f"طلا: <b>+{item.get('gold_income', 0):,}</b> <i>سکه طلا</i>"]
            if item["amount"]:
                details.append(f"<b>{html.escape(product_label)}</b>: <b>+{item['amount']:,}</b> <i>{html.escape(product_unit)}</i>")
            lines.append(f"• <b>{html.escape(building_label(item['key']))}</b> — <b>سطح {item['level']}</b> → " + " | ".join(details))
    else:
        lines.append("• هنوز ساختمان فعالی برای تولید ثبت نشده است.")
    lines.extend([
        "</blockquote>",
        "",
        "ℹ️ مصرف منابع ضروری، رضایت عمومی و مالیات این دوره محاسبه شد.",
        f"⏭ واریز بعدی: <b>{end:%Y-%m-%d %H:%M} به‌وقت ایران</b>",
    ])
    return "\n".join(lines)


def deliver_pending(bot, limit=100):
    """Send unsent settlement reports; failed sends remain queued for retry."""
    with connect() as conn:
        rows = conn.execute(
            """SELECT id,report FROM kok_settlement_runs
               WHERE delivered_at IS NULL ORDER BY cycle_start,id LIMIT %s""",
            (limit,),
        ).fetchall()
    delivered = 0
    for row in rows:
        try:
            report = row["report"]
            if isinstance(report, str):
                report = json.loads(report)
            bot.send_message(
                int(report["telegram_id"]),
                _render_report(report),
                parse_mode="HTML",
                disable_web_page_preview=True,
            )
            with connect() as conn:
                conn.execute(
                    "UPDATE kok_settlement_runs SET delivered_at=now() WHERE id=%s AND delivered_at IS NULL",
                    (row["id"],),
                )
            delivered += 1
        except Exception:
            logging.exception("Could not deliver six-hour settlement report id=%s", row["id"])
    return delivered


def scheduler_loop(bot, stop_event, interval_seconds=30):
    """Check settlement windows continuously; the ledger prevents duplicate credits."""
    while not stop_event.is_set():
        try:
            cycle = current_cycle()
            with connect() as conn:
                count = settle_cycle(conn, cycle)
            if count:
                logging.info("Applied six-hour settlement for %s to %s players", cycle.isoformat(), count)
            deliver_pending(bot)
        except Exception:
            logging.exception("Six-hour economy scheduler iteration failed")
        stop_event.wait(interval_seconds)
