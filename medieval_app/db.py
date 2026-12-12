from contextlib import contextmanager
import psycopg
from psycopg.rows import dict_row
from .config import load

DDL = """
CREATE TABLE IF NOT EXISTS kok_players(id BIGSERIAL PRIMARY KEY, telegram_id BIGINT UNIQUE NOT NULL, username TEXT, display_name TEXT NOT NULL, realm TEXT NOT NULL, population BIGINT NOT NULL DEFAULT 1000000 CHECK(population>=0), public_morale INTEGER NOT NULL DEFAULT 75 CHECK(public_morale BETWEEN 0 AND 100), created_at TIMESTAMPTZ NOT NULL DEFAULT now(), last_seen TIMESTAMPTZ NOT NULL DEFAULT now());
ALTER TABLE kok_players ADD COLUMN IF NOT EXISTS population BIGINT NOT NULL DEFAULT 1000000;
ALTER TABLE kok_players ADD COLUMN IF NOT EXISTS public_morale INTEGER NOT NULL DEFAULT 75 CHECK(public_morale BETWEEN 0 AND 100);
CREATE TABLE IF NOT EXISTS kok_applications(id BIGSERIAL PRIMARY KEY, telegram_id BIGINT NOT NULL, username TEXT, display_name TEXT NOT NULL, realm_id TEXT NOT NULL, realm_name TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','rejected')), created_at TIMESTAMPTZ NOT NULL DEFAULT now(), reviewed_at TIMESTAMPTZ);
CREATE INDEX IF NOT EXISTS kok_applications_status_idx ON kok_applications(status,created_at DESC);

CREATE TABLE IF NOT EXISTS kok_resources(player_id BIGINT REFERENCES kok_players(id) ON DELETE CASCADE, key TEXT NOT NULL, amount BIGINT NOT NULL DEFAULT 0 CHECK(amount>=0), PRIMARY KEY(player_id,key));
CREATE TABLE IF NOT EXISTS kok_units(player_id BIGINT REFERENCES kok_players(id) ON DELETE CASCADE, key TEXT NOT NULL, amount BIGINT NOT NULL DEFAULT 0 CHECK(amount>=0), PRIMARY KEY(player_id,key));
CREATE TABLE IF NOT EXISTS kok_equipment(player_id BIGINT REFERENCES kok_players(id) ON DELETE CASCADE, key TEXT NOT NULL, amount BIGINT NOT NULL DEFAULT 0 CHECK(amount>=0), PRIMARY KEY(player_id,key));
CREATE TABLE IF NOT EXISTS kok_buildings(player_id BIGINT REFERENCES kok_players(id) ON DELETE CASCADE, key TEXT NOT NULL, level INTEGER NOT NULL DEFAULT 0 CHECK(level>=0), PRIMARY KEY(player_id,key));
CREATE TABLE IF NOT EXISTS kok_blacksmith_products(player_id BIGINT NOT NULL REFERENCES kok_players(id) ON DELETE CASCADE, slot SMALLINT NOT NULL CHECK(slot BETWEEN 1 AND 3), product_key TEXT NOT NULL CHECK(product_key IN ('tools','fasteners','metal_parts','sword')), PRIMARY KEY(player_id,slot), UNIQUE(player_id,product_key));
ALTER TABLE kok_blacksmith_products DROP CONSTRAINT IF EXISTS kok_blacksmith_products_product_key_check;
ALTER TABLE kok_blacksmith_products ADD CONSTRAINT kok_blacksmith_products_product_key_check CHECK(product_key IN ('tools','fasteners','metal_parts','sword'));
CREATE TABLE IF NOT EXISTS kok_offers(id BIGSERIAL PRIMARY KEY, seller_id BIGINT REFERENCES kok_players(id), buyer_id BIGINT REFERENCES kok_players(id), resource TEXT NOT NULL, quantity BIGINT NOT NULL CHECK(quantity>0), price BIGINT NOT NULL CHECK(price>=0), status TEXT NOT NULL DEFAULT 'open', created_at TIMESTAMPTZ DEFAULT now());
CREATE TABLE IF NOT EXISTS kok_trade_offers(id BIGSERIAL PRIMARY KEY, proposer_id BIGINT NOT NULL REFERENCES kok_players(id) ON DELETE CASCADE, target_id BIGINT NOT NULL REFERENCES kok_players(id) ON DELETE CASCADE, give_resource TEXT NOT NULL, give_quantity BIGINT NOT NULL CHECK(give_quantity>0), want_resource TEXT NOT NULL, want_quantity BIGINT NOT NULL CHECK(want_quantity>0), status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','accepted','rejected','cancelled','expired')), created_at TIMESTAMPTZ NOT NULL DEFAULT now(), decided_at TIMESTAMPTZ, CHECK(proposer_id<>target_id), CHECK(give_resource<>want_resource));
CREATE INDEX IF NOT EXISTS kok_trade_offers_target_idx ON kok_trade_offers(target_id,status,created_at DESC);
CREATE INDEX IF NOT EXISTS kok_trade_offers_proposer_idx ON kok_trade_offers(proposer_id,status,created_at DESC);
CREATE TABLE IF NOT EXISTS kok_relations(id BIGSERIAL PRIMARY KEY, from_player BIGINT REFERENCES kok_players(id), to_player BIGINT REFERENCES kok_players(id), kind TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending', created_at TIMESTAMPTZ DEFAULT now(), UNIQUE(from_player,to_player,kind));
CREATE TABLE IF NOT EXISTS kok_battles(id BIGSERIAL PRIMARY KEY, attacker BIGINT REFERENCES kok_players(id), defender BIGINT REFERENCES kok_players(id), result JSONB NOT NULL DEFAULT '{}'::jsonb, created_at TIMESTAMPTZ DEFAULT now());
CREATE TABLE IF NOT EXISTS kok_settings(key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS kok_channels(id BIGSERIAL PRIMARY KEY, channel_id TEXT NOT NULL UNIQUE, title TEXT NOT NULL, invite_url TEXT NOT NULL DEFAULT '', enabled BOOLEAN NOT NULL DEFAULT TRUE, force_join BOOLEAN NOT NULL DEFAULT FALSE, auto_publish BOOLEAN NOT NULL DEFAULT TRUE, created_at TIMESTAMPTZ NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS kok_otp(owner_id BIGINT PRIMARY KEY, code_hash TEXT NOT NULL, expires_at TIMESTAMPTZ NOT NULL, attempts INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS kok_audit(id BIGSERIAL PRIMARY KEY, actor BIGINT, action TEXT NOT NULL, detail JSONB NOT NULL DEFAULT '{}'::jsonb, created_at TIMESTAMPTZ DEFAULT now());
CREATE INDEX IF NOT EXISTS kok_offers_status_idx ON kok_offers(status,created_at DESC);
CREATE TABLE IF NOT EXISTS kok_settlement_runs(id BIGSERIAL PRIMARY KEY, player_id BIGINT NOT NULL REFERENCES kok_players(id) ON DELETE CASCADE, cycle_start TIMESTAMPTZ NOT NULL, report JSONB NOT NULL DEFAULT '{}'::jsonb, created_at TIMESTAMPTZ NOT NULL DEFAULT now(), delivered_at TIMESTAMPTZ, UNIQUE(player_id,cycle_start));
CREATE INDEX IF NOT EXISTS kok_settlement_pending_idx ON kok_settlement_runs(delivered_at,cycle_start);
"""
RESOURCES={"money":2000,"gold_coin":0,"food":2000,"wood":2000,"meat":2000,"raw_iron":0,"iron":2000,"gold":2000,"silver":0,"stones":2000,"coal":0,"copper":0,"salt":0,"gems":0,"lead":0,"marble":0,"clothes":2000,"jewelry":0,"tools":0,"fasteners":0,"metal_parts":0}
UNITS={"swordsmen":1500,"gunmen":1500,"cavalry_swordsmen":1500,"cavalry_gunmen":1500,"special_guard":1500,"medium_cannons":1500,"large_cannons":1500,"small_ships":1500,"medium_ships":1500,"large_ships":1500,"caravans":1500}

