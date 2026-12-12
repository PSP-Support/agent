"""Persistent, transaction-safe campaign and battle engine for King of Kings.

Travel times and territorial sectors are explicitly game-scale estimates. This module
never represents generated sectors as authoritative historical borders.
"""
import json
import math
import random
from datetime import timedelta

from .territories import travel_days, areas_for

COMBAT_UNITS = (
    "swordsmen", "gunmen", "cavalry_swordsmen", "cavalry_gunmen",
    "special_guard", "medium_cannons", "large_cannons",
)
UNIT_WEIGHT = {
    "swordsmen": 1.0, "gunmen": 1.1, "cavalry_swordsmen": 1.5,
    "cavalry_gunmen": 1.6, "special_guard": 1.8,
    "medium_cannons": 3.2, "large_cannons": 4.5,
}
EQUIPMENT_WEIGHT = {
    "sword": .10, "spear": .08, "shield": .12, "bow": .12,
    "arrows": .04, "armor": .20, "helmet": .08, "saddle": .10,
    "lance": .12, "crossbow": .18, "siege_ram": .30, "catapult": .35,
}

SCHEMA = """
CREATE TABLE IF NOT EXISTS kok_war_campaigns (
 id BIGSERIAL PRIMARY KEY,
 attacker_id BIGINT NOT NULL REFERENCES kok_players(id) ON DELETE CASCADE,
 defender_id BIGINT NOT NULL REFERENCES kok_players(id) ON DELETE CASCADE,
 target_realm_id TEXT NOT NULL,
 area_key TEXT NOT NULL,
 status TEXT NOT NULL DEFAULT 'preparing'
   CHECK(status IN ('preparing','marching','resolved','cancelled')),
 units JSONB NOT NULL DEFAULT '{}'::jsonb,
 equipment JSONB NOT NULL DEFAULT '{}'::jsonb,
 defense_units JSONB NOT NULL DEFAULT '{}'::jsonb,
 defense_front TEXT NOT NULL DEFAULT 'core',
 food_sent BIGINT NOT NULL DEFAULT 0 CHECK(food_sent>=0),
 departed_at TIMESTAMPTZ,
 eta TIMESTAMPTZ,
 resolved_at TIMESTAMPTZ,
 result JSONB NOT NULL DEFAULT '{}'::jsonb,
 public_milestone SMALLINT NOT NULL DEFAULT 0 CHECK(public_milestone BETWEEN 0 AND 3),
 created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 CHECK(attacker_id<>defender_id)
);
ALTER TABLE kok_war_campaigns ADD COLUMN IF NOT EXISTS defense_front TEXT NOT NULL DEFAULT 'core';
CREATE INDEX IF NOT EXISTS kok_war_campaigns_due_idx
 ON kok_war_campaigns(status,eta) WHERE status='marching';
CREATE INDEX IF NOT EXISTS kok_war_campaigns_players_idx
 ON kok_war_campaigns(attacker_id,defender_id,status,created_at DESC);
CREATE TABLE IF NOT EXISTS kok_war_area_control (
 realm_id TEXT NOT NULL,
 area_key TEXT NOT NULL,
 owner_player_id BIGINT REFERENCES kok_players(id) ON DELETE SET NULL,
 captured_at TIMESTAMPTZ,
 campaign_id BIGINT REFERENCES kok_war_campaigns(id) ON DELETE SET NULL,
 PRIMARY KEY(realm_id,area_key)
);
CREATE TABLE IF NOT EXISTS kok_war_events (
 id BIGSERIAL PRIMARY KEY,
 campaign_id BIGINT NOT NULL REFERENCES kok_war_campaigns(id) ON DELETE CASCADE,
 event_key TEXT NOT NULL,
 message TEXT NOT NULL,
 created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 published_at TIMESTAMPTZ,
 UNIQUE(campaign_id,event_key)
);
"""

def initialize_schema(conn):
    conn.execute(SCHEMA)

