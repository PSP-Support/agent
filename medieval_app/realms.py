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
STARTING_PROFILES = {}
for _realm in REALMS:
    _rid = _realm["id"]
    _tier = "major" if _rid in _MAJOR else ("small" if _rid in _SMALL else "regional")
    STARTING_PROFILES[_rid] = {
        "tier": _tier,
        "population": _POPULATION_ESTIMATES.get(_rid, {"major": 8000000, "regional": 2500000, "small": 650000}[_tier]),
        "resource_multiplier": {"major": 5, "regional": 2, "small": 1}[_tier],
        "unit_multiplier": {"major": 4, "regional": 2, "small": 1}[_tier],
    }