RESOURCE_LABELS = {
    "money": "سکه نقره", "gold_coin": "سکه طلا", "gold": "طلای خام", "raw_iron": "سنگ‌آهن خام", "iron": "آهن خالص",
    "stones": "سنگ", "wood": "چوب", "food": "غلات و آذوقه",
    "meat": "گوشت و دام", "clothes": "پارچه و پوشاک", "coal": "زغال‌سنگ",
    "silver": "نقره خام", "jewelry": "زیورآلات", "tools": "ابزار آهنی", "fasteners": "پیچ، مهره و بست فلزی", "metal_parts": "قطعات فلزی صنعتی", "copper": "مس", "salt": "نمک", "gems": "سنگ‌های قیمتی", "lead": "سرب", "marble": "مرمر",
}
EQUIPMENT_LABELS = {
    "sword": "شمشیر", "spear": "نیزه", "shield": "سپر",
    "bow": "کمان", "arrows": "تیر", "armor": "زره",
    "helmet": "کلاه‌خود", "saddle": "زین و برگ",
    "lance": "نیزه سواره", "crossbow": "کمان زنبورکی",
    "siege_ram": "دژکوب", "catapult": "منجنیق",
    "ship_sails": "بادبان کشتی", "ship_armor": "زره کشتی",
}
EQUIPMENT_UNITS = {
    "sword": "قبضه", "spear": "قبضه", "shield": "عدد",
    "bow": "عدد", "arrows": "عدد", "armor": "دست",
    "helmet": "عدد", "saddle": "دست", "lance": "قبضه",
    "crossbow": "عدد", "siege_ram": "دستگاه", "catapult": "دستگاه",
    "ship_sails": "دست", "ship_armor": "بسته",
}
EQUIPMENT_EMOJI = {
    "sword": "⚔️", "spear": "🔱", "shield": "🛡️",
    "bow": "🏹", "arrows": "➶", "armor": "🦺",
    "helmet": "⛑️", "saddle": "🐎", "lance": "🏇",
    "crossbow": "🎯", "siege_ram": "🪵", "catapult": "🪨",
    "ship_sails": "⛵", "ship_armor": "🚢",
}
EQUIPMENT_RECIPES = {
    "sword": ("infantry", {"iron": 20, "wood": 5, "money": 8}, 10),
    "spear": ("infantry", {"iron": 12, "wood": 8, "money": 5}, 20),
    "shield": ("infantry", {"wood": 15, "iron": 5, "money": 5}, 10),
    "bow": ("ranged", {"wood": 20, "tools": 2, "money": 6}, 10),
    "arrows": ("ranged", {"wood": 10, "iron": 3, "money": 2}, 100),
    "crossbow": ("ranged", {"wood": 15, "iron": 12, "tools": 5, "money": 12}, 5),
    "armor": ("protection", {"iron": 35, "clothes": 10, "coal": 8, "money": 20}, 5),
    "helmet": ("protection", {"iron": 15, "coal": 4, "money": 8}, 10),
    "saddle": ("cavalry", {"wood": 12, "iron": 8, "clothes": 10, "money": 8}, 5),
    "lance": ("cavalry", {"wood": 18, "iron": 10, "money": 7}, 10),
    "siege_ram": ("siege", {"wood": 100, "iron": 30, "tools": 10, "money": 50}, 1),
    "catapult": ("siege", {"wood": 80, "iron": 20, "tools": 15, "money": 60}, 1),
    "ship_sails": ("naval", {"wood": 40, "clothes": 35, "tools": 8, "money": 30}, 1),
    "ship_armor": ("naval", {"iron": 60, "wood": 30, "coal": 15, "money": 45}, 1),
}
EQUIPMENT_CATEGORY_LABELS = {
    "infantry": "⚔️ تجهیزات پیاده‌نظام",
    "ranged": "🏹 سلاح‌های دوربرد",
    "protection": "🛡️ زره و حفاظت",
    "cavalry": "🐎 تجهیزات سواره‌نظام",
    "siege": "🏰 ادوات محاصره",
    "naval": "⚓ تجهیزات دریایی",
}