def create_campaign(conn, attacker_id, defender_id, target_realm_id, area_key):
    low, high = sorted((int(attacker_id), int(defender_id)))
    conn.execute("SELECT pg_advisory_xact_lock(hashtext(%s))", (f"war:{low}:{high}",))
    war = conn.execute(
        """SELECT 1 FROM kok_relations WHERE kind='war' AND status='active'
        AND ((from_player=%s AND to_player=%s) OR (from_player=%s AND to_player=%s))
        LIMIT 1""", (attacker_id, defender_id, defender_id, attacker_id)
    ).fetchone()
    if not war:
        raise ValueError("ابتدا باید به این قلمرو اعلام جنگ کنید.")
    active = conn.execute(
        """SELECT id FROM kok_war_campaigns WHERE status IN ('preparing','marching')
        AND ((attacker_id=%s AND defender_id=%s) OR (attacker_id=%s AND defender_id=%s))
        LIMIT 1""", (attacker_id, defender_id, defender_id, attacker_id)
    ).fetchone()
    if active:
        raise ValueError("میان این دو قلمرو یک لشگرکشی فعال وجود دارد.")
    row = conn.execute(
        """INSERT INTO kok_war_campaigns(attacker_id,defender_id,target_realm_id,area_key)
        VALUES(%s,%s,%s,%s) RETURNING id""",
        (attacker_id, defender_id, target_realm_id, area_key)
    ).fetchone()
    return int(row["id"])

