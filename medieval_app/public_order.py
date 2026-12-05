"""Population, public morale, shortages and tax rules for the medieval game."""
from math import ceil

# Six-hour consumption per million inhabitants. Money is deliberately excluded:
# treasury cannot replace food, clothing or strategic materials.
CONSUMPTION_PER_MILLION = {
    "food": 120,
    "meat": 30,
    "clothes": 10,
    "wood": 8,
    "iron": 5,
    "coal": 4,
}


def calculate_public_effect(population, morale, stock, battles=0):
    """Return deterministic six-hour consumption, morale, population and tax effects."""
    population = max(0, int(population))
    morale = max(0, min(100, int(morale)))
    scale = max(1, ceil(population / 1_000_000))
    consumed = {}
    shortages = {}
    shortage_loss = 0

    for key, per_million in CONSUMPTION_PER_MILLION.items():
        required = per_million * scale
        available = max(0, int(stock.get(key, 0)))
        used = min(required, available)
        if used:
            consumed[key] = used
        missing = required - used
        if missing:
            shortages[key] = {"required": required, "available": available, "missing": missing}
            shortage_loss += max(2, ceil(6 * missing / required))

    war_loss = min(15, max(0, int(battles)) * 5)
    total_loss = min(30, shortage_loss + war_loss)
    if total_loss:
        new_morale = max(0, morale - total_loss)
    else:
        new_morale = min(100, morale + 1)

    population_loss = 0
    if new_morale < 50 and population:
        population_loss = max(1, population // 400)  # 0.25% per six-hour period
    new_population = max(0, population - population_loss)

    # Tax is a small per-capita levy, scaled by morale; below 50%, both
    # a shrinking population and weak public confidence reduce receipts.
    tax_income = (new_population * new_morale) // 1_000_000
    return {
        "population_before": population,
        "population_after": new_population,
        "population_loss": population_loss,
        "morale_before": morale,
        "morale_after": new_morale,
        "morale_loss": morale - new_morale if new_morale < morale else 0,
        "morale_recovery": new_morale - morale if new_morale > morale else 0,
        "consumed": consumed,
        "shortages": shortages,
        "battle_count": max(0, int(battles)),
        "war_morale_loss": war_loss,
        "tax_income": tax_income,
    }