UNIT_LABELS = {
    "swordsmen": "شمشیرزنان پیاده", "gunmen": "تفنگ‌داران",
    "cavalry_swordsmen": "سواره‌نظام شمشیرزن",
    "cavalry_gunmen": "سواره‌نظام تفنگ‌دار",
    "special_guard": "گارد ویژه فرمانروا",
    "medium_cannons": "توپخانه متوسط", "large_cannons": "توپخانه سنگین",
    "small_ships": "کشتی‌های سبک", "medium_ships": "کشتی‌های متوسط",
    "large_ships": "کشتی‌های سنگین", "caravans": "کاروان‌های بازرگانی",
}
BUILDING_LABELS = {
    "stone_factory": "کارگاه سنگ‌بری", "wood_factory": "کارگاه چوب‌بری",
    "iron_factory": "کوره آهن‌گدازی", "gold_mine": "معدن طلا",
    "farm": "مزرعه غلات", "animal_farm": "دامداری",
    "clothes_factory": "کارگاه پارچه‌بافی", "bank": "خزانه‌داری",
    "swordsmen_camp": "اردوگاه شمشیرزنان", "gunmen_camp": "اردوگاه تفنگ‌داران",
    "cavalry_swordsmen_camp": "اصطبل سواره‌نظام شمشیرزن",
    "cavalry_gunmen_camp": "اصطبل سواره‌نظام تفنگ‌دار",
    "special_guard_camp": "پادگان گارد ویژه",
    "medium_cannon_factory": "کارگاه توپ‌سازی متوسط",
    "large_cannon_factory": "کارگاه توپ‌سازی سنگین",
    "small_shipyard": "کشتی‌سازی سبک", "medium_shipyard": "کشتی‌سازی متوسط",
    "large_shipyard": "کشتی‌سازی سنگین", "coal_mine": "معدن زغال‌سنگ",
    "blacksmith": "کارگاه آهنگری", "goldsmith": "کارگاه زرگری",
    "silversmith": "کارگاه نقره‌گری", "iron_mine": "معدن آهن", "silver_mine": "معدن نقره", "copper_mine": "معدن مس", "salt_mine": "معدن نمک", "gem_mine": "معدن سنگ‌های قیمتی", "lead_mine": "معدن سرب", "stone_quarry": "معدن سنگ", "marble_quarry": "معدن مرمر",
}

