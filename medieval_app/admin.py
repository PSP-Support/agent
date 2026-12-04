from flask import Flask,request,session,redirect,url_for,render_template_string,abort
import html
from functools import wraps
from .db import connect
from .config import load
import hashlib,secrets

PAGE="""<!doctype html><html lang='fa' dir='rtl'><meta charset='utf-8'><meta name='viewport' content='width=device-width,initial-scale=1'><title>فرماندهی کل | پنل مدیریت</title><style>*{box-sizing:border-box}body{margin:0;background:#f3f6fb;color:#17233b;font-family:Tahoma,Arial}.layout{display:flex;min-height:100vh}.side{width:245px;background:#101d39;color:#fff;padding:26px 18px}.side h2{font-size:19px}.side a{display:block;color:#dbe7ff;text-decoration:none;padding:13px;border-radius:10px;margin:6px 0}.side a:hover{background:#263b65}.main{padding:28px;flex:1;min-width:0}.top{display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap}.muted{color:#71809a}.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:15px;margin:22px 0}.card{background:white;border:1px solid #e4eaf3;border-radius:16px;padding:20px;box-shadow:0 5px 20px #13264b0a}.num{font-size:28px;font-weight:bold;color:#1d5fd1;margin-top:8px}table{width:100%;border-collapse:collapse;background:#fff;border-radius:14px;overflow:hidden}td,th{text-align:right;padding:13px;border-bottom:1px solid #edf1f7}button,input{padding:11px 14px;border:1px solid #d5deeb;border-radius:9px}button{background:#245ecb;color:#fff;border:0;cursor:pointer}form{display:flex;gap:8px;flex-wrap:wrap}.login{max-width:400px;margin:12vh auto}.danger{color:#b42318}@media(max-width:720px){.layout{display:block}.side{width:100%;padding:12px}.side a{display:inline-block;padding:8px}.main{padding:16px}td,th{padding:9px;font-size:13px}}</style><div class='layout'><aside class='side'><h2>♛ فرماندهی کل</h2><p class='muted'>سامانه اداره قلمروها</p><a href='/'>نمای کلی</a><a href='/?tab=players'>بازیکنان و قلمروها</a><a href='/?tab=settings'>تنظیمات بازی</a><a href='/logout'>خروج امن</a></aside><main class='main'><div class='top'><div><h1>{{title}}</h1><p class='muted'>داشبورد مدیریتی بازی قرون‌وسطایی</p></div><span>مدیر کل: مالک سامانه</span></div>{{body|safe}}</main></div></html>"""
LOGIN="""<!doctype html><html lang='fa' dir='rtl'><meta charset='utf-8'><meta name='viewport' content='width=device-width,initial-scale=1'><title>ورود مدیر</title><style>body{background:#f3f6fb;font-family:Tahoma}.box{max-width:390px;margin:15vh auto;background:white;padding:28px;border-radius:18px}input,button{width:100%;padding:13px;margin:8px 0;border-radius:9px;border:1px solid #ccd5e4}button{background:#245ecb;color:white;border:0}</style><div class='box'><h2>♛ ورود فرمانده کل</h2><p>ابتدا در تلگرام به ربات دستور /admincode را بفرستید تا کد یک‌بارمصرف دریافت کنید.</p><form method='post'><input name='code' inputmode='numeric' maxlength='6' placeholder='کد شش‌رقمی' required><button>ورود امن</button></form><p>{{error}}</p></div></html>"""

