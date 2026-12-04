"""Historical playable realms for the 1400 CE campaign.

This is a curated initial catalogue, not a claim that every polity or border is
known with equal certainty. Vassalage is descriptive metadata only: it never
blocks independent player selection.
"""

CONTINENTS = [
    ("africa", "آفریقا"),
    ("asia", "آسیا"),
    ("europe", "اروپا"),
    ("americas", "قاره آمریکا"),
]

# id, continent, region, Persian name, polity type, capital, historical overlord/status
_ROWS = [
("abyssinia","africa","east","امپراتوری حبشه","امپراتوری","دربار سیار (ناحیه شیوا)","مستقل"),
("mali","africa","west","امپراتوری مالی","امپراتوری","نیانی","مستقل"),
("kanem","africa","central","امپراتوری کانم","امپراتوری","نجیمی","مستقل"),
("bornu","africa","central","پادشاهی بورنو","پادشاهی","نگازارگامو","مستقل"),
("hafsid","africa","north","سلطنت حفصیان","سلطنت","تونس","مستقل"),
("marinid","africa","north","سلطنت مرینیان","سلطنت","فاس","مستقل"),
("tlemcen","africa","north","پادشاهی تلمسان","پادشاهی","تلمسان","مستقل"),
("mamluk","africa","north","سلطنت ممالیک","سلطنت","قاهره","مستقل"),
("makuria","africa","north","پادشاهی مقُره","پادشاهی","دنقله","مستقل"),
("kilwa","africa","east","سلطنت کیلوا","سلطنت‌شهر","کیلوا","مستقل"),
("ethiopian_adel","africa","east","سلطنت عدل","سلطنت","زیلع","مستقل"),
("mossi","africa","west","پادشاهی موسّی","پادشاهی","واگادوگو","مستقل"),
("songhai","africa","west","پادشاهی سونگای","پادشاهی","گائو","مستقل"),
("kongo","africa","central","پادشاهی کنگو","پادشاهی","مبانزا کنگو","مستقل"),
("benin","africa","west","پادشاهی بنین","پادشاهی","بنین‌سیتی","مستقل"),
("zimbabwe","africa","south","پادشاهی زیمبابوه","پادشاهی","زیمبابوه بزرگ","مستقل"),
("england","europe","west","پادشاهی انگلستان","پادشاهی","لندن","مستقل"),
("france","europe","west","پادشاهی فرانسه","پادشاهی","پاریس","مستقل"),
("castile","europe","south","پادشاهی کاستیا","پادشاهی","تولدو","مستقل"),
("aragon","europe","south","تاج آراگون","اتحاد پادشاهی‌ها","ساراگوسا","مستقل"),
("portugal","europe","south","پادشاهی پرتغال","پادشاهی","لیسبون","مستقل"),
("navarre","europe","south","پادشاهی ناوار","پادشاهی","پامپلونا","مستقل"),
("granada","europe","south","امارت غرناطه","امارت","غرناطه","مستقل"),
("byzantium","europe","east","امپراتوری بیزانس","امپراتوری","قسطنطنیه","مستقل"),
("ottoman","europe","east","سلطنت عثمانی","سلطنت","بورسا","مستقل"),
("hungary","europe","east","پادشاهی مجارستان","پادشاهی","بودا","مستقل"),
("poland","europe","east","پادشاهی لهستان","پادشاهی","کراکوف","مستقل"),
("lithuania","europe","east","دوک‌نشین بزرگ لیتوانی","دوک‌نشین بزرگ","ویلنیوس","مستقل"),
("moscow","europe","east","دوک‌نشین بزرگ مسکو","دوک‌نشین بزرگ","مسکو","تابعیت تاریخی از اردوی زرین در حال افول"),
("novgorod","europe","east","جمهوری نووگورود","جمهوری","نووگورود","مستقل"),
("tver","europe","east","دوک‌نشین تور","دوک‌نشین","تور","مستقل"),
("ryazan","europe","east","دوک‌نشین ریازان","دوک‌نشین","ریازان","مستقل"),
("golden_horde","europe","east","اردوی زرین","خانات","سارای","مستقل"),
("crimea","europe","east","خانات کریمه","خانات","سولخات","وابسته به اردوی زرین"),
("teutonic","europe","north","دولت فرقه تتونیک","دولت فرقه‌ای","مارینبورگ","مستقل"),
("sweden","europe","north","پادشاهی سوئد","پادشاهی","استکهلم","عضو اتحادیه کالمار"),
("denmark","europe","north","پادشاهی دانمارک","پادشاهی","کپنهاگ","عضو اتحادیه کالمار"),
("norway","europe","north","پادشاهی نروژ","پادشاهی","برگن","عضو اتحادیه کالمار"),
("scotland","europe","north","پادشاهی اسکاتلند","پادشاهی","ادینبرو","مستقل"),
("hre","europe","central","امپراتوری مقدس روم","امپراتوری انتخابی","پراگ / آلمان","مستقل"),
("bohemia","europe","central","پادشاهی بوهم","پادشاهی","پراگ","درون امپراتوری مقدس روم"),
("bavaria","europe","central","دوک‌نشین باواریا","دوک‌نشین","مونیخ","درون امپراتوری مقدس روم"),
("saxony","europe","central","دوک‌نشین زاکسن","دوک‌نشین","ویتنبرگ","درون امپراتوری مقدس روم"),
("brandenburg","europe","central","مارگراف‌نشین براندنبورگ","مارگراف‌نشین","برلین","درون امپراتوری مقدس روم"),
("burgundy","europe","west","دوک‌نشین بورگوندی","دوک‌نشین","دیژون","درون امپراتوری مقدس روم"),
("venice","europe","south","جمهوری ونیز","جمهوری دریایی","ونیز","مستقل"),
("genoa","europe","south","جمهوری جنوا","جمهوری دریایی","جنوا","مستقل"),
("florence","europe","south","جمهوری فلورانس","جمهوری‌شهر","فلورانس","مستقل"),
("milan","europe","south","دوک‌نشین میلان","دوک‌نشین","میلان","مستقل"),
("papal","europe","south","دولت‌های پاپی","حکومت دینی","رم","مستقل"),
("naples","europe","south","پادشاهی ناپل","پادشاهی","ناپل","مستقل"),
("serbia","europe","east","دسپوت‌نشین صربستان","دسپوت‌نشین","سمِدرِوو","مستقل"),
("bosnia","europe","east","پادشاهی بوسنی","پادشاهی","یایتسه","مستقل"),
("wallachia","europe","east","شاهزاده‌نشین والاچیا","شاهزاده‌نشین","تارگوویشته","خراج‌گزار متغیر عثمانی و مجارستان"),
("moldavia","europe","east","شاهزاده‌نشین مولداوی","شاهزاده‌نشین","سوچاوا","خراج‌گزار متغیر"),
("albania","europe","east","شاهزاده‌نشین‌های آلبانی","مجموعه شاهزاده‌نشین‌ها","کرویه","مستقل / زیر فشار عثمانی"),
("cyprus","europe","east","پادشاهی قبرس","پادشاهی","نیکوزیا","مستقل"),
("georgia","asia","west","پادشاهی گرجستان","پادشاهی","تفلیس","مستقل"),
("trebizond","asia","west","امپراتوری ترابوزان","امپراتوری","ترابوزان","مستقل"),
("karaman","asia","west","قرامانیان","بیگ‌نشین","لارنده","مستقل"),
("aq_qoyunlu","asia","west","آق‌قویونلو","اتحادیه ترکمانی","دیاربکر","مستقل"),
("qara_qoyunlu","asia","west","قره‌قویونلو","اتحادیه ترکمانی","تبریز","مستقل"),
("timurid","asia","central","امپراتوری تیموری","امپراتوری","سمرقند","مستقل"),
("chagatai","asia","central","خانات جغتای","خانات","کاشغر","مستقل"),
("moghulistan","asia","central","مغولستان","خانات","آلمالیق","مستقل"),
("northern_yuan","asia","east","یوآن شمالی","خانات","اردوی خان (مغولستان)","مستقل"),
("ming","asia","east","سلسله مینگ","امپراتوری","نانجینگ","مستقل"),
("joseon","asia","east","پادشاهی چوسان","پادشاهی","هان‌یانگ","مستقل"),
("japan","asia","east","ژاپن دوره موروماچی","شوگون‌سالاری","کیوتو","امپراتوری تشریفاتی و شوگون‌سالاری"),
("ryukyu","asia","east","پادشاهی ریوکیو","پادشاهی","شوری","مستقل"),
("vijayanagara","asia","south","امپراتوری ویجایاناگارا","امپراتوری","ویجایاناگارا","مستقل"),
("bahmani","asia","south","سلطنت بهمنی","سلطنت","گلبرگه","مستقل"),
("delhi","asia","south","سلطنت دهلی","سلطنت","دهلی","مستقل"),
("jaunpur","asia","south","سلطنت جونپور","سلطنت","جونپور","مستقل"),
("bengal","asia","south","سلطنت بنگال","سلطنت","پاندوا","مستقل"),
("gujarat","asia","south","سلطنت گجرات","سلطنت","احمدآباد","مستقل"),
("malwa","asia","south","سلطنت مالوا","سلطنت","ماندو","مستقل"),
("kashmir","asia","south","سلطنت کشمیر","سلطنت","سرینگر","مستقل"),
("lan_xang","asia","southeast","پادشاهی لان‌زانگ","پادشاهی","لوانگ پرابانگ","مستقل"),
("ayutthaya","asia","southeast","پادشاهی آیوتایا","پادشاهی","آیوتایا","مستقل"),
("khmer","asia","southeast","امپراتوری خمر","امپراتوری","آنگکور / پنوم‌پن","مستقل"),
("ava","asia","southeast","پادشاهی آوا","پادشاهی","آوا","مستقل"),
("majapahit","asia","southeast","امپراتوری ماجاپاهیت","امپراتوری","ماجاپاهیت","مستقل"),
("malacca","asia","southeast","سلطنت مالاکا","سلطنت","مالاکا","مستقل"),
("champa","asia","southeast","پادشاهی چامپا","پادشاهی","ویجایا","مستقل"),
("mali_sindh","asia","south","سلطنت سند","سلطنت","تهته","مستقل"),
("tenochtitlan","americas","north","شهر-دولت تنوشتیتلان","دولت‌شهر","تنوشتیتلان","مستقل"),
("tarascan","americas","north","دولت تاراسکی","پادشاهی","تسینتسونتسان","مستقل"),
("maya","americas","north","دولت‌شهرهای مایا","مجموعه دولت‌شهرها","مایاپان / دولت‌شهرهای مستقل","مستقل"),
("cusco","americas","south","پادشاهی کوسکو","پادشاهی","کوسکو","مستقل"),
("chimu","americas","south","پادشاهی چیمو","پادشاهی","چان‌چان","مستقل"),
("muisca","americas","south","کنفدراسیون موئیسکا","کنفدراسیون","هونزا و باکاتا","مستقل"),
]