def resource_label(key):
    return RESOURCE_LABELS.get(key, key.replace("_", " ").capitalize())

def unit_label(key):
    return UNIT_LABELS.get(key, key.replace("_", " ").capitalize())

def building_label(key):
    return BUILDING_LABELS.get(key, key.replace("_", " ").capitalize())

RESOURCE_UNITS = {
    "money": "سکه نقره", "gold_coin": "سکه طلا", "gold": "گرم", "iron": "تن", "stones": "تن",
    "wood": "متر مربع", "food": "تن", "meat": "تن", "clothes": "دست",
    "coal": "تن", "raw_iron": "تن", "silver": "گرم", "jewelry": "قطعه", "tools": "قطعه", "fasteners": "قطعه", "metal_parts": "قطعه", "copper": "تن", "salt": "تن", "gems": "قیراط", "lead": "تن", "marble": "تن",
}
UNIT_COUNT_UNITS = {
    "swordsmen": "نفر", "gunmen": "نفر", "cavalry_swordsmen": "نفر",
    "cavalry_gunmen": "نفر", "special_guard": "نفر",
    "medium_cannons": "قبضه", "large_cannons": "قبضه",
    "small_ships": "فروند", "medium_ships": "فروند", "large_ships": "فروند",
    "caravans": "کاروان",
}

def resource_unit(key):
    return RESOURCE_UNITS.get(key, "واحد")

def unit_count_unit(key):
    return UNIT_COUNT_UNITS.get(key, "واحد")
