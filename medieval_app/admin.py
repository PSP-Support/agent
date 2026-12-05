from flask import Flask, request, session, redirect, url_for, render_template_string, abort
from werkzeug.middleware.proxy_fix import ProxyFix
from functools import wraps
from datetime import datetime, timezone, timedelta
from .db import connect, RESOURCES, UNITS, resource_label, unit_label, building_label, resource_unit, unit_count_unit, EQUIPMENT_LABELS, EQUIPMENT_UNITS, EQUIPMENT_EMOJI
from .config import load
import hashlib
import hmac
import html
import os
import secrets

SHELL = """<!doctype html><html lang="fa" dir="rtl"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>فرماندهی کل | پنل مدیریت</title>
<style>
*{box-sizing:border-box}body{margin:0;background:#f3f6fb;color:#17233b;font-family:Tahoma,Arial}.layout{display:flex;min-height:100vh}.side{width:245px;flex-shrink:0;background:#101d39;color:#fff;padding:26px 18px}.side h2{font-size:19px}.side a{display:block;color:#dbe7ff;text-decoration:none;padding:13px;border-radius:10px;margin:6px 0}.side a:hover,.side a.active{background:#263b65}.main{padding:28px;flex:1;min-width:0}.top{display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap}.muted{color:#71809a}.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:15px;margin:22px 0}.card{background:white;border:1px solid #e4eaf3;border-radius:16px;padding:20px;margin:14px 0;box-shadow:0 5px 20px #13264b0a}.num{font-size:28px;font-weight:bold;color:#1d5fd1;margin-top:8px}table{width:100%;border-collapse:collapse;background:#fff;border-radius:14px;overflow:hidden}td,th{text-align:right;padding:13px;border-bottom:1px solid #edf1f7}a{color:#245ecb;text-decoration:none}input,select,button{padding:11px 14px;border:1px solid #d5deeb;border-radius:9px;font:inherit}button{background:#245ecb;color:#fff;border:0;cursor:pointer}.success{background:#16834a!important;color:#fff!important}.danger{background:#b83232!important;color:#fff!important}.primary{background:#245ecb!important;color:#fff!important}.side .logout{display:block;background:#7f2630;color:#fff;text-align:center;margin-top:18px}.side .logout:hover{background:#a52a35}form{display:flex;gap:8px;flex-wrap:wrap;align-items:center}form input,form select{max-width:100%}.notice{padding:12px 15px;border-radius:10px;background:#eaf2ff;color:#174a9b;margin:12px 0}.error{background:#fff0ef;color:#a52a21}.danger{background:#a52a21}.actions a{margin-inline:4px}.table-wrap{overflow:auto}.login{max-width:400px;margin:12vh auto}.login .card{padding:28px}@media(max-width:720px){.layout{display:block}.side{width:100%;padding:12px}.side a{display:inline-block;padding:8px}.main{padding:16px}td,th{padding:9px;font-size:13px}.side h2{margin:8px}}
</style><div class="layout"><aside class="side"><h2>♛ فرماندهی کل</h2><p style="color:#aebbd2">سامانه اداره قلمروها</p>
<a href="/">نمای کلی</a><a href="/?tab=players">بازیکنان و قلمروها</a><a href="/?tab=settings">تنظیمات بازی</a><a href="/?tab=reports">گزارش‌ها</a><a class="logout" href="/logout">خروج امن</a></aside>
<main class="main"><div class="top"><div><h1>{{ title }}</h1><p class="muted">داشبورد مدیریتی بازی قرون‌وسطایی</p></div><span>مدیر کل: مالک سامانه</span></div>
{% if notice %}<div class="notice">{{notice}}</div>{% endif %}{{ body|safe }}</main></div></html>"""
LOGIN = """<!doctype html><html lang="fa" dir="rtl"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>ورود مدیر</title><style>body{background:#f3f6fb;font-family:Tahoma}.box{max-width:390px;margin:15vh auto;background:white;padding:28px;border-radius:18px}input,button{width:100%;padding:13px;margin:8px 0;border-radius:9px;border:1px solid #ccd5e4}button{background:#245ecb;color:white;border:0}</style><div class="box"><h2>♛ ورود فرمانده کل</h2><p>در تلگرام به ربات دستور /admincode را بفرستید تا کد یک‌بارمصرف دریافت کنید.</p>{% if error %}<p style="color:#a52a21">{{error}}</p>{% endif %}<form method="post"><input type="hidden" name="csrf" value="{{csrf}}"><input name="code" inputmode="numeric" pattern="[0-9]{6}" maxlength="6" placeholder="کد شش‌رقمی" required><button>ورود امن</button></form></div></html>"""

