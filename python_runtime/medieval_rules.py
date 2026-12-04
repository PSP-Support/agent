"""Medieval game rules adapted from Telegram-Strategic-GameBot.

The reference game's starter quantities, building costs, weekly output and
trade defaults are retained for the isolated test runtime. No production
player is initialized by importing this module.
"""
from __future__ import annotations

from collections.abc import Mapping
import json


# Exact starter values from the reference project's asset_catalog.py.
RESOURCE_DEFAULTS: dict[str, int] = {
    "money": 2000, "gold": 2000, "iron": 2000, "stones": 2000,
    "wood": 2000, "food": 2000, "meat": 2000, "clothes": 2000,
}
UNIT_DEFAULTS: dict[str, int] = {
    "swordsmen": 1500, "gunmen": 1500, "cavalry_swordsmen": 1500,
    "cavalry_gunmen": 1500, "special_guard": 1500, "medium_cannons": 1500,
    "large_cannons": 1500, "small_ships": 1500, "medium_ships": 1500,
    "large_ships": 1500, "caravans": 1500,
}
BUILDING_DEFAULTS: dict[str, int] = {
    "stone_factory": 0, "wood_factory": 0, "iron_factory": 0,
    "gold_mine": 0, "farm": 0, "animal_farm": 0, "clothes_factory": 0,
    "bank": 0, "swordsmen_camp": 0, "gunmen_camp": 0,
    "cavalry_swordsmen_camp": 0, "cavalry_gunmen_camp": 0,
    "special_guard_camp": 0, "medium_cannon_factory": 0,
    "large_cannon_factory": 0, "small_shipyard": 0,
    "medium_shipyard": 0, "large_shipyard": 0,
}

# (asset kind, produced key, output per building level per weekly cycle)
BUILDING_OUTPUTS: dict[str, tuple[str, str, int]] = {
    "stone_factory": ("resource", "stones", 1500),
    "wood_factory": ("resource", "wood", 1500),
    "iron_factory": ("resource", "iron", 1500),
    "gold_mine": ("resource", "gold", 1500),
    "farm": ("resource", "food", 1500),
    "animal_farm": ("resource", "meat", 1500),
    "clothes_factory": ("resource", "clothes", 1500),
    "bank": ("resource", "money", 1500),
    "swordsmen_camp": ("unit", "swordsmen", 500),
    "gunmen_camp": ("unit", "gunmen", 500),
    "cavalry_swordsmen_camp": ("unit", "cavalry_swordsmen", 500),
    "cavalry_gunmen_camp": ("unit", "cavalry_gunmen", 500),
    "special_guard_camp": ("unit", "special_guard", 500),
    "medium_cannon_factory": ("unit", "medium_cannons", 1500),
    "large_cannon_factory": ("unit", "large_cannons", 1500),
    "small_shipyard": ("unit", "small_ships", 500),
    "medium_shipyard": ("unit", "medium_ships", 500),
    "large_shipyard": ("unit", "large_ships", 500),
}

# Exact per-level costs from the reference project's BUILTIN_COSTS.
BUILDING_COSTS: dict[str, dict[str, int]] = {
    "stone_factory": {"wood": 500, "money": 500},
    "wood_factory": {"stones": 500, "money": 500},
    "iron_factory": {"stones": 500, "money": 500},
    "gold_mine": {"wood": 500, "stones": 500, "money": 500},
    "farm": {"wood": 500, "stones": 500},
    "animal_farm": {"wood": 500, "iron": 500, "stones": 500},
    "clothes_factory": {"gold": 500, "money": 500, "stones": 500},
    "bank": {"stones": 500, "iron": 500, "gold": 500},
    "swordsmen_camp": {"money": 500, "stones": 500, "wood": 500},
    "gunmen_camp": {"money": 500, "gold": 500, "iron": 500},
    "cavalry_swordsmen_camp": {"iron": 500, "gold": 250, "stones": 500, "money": 250},
    "cavalry_gunmen_camp": {"gold": 800, "stones": 800, "money": 500},
    "special_guard_camp": {"money": 1000, "stones": 1000, "wood": 1000},
    "medium_cannon_factory": {"iron": 500, "money": 250, "wood": 250},
    "large_cannon_factory": {"iron": 500, "stones": 500, "money": 250, "gold": 200},
    "small_shipyard": {"iron": 200, "wood": 200, "money": 200},
    "medium_shipyard": {"iron": 500, "wood": 500, "money": 500},
    "large_shipyard": {"iron": 1000, "wood": 1000, "money": 1000},
}

