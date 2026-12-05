from flask import Flask, Response, request, session, redirect, url_for, render_template_string, abort
from werkzeug.middleware.proxy_fix import ProxyFix
from functools import wraps
from datetime import datetime, timezone, timedelta
from .db import (
    connect, RESOURCES, UNITS, BUILDINGS, EQUIPMENT_RECIPES, EQUIPMENT_LABELS,
    EQUIPMENT_UNITS, EQUIPMENT_EMOJI, resource_label, unit_label, building_label,
    resource_unit, unit_count_unit, resource_sort_key, resource_importance, unit_sort_key, equipment_sort_key, seed_player,
)
from .config import load
import hashlib
import hmac
import html
import json
import os
import secrets
import urllib.request

_ADMIN_FONT_BYTES = None
_ADMIN_FONT_URL = "https://cdn.visualsandbox.com/uploads/981583020e9c45efb7a7e960b6ad179c/6fed19b4c0184539b9fe0f197659fc8b.bin"

SHELL = """<!doctype html><html lang="fa" dir="rtl"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>فرماندهی کل | پنل مدیریت</title>
<style>
@font-face{font-family:"A KORDi";src:url("/assets/a-kordi.ttf?v=2") format("truetype");font-style:normal;font-weight:400;font-display:swap}
*{box-sizing:border-box;font-family:"A KORDi",Tahoma,Arial,sans-serif}html,body,button,input,select,textarea,option,table,th,td{font-family:"A KORDi",Tahoma,Arial,sans-serif!important}body{margin:0;background:#f3f6fb;color:#17233b;font-family:"A KORDi",Tahoma,Arial;overflow-x:hidden}.layout{display:flex;min-height:100vh}.side{width:250px;flex-shrink:0;background:linear-gradient(165deg,#0d1932,#172b50 68%,#1d3d70);color:#fff;padding:26px 18px;position:sticky;top:0;height:100vh;overflow:auto;box-shadow:8px 0 30px #10234816}.side h2{font-size:19px}.side a{display:flex;align-items:center;gap:8px;color:#dbe7ff;text-decoration:none;padding:12px;border-radius:11px;margin:6px 0;transition:background .22s,transform .22s,color .22s}.side a:hover,.side a.active{background:#ffffff1a;color:#fff;transform:translateX(-3px)}.side .logout{background:#8c2c3b;color:#fff;text-align:center;margin-top:22px;justify-content:center}.main{padding:28px;flex:1;min-width:0;animation:pageIn .42s ease both}.top{display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;padding:16px 20px;background:linear-gradient(110deg,#fff,#edf4ff);border:1px solid #e0e9f7;border-radius:18px;box-shadow:0 8px 28px #152b5010}.top h1{margin:0 0 7px;font-size:23px}.muted{color:#71809a}.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:15px;margin:22px 0}.card{background:white;border:1px solid #e4eaf3;border-radius:17px;padding:20px;margin:14px 0;box-shadow:0 5px 20px #13264b0a;transition:transform .24s,box-shadow .24s,border-color .24s;animation:rise .45s ease both}.card:hover{transform:translateY(-3px);box-shadow:0 12px 30px #13264b15;border-color:#c9d9f3}.num{font-size:28px;font-weight:bold;color:#1d5fd1;margin-top:8px;font-variant-numeric:tabular-nums}.metric{display:flex;align-items:center;justify-content:space-between;gap:12px}.metric-icon{width:42px;height:42px;border-radius:13px;background:#eaf1ff;display:grid;place-items:center;font-size:21px}table{width:100%;border-collapse:collapse;background:#fff;border-radius:14px;overflow:hidden}td,th{text-align:right;padding:13px;border-bottom:1px solid #edf1f7;white-space:nowrap}th{background:#f5f8fd;color:#465879;font-size:13px}tr{transition:background .18s}tbody tr:hover{background:#f7faff}a{color:#245ecb;text-decoration:none}input,select,textarea,button{padding:11px 14px;border:1px solid #d5deeb;border-radius:10px;font:inherit;max-width:100%}input:focus,select:focus,textarea:focus{outline:3px solid #245ecb20;border-color:#6b96df}textarea{width:100%;min-height:120px;resize:vertical}button{background:#245ecb;color:#fff;border:0;cursor:pointer;transition:filter .2s,transform .2s,box-shadow .2s}button:hover{filter:brightness(1.07);transform:translateY(-1px);box-shadow:0 5px 14px #245ecb30}.success{background:#16834a!important;color:#fff!important}.danger{background:#b83232!important;color:#fff!important}.primary{background:#245ecb!important;color:#fff!important}.neutral{background:#edf2fa!important;color:#294064!important}.side .logout:hover{background:#a52a35}.form-row{display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin:10px 0}.form-row input,.form-row select{min-width:130px}.notice{padding:13px 16px;border-radius:12px;background:#eaf2ff;color:#174a9b;margin:14px 0;animation:rise .3s ease}.error{background:#fff0ef;color:#a52a21}.actions a{margin-inline:4px}.table-wrap{overflow:auto;border-radius:14px}.badge{display:inline-block;padding:5px 9px;border-radius:99px;background:#eaf1ff;color:#245ecb;font-size:12px}.badge.good{background:#e8f7ef;color:#147343}.badge.warn{background:#fff5df;color:#8a5a00}.badge.bad{background:#fff0ef;color:#a52a21}.bar{height:9px;background:#e8eef8;border-radius:99px;overflow:hidden;min-width:100px}.bar>span{display:block;height:100%;background:linear-gradient(90deg,#2c65c7,#55a0ef);border-radius:99px;transition:width .8s ease}.actions{display:flex;gap:7px;flex-wrap:wrap}.actions form{display:inline-flex}.section-title{display:flex;align-items:center;justify-content:space-between;gap:10px}.section-title h3{margin:0}.login{max-width:400px;margin:12vh auto}.login .card{padding:28px}.empty{padding:22px;text-align:center;color:#71809a}.fade{animation:rise .5s ease both}@keyframes rise{from{opacity:0;transform:translateY(12px)}to{opacity:1;transform:translateY(0)}}@keyframes pageIn{from{opacity:0;transform:translateY(7px)}to{opacity:1;transform:translateY(0)}}@media(max-width:850px){.layout{display:block}.side{width:100%;height:auto;position:relative;padding:12px}.side a{display:inline-flex;padding:8px;font-size:13px}.main{padding:14px}.top{padding:14px}.top h1{font-size:19px}.grid{grid-template-columns:repeat(2,minmax(0,1fr));gap:9px}.card{padding:14px;margin:10px 0}td,th{padding:9px;font-size:12px}.side h2{margin:8px}.num{font-size:23px}}@media(prefers-reduced-motion:reduce){*,*::before,*::after{animation:none!important;transition:none!important}}
</style><div class="layout"><aside class="side"><h2>♛ فرماندهی کل</h2><p style="color:#aebbd2">سامانه اداره قلمروها</p>
<a href="/">🏠 نمای کلی</a><a href="/?tab=applications">📜 درخواست‌های فرمانروایی</a><a href="/?tab=players">👥 بازیکنان و قلمروها</a><a href="/?tab=economy">💰 اقتصاد و دارایی‌ها</a><a href="/?tab=market">💱 بازار و قراردادها</a><a href="/?tab=diplomacy">🤝 دیپلماسی</a><a href="/?tab=broadcast">📣 پیام همگانی</a><a href="/?tab=updates">🔔 اطلاعیه به‌روزرسانی</a><a href="/?tab=channels">📡 کانال‌ها</a><a href="/?tab=settings">⚙️ تنظیمات بازی</a><a href="/?tab=reports">📊 گزارش‌ها و رویدادها</a><a class="logout" href="/logout">خروج امن</a></aside>
<main class="main"><div class="top"><div><h1>{{ title }}</h1><p class="muted">داشبورد مدیریتی بازی قرون‌وسطایی</p></div><span class="badge good">♛ دسترسی مالک سامانه</span></div>
{% if notice %}<div class="notice">{{notice}}</div>{% endif %}{{ body|safe }}</main></div></html>"""
LOGIN = """<!doctype html><html lang="fa" dir="rtl"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>ورود مدیر</title><style>@font-face{font-family:"A KORDi";src:url("/assets/a-kordi.ttf?v=2") format("truetype");font-style:normal;font-weight:400;font-display:swap}*{font-family:"A KORDi",Tahoma,Arial,sans-serif;box-sizing:border-box}html,body,button,input,select,textarea,option{font-family:"A KORDi",Tahoma,Arial,sans-serif!important}body{background:linear-gradient(140deg,#edf3ff,#f7f9fd)}.box{max-width:390px;margin:15vh auto;background:white;padding:28px;border-radius:20px;box-shadow:0 18px 50px #10234820;animation:rise .4s ease}@keyframes rise{from{opacity:0;transform:translateY(12px)}to{opacity:1;transform:none}}input,button{width:100%;padding:13px;margin:8px 0;border-radius:9px;border:1px solid #ccd5e4}button{background:#245ecb;color:white;border:0}</style><div class="box"><h2>♛ ورود فرمانده کل</h2><p>در تلگرام به ربات دستور /admincode را بفرستید تا کد یک‌بارمصرف دریافت کنید.</p>{% if error %}<p style="color:#a52a21">{{error}}</p>{% endif %}<form method="post"><input type="hidden" name="csrf" value="{{csrf}}"><input name="code" inputmode="numeric" pattern="[0-9]{6}" maxlength="6" placeholder="کد شش‌رقمی" required><button>ورود امن</button></form></div></html>"""