REGION_NAMES = {
"africa":{"north":"شمال آفریقا","west":"غرب آفریقا","central":"آفریقای مرکزی","east":"شرق آفریقا","south":"جنوب آفریقا"},
"europe":{"west":"اروپای غربی","east":"اروپای شرقی","central":"اروپای مرکزی","north":"اروپای شمالی","south":"اروپای جنوبی"},
"asia":{"west":"آسیای غربی","central":"آسیای مرکزی","east":"آسیای شرقی","south":"آسیای جنوبی","southeast":"جنوب‌شرق آسیا"},
"americas":{"north":"آمریکای شمالی و مرکزی","south":"آمریکای جنوبی"},
}
REALMS = [
    {"id":i,"continent":c,"region":r,"name":n,"type":t,"capital":cap,"historical_status":status}
    for i,c,r,n,t,cap,status in _ROWS
]
REALM_BY_ID = {x["id"]:x for x in REALMS}
CONTINENT_BY_ID = dict(CONTINENTS)
def regions_for(continent):
    found=sorted({x["region"] for x in REALMS if x["continent"]==continent}, key=lambda k: REGION_NAMES[continent][k])
    return [(k,REGION_NAMES[continent][k]) for k in found]
def realms_for(continent, region):
    return sorted((x for x in REALMS if x["continent"]==continent and x["region"]==region), key=lambda x:x["name"])