BUILDINGS={"stone_factory":({"wood":500,"money":500},"stones",1500),"wood_factory":({"stones":500,"money":500},"wood",1500),"iron_factory":({"stones":800,"wood":500,"money":900},"iron",1000),"gold_mine":({"wood":500,"stones":500,"money":500},"gold",1500),"farm":({"wood":500,"stones":500},"food",1500),"animal_farm":({"wood":500,"iron":500,"stones":500},"meat",1500),"clothes_factory":({"gold":500,"money":500,"stones":500},"clothes",1500),"bank":({"iron":20000,"wood":20000,"stones":30000,"gold":5000,"silver":8000,"coal":5000},"money",1500),"swordsmen_camp":({"money":500,"stones":500,"wood":500},"swordsmen",500),"gunmen_camp":({"money":500,"gold":500,"iron":500},"gunmen",500),"cavalry_swordsmen_camp":({"iron":500,"gold":250,"stones":500,"money":250},"cavalry_swordsmen",500),"cavalry_gunmen_camp":({"gold":800,"stones":800,"money":500},"cavalry_gunmen",500),"special_guard_camp":({"money":1000,"stones":1000,"wood":1000},"special_guard",500),"medium_cannon_factory":({"iron":500,"money":250,"wood":250},"medium_cannons",1500),"large_cannon_factory":({"iron":500,"stones":500,"money":250,"gold":200},"large_cannons",1500),"small_shipyard":({"iron":200,"wood":200,"money":200},"small_ships",500),"medium_shipyard":({"iron":500,"wood":500,"money":500},"medium_ships",500),"large_shipyard":({"iron":1000,"wood":1000,"money":1000},"large_ships",500),
"coal_mine":({"wood":700,"iron":300,"money":800},"coal",1800),
"blacksmith":({"iron":900,"coal":500,"money":900},"tools",900),
"goldsmith":({"gold":700,"silver":300,"coal":250,"money":1200},"jewelry",450),
"silversmith":({"silver":700,"coal":250,"money":900},"jewelry",350), "iron_mine":({"wood":500,"stones":700,"money":650},"raw_iron",1500), "silver_mine":({"wood":700,"iron":350,"stones":500,"money":900},"silver",650), "copper_mine":({"wood":450,"iron":250,"stones":400,"money":550},"copper",1100), "salt_mine":({"wood":350,"stones":450,"money":400},"salt",1400), "gem_mine":({"wood":900,"iron":500,"stones":700,"money":1400},"gems",120), "lead_mine":({"wood":500,"iron":300,"stones":450,"money":600},"lead",900), "stone_quarry":({"wood":300,"money":350},"stones",2200), "marble_quarry":({"wood":600,"iron":250,"stones":300,"money":750},"marble",700)}

def connect():
    s=load(); kwargs={"row_factory":dict_row,"connect_timeout":10}
    if s.database_ssl in ("true","1","require") or ("railway" in s.database_url or "rlwy.net" in s.database_url): kwargs["sslmode"]="require"
    elif s.database_ssl in ("false","0","disable"): kwargs["sslmode"]="disable"
    return psycopg.connect(s.database_url,**kwargs)

def initialize():
    from .warfare import initialize_schema as initialize_warfare_schema
    with connect() as c:
        c.execute(DDL)
        initialize_warfare_schema(c)
        for key in RESOURCES:
            c.execute(
                "INSERT INTO kok_resources(player_id,key,amount) "
                "SELECT id,%s,0 FROM kok_players ON CONFLICT(player_id,key) DO NOTHING",
                (key,),
            )
        for key in EQUIPMENT_RECIPES:
            c.execute(
                "INSERT INTO kok_equipment(player_id,key,amount) "
                "SELECT id,%s,0 FROM kok_players ON CONFLICT(player_id,key) DO NOTHING",
                (key,),
            )