def create_app(bot=None):
    s = load()
    app = Flask(__name__)
    app.secret_key = s.session_secret
    public_url = (os.getenv("PUBLIC_BASE_URL") or "").strip().lower()
    app.config.update(SESSION_COOKIE_HTTPONLY=True, SESSION_COOKIE_SAMESITE="Lax",
                      SESSION_COOKIE_SECURE=not public_url.startswith("http://"),
                      PERMANENT_SESSION_LIFETIME=timedelta(hours=8))
    app.wsgi_app = ProxyFix(app.wsgi_app, x_proto=1, x_host=1)

    def csrf_token():
        if "csrf" not in session:
            session["csrf"] = secrets.token_urlsafe(32)
        return session["csrf"]

    def verify_csrf():
        supplied = request.form.get("csrf", "")
        expected = session.get("csrf", "")
        if not expected or not hmac.compare_digest(supplied, expected):
            abort(400, "درخواست نامعتبر است؛ صفحه را تازه‌سازی کنید.")

    def owner(f):
        @wraps(f)
        def wrapped(*args, **kwargs):
            if not session.get("owner"):
                return redirect(url_for("login"))
            return f(*args, **kwargs)
        return wrapped

    def audit(conn, action, detail):
        conn.execute("INSERT INTO kok_audit(actor,action,detail) VALUES(%s,%s,%s::jsonb)",
                     (s.owner_id, action, json.dumps(detail, ensure_ascii=False)))

    def send_to_players(message):
        if bot is None:
            return 0, 0
        with connect() as c:
            recipients = c.execute("SELECT telegram_id FROM kok_players ORDER BY id").fetchall()
        sent = failed = 0
        for item in recipients:
            try:
                bot.send_message(int(item["telegram_id"]), message, parse_mode="HTML")
                sent += 1
            except Exception:
                failed += 1
        return sent, failed

    def send_to_channels(message, auto_only=True):
        if bot is None:
            return 0, 0
        with connect() as c:
            if auto_only:
                channels = c.execute("SELECT channel_id FROM kok_channels WHERE enabled=TRUE AND auto_publish=TRUE").fetchall()
            else:
                channels = c.execute("SELECT channel_id FROM kok_channels WHERE enabled=TRUE").fetchall()
        sent = failed = 0
        for item in channels:
            try:
                bot.send_message(item["channel_id"], message, parse_mode="HTML")
                sent += 1
            except Exception:
                failed += 1
        return sent, failed

    @app.get("/assets/a-kordi.ttf")
    def admin_font():
        global _ADMIN_FONT_BYTES
        if _ADMIN_FONT_BYTES is None:
            try:
                req = urllib.request.Request(_ADMIN_FONT_URL, headers={"User-Agent": "KingOfKingsAdmin/1.0"})
                with urllib.request.urlopen(req, timeout=15) as response:
                    data = response.read(1_000_000)
                if not (data.startswith(bytes.fromhex("00010000")) or data.startswith(b"OTTO")):
                    abort(502, "فایل فونت معتبر نیست.")
                _ADMIN_FONT_BYTES = data
            except Exception:
                return ("بارگذاری فایل فونت ناموفق بود.", 503, {"Cache-Control": "no-store"})
        return Response(_ADMIN_FONT_BYTES, mimetype="font/ttf", headers={
            "Cache-Control": "public, max-age=86400",
            "X-Content-Type-Options": "nosniff",
        })

    @app.get("/health")
    def health():
        return {"status": "ok", "service": "medieval-admin"}

    @app.route("/login", methods=["GET", "POST"])
    def login():
        error = ""
        if request.method == "POST":
            verify_csrf()
            code = request.form.get("code", "").strip()
            with connect() as c:
                row = c.execute("SELECT code_hash,expires_at,attempts FROM kok_otp WHERE owner_id=%s", (s.owner_id,)).fetchone()
                valid = (row and row["attempts"] < 5 and row["expires_at"] > datetime.now(timezone.utc)
                         and secrets.compare_digest(row["code_hash"], hashlib.sha256(code.encode()).hexdigest()))
                if valid:
                    c.execute("DELETE FROM kok_otp WHERE owner_id=%s", (s.owner_id,))
                    session.clear()
                    session["owner"] = True
                    session.permanent = True
                    csrf_token()
                    return redirect("/")
                if row:
                    c.execute("UPDATE kok_otp SET attempts=attempts+1 WHERE owner_id=%s", (s.owner_id,))
            error = "کد نامعتبر، منقضی یا بیش از حد مجاز استفاده شده است."
        return render_template_string(LOGIN, error=error, csrf=csrf_token())

    @app.get("/logout")
    def logout():
        session.clear()
        return redirect("/login")

    @app.get("/")
    @owner
    def dashboard():
        tab = request.args.get("tab", "overview")
        notice = request.args.get("notice", "")
        with connect() as c:
            stats = c.execute("""SELECT
                (SELECT count(*) FROM kok_players) players,
                (SELECT count(*) FROM kok_offers WHERE status='open') offers,
                (SELECT count(*) FROM kok_battles) battles,
                (SELECT count(*) FROM kok_relations WHERE status='pending') diplomacy,
                (SELECT count(*) FROM kok_applications WHERE status='pending') applications,
                (SELECT count(*) FROM kok_relations WHERE kind='war' AND status='active') wars""").fetchone()
            players = c.execute("SELECT id,telegram_id,username,display_name,realm,population,public_morale,created_at FROM kok_players ORDER BY id DESC LIMIT 150").fetchall()
            applications = c.execute("SELECT id,telegram_id,username,display_name,realm_name,created_at FROM kok_applications WHERE status='pending' ORDER BY created_at").fetchall()
            settings = c.execute("SELECT key,value FROM kok_settings ORDER BY key LIMIT 150").fetchall()
            logs = c.execute("SELECT action,detail,created_at FROM kok_audit ORDER BY id DESC LIMIT 50").fetchall()
            channels = c.execute("SELECT id,channel_id,title,invite_url,enabled,force_join,auto_publish FROM kok_channels ORDER BY id DESC").fetchall()
            economy = c.execute("SELECT key,COALESCE(sum(amount),0) total FROM kok_resources GROUP BY key").fetchall()
            relations = c.execute("""SELECT r.id,r.kind,r.status,a.realm from_realm,b.realm to_realm
                FROM kok_relations r JOIN kok_players a ON a.id=r.from_player JOIN kok_players b ON b.id=r.to_player
                ORDER BY r.created_at DESC LIMIT 100""").fetchall()
            offers = c.execute("""SELECT o.id,o.resource,o.quantity,o.price,o.status,o.created_at,p.realm seller_realm
                FROM kok_offers o JOIN kok_players p ON p.id=o.seller_id ORDER BY o.created_at DESC LIMIT 150""").fetchall()
        token = html.escape(csrf_token())
        if tab == "players":
            rows = "".join(f"<tr><td>{p['telegram_id']}</td><td>{html.escape(str(p['display_name']))}</td><td>{html.escape(str(p['realm']))}</td><td>{p['population']:,}</td><td><span class='badge {'good' if p['public_morale']>=60 else 'warn' if p['public_morale']>=40 else 'bad'}'>{p['public_morale']}٪</span><div class='bar'><span style='width:{p['public_morale']}%'></span></div></td><td>@{html.escape(str(p['username'] or '—'))}</td><td><a href='/player/{p['id']}'>مدیریت کامل ←</a></td></tr>" for p in players)
            body = "<div class='card'><h3>فهرست بازیکنان و قلمروها</h3><div class='table-wrap'><table><thead><tr><th>شناسه تلگرام</th><th>فرمانروا</th><th>قلمرو</th><th>جمعیت</th><th>رضایت عمومی</th><th>نام کاربری</th><th>عملیات</th></tr></thead><tbody>" + (rows or "<tr><td colspan='7' class='empty'>هنوز بازیکنی ثبت نشده است.</td></tr>") + "</tbody></table></div></div>"
            title = "مدیریت بازیکنان"
        elif tab == "applications":
            rows = "".join(f"""<tr><td>{x['id']}</td><td>{html.escape(x['display_name'])}</td><td>{html.escape(x['realm_name'])}</td><td>{x['telegram_id']}</td><td>{x['created_at']:%Y-%m-%d %H:%M}</td><td><form method='post' action='/application/{x['id']}/decision' class='form-row'><input type='hidden' name='csrf' value='{token}'><button name='decision' value='approved' class='success'>تأیید</button><button name='decision' value='rejected' class='danger'>رد درخواست</button></form></td></tr>""" for x in applications)
            body = "<div class='card'><h3>درخواست‌های در انتظار بررسی</h3><div class='table-wrap'><table><tr><th>شماره</th><th>فرمانروا</th><th>قلمرو درخواستی</th><th>شناسه تلگرام</th><th>زمان</th><th>تصمیم</th></tr>" + (rows or "<tr><td colspan='6' class='empty'>درخواستی در صف نیست.</td></tr>") + "</table></div></div>"
            title = "درخواست‌های فرمانروایی"
        elif tab == "economy":
            priority = ["money","gold_coin","food","iron","wood","meat","gold","silver","coal","stones","copper","salt","lead","marble","gems","clothes","tools","jewelry"]
            em = {"money":"🥈","gold_coin":"🪙","food":"🌾","wood":"🪵","meat":"🥩","iron":"⛓️","gold":"🟡","silver":"⚪","stones":"🪨","coal":"⚫","copper":"🟠","salt":"🧂","lead":"⬛","marble":"🏛️","gems":"💎","clothes":"🧵","jewelry":"💍","tools":"🔨"}
            by_key = {x["key"]:int(x["total"]) for x in economy}
            cards = "".join(f"<div class='card'><div class='metric'><span>{em.get(k,'📦')} {html.escape(resource_label(k))}</span><span class='badge'>{resource_importance(k)}٪ اهمیت</span><span class='badge'>{html.escape(resource_unit(k))}</span></div><div class='num'>{by_key.get(k,0):,}</div></div>" for k in priority if k in by_key)
            body = "<div class='grid'>" + cards + "</div><div class='card'><h3>ارزش پولی</h3><p>نرخ پایه بازی: <b>۱ سکه طلا = ۱۰ سکه نقره</b>. سکه نقره ارز رایج هزینه‌ها و سکه طلا ارز ارزشمندتر با درآمد کمتر است.</p></div>"
            title = "اقتصاد و دارایی‌های کل"
        elif tab == "market":
            rows = "".join(f"<tr><td>#{x['id']}</td><td>{html.escape(x['seller_realm'])}</td><td>{html.escape(resource_label(x['resource']))}</td><td>{x['quantity']:,} {html.escape(resource_unit(x['resource']))}</td><td>{x['price']:,} سکه نقره</td><td>{html.escape(x['status'])}</td><td>{('<form method=post action=/offer/'+str(x['id'])+'/close><input type=hidden name=csrf value='+token+'><button class=danger>بستن پیشنهاد</button></form>') if x['status']=='open' else '—'}</td></tr>" for x in offers)
            body = "<div class='card'><h3>پیشنهادهای بازار و قراردادهای تجاری</h3><div class='table-wrap'><table><tr><th>شناسه</th><th>قلمرو فروشنده</th><th>کالا</th><th>مقدار</th><th>قیمت</th><th>وضعیت</th><th>عملیات</th></tr>" + (rows or "<tr><td colspan='7'>پیشنهاد تجاری ثبت نشده است.</td></tr>") + "</table></div></div>"
            title = "بازار و قراردادها"
        elif tab == "diplomacy":
            rows = "".join(f"<tr><td>{html.escape(x['from_realm'])}</td><td>{html.escape(x['to_realm'])}</td><td>{html.escape(x['kind'])}</td><td>{html.escape(x['status'])}</td><td>{('<form method=post action=/relation/'+str(x['id'])+'/end><input type=hidden name=csrf value='+token+'><button class=danger>پایان رابطه</button></form>') if x['status']=='active' else '—'}</td></tr>" for x in relations)
            player_options = "".join(f"<option value='{p['id']}'>{html.escape(p['realm'])} — {html.escape(p['display_name'])}</option>" for p in players)
            create_form = f"<div class='card'><h3>ثبت رابطه دیپلماتیک</h3><form method='post' action='/relation/create' class='form-row'><input type='hidden' name='csrf' value='{token}'><select name='from_player'>{player_options}</select><select name='to_player'>{player_options}</select><select name='kind'><option value='war'>اعلام جنگ</option><option value='alliance'>پیمان</option></select><button class='primary'>ثبت رابطه</button></form></div>"
            body = create_form + "<div class='card'><h3>روابط و جنگ‌های قلمروها</h3><div class='table-wrap'><table><tr><th>قلمرو مبدأ</th><th>قلمرو مقصد</th><th>نوع</th><th>وضعیت</th><th>عملیات</th></tr>" + (rows or "<tr><td colspan='5'>رابطه‌ای ثبت نشده است.</td></tr>") + "</table></div></div>"
            title = "مدیریت دیپلماسی"
        elif tab == "broadcast":
            body = f"""<div class='card'><h3>ارسال پیام به همه فرمانروایان</h3><form method='post' action='/broadcast'><input type='hidden' name='csrf' value='{token}'><textarea name='message' maxlength='3900' placeholder='متن پیام همگانی...' required></textarea><button class='primary'>ارسال پیام به بازیکنان</button></form><p class='muted'>پیام برای تمام بازیکنان ثبت‌شده در ربات ارسال می‌شود.</p></div>"""
            title = "پیام همگانی"
        elif tab == "updates":
            current = next((x["value"] for x in settings if x["key"]=="update_announcement"), "")
            body = f"""<div class='card'><h3>اطلاعیه نسخه و تغییرات بازی</h3><form method='post' action='/release'><input type='hidden' name='csrf' value='{token}'><textarea name='message' maxlength='3900' placeholder='متن تغییرات و به‌روزرسانی...' required>{html.escape(current)}</textarea><button class='success'>ذخیره و اطلاع‌رسانی به همه</button></form><p class='muted'>در تغییر نسخه بعدی، همین متن به بازیکنان و کانال‌های انتشار خودکار ارسال می‌شود.</p></div>"""
            title = "اطلاعیه به‌روزرسانی"
        elif tab == "channels":
            rows = "".join(f"<tr><td>{html.escape(x['title'])}</td><td>{html.escape(x['channel_id'])}</td><td>{'فعال' if x['enabled'] else 'خاموش'}</td><td>{'بله' if x['force_join'] else 'خیر'}</td><td>{'بله' if x['auto_publish'] else 'خیر'}</td><td><form method='post' action='/channel/{x['id']}/delete'><input type='hidden' name='csrf' value='{token}'><button class='danger'>حذف</button></form></td></tr>" for x in channels)
            body = f"""<div class='card'><h3>افزودن کانال</h3><form method='post' action='/channel/add' class='form-row'><input type='hidden' name='csrf' value='{token}'><input name='channel_id' placeholder='@channel یا شناسه عددی' required><input name='title' placeholder='عنوان کانال' required><input name='invite_url' placeholder='لینک عضویت https://t.me/...' ><label><input type='checkbox' name='enabled' checked> فعال</label><label><input type='checkbox' name='force_join'> عضویت اجباری</label><label><input type='checkbox' name='auto_publish' checked> انتشار اطلاعیه</label><button>ثبت کانال</button></form></div><div class='card'><h3>کانال‌های ثبت‌شده</h3><div class='table-wrap'><table><tr><th>عنوان</th><th>شناسه</th><th>وضعیت</th><th>عضویت اجباری</th><th>انتشار خودکار</th><th>عملیات</th></tr>{rows or '<tr><td colspan=6>کانالی ثبت نشده است.</td></tr>'}</table></div></div>"""
            title = "مدیریت کانال‌ها"
        elif tab == "settings":
            rows = "".join(f"<tr><td>{html.escape(x['key'])}</td><td>{html.escape(x['value'])}</td></tr>" for x in settings)
            body = f"""<div class='card'><h3>ثبت یا به‌روزرسانی تنظیم بازی</h3><form method='post' action='/setting' class='form-row'><input type='hidden' name='csrf' value='{token}'><input name='key' maxlength='80' placeholder='کلید تنظیم' required><input name='value' maxlength='500' placeholder='مقدار' required><button>ذخیره تنظیم</button></form></div><div class='card'><h3>تنظیمات ذخیره‌شده</h3><div class='table-wrap'><table><tr><th>کلید</th><th>مقدار</th></tr>{rows or '<tr><td colspan=2>تنظیمی ثبت نشده است.</td></tr>'}</table></div></div>"""
            title = "تنظیمات بازی"
        elif tab == "reports":
            rows = "".join(f"<tr><td>{html.escape(x['action'])}</td><td>{html.escape(str(x['detail']))}</td><td>{x['created_at']:%Y-%m-%d %H:%M}</td></tr>" for x in logs)
            body = "<div class='grid'>" + "".join(f"<div class='card'><div class='muted'>{label}</div><div class='num'>{stats[key]}</div></div>" for key,label in [("players","فرمانروایان"),("offers","پیشنهادهای فعال بازار"),("battles","نبردهای ثبت‌شده"),("diplomacy","درخواست‌های دیپلماتیک"),("applications","درخواست‌های فرمانروایی"),("wars","جنگ‌های فعال")]) + "</div><div class='card'><h3>گزارش اقدامات مدیریتی</h3><div class='table-wrap'><table><tr><th>عملیات</th><th>جزئیات</th><th>زمان</th></tr>" + (rows or "<tr><td colspan='3'>هنوز عملیاتی ثبت نشده است.</td></tr>") + "</table></div></div>"
            title = "گزارش‌ها و رویدادها"
        else:
            body = "<div class='grid'>" + "".join(f"<div class='card'><div class='metric'><span class='muted'>{label}</span><span class='metric-icon'>{icon}</span></div><div class='num'>{stats[key]}</div></div>" for key,label,icon in [("players","فرمانروایان","👑"),("offers","پیشنهادهای فعال بازار","💱"),("battles","نبردهای ثبت‌شده","⚔️"),("diplomacy","روابط در انتظار","🤝"),("applications","درخواست‌های جدید","📜"),("wars","جنگ‌های فعال","🔥")]) + "</div><div class='card'><div class='section-title'><h3>آخرین قلمروهای ثبت‌شده</h3><a href='/?tab=players'>مشاهده همه ←</a></div><div class='table-wrap'><table><tr><th>فرمانروا</th><th>قلمرو</th><th>شناسه تلگرام</th><th>رضایت</th></tr>" + "".join(f"<tr><td>{html.escape(str(p['display_name']))}</td><td>{html.escape(str(p['realm']))}</td><td>{p['telegram_id']}</td><td><span class='badge {'good' if p['public_morale']>=60 else 'warn' if p['public_morale']>=40 else 'bad'}'>{p['public_morale']}٪</span></td></tr>" for p in players[:8]) + "</table></div></div>"
            title = "نمای کلی فرماندهی"
        return render_template_string(SHELL, title=title, body=body, notice=notice)

    @app.get("/player/<int:player_id>")
    @owner
    def player_detail(player_id):
        with connect() as c:
            p = c.execute("SELECT id,telegram_id,username,display_name,realm,population,public_morale,created_at FROM kok_players WHERE id=%s", (player_id,)).fetchone()
            if not p:
                abort(404)
            resources = c.execute("SELECT key,amount FROM kok_resources WHERE player_id=%s", (player_id,)).fetchall()
            units = c.execute("SELECT key,amount FROM kok_units WHERE player_id=%s ORDER BY key", (player_id,)).fetchall()
            equipment = c.execute("SELECT key,amount FROM kok_equipment WHERE player_id=%s ORDER BY key", (player_id,)).fetchall()
            buildings = c.execute("SELECT key,level FROM kok_buildings WHERE player_id=%s ORDER BY key", (player_id,)).fetchall()
        resources = sorted(resources, key=lambda x: resource_sort_key(x["key"]))
        units = sorted(units, key=lambda x: unit_sort_key(x["key"]))
        equipment = sorted(equipment, key=lambda x: equipment_sort_key(x["key"]))
        token = html.escape(csrf_token())
        resource_options = "".join(f"<option value='{html.escape(k)}'>{html.escape(resource_label(k))} ({html.escape(resource_unit(k))})</option>" for k in sorted(RESOURCES,key=resource_sort_key))
        unit_options = "".join(f"<option value='{html.escape(k)}'>{html.escape(unit_label(k))} ({html.escape(unit_count_unit(k))})</option>" for k in UNITS)
        equipment_options = "".join(f"<option value='{html.escape(k)}'>{EQUIPMENT_EMOJI.get(k,'📦')} {html.escape(EQUIPMENT_LABELS[k])}</option>" for k in EQUIPMENT_RECIPES)
        building_options = "".join(f"<option value='{html.escape(k)}'>{html.escape(building_label(k))}</option>" for k in BUILDINGS)
        def adjustment_form(kind, label, options):
            return f"""<form method='post' action='/player/{player_id}/adjust' class='form-row'><input type='hidden' name='csrf' value='{token}'><input type='hidden' name='kind' value='{kind}'><select name='key'>{options}</select><select name='mode'><option value='add'>افزایش</option><option value='set'>تعیین مقدار</option><option value='subtract'>کاهش</option></select><input name='amount' type='number' min='0' max='1000000000' placeholder='مقدار' required><button class='success'>اعمال تغییر</button></form>"""
        body = f"""<div class='card'><h3>اطلاعات فرمانروا</h3><p>شناسه تلگرام: <b>{p['telegram_id']}</b> | نام کاربری: @{html.escape(str(p['username'] or 'ندارد'))}</p><form method='post' action='/player/{player_id}/profile' class='form-row'><input type='hidden' name='csrf' value='{token}'><input name='display_name' maxlength='80' value='{html.escape(p['display_name'], quote=True)}' required><input name='realm' maxlength='100' value='{html.escape(p['realm'], quote=True)}' required><input name='population' type='number' min='0' max='100000000000' value='{p['population']}' required><input name='public_morale' type='number' min='0' max='100' value='{p['public_morale']}' required><button>ذخیره مشخصات و وضعیت مردم</button></form></div>
        <div class='card'><h3>افزایش، کاهش یا تعیین منابع</h3>{adjustment_form('resource','منابع',resource_options)}</div>
        <div class='card'><h3>مدیریت نیروهای نظامی</h3>{adjustment_form('unit','نیروها',unit_options)}</div>
        <div class='card'><h3>مدیریت تجهیزات سپاه</h3>{adjustment_form('equipment','تجهیزات',equipment_options)}</div>
        <div class='card'><h3>مدیریت ساختمان‌ها و معادن</h3>{adjustment_form('building','ساختمان',building_options)}</div>
        <div class='card'><h3>منابع و دو نوع سکه</h3><div class='table-wrap'><table><tr><th>منبع</th><th>اهمیت</th><th>موجودی</th><th>واحد</th></tr>{''.join(f"<tr><td>{html.escape(resource_label(x['key']))}</td><td><span class='badge'>{resource_importance(x['key'])}٪</span></td><td><b>{x['amount']:,}</b></td><td>{html.escape(resource_unit(x['key']))}</td></tr>" for x in resources)}</table></div></div>
        <div class='card'><h3>نیروهای نظامی</h3><div class='table-wrap'><table><tr><th>نوع نیرو</th><th>تعداد</th><th>واحد شمارش</th></tr>{''.join(f"<tr><td>{html.escape(unit_label(x['key']))}</td><td><b>{x['amount']:,}</b></td><td>{html.escape(unit_count_unit(x['key']))}</td></tr>" for x in units)}</table></div></div>
        <div class='card'><h3>تجهیزات سپاه</h3><div class='table-wrap'><table><tr><th>تجهیز</th><th>موجودی</th><th>واحد</th></tr>{''.join(f"<tr><td>{EQUIPMENT_EMOJI.get(x['key'],'📦')} {html.escape(EQUIPMENT_LABELS.get(x['key'],x['key']))}</td><td><b>{x['amount']:,}</b></td><td>{html.escape(EQUIPMENT_UNITS.get(x['key'],'عدد'))}</td></tr>" for x in equipment)}</table></div></div>
        <div class='card'><h3>ساختمان‌ها و معادن</h3><div class='table-wrap'><table><tr><th>ساختمان</th><th>سطح</th></tr>{''.join(f"<tr><td>{html.escape(building_label(x['key']))}</td><td><b>{x['level']}</b></td></tr>" for x in buildings)}</table></div></div>
        <p><a href='/?tab=players'>بازگشت به فهرست بازیکنان</a></p>"""
        return render_template_string(SHELL, title="پرونده کامل بازیکن", body=body, notice=request.args.get("notice", ""))

    @app.post("/player/<int:player_id>/profile")
    @owner
    def update_player_profile(player_id):
        verify_csrf()
        display_name = request.form.get("display_name", "").strip()[:80]
        realm = request.form.get("realm", "").strip()[:100]
        try:
            population = int(request.form.get("population", "0"))
            morale = int(request.form.get("public_morale", "75"))
        except ValueError:
            abort(400)
        if not display_name or not realm or population < 0 or population > 100_000_000_000 or not 0 <= morale <= 100:
            abort(400)
        with connect() as c:
            row = c.execute("UPDATE kok_players SET display_name=%s,realm=%s,population=%s,public_morale=%s WHERE id=%s RETURNING id",
                            (display_name, realm, population, morale, player_id)).fetchone()
            if not row:
                abort(404)
            audit(c, "player.profile.update", {"player_id": player_id, "realm": realm, "population": population, "public_morale": morale})
        return redirect(url_for("player_detail", player_id=player_id, notice="مشخصات و وضعیت مردم ذخیره شد."))

    @app.post("/player/<int:player_id>/adjust")
    @owner
    def adjust_player_asset(player_id):
        verify_csrf()
        kind = request.form.get("kind", "")
        key = request.form.get("key", "")
        mode = request.form.get("mode", "add")
        try:
            amount = int(request.form.get("amount", "-1"))
        except ValueError:
            abort(400)
        spec = {
            "resource": ("kok_resources", "amount", set(RESOURCES)),
            "unit": ("kok_units", "amount", set(UNITS)),
            "equipment": ("kok_equipment", "amount", set(EQUIPMENT_RECIPES)),
            "building": ("kok_buildings", "level", set(BUILDINGS)),
        }
        if kind not in spec or key not in spec[kind][2] or mode not in {"add","set","subtract"} or not 0 <= amount <= 1_000_000_000:
            abort(400)
        table, column, _ = spec[kind]
        with connect() as c:
            if not c.execute("SELECT id FROM kok_players WHERE id=%s", (player_id,)).fetchone():
                abort(404)
            current = c.execute(f"SELECT {column} AS value FROM {table} WHERE player_id=%s AND key=%s FOR UPDATE", (player_id,key)).fetchone()
            old = int(current["value"]) if current else 0
            new = amount if mode=="set" else old+amount if mode=="add" else old-amount
            if new < 0:
                return redirect(url_for("player_detail", player_id=player_id, notice="موجودی برای کاهش این مقدار کافی نیست."))
            c.execute(f"INSERT INTO {table}(player_id,key,{column}) VALUES(%s,%s,%s) ON CONFLICT(player_id,key) DO UPDATE SET {column}=EXCLUDED.{column}",
                      (player_id,key,new))
            audit(c, "player.asset.adjust", {"player_id":player_id,"kind":kind,"key":key,"old":old,"new":new})
        return redirect(url_for("player_detail", player_id=player_id, notice="دارایی بازیکن به‌روزرسانی شد."))

    @app.post("/application/<int:application_id>/decision")
    @owner
    def application_decision(application_id):
        verify_csrf()
        decision = request.form.get("decision", "")
        if decision not in {"approved","rejected"}:
            abort(400)
        with connect() as c:
            app_row = c.execute("SELECT * FROM kok_applications WHERE id=%s AND status='pending' FOR UPDATE", (application_id,)).fetchone()
            if not app_row:
                abort(404)
            if decision == "approved":
                player = c.execute("""INSERT INTO kok_players(telegram_id,username,display_name,realm)
                    VALUES(%s,%s,%s,%s) ON CONFLICT(telegram_id) DO NOTHING RETURNING id""",
                    (app_row["telegram_id"],app_row["username"],app_row["display_name"],app_row["realm_name"])).fetchone()
                if player:
                    seed_player(c, player["id"], app_row["realm_id"])
            c.execute("UPDATE kok_applications SET status=%s,reviewed_at=now() WHERE id=%s", (decision,application_id))
            audit(c, "application."+decision, {"application_id":application_id,"telegram_id":app_row["telegram_id"]})
        if bot is not None:
            try:
                msg = "✅ درخواست فرمانروایی شما تأیید شد. اکنون می‌توانید وارد بازی شوید." if decision=="approved" else "❌ درخواست فرمانروایی شما رد شد."
                bot.send_message(int(app_row["telegram_id"]), msg)
            except Exception:
                pass
        return redirect("/?tab=applications&notice=" + ("درخواست تأیید شد." if decision=="approved" else "درخواست رد شد."))

    @app.post("/player/<int:player_id>/grant")
    @owner
    def grant_resource(player_id):
        verify_csrf()
        resource = request.form.get("resource", "")
        try:
            amount = int(request.form.get("amount", "0"))
        except ValueError:
            abort(400)
        if resource not in RESOURCES or amount < 1 or amount > 1_000_000_000:
            abort(400)
        with connect() as c:
            exists = c.execute("SELECT id FROM kok_players WHERE id=%s", (player_id,)).fetchone()
            if not exists:
                abort(404)
            c.execute("INSERT INTO kok_resources(player_id,key,amount) VALUES(%s,%s,%s) ON CONFLICT(player_id,key) DO UPDATE SET amount=kok_resources.amount+EXCLUDED.amount",
                      (player_id, resource, amount))
            audit(c, "player.resource.grant", {"player_id": player_id, "resource": resource, "amount": amount})
        return redirect(url_for("player_detail", player_id=player_id, notice="منبع با موفقیت به بازیکن اعطا شد."))

    @app.post("/broadcast")
    @owner
    def broadcast():
        verify_csrf()
        message = request.form.get("message", "").strip()
        if not message or len(message) > 3900:
            abort(400)
        sent, failed = send_to_players(html.escape(message))
        with connect() as c:
            audit(c, "broadcast.players", {"sent":sent,"failed":failed,"length":len(message)})
        return redirect("/?tab=broadcast&notice=" + __import__("urllib.parse",fromlist=["quote"]).quote(f"ارسال تمام شد؛ موفق: {sent}، ناموفق: {failed}."))

    @app.post("/release")
    @owner
    def release():
        verify_csrf()
        message = request.form.get("message", "").strip()
        if not message or len(message) > 3900:
            abort(400)
        with connect() as c:
            c.execute("INSERT INTO kok_settings(key,value) VALUES('update_announcement',%s) ON CONFLICT(key) DO UPDATE SET value=EXCLUDED.value", (message,))
            audit(c, "release.announcement.save", {"length":len(message)})
        sent, failed = send_to_players("🔔 <b>به‌روزرسانی بازی شاه شاهان</b>\n\n"+html.escape(message))
        channel_sent, channel_failed = send_to_channels("🔔 <b>به‌روزرسانی بازی شاه شاهان</b>\n\n"+html.escape(message))
        return redirect("/?tab=updates&notice=" + __import__("urllib.parse",fromlist=["quote"]).quote(f"اطلاعیه ذخیره شد؛ بازیکنان: {sent} موفق، {failed} ناموفق؛ کانال‌ها: {channel_sent} موفق، {channel_failed} ناموفق."))

    @app.post("/channel/add")
    @owner
    def channel_add():
        verify_csrf()
        channel_id = request.form.get("channel_id", "").strip()
        if channel_id and not channel_id.lstrip("-").isdigit():
            channel_id = "@" + channel_id.strip().strip("@").strip()
        title = request.form.get("title", "").strip()[:100]
        invite_url = request.form.get("invite_url", "").strip()[:300]
        if not channel_id or not title or (invite_url and not invite_url.startswith("https://t.me/")):
            abort(400)
        enabled = request.form.get("enabled") == "on"
        force_join = request.form.get("force_join") == "on"
        if force_join and not invite_url and not channel_id.startswith("@"):
            abort(400, "برای کانال خصوصیِ عضویت اجباری باید لینک دعوت ثبت شود.")
        auto_publish = request.form.get("auto_publish") == "on"
        with connect() as c:
            c.execute("""INSERT INTO kok_channels(channel_id,title,invite_url,enabled,force_join,auto_publish)
                VALUES(%s,%s,%s,%s,%s,%s) ON CONFLICT(channel_id) DO UPDATE SET title=EXCLUDED.title,invite_url=EXCLUDED.invite_url,enabled=EXCLUDED.enabled,force_join=EXCLUDED.force_join,auto_publish=EXCLUDED.auto_publish""",
                (channel_id,title,invite_url,enabled,force_join,auto_publish))
            audit(c, "channel.upsert", {"channel_id":channel_id,"title":title,"force_join":force_join,"auto_publish":auto_publish})
        return redirect("/?tab=channels&notice=کانال ذخیره شد.")

    @app.post("/channel/<int:channel_id>/delete")
    @owner
    def channel_delete(channel_id):
        verify_csrf()
        with connect() as c:
            c.execute("DELETE FROM kok_channels WHERE id=%s", (channel_id,))
            audit(c, "channel.delete", {"channel_id":channel_id})
        return redirect("/?tab=channels&notice=کانال حذف شد.")

    @app.post("/offer/<int:offer_id>/close")
    @owner
    def offer_close(offer_id):
        verify_csrf()
        with connect() as c:
            row = c.execute("UPDATE kok_offers SET status='cancelled' WHERE id=%s AND status='open' RETURNING id", (offer_id,)).fetchone()
            if not row:
                abort(404)
            audit(c, "market.offer.close", {"offer_id":offer_id})
        return redirect("/?tab=market&notice=پیشنهاد بازار بسته شد.")

    @app.post("/relation/create")
    @owner
    def relation_create():
        verify_csrf()
        try:
            source = int(request.form.get("from_player", "0"))
            target = int(request.form.get("to_player", "0"))
        except ValueError:
            abort(400)
        kind = request.form.get("kind", "")
        if source == target or kind not in {"war","alliance"}:
            abort(400)
        with connect() as c:
            found = c.execute("SELECT count(*) AS total FROM kok_players WHERE id=ANY(%s)", ([source,target],)).fetchone()
            if int(found["total"]) != 2:
                abort(404)
            c.execute("""INSERT INTO kok_relations(from_player,to_player,kind,status)
                VALUES(%s,%s,%s,'active') ON CONFLICT(from_player,to_player,kind)
                DO UPDATE SET status='active'""", (source,target,kind))
            audit(c, "relation.create", {"from_player":source,"to_player":target,"kind":kind})
        return redirect("/?tab=diplomacy&notice=رابطه دیپلماتیک ثبت شد.")

    @app.post("/relation/<int:relation_id>/end")
    @owner
    def relation_end(relation_id):
        verify_csrf()
        with connect() as c:
            row = c.execute("UPDATE kok_relations SET status='ended' WHERE id=%s AND status='active' RETURNING id,kind", (relation_id,)).fetchone()
            if not row:
                abort(404)
            audit(c, "relation.end", {"relation_id":relation_id,"kind":row["kind"]})
        return redirect("/?tab=diplomacy&notice=رابطه پایان یافت.")

    @app.post("/setting")
    @owner
    def setting():
        verify_csrf()
        key = request.form.get("key", "").strip()[:80]
        value = request.form.get("value", "").strip()[:500]
        if not key:
            abort(400)
        with connect() as c:
            c.execute("INSERT INTO kok_settings(key,value) VALUES(%s,%s) ON CONFLICT(key) DO UPDATE SET value=EXCLUDED.value", (key, value))
            audit(c, "setting.update", {"key": key})
        return redirect("/?tab=settings&notice=" + __import__("urllib.parse", fromlist=["quote"]).quote("تنظیم ذخیره شد."))
    return app