# Historically attested names offered as inspiration; these are optional suggestions,
# not a forced assignment of the actual 1400 ruler to a player's character.
RULER_SUGGESTIONS = {
    "africa": ["مانسا موسی", "سوننی علی", "علی بن عثمان"],
    "asia": ["تیمور", "بایزید", "یونگ‌له"],
    "europe": ["هانری", "شارل", "زیگیسموند"],
    "americas": ["اویتزوتل", "نتساهوال‌کویوتل", "یاوار واکاک"],
}

# Broad historical-scale estimates for initial game balance. Population figures are
# rounded estimates, not census counts; resource/army multipliers are gameplay abstractions.
_MAJOR = {
    "ming","timurid","mamluk","ottoman","france","hre","lithuania","golden_horde",
    "delhi","vijayanagara","majapahit","mali","abyssinia","poland","castile",
    "england","hungary","japan","joseon","khmer","ayutthaya","byzantium",
}
_SMALL = {
    "novgorod","tver","ryazan","florence","venice","genoa","milan","papal",
    "naples","cyprus","granada","navarre","teutonic","brandenburg","saxony",
    "bavaria","trebizond","malacca","ryukyu","makuria","kilwa","mossi",
    "tenochtitlan","tarascan","muisca","chimu",
}
_POPULATION_ESTIMATES = {
    "ming": 55000000, "france": 15000000, "hre": 12000000, "delhi": 12000000,
    "timurid": 10000000, "vijayanagara": 8000000, "mamluk": 8000000,
    "ottoman": 7000000, "bengal": 6000000, "mali": 5000000,
    "castile": 5000000, "majapahit": 5000000, "england": 4000000,
    "poland": 4000000, "lithuania": 4000000, "golden_horde": 4000000,
    "japan": 10000000, "joseon": 5000000, "abyssinia": 3000000,
}
# Starting inventories are gameplay estimates, not precise historical census data.
# Regional economic patterns are deliberately broad; selected realms receive
# additional adjustments for well-attested strengths such as steppe cavalry,
# trans-Saharan gold trade, or maritime commerce.
_REGION_ECONOMY = {
    "africa": {"gold": 1.35, "food": 1.15, "meat": 1.2, "wood": 0.9, "iron": 0.9},
    "asia_central": {"gold": 1.25, "food": 1.0, "meat": 1.25, "clothes": 1.1, "wood": 0.85},
    "asia_east": {"food": 1.3, "wood": 1.15, "clothes": 1.3, "iron": 1.1},
    "asia_south": {"food": 1.4, "clothes": 1.2, "gold": 1.1, "meat": 1.05},
    "asia_west": {"gold": 1.15, "iron": 1.15, "food": 1.1, "meat": 1.05},
    "asia_southeast": {"food": 1.3, "wood": 1.3, "clothes": 1.15},
    "europe_north": {"wood": 1.35, "iron": 1.25, "food": 1.15, "meat": 1.15},
    "europe_central": {"iron": 1.25, "wood": 1.1, "food": 1.1, "stones": 1.15},
    "europe_west": {"food": 1.2, "clothes": 1.2, "iron": 1.05},
    "europe_south": {"gold": 1.15, "food": 1.1, "clothes": 1.15, "wood": 0.95},
    "americas_north": {"food": 1.3, "meat": 1.1, "wood": 1.15, "gold": 1.05},
    "americas_south": {"food": 1.2, "gold": 1.15, "stones": 1.15, "wood": 1.0},
}
_REALM_ECONOMY = {
    "timurid": {"gold": 1.35, "iron": 1.2, "food": 1.25, "meat": 1.35, "clothes": 1.1},
    "ming": {"food": 1.5, "clothes": 1.35, "wood": 1.2, "iron": 1.2},
    "mali": {"gold": 1.65, "food": 1.25, "meat": 1.15},
    "venice": {"money": 1.5, "wood": 1.25, "iron": 1.1},
    "genoa": {"money": 1.35, "wood": 1.2},
    "mamluk": {"money": 1.25, "food": 1.2, "clothes": 1.25},
    "abyssinia": {"gold": 1.2, "food": 1.2, "meat": 1.25},
    "kilwa": {"gold": 1.3, "wood": 1.15},
    "england": {"wool": 1.0, "food": 1.1, "wood": 1.1},
    "japan": {"food": 1.25, "wood": 1.25, "iron": 1.1},
}
_REGION_ARMY = {
    "africa": {"swordsmen": 1.1, "cavalry_swordsmen": 1.05, "caravans": 1.15},
    "asia_central": {"cavalry_swordsmen": 1.5, "cavalry_gunmen": 1.2, "caravans": 1.25},
    "asia_east": {"swordsmen": 1.25, "gunmen": 1.05, "medium_ships": 1.1},
    "asia_south": {"swordsmen": 1.2, "cavalry_swordsmen": 1.15},
    "asia_west": {"cavalry_swordsmen": 1.2, "swordsmen": 1.1},
    "asia_southeast": {"small_ships": 1.25, "medium_ships": 1.15},
    "europe_north": {"swordsmen": 1.2, "medium_ships": 1.15},
    "europe_central": {"swordsmen": 1.2, "medium_cannons": 1.1},
    "europe_west": {"swordsmen": 1.15, "caravans": 1.05},
    "europe_south": {"small_ships": 1.3, "medium_ships": 1.2},
    "americas_north": {"swordsmen": 1.2, "special_guard": 1.1},
    "americas_south": {"swordsmen": 1.15, "special_guard": 1.05},
}
_REALM_ARMY = {
    "timurid": {"cavalry_swordsmen": 1.9, "cavalry_gunmen": 0.35, "caravans": 1.3, "large_ships": 0.1},
    "ming": {"swordsmen": 1.35, "gunmen": 0.8, "medium_cannons": 1.25, "large_cannons": 1.1, "large_ships": 1.25},
    "mali": {"cavalry_swordsmen": 1.25, "caravans": 1.5, "large_ships": 0.2},
    "venice": {"small_ships": 1.5, "medium_ships": 1.7, "large_ships": 1.35},
    "genoa": {"small_ships": 1.4, "medium_ships": 1.5},
    "ottoman": {"cavalry_swordsmen": 1.3, "swordsmen": 1.2, "medium_cannons": 1.1},
    "japan": {"swordsmen": 1.35, "special_guard": 1.2, "large_ships": 0.3},
}
STARTING_PROFILES = {}
for _realm in REALMS:
    _rid, _continent, _region = _realm["id"], _realm["continent"], _realm["region"]
    _tier = "major" if _rid in _MAJOR else ("small" if _rid in _SMALL else "regional")
    _base_resource = {"major": 10000, "regional": 4000, "small": 2000}[_tier]
    _base_unit = {"major": 6000, "regional": 2400, "small": 1200}[_tier]
    _economy = dict(_REGION_ECONOMY.get(f"{_continent}_{_region}", _REGION_ECONOMY.get(_continent, {})))
    _economy.update(_REALM_ECONOMY.get(_rid, {}))
    _army = dict(_REGION_ARMY.get(f"{_continent}_{_region}", _REGION_ARMY.get(_continent, {})))
    _army.update(_REALM_ARMY.get(_rid, {}))
    _resource_amounts = {k: int(_base_resource * _economy.get(k, 1.0)) for k in ("money", "gold", "iron", "stones", "wood", "food", "meat", "clothes")}
    _unit_amounts = {k: int(_base_unit * _army.get(k, 1.0)) for k in ("swordsmen", "gunmen", "cavalry_swordsmen", "cavalry_gunmen", "special_guard", "medium_cannons", "large_cannons", "small_ships", "medium_ships", "large_ships", "caravans")}
    STARTING_PROFILES[_rid] = {
        "tier": _tier,
        "population": _POPULATION_ESTIMATES.get(_rid, {"major": 8000000, "regional": 2500000, "small": 650000}[_tier]),
        "resource_multiplier": {"major": 5, "regional": 2, "small": 1}[_tier],
        "unit_multiplier": {"major": 4, "regional": 2, "small": 1}[_tier],
        "resource_amounts": _resource_amounts,
        "unit_amounts": _unit_amounts,
    }
