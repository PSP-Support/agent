"""Approximate playable territorial regions for the 1400 medieval campaign.

These are game-scale operational sectors, not claims of exact historical provincial borders.
Every generated sector is explicitly marked approximate until a realm-specific source is added.
"""
from .realms import REALM_BY_ID

SECTORS = (
    ("core", "حوزه مرکزی و پیرامون پایتخت", "plains"),
    ("north", "جبهه شمالی", "mixed"),
    ("south", "جبهه جنوبی", "mixed"),
    ("east", "جبهه شرقی", "mixed"),
    ("west", "جبهه غربی", "mixed"),
)

TERRAIN_LABELS = {
    "plains": "دشت و زمین هموار",
    "mountain": "کوهستانی",
    "forest": "جنگلی",
    "desert": "بیابانی",
    "coastal": "ساحلی",
    "mixed": "ناهمگون و ترکیبی",
}

# Broad terrain tendencies are gameplay approximations only; they are not
# precise GIS measurements or authoritative reconstructions of 1400 borders.
REGION_TERRAIN = {
    "africa": "mixed",
    "europe": "mixed",
    "asia": "mixed",
    "americas": "mixed",
}

def areas_for(realm_id):
    realm = REALM_BY_ID.get(realm_id)
    if not realm:
        return []
    terrain = REGION_TERRAIN.get(realm["continent"], "mixed")
    rows = []
    for key, label, default_terrain in SECTORS:
        rows.append({
            "id": f"{realm_id}:{key}",
            "realm_id": realm_id,
            "name": label,
            "capital": realm["capital"] if key == "core" else "",
            "terrain": "plains" if key == "core" else terrain,
            "confidence": "approximate",
            "source_note": "تقسیم‌بندی عملیاتی تقریبی برای گیم‌پلی؛ مرز تاریخی قطعی محسوب نمی‌شود.",
        })
    return rows

def area_by_id(realm_id, area_key):
    return next((row for row in areas_for(realm_id) if row["id"] == f"{realm_id}:{area_key}"), None)

def travel_days(origin_realm_id, target_realm_id, area_key="core"):
    """Coarse in-game travel estimate; deliberately not presented as a real route."""
    origin = REALM_BY_ID.get(origin_realm_id)
    target = REALM_BY_ID.get(target_realm_id)
    if not origin or not target:
        return 7
    if origin_realm_id == target_realm_id:
        base = 1
    elif origin["continent"] == target["continent"]:
        base = 4 if origin["region"] == target["region"] else 8
    else:
        base = 18
    return base + {"core": 0, "north": 1, "south": 2, "east": 2, "west": 2}.get(area_key, 2)