TRADE_SETTINGS_DEFAULTS: dict[str, int] = {
    "sea_min_per_unit": 30, "land_min_per_unit": 45, "fee_per_unit": 20,
    "cap_small": 500, "cap_medium": 1500, "cap_large": 4000,
    "cap_caravan": 250, "caravan_cost": 50, "offer_expiry_min": 120,
    "toll_sue": 500, "toll_pan": 500, "toll_kie": 150, "toll_dan": 50,
    "toll_gib": 100, "toll_bos": 100, "toll_dar": 100, "toll_hor": 100,
    "toll_bab": 100, "toll_mal": 200, "toll_sun": 100, "toll_lom": 100,
    "toll_tsu": 100, "toll_ber": 100, "toll_mag": 150, "toll_moz": 50,
    "toll_sin": 50, "toll_sah": 100, "toll_cau": 100, "toll_zag": 100,
    "toll_pam": 150, "toll_khy": 100,
}


def source_defaults() -> dict[str, Mapping]:
    """Return fresh copies so callers cannot mutate canonical defaults."""
    return {
        "resources": dict(RESOURCE_DEFAULTS),
        "units": dict(UNIT_DEFAULTS),
        "buildings": dict(BUILDING_DEFAULTS),
        "building_outputs": dict(BUILDING_OUTPUTS),
        "building_costs": {key: dict(value) for key, value in BUILDING_COSTS.items()},
        "trade_settings": dict(TRADE_SETTINGS_DEFAULTS),
    }


def initialize_test_realm(conn, telegram_id: int, settings) -> None:
    """Seed one approved player, only in the isolated APP_ENV=test runtime.

    This is opt-in. It never runs at module import or application boot, and it
    does not update game_players, the existing treasury, or country fields.
    """
    if getattr(settings, "app_env", None) != "test":
        raise RuntimeError("Medieval starter data can only be initialized in APP_ENV=test")

    with conn.transaction():
        player = conn.execute(
            "SELECT approved FROM game_players WHERE telegram_id = %s FOR UPDATE",
            (telegram_id,),
        ).fetchone()
        if player is None:
            raise LookupError("Player does not exist in game_players")
        approved = player["approved"] if isinstance(player, dict) else player[0]
        if not approved:
            raise PermissionError("Only an approved test player can receive starter assets")

        for key, amount in RESOURCE_DEFAULTS.items():
            conn.execute(
                """INSERT INTO game_medieval_resources (telegram_id, resource_key, amount)
                   VALUES (%s, %s, %s) ON CONFLICT (telegram_id, resource_key) DO NOTHING""",
                (telegram_id, key, amount),
            )
        for key, amount in UNIT_DEFAULTS.items():
            conn.execute(
                """INSERT INTO game_medieval_units (telegram_id, unit_key, quantity)
                   VALUES (%s, %s, %s) ON CONFLICT (telegram_id, unit_key) DO NOTHING""",
                (telegram_id, key, amount),
            )
        for key, level in BUILDING_DEFAULTS.items():
            conn.execute(
                """INSERT INTO game_medieval_buildings (telegram_id, building_key, level)
                   VALUES (%s, %s, %s) ON CONFLICT (telegram_id, building_key) DO NOTHING""",
                (telegram_id, key, level),
            )
        for key, value in TRADE_SETTINGS_DEFAULTS.items():
            conn.execute(
                """INSERT INTO game_medieval_trade_settings (setting_key, setting_value)
                   VALUES (%s, %s) ON CONFLICT (setting_key) DO NOTHING""",
                (key, value),
            )