def launch_campaign(conn, campaign_id, attacker_id, percent):
    if percent not in (25, 50, 100):
        raise ValueError("درصد اعزام معتبر نیست.")
    campaign = conn.execute(
        "SELECT * FROM kok_war_campaigns WHERE id=%s FOR UPDATE",
        (campaign_id,)
    ).fetchone()
    if not campaign or int(campaign["attacker_id"]) != int(attacker_id):
        raise ValueError("این لشگرکشی متعلق به شما نیست.")
    if campaign["status"] != "preparing":
        raise ValueError("این لشگرکشی قبلاً تعیین تکلیف شده است.")
    stocks = conn.execute(
        "SELECT key,amount FROM kok_units WHERE player_id=%s FOR UPDATE",
        (attacker_id,)
    ).fetchall()
    available = {r["key"]: int(r["amount"]) for r in stocks}
    units = {k: (available.get(k, 0) * percent // 100) for k in COMBAT_UNITS}
    total = sum(units.values())
    if total < 1:
        raise ValueError("نیروی رزمی کافی برای اعزام ندارید.")
    # Coarse route duration is based on the realm catalogue and target sector.
    from .realms import REALMS
    source = conn.execute("SELECT realm FROM kok_players WHERE id=%s", (attacker_id,)).fetchone()["realm"]
    source_id = next((r["id"] for r in REALMS if r["name"] == source), None)
    days = travel_days(source_id, campaign["target_realm_id"], campaign["area_key"]) if source_id else 7
    days = max(1, int(days))
    # One ration unit per 100 soldiers per in-game day.
    food_need = max(1, math.ceil(total * 0.01 * days))
    food = conn.execute(
        "SELECT amount FROM kok_resources WHERE player_id=%s AND key='food' FOR UPDATE",
        (attacker_id,)
    ).fetchone()
    if not food or int(food["amount"]) < food_need:
        raise ValueError(f"آذوقه کافی برای مسیر ندارید؛ برای {days} روز حداقل {food_need:,} واحد غذا لازم است.")
    equipment_rows = conn.execute(
        "SELECT key,amount FROM kok_equipment WHERE player_id=%s FOR UPDATE",
        (attacker_id,)
    ).fetchall()
    equipment = {r["key"]: int(r["amount"]) * percent // 100 for r in equipment_rows if int(r["amount"]) > 0}
    for key, amount in units.items():
        if amount:
            conn.execute("UPDATE kok_units SET amount=amount-%s WHERE player_id=%s AND key=%s",
                         (amount, attacker_id, key))
    for key, amount in equipment.items():
        if amount:
            conn.execute("UPDATE kok_equipment SET amount=amount-%s WHERE player_id=%s AND key=%s",
                         (amount, attacker_id, key))
    conn.execute("UPDATE kok_resources SET amount=amount-%s WHERE player_id=%s AND key='food'",
                 (food_need, attacker_id))
    conn.execute(
        """UPDATE kok_war_campaigns SET status='marching',units=%s::jsonb,equipment=%s::jsonb,
        food_sent=%s,departed_at=now(),eta=now()+(%s * interval '1 day'),updated_at=now()
        WHERE id=%s""",
        (json.dumps(units), json.dumps(equipment), food_need, days, campaign_id)
    )
    return {"days": days, "units": units, "equipment": equipment, "food": food_need}

def set_defense(conn, campaign_id, defender_id, percent, front='core'):
    if percent not in (25, 50, 100):
        raise ValueError("درصد دفاع معتبر نیست.")
    if front not in ("core", "north", "south", "east", "west"):
        raise ValueError("موضع دفاعی معتبر نیست.")
    campaign = conn.execute(
        "SELECT * FROM kok_war_campaigns WHERE id=%s FOR UPDATE", (campaign_id,)
    ).fetchone()
    if not campaign or int(campaign["defender_id"]) != int(defender_id):
        raise ValueError("این عملیات برای قلمرو شما نیست.")
    if campaign["status"] != "marching":
        raise ValueError("زمان تعیین آرایش دفاعی به پایان رسیده است.")
    if campaign["defense_units"]:
        raise ValueError("آرایش دفاعی این لشگرکشی قبلاً ثبت شده و قابل تکرار نیست.")
    rows = conn.execute(
        "SELECT key,amount FROM kok_units WHERE player_id=%s FOR UPDATE", (defender_id,)
    ).fetchall()
    stock = {r["key"]: int(r["amount"]) for r in rows}
    defense = {k: stock.get(k, 0) * percent // 100 for k in COMBAT_UNITS}
    if sum(defense.values()) < 1:
        raise ValueError("نیروی رزمی برای دفاع ندارید.")
    for key, amount in defense.items():
        if amount:
            conn.execute("UPDATE kok_units SET amount=amount-%s WHERE player_id=%s AND key=%s",
                         (amount, defender_id, key))
    conn.execute(
        "UPDATE kok_war_campaigns SET defense_units=%s::jsonb,defense_front=%s,updated_at=now() WHERE id=%s",
        (json.dumps(defense), front, campaign_id)
    )
    return defense

def _power(units, equipment, morale, terrain_bonus):
    count = sum(int(v) for v in units.values())
    base = sum(int(v) * UNIT_WEIGHT.get(k, 1.0) for k, v in units.items())
    equip = sum(int(v) * EQUIPMENT_WEIGHT.get(k, .05) for k, v in equipment.items())
    return max(0.0, (base + equip) * (0.75 + max(0, min(100, morale)) / 200) * terrain_bonus), count


def process_route_milestones(conn):
    """Emit idempotent public story beats and apply occasional march incidents."""
    rows = conn.execute(
        """SELECT c.id,c.attacker_id,c.defender_id,c.departed_at,c.eta,c.public_milestone,
        c.units,c.food_sent,a.realm attacker_realm,d.realm defender_realm,
        a.telegram_id attacker_tg,d.telegram_id defender_tg,
        CASE WHEN c.eta<=c.departed_at THEN 1.0 ELSE
          EXTRACT(EPOCH FROM (now()-c.departed_at))/EXTRACT(EPOCH FROM (c.eta-c.departed_at))
        END progress
        FROM kok_war_campaigns c JOIN kok_players a ON a.id=c.attacker_id
        JOIN kok_players d ON d.id=c.defender_id
        WHERE c.status='marching' AND c.departed_at IS NOT NULL AND c.eta>now()
        AND c.public_milestone<3 ORDER BY c.departed_at LIMIT 50 FOR UPDATE OF c SKIP LOCKED"""
    ).fetchall()
    beats = [
        ("quarter", "🌫️ دیده‌بانان از گذرگاه‌های دشوار و کندی حرکت پیشاهنگان خبر می‌دهند."),
        ("half", "🌧️ باران و گل‌ولای حرکت کاروان آذوقه را مختل کرده و فرماندهان ناچار به بازآرایی تدارکات شده‌اند."),
        ("three_quarters", "🔥 پیشاهنگان به حوالی ناحیه هدف رسیده‌اند؛ نگهبانان مرزی آماده رویارویی می‌شوند."),
    ]
    events = []
    for row in rows:
        progress = float(row["progress"] or 0)
        milestone = int(row["public_milestone"])
        if progress < (milestone + 1) * .25:
            continue
        key, story = beats[milestone]
        updates = []
        rng = random.Random(int(row["id"]) * 100 + milestone)
        if milestone == 1 and rng.random() < .25:
            lost_food = max(1, int(int(row["food_sent"] or 0) * .15))
            conn.execute(
                "UPDATE kok_war_campaigns SET food_sent=GREATEST(0,food_sent-%s) WHERE id=%s",
                (lost_food,row["id"])
            )
            updates.append(f"در حادثه تدارکاتی {lost_food:,} واحد آذوقه از دست رفت.")
        if milestone == 2 and rng.random() < .15:
            units = dict(row["units"] or {})
            losses = {}
            for unit_key, amount in units.items():
                lost = min(int(amount), max(0, int(int(amount) * .03)))
                if lost:
                    units[unit_key] = int(amount) - lost
                    losses[unit_key] = lost
            if losses:
                conn.execute("UPDATE kok_war_campaigns SET units=%s::jsonb WHERE id=%s",
                             (json.dumps(units),row["id"]))
                updates.append(f"در زد و خورد پیشاهنگان {sum(losses.values()):,} نفر از سپاه از دست رفتند.")
        message = (
            f"📜 <b>گزارش مسیر لشگرکشی #{row['id']}</b>\n"
            f"🏰 {row['attacker_realm']} به سوی قلمرو {row['defender_realm']}\n"
            f"{story}" + (("\n⚠️ " + " ".join(updates)) if updates else "")
        )
        updated = conn.execute(
            """UPDATE kok_war_campaigns SET public_milestone=%s,updated_at=now()
            WHERE id=%s AND public_milestone=%s RETURNING id""",
            (milestone+1,row["id"],milestone)
        ).fetchone()
        if not updated:
            continue
        conn.execute(
            """INSERT INTO kok_war_events(campaign_id,event_key,message)
            VALUES(%s,%s,%s) ON CONFLICT DO NOTHING""",
            (row["id"],key,message)
        )
        events.append({"campaign_id":int(row["id"]),"attacker_tg":int(row["attacker_tg"]),
                       "defender_tg":int(row["defender_tg"]),"message":message})
    return events

def process_due(conn):
    """Resolve arrived armies once, with row locks and idempotent event records."""
    due = conn.execute(
        """SELECT c.*,a.public_morale attacker_morale,d.public_morale defender_morale,
        a.realm attacker_realm,d.realm defender_realm,a.telegram_id attacker_tg,d.telegram_id defender_tg
        FROM kok_war_campaigns c JOIN kok_players a ON a.id=c.attacker_id
        JOIN kok_players d ON d.id=c.defender_id
        WHERE c.status='marching' AND c.eta<=now()
        ORDER BY c.eta LIMIT 20 FOR UPDATE OF c SKIP LOCKED"""
    ).fetchall()
    results = []
    for c in due:
        attack_units = dict(c["units"] or {})
        defense_units = dict(c["defense_units"] or {})
        attack_equip = dict(c["equipment"] or {})
        a_count = sum(int(v) for v in attack_units.values())
        d_count = sum(int(v) for v in defense_units.values())
        travel_days_count = max(1, math.ceil((c["eta"]-c["departed_at"]).total_seconds()/86400))
        attacker_food_need = max(1, math.ceil(a_count * .01 * travel_days_count))
        attacker_shortage = max(0, attacker_food_need-int(c["food_sent"] or 0))
        defender_food = conn.execute(
            "SELECT amount FROM kok_resources WHERE player_id=%s AND key='food' FOR UPDATE",
            (c["defender_id"],)
        ).fetchone()
        defender_food_need = max(0, math.ceil(d_count*.01))
        defender_food_available = int(defender_food["amount"]) if defender_food else 0
        defender_shortage = max(0, defender_food_need-defender_food_available)
        if d_count and defender_food and defender_food_available:
            conn.execute("UPDATE kok_resources SET amount=GREATEST(0,amount-%s) WHERE player_id=%s AND key='food'",
                         (min(defender_food_need,defender_food_available),c["defender_id"]))
        attacker_morale_effective = max(0,int(c["attacker_morale"])-(8 if attacker_shortage else 0))
        defender_morale_effective = max(0,int(c["defender_morale"])-(8 if defender_shortage else 0))
        a_power, _ = _power(attack_units, attack_equip, attacker_morale_effective, 1.0)
        front_bonus = {"core":1.25,"north":1.12,"south":1.08,"east":1.10,"west":1.10}.get(c["defense_front"],1.0)
        target_area = next((area for area in areas_for(c["target_realm_id"])
                            if area["id"] == f"{c['target_realm_id']}:{c['area_key']}"), None)
        terrain = target_area["terrain"] if target_area else "mixed"
        terrain_bonus = {"plains":1.0,"mountain":1.22,"forest":1.12,"desert":.92,
                         "coastal":1.05,"mixed":1.04}.get(terrain,1.0)
        d_power, _ = _power(defense_units, {}, defender_morale_effective, front_bonus*terrain_bonus)
        rng = random.Random(int(c["id"]))
        a_power *= rng.uniform(.88, 1.12)
        d_power *= rng.uniform(.88, 1.12)
        attacker_wins = a_power > d_power
        a_loss_rate = min(.85, max(.05, (d_power / max(1.0, a_power + d_power)) * .8))
        d_loss_rate = min(.85, max(.05, (a_power / max(1.0, a_power + d_power)) * .8))
        a_losses = {k: min(int(v), int(int(v) * a_loss_rate)) for k, v in attack_units.items()}
        d_losses = {k: min(int(v), int(int(v) * d_loss_rate)) for k, v in defense_units.items()}
        a_survivors = {k: int(v)-a_losses[k] for k,v in attack_units.items()}
        d_survivors = {k: int(v)-d_losses[k] for k,v in defense_units.items()}
        for key, amount in a_survivors.items():
            if amount: conn.execute("UPDATE kok_units SET amount=amount+%s WHERE player_id=%s AND key=%s", (amount,c["attacker_id"],key))
        for key, amount in d_survivors.items():
            if amount: conn.execute("UPDATE kok_units SET amount=amount+%s WHERE player_id=%s AND key=%s", (amount,c["defender_id"],key))
        morale_a = max(0, min(100, attacker_morale_effective + (-5 if attacker_wins else -12)))
        morale_d = max(0, min(100, defender_morale_effective + (-12 if attacker_wins else -5)))
        conn.execute("UPDATE kok_players SET public_morale=%s WHERE id=%s", (morale_a,c["attacker_id"]))
        conn.execute("UPDATE kok_players SET public_morale=%s WHERE id=%s", (morale_d,c["defender_id"]))
        area_owner = c["attacker_id"] if attacker_wins else c["defender_id"]
        conn.execute(
            """INSERT INTO kok_war_area_control(realm_id,area_key,owner_player_id,captured_at,campaign_id)
            VALUES(%s,%s,%s,now(),%s)
            ON CONFLICT(realm_id,area_key) DO UPDATE SET owner_player_id=EXCLUDED.owner_player_id,
            captured_at=now(),campaign_id=EXCLUDED.campaign_id""",
            (c["target_realm_id"],c["area_key"],area_owner,c["id"])
        )
        population_damage = 0
        if attacker_wins:
            defender_population = conn.execute(
                "SELECT population FROM kok_players WHERE id=%s FOR UPDATE",
                (c["defender_id"],)
            ).fetchone()
            population_damage = max(1,int(defender_population["population"])//2000) if defender_population else 0
            if population_damage:
                conn.execute("UPDATE kok_players SET population=GREATEST(0,population-%s) WHERE id=%s",
                             (population_damage,c["defender_id"]))
        # Equipment is damaged in battle, but part of the expedition kit is recovered.
        equipment_recovered = {}
        recovery_rate = .60 if attacker_wins else .75
        for key, amount in attack_equip.items():
            recovered = max(0, int(int(amount) * recovery_rate))
            if recovered:
                conn.execute("UPDATE kok_equipment SET amount=amount+%s WHERE player_id=%s AND key=%s",
                             (recovered,c["attacker_id"],key))
            equipment_recovered[key] = recovered
        loot = {"money":0,"food":0}
        if attacker_wins:
            for resource_key in ("money","food"):
                stock = conn.execute(
                    "SELECT amount FROM kok_resources WHERE player_id=%s AND key=%s FOR UPDATE",
                    (c["defender_id"],resource_key)
                ).fetchone()
                available = int(stock["amount"]) if stock else 0
                amount = max(0,available//20)
                if amount:
                    conn.execute("UPDATE kok_resources SET amount=amount-%s WHERE player_id=%s AND key=%s",
                                 (amount,c["defender_id"],resource_key))
                    conn.execute("UPDATE kok_resources SET amount=amount+%s WHERE player_id=%s AND key=%s",
                                 (amount,c["attacker_id"],resource_key))
                    loot[resource_key]=amount
        result = {
            "winner":"attacker" if attacker_wins else "defender",
            "attacker_power":round(a_power,2),"defender_power":round(d_power,2),
            "attacker_losses":a_losses,"defender_losses":d_losses,
            "attacker_survivors":a_survivors,"defender_survivors":d_survivors,
            "area_captured":bool(attacker_wins),"attacker_morale":morale_a,"defender_morale":morale_d,
            "defense_front":c["defense_front"],"terrain":terrain,"population_damage":population_damage,
            "food_shortage":{"attacker":attacker_shortage,"defender":defender_shortage},
            "loot":loot,
            "equipment_recovered":equipment_recovered,
            "note":"مدل نبرد نسخه نخست بازی است؛ ضرایب زمین و قدرت، قواعد گیم‌پلی‌اند نه بازسازی علمی نبرد تاریخی."
        }
        conn.execute(
            "UPDATE kok_war_campaigns SET status='resolved',result=%s::jsonb,resolved_at=now(),updated_at=now() WHERE id=%s",
            (json.dumps(result),c["id"])
        )
        message = (
            f"⚔️ نتیجه نبرد میان {c['attacker_realm']} و {c['defender_realm']}\n"
            f"ناحیه: {c['area_key']}\n"
            f"پیروز: {'مهاجم' if attacker_wins else 'مدافع'}\n"
            f"تلفات مهاجم: {sum(a_losses.values()):,} · تلفات مدافع: {sum(d_losses.values()):,}\n"
            f"وضعیت ناحیه: {'تصرف شد' if attacker_wins else 'دفاع موفق'}\n"
            f"غنیمت مهاجم: {loot.get('money',0):,} سکه و {loot.get('food',0):,} آذوقه"
        )
        conn.execute(
            """INSERT INTO kok_war_events(campaign_id,event_key,message)
            VALUES(%s,'battle_result',%s) ON CONFLICT DO NOTHING""", (c["id"],message)
        )
        results.append({"campaign_id":int(c["id"]),"attacker_tg":int(c["attacker_tg"]),
                        "defender_tg":int(c["defender_tg"]),"message":message,"result":result})
    return results


def cancel_campaigns_for_peace(conn, player_a, player_b):
    """Cancel all unfinished campaigns between two rulers and restore committed assets."""
    rows = conn.execute(
        """SELECT * FROM kok_war_campaigns WHERE status IN ('preparing','marching')
        AND ((attacker_id=%s AND defender_id=%s) OR (attacker_id=%s AND defender_id=%s))
        FOR UPDATE""", (player_a,player_b,player_b,player_a)
    ).fetchall()
    for row in rows:
        for key, amount in dict(row["units"] or {}).items():
            if int(amount):
                conn.execute("UPDATE kok_units SET amount=amount+%s WHERE player_id=%s AND key=%s",
                             (int(amount),row["attacker_id"],key))
        for key, amount in dict(row["equipment"] or {}).items():
            if int(amount):
                conn.execute("UPDATE kok_equipment SET amount=amount+%s WHERE player_id=%s AND key=%s",
                             (int(amount),row["attacker_id"],key))
        for key, amount in dict(row["defense_units"] or {}).items():
            if int(amount):
                conn.execute("UPDATE kok_units SET amount=amount+%s WHERE player_id=%s AND key=%s",
                             (int(amount),row["defender_id"],key))
        conn.execute(
            "UPDATE kok_war_campaigns SET status='cancelled',updated_at=now() WHERE id=%s",
            (row["id"],)
        )
    return len(rows)

def active_campaigns(conn, player_id):
    return conn.execute(
        """SELECT c.*,a.realm attacker_realm,d.realm defender_realm
        FROM kok_war_campaigns c JOIN kok_players a ON a.id=c.attacker_id
        JOIN kok_players d ON d.id=c.defender_id
        WHERE (c.attacker_id=%s OR c.defender_id=%s) AND c.status IN ('preparing','marching')
        ORDER BY c.created_at DESC LIMIT 10""", (player_id,player_id)
    ).fetchall()
