"""Medieval game defaults adapted from Telegram-Strategic-GameBot.

The source project's starting quantities are retained for the isolated test
runtime. No production player is initialized by importing this module.
"""
from __future__ import annotations

from collections.abc import Mapping


# Values mirror the source project's users table defaults.
RESOURCE_DEFAULTS: dict[str, int] = {
    "clothes": 2000,
    "money": 2000,
    "stones": 2000,
    "wood": 2000,
    "iron": 2000,
    "gold": 2000,
    "food": 2000,
    "meat": 2000,
}

UNIT_DEFAULTS: dict[str, int] = {
    "swordsmen": 1500,
    "gunmen": 1500,
    "cavalry_swordsmen": 1500,
    "cavalry_gunmen": 1500,
    "special_guard": 1500,
    "medium_cannons": 1500,
    "large_cannons": 1500,
    "small_ships": 1500,
    "medium_ships": 1500,
    "large_ships": 1500,
    "caravans": 1500,
}

BUILDING_DEFAULTS: dict[str, int] = {
    "stone_factory": 0,
    "wood_factory": 0,
    "iron_factory": 0,
    "gold_mine": 0,
    "farm": 0,
    "animal_farm": 0,
    "clothes_factory": 0,
    "bank": 0,
    "swordsmen_camp": 0,
    "gunmen_camp": 0,
    "cavalry_swordsmen_camp": 0,
    "cavalry_gunmen_camp": 0,
    "special_guard_camp": 0,
    "medium_cannon_factory": 0,
    "large_cannon_factory": 0,
    "small_shipyard": 0,
    "medium_shipyard": 0,
    "large_shipyard": 0,
}

TRADE_SETTINGS_DEFAULTS: dict[str, int] = {
    "sea_min_per_unit": 30,
    "land_min_per_unit": 45,
    "fee_per_unit": 20,
    "cap_small": 500,
    "cap_medium": 1500,
    "cap_large": 4000,
    "cap_caravan": 250,
    "caravan_cost": 50,
    "offer_expiry_min": 120,
}


def source_defaults() -> dict[str, Mapping[str, int]]:
    """Return fresh copies so callers cannot mutate the canonical defaults."""
    return {
        "resources": dict(RESOURCE_DEFAULTS),
        "units": dict(UNIT_DEFAULTS),
        "buildings": dict(BUILDING_DEFAULTS),
        "trade_settings": dict(TRADE_SETTINGS_DEFAULTS),
    }


def initialize_test_realm(conn, telegram_id: int, settings) -> None:
    """Seed a single already-approved player, only in the isolated test app.

    This is intentionally opt-in and never runs at module import or app boot.
    It does not update game_players, the existing treasury, or country fields.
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
    """Atomically change stock; negative balances are rejected by the database."""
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