def create_app():
    s=load(); app=Flask(__name__); app.secret_key=s.session_secret; app.config.update(SESSION_COOKIE_HTTPONLY=True,SESSION_COOKIE_SAMESITE="Lax",SESSION_COOKIE_SECURE=True,PERMANENT_SESSION_LIFETIME=__import__('datetime').timedelta(hours=8))
    def owner(f):
        @wraps(f)
        def w(*a,**kw):
            if not session.get("owner"): return redirect(url_for("login"))
            return f(*a,**kw)
        return w
    @app.get("/health")
    def health(): return {"status":"ok","service":"medieval-admin"}
    @app.route("/login",methods=["GET","POST"])
    def login():
        error=""
        if request.method=="POST":
            code=request.form.get("code","").strip()
            with connect() as c:
                row=c.execute("SELECT code_hash,expires_at,attempts FROM kok_otp WHERE owner_id=%s",(s.owner_id,)).fetchone()
                if row and row["attempts"]<5 and row["expires_at"]>__import__('datetime').datetime.now(__import__('datetime').timezone.utc) and secrets.compare_digest(row["code_hash"],hashlib.sha256(code.encode()).hexdigest()):
                    c.execute("DELETE FROM kok_otp WHERE owner_id=%s",(s.owner_id,)); session.clear(); session["owner"]=True; session.permanent=True; return redirect("/")
                if row: c.execute("UPDATE kok_otp SET attempts=attempts+1 WHERE owner_id=%s",(s.owner_id,))
            error="کد نامعتبر یا منقضی شده است."
        return render_template_string(LOGIN,error=error)
    @app.get("/logout")
    def logout(): session.clear(); return redirect("/login")
    @app.get("/")
    @owner
    def dashboard():
        tab=request.args.get("tab","overview")
        with connect() as c:
            stats=c.execute("SELECT (SELECT count(*) FROM kok_players) players,(SELECT count(*) FROM kok_offers WHERE status='open') offers,(SELECT count(*) FROM kok_battles) battles,(SELECT count(*) FROM kok_relations WHERE status='pending') diplomacy").fetchone()
            players=c.execute("SELECT id,telegram_id,username,display_name,realm,created_at FROM kok_players ORDER BY id DESC LIMIT 100").fetchall()
        if tab=="players":
            body="<div class='card'><h3>فهرست بازیکنان</h3><table><tr><th>شناسه تلگرام</th><th>فرمانروا</th><th>قلمرو</th><th>زمان عضویت</th></tr>"+"".join(f"<tr><td>{p['telegram_id']}</td><td>{html.escape(str(p['display_name']))}</td><td>{html.escape(str(p['realm']))}</td><td>{p['created_at']:%Y-%m-%d}</td></tr>" for p in players)+"</table></div>"
        elif tab=="settings":
            body="<div class='card'><h3>تنظیمات بازی</h3><p>تنظیمات قابل توسعه در پایگاه داده مستقل ثبت می‌شوند.</p><form method='post' action='/setting'><input name='key' placeholder='کلید تنظیم'><input name='value' placeholder='مقدار'><button>ذخیره تنظیم</button></form></div>"
        else:
            body="<div class='grid'>"+ "".join(f"<div class='card'><div class='muted'>{label}</div><div class='num'>{stats[key]}</div></div>" for key,label in [("players","فرمانروایان"),("offers","پیشنهادهای بازار"),("battles","نبردها"),("diplomacy","درخواست‌های دیپلماتیک")])+"</div><div class='card'><h3>آخرین قلمروهای ثبت‌شده</h3><table><tr><th>فرمانروا</th><th>قلمرو</th><th>شناسه تلگرام</th></tr>"+"".join(f"<tr><td>{p['display_name']}</td><td>{p['realm']}</td><td>{p['telegram_id']}</td></tr>" for p in players[:8])+"</table></div>"
        return render_template_string(PAGE,title={"overview":"نمای کلی","players":"مدیریت بازیکنان","settings":"تنظیمات"} .get(tab,"نمای کلی"),body=body)
    @app.post("/setting")
    @owner
    def setting():
        key=request.form.get("key","").strip()[:80]; value=request.form.get("value","").strip()[:500]
        if not key: abort(400)
        with connect() as c: c.execute("INSERT INTO kok_settings(key,value) VALUES(%s,%s) ON CONFLICT(key) DO UPDATE SET value=EXCLUDED.value",(key,value)); c.execute("INSERT INTO kok_audit(actor,action,detail) VALUES(%s,'setting.update',jsonb_build_object('key',%s))",(s.owner_id,key))
        return redirect("/?tab=settings")
    return app