def seed_player(conn, player_id, realm_id=None):
    from .realms import STARTING_PROFILES
    profile = STARTING_PROFILES.get(realm_id, {"population": 1000000, "resource_multiplier": 1, "unit_multiplier": 1})
    conn.execute("UPDATE kok_players SET population=%s WHERE id=%s", (profile["population"], player_id))
    profile_resources = profile.get("resource_amounts")
    resources = (
        {key: int(profile_resources.get(key, RESOURCES[key])) for key in RESOURCES}
        if profile_resources
        else {key: int(value * profile["resource_multiplier"]) for key, value in RESOURCES.items()}
    )
    profile_units = profile.get("unit_amounts")
    units = (
        {key: int(profile_units.get(key, UNITS[key])) for key in UNITS}
        if profile_units
        else {key: int(value * profile["unit_multiplier"]) for key, value in UNITS.items()}
    )
    for key in EQUIPMENT_RECIPES:
        conn.execute("INSERT INTO kok_equipment(player_id,key,amount) VALUES(%s,%s,0) ON CONFLICT DO NOTHING", (player_id,key))
    for table,values in (("kok_resources",resources),("kok_units",units),("kok_buildings",{k:0 for k in BUILDINGS})):
        col="amount" if table!="kok_buildings" else "level"
        for key,val in values.items(): conn.execute(f"INSERT INTO {table}(player_id,key,{col}) VALUES(%s,%s,%s) ON CONFLICT DO NOTHING",(player_id,key,val))

# Base treasury income per building level, per in-game day.
# Six-hour settlements credit one quarter of these values.
BUILDING_DAILY_INCOME = {
    "stone_factory": 700, "wood_factory": 700, "iron_factory": 900,
    "gold_mine": 2500, "iron_mine": 1700, "silver_mine": 2100, "copper_mine": 1300, "salt_mine": 900, "gem_mine": 6000, "lead_mine": 1000, "stone_quarry": 900, "marble_quarry": 2600, "farm": 800, "animal_farm": 1000,
    "clothes_factory": 1500, "bank": 500000,
    "swordsmen_camp": 900, "gunmen_camp": 1200,
    "cavalry_swordsmen_camp": 1800, "cavalry_gunmen_camp": 2200,
    "special_guard_camp": 3000, "medium_cannon_factory": 3500,
    "large_cannon_factory": 5000, "small_shipyard": 4000,
    "medium_shipyard": 7000, "large_shipyard": 10000,
    "coal_mine": 1800, "blacksmith": 2600, "goldsmith": 4200, "silversmith": 3000,
}


# One gold coin is worth ten silver coins in the game economy.
CURRENCY_RATES = {"money": 1, "gold_coin": 10}
RESOURCE_IMPORTANCE = {
    "money": 100, "gold_coin": 98, "food": 96, "iron": 92, "raw_iron": 91,
    "wood": 88, "meat": 84, "gold": 80, "silver": 78,
    "coal": 74, "stones": 70, "copper": 66, "salt": 62,
    "lead": 58, "marble": 54, "gems": 52, "clothes": 50,
    "tools": 48, "fasteners": 47, "metal_parts": 46, "jewelry": 45,
}
RESOURCE_PRIORITY = tuple(RESOURCE_IMPORTANCE)

def resource_importance(key):
    return RESOURCE_IMPORTANCE.get(key, 0)

def resource_sort_key(key):
    return (-resource_importance(key), RESOURCE_PRIORITY.index(key) if key in RESOURCE_IMPORTANCE else len(RESOURCE_PRIORITY))

UNIT_PRIORITY = ("swordsmen", "gunmen", "cavalry_swordsmen", "cavalry_gunmen", "special_guard", "medium_cannons", "large_cannons", "small_ships", "medium_ships", "large_ships", "caravans")
EQUIPMENT_PRIORITY = tuple(EQUIPMENT_RECIPES)

def unit_sort_key(key):
    try:
        return UNIT_PRIORITY.index(key)
    except ValueError:
        return len(UNIT_PRIORITY)

def equipment_sort_key(key):
    try:
        return EQUIPMENT_PRIORITY.index(key)
    except ValueError:
        return len(EQUIPMENT_PRIORITY)