def create_app():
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
                     (s.owner_id, action, __import__("json").dumps(detail, ensure_ascii=False)))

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
                row = c.execute("SELECT code_hash,expires_at,attempts FROM kok_otp WHERE owner_id=%s",
                                (s.owner_id,)).fetchone()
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
            stats = c.execute("""SELECT (SELECT count(*) FROM kok_players) players,
                (SELECT count(*) FROM kok_offers WHERE status='open') offers,
                (SELECT count(*) FROM kok_battles) battles,
                (SELECT count(*) FROM kok_relations WHERE status='pending') diplomacy""").fetchone()
            players = c.execute("SELECT id,telegram_id,username,display_name,realm,population,public_morale,created_at FROM kok_players ORDER BY id DESC LIMIT 100").fetchall()
            settings = c.execute("SELECT key,value FROM kok_settings ORDER BY key LIMIT 100").fetchall()
            logs = c.execute("SELECT action,detail,created_at FROM kok_audit ORDER BY id DESC LIMIT 30").fetchall()
        token = html.escape(csrf_token())
        if tab == "players":
            rows = "".join(f"<tr><td>{p['telegram_id']}</td><td>{html.escape(str(p['display_name']))}</td><td>{html.escape(str(p['realm']))}</td><td>{p['population']:,}</td><td><b>{p['public_morale']}٪</b></td><td>{html.escape(str(p['username'] or '—'))}</td><td><a href='/player/{p['id']}'>مدیریت بازیکن</a></td></tr>" for p in players)
            body = "<div class='card'><h3>فهرست بازیکنان و قلمروها</h3><div class='table-wrap'><table><tr><th>شناسه تلگرام</th><th>فرمانروا</th><th>قلمرو</th><th>جمعیت برآوردی</th><th>رضایت عمومی</th><th>نام کاربری</th><th>عملیات</th></tr>" + (rows or "<tr><td colspan='7'>هنوز بازیکنی ثبت نشده است.</td></tr>") + "</table></div></div>"
            title = "مدیریت بازیکنان"
        elif tab == "settings":
            rows = "".join(f"<tr><td>{html.escape(x['key'])}</td><td>{html.escape(x['value'])}</td></tr>" for x in settings)
            body = f"""<div class='card'><h3>ثبت یا به‌روزرسانی تنظیم بازی</h3><form method='post' action='/setting'><input type='hidden' name='csrf' value='{token}'><input name='key' maxlength='80' placeholder='کلید تنظیم' required><input name='value' maxlength='500' placeholder='مقدار' required><button>ذخیره تنظیم</button></form></div><div class='card'><h3>تنظیمات ذخیره‌شده</h3><div class='table-wrap'><table><tr><th>کلید</th><th>مقدار</th></tr>{rows or '<tr><td colspan=2>تنظیمی ثبت نشده است.</td></tr>'}</table></div></div>"""
            title = "تنظیمات بازی"
        elif tab == "reports":
            rows = "".join(f"<tr><td>{html.escape(x['action'])}</td><td>{html.escape(str(x['detail']))}</td><td>{x['created_at']:%Y-%m-%d %H:%M}</td></tr>" for x in logs)
            body = "<div class='grid'>" + "".join(f"<div class='card'><div class='muted'>{label}</div><div class='num'>{stats[key]}</div></div>" for key,label in [("players","فرمانروایان"),("offers","پیشنهادهای فعال بازار"),("battles","نبردهای ثبت‌شده"),("diplomacy","درخواست‌های دیپلماتیک")]) + "</div><div class='card'><h3>گزارش اقدامات مدیریتی</h3><div class='table-wrap'><table><tr><th>عملیات</th><th>جزئیات</th><th>زمان</th></tr>" + (rows or "<tr><td colspan='3'>هنوز عملیاتی ثبت نشده است.</td></tr>") + "</table></div></div>"
            title = "گزارش‌ها"
        else:
            body = "<div class='grid'>" + "".join(f"<div class='card'><div class='muted'>{label}</div><div class='num'>{stats[key]}</div></div>" for key,label in [("players","فرمانروایان"),("offers","پیشنهادهای فعال بازار"),("battles","نبردهای ثبت‌شده"),("diplomacy","درخواست‌های دیپلماتیک")]) + "</div><div class='card'><h3>آخرین قلمروهای ثبت‌شده</h3><div class='table-wrap'><table><tr><th>فرمانروا</th><th>قلمرو</th><th>شناسه تلگرام</th></tr>" + "".join(f"<tr><td>{html.escape(str(p['display_name']))}</td><td>{html.escape(str(p['realm']))}</td><td>{p['telegram_id']}</td></tr>" for p in players[:8]) + "</table></div></div>"
            title = "نمای کلی"
        return render_template_string(SHELL, title=title, body=body, notice=notice)

    @app.get("/player/<int:player_id>")
    @owner
    def player_detail(player_id):
        with connect() as c:
            p = c.execute("SELECT id,telegram_id,username,display_name,realm,population,public_morale,created_at FROM kok_players WHERE id=%s", (player_id,)).fetchone()
            if not p:
                abort(404)
            resources = c.execute("SELECT key,amount FROM kok_resources WHERE player_id=%s ORDER BY key", (player_id,)).fetchall()
            units = c.execute("SELECT key,amount FROM kok_units WHERE player_id=%s ORDER BY key", (player_id,)).fetchall()
            equipment = c.execute("SELECT key,amount FROM kok_equipment WHERE player_id=%s ORDER BY key", (player_id,)).fetchall()
            buildings = c.execute("SELECT key,level FROM kok_buildings WHERE player_id=%s ORDER BY key", (player_id,)).fetchall()
        token = html.escape(csrf_token())
        resource_options = "".join(f"<option value='{html.escape(k)}'>{html.escape(resource_label(k))} ({html.escape(resource_unit(k))})</option>" for k in RESOURCES)
        body = f"""<div class='card'><h3>اطلاعات فرمانروا</h3><p>شناسه تلگرام: <b>{p['telegram_id']}</b> | جمعیت برآوردی: <b>{p['population']:,}</b> نفر | رضایت عمومی: <b>{p['public_morale']}٪</b> | نام کاربری: @{html.escape(str(p['username'] or 'ندارد'))}</p><form method='post' action='/player/{player_id}/profile'><input type='hidden' name='csrf' value='{token}'><input name='display_name' maxlength='80' value='{html.escape(p['display_name'], quote=True)}' required><input name='realm' maxlength='100' value='{html.escape(p['realm'], quote=True)}' required><button>ذخیره مشخصات</button></form></div>
        <div class='card'><h3>افزودن منابع به خزانه بازیکن</h3><form method='post' action='/player/{player_id}/grant'><input type='hidden' name='csrf' value='{token}'><select name='resource'>{resource_options}</select><input name='amount' type='number' min='1' max='1000000000' placeholder='مقدار' required><button class='success'>اعطای منبع</button></form></div>
        <div class='card'><h3>منابع</h3><div class='table-wrap'><table><tr><th>منبع</th><th>موجودی</th><th>واحد</th></tr>{''.join(f"<tr><td>{html.escape(resource_label(x['key']))}</td><td><b>{x['amount']:,}</b></td><td>{html.escape(resource_unit(x['key']))}</td></tr>" for x in resources)}</table></div></div>
        <div class='card'><h3>نیروهای نظامی</h3><div class='table-wrap'><table><tr><th>نوع نیرو</th><th>تعداد</th><th>واحد شمارش</th></tr>{''.join(f"<tr><td>{html.escape(unit_label(x['key']))}</td><td><b>{x['amount']:,}</b></td><td>{html.escape(unit_count_unit(x['key']))}</td></tr>" for x in units)}</table></div></div>
        <div class='card'><h3>تجهیزات سپاه</h3><div class='table-wrap'><table><tr><th>تجهیز</th><th>موجودی</th><th>واحد</th></tr>{''.join(f"<tr><td>{EQUIPMENT_EMOJI.get(x['key'],'📦')} {html.escape(EQUIPMENT_LABELS.get(x['key'],x['key']))}</td><td><b>{x['amount']:,}</b></td><td>{html.escape(EQUIPMENT_UNITS.get(x['key'],'عدد'))}</td></tr>" for x in equipment)}</table></div></div>
        <div class='card'><h3>ساختمان‌ها</h3><div class='table-wrap'><table><tr><th>ساختمان</th><th>سطح</th><th>مقیاس</th></tr>{''.join(f"<tr><td>{html.escape(building_label(x['key']))}</td><td><b>{x['level']}</b></td><td>سطح</td></tr>" for x in buildings)}</table></div></div>
        <p><a href='/?tab=players'>بازگشت به فهرست بازیکنان</a></p>"""
        return render_template_string(SHELL, title="پرونده بازیکن", body=body, notice=request.args.get("notice", ""))

    @app.post("/player/<int:player_id>/profile")
    @owner
    def update_player_profile(player_id):
        verify_csrf()
        display_name = request.form.get("display_name", "").strip()[:80]
        realm = request.form.get("realm", "").strip()[:100]
        if not display_name or not realm:
            abort(400)
        with connect() as c:
            row = c.execute("UPDATE kok_players SET display_name=%s,realm=%s WHERE id=%s RETURNING id", (display_name, realm, player_id)).fetchone()
            if not row:
                abort(404)
            audit(c, "player.profile.update", {"player_id": player_id, "realm": realm})
        return redirect(url_for("player_detail", player_id=player_id, notice="مشخصات بازیکن ذخیره شد."))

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