def change_resource(conn, telegram_id: int, resource_key: str, delta: int) -> int:
    """Atomically change stock; negative balances are rejected."""
    if resource_key not in RESOURCE_DEFAULTS:
        raise KeyError(f"Unknown medieval resource: {resource_key}")
    if not isinstance(delta, int) or isinstance(delta, bool) or delta == 0:
        raise ValueError("delta must be a non-zero integer")
    with conn.transaction():
        row = conn.execute(
            """UPDATE game_medieval_resources
               SET amount = amount + %s, updated_at = NOW()
               WHERE telegram_id = %s AND resource_key = %s
                 AND amount + %s >= 0
               RETURNING amount""",
            (delta, telegram_id, resource_key, delta),
        ).fetchone()
        if row is None:
            exists = conn.execute(
                """SELECT 1 FROM game_medieval_resources
                   WHERE telegram_id = %s AND resource_key = %s""",
                (telegram_id, resource_key),
            ).fetchone()
            if exists is None:
                raise LookupError("Resource stock is not initialized for this player")
            raise ValueError("Insufficient resource stock")
        return int(row["amount"] if isinstance(row, dict) else row[0])


def upgrade_building(conn, telegram_id: int, building_key: str) -> int:
    """Charge the reference cost and atomically add one building level."""
    if building_key not in BUILDING_COSTS:
        raise KeyError(f"Unknown medieval building: {building_key}")
    with conn.transaction():
        for resource_key, cost in BUILDING_COSTS[building_key].items():
            result = conn.execute(
                """UPDATE game_medieval_resources
                   SET amount = amount - %s, updated_at = NOW()
                   WHERE telegram_id = %s AND resource_key = %s AND amount >= %s""",
                (cost, telegram_id, resource_key, cost),
            )
            if result.rowcount != 1:
                raise ValueError(f"Insufficient or uninitialized resource: {resource_key}")
        row = conn.execute(
            """INSERT INTO game_medieval_buildings (telegram_id, building_key, level)
               VALUES (%s, %s, 1)
               ON CONFLICT (telegram_id, building_key)
               DO UPDATE SET level = game_medieval_buildings.level + 1,
                             updated_at = NOW()
               RETURNING level""",
            (telegram_id, building_key),
        ).fetchone()
        return int(row["level"] if isinstance(row, dict) else row[0])


def apply_weekly_production(conn, telegram_id: int, cycle_key: str) -> dict[str, int]:
    """Apply weekly output once per player/cycle; retries are safe and idempotent."""
    if not isinstance(cycle_key, str) or not cycle_key.strip() or len(cycle_key) > 64:
        raise ValueError("cycle_key must be a non-empty string of at most 64 characters")
    produced: dict[str, int] = {}
    with conn.transaction():
        claimed = conn.execute(
            """INSERT INTO game_medieval_production_runs (telegram_id, cycle_key)
               VALUES (%s, %s) ON CONFLICT (telegram_id, cycle_key) DO NOTHING
               RETURNING telegram_id""",
            (telegram_id, cycle_key),
        ).fetchone()
        if claimed is None:
            return {}
        levels = conn.execute(
            """SELECT building_key, level FROM game_medieval_buildings
               WHERE telegram_id = %s AND level > 0""",
            (telegram_id,),
        ).fetchall()
        for row in levels:
            key = row["building_key"] if isinstance(row, dict) else row[0]
            level = int(row["level"] if isinstance(row, dict) else row[1])
            output = BUILDING_OUTPUTS.get(key)
            if output is None:
                continue
            kind, target_key, per_level = output
            amount = level * per_level
            if kind == "resource":
                conn.execute(
                    """INSERT INTO game_medieval_resources (telegram_id, resource_key, amount)
                       VALUES (%s, %s, %s)
                       ON CONFLICT (telegram_id, resource_key)
                       DO UPDATE SET amount = game_medieval_resources.amount + EXCLUDED.amount,
                                     updated_at = NOW()""",
                    (telegram_id, target_key, amount),
                )
            else:
                conn.execute(
                    """INSERT INTO game_medieval_units (telegram_id, unit_key, quantity)
                       VALUES (%s, %s, %s)
                       ON CONFLICT (telegram_id, unit_key)
                       DO UPDATE SET quantity = game_medieval_units.quantity + EXCLUDED.quantity,
                                     updated_at = NOW()""",
                    (telegram_id, target_key, amount),
                )
            produced[target_key] = produced.get(target_key, 0) + amount
        conn.execute(
            """UPDATE game_medieval_production_runs SET produced = %s::jsonb
               WHERE telegram_id = %s AND cycle_key = %s""",
            (json.dumps(produced, ensure_ascii=False), telegram_id, cycle_key),
        )
    return produced
