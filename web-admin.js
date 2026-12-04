import crypto from "node:crypto";

const MAX_BODY = 8192;
const SESSION_SECONDS = 8 * 60 * 60;
const attempts = new Map();
const json = (res, status, data, headers = {}) => {
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
    ...headers,
  });
  res.end(JSON.stringify(data));
};
const cookie = (req, name) =>
  String(req.headers.cookie || "")
    .split(";")
    .map((x) => x.trim())
    .find((x) => x.startsWith(name + "="))
    ?.slice(name.length + 1) || "";
const sign = (value, secret) =>
  crypto.createHmac("sha256", secret).update(value).digest("base64url");
const session = (id, secret) => {
  const p = Buffer.from(
    JSON.stringify({ id: String(id), exp: Math.floor(Date.now() / 1000) + SESSION_SECONDS }),
  ).toString("base64url");
  return p + "." + sign(p, secret);
};
const sessionId = (req, secret) => {
  const [p, s] = decodeURIComponent(cookie(req, "shah_admin")).split(".");
  if (!p || !s) return null;
  const expected = sign(p, secret),
    a = Buffer.from(s),
    b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const data = JSON.parse(Buffer.from(p, "base64url").toString());
    return data.exp >= Math.floor(Date.now() / 1000) ? String(data.id) : null;
  } catch {
    return null;
  }
};
const body = async (req) => {
  let raw = "";
  for await (const chunk of req) {
    raw += chunk;
    if (raw.length > MAX_BODY) throw new Error("درخواست بیش از حد بزرگ است.");
  }
  return raw ? JSON.parse(raw) : {};
};
const page = (
  username,
) => String.raw`<!doctype html><html lang="fa" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="theme-color" content="#071b16"><title>دیوان عالی | شاه شاهان</title>
<style>
:root{color-scheme:dark;--bg:#071b16;--panel:#102820;--line:#29483b;--gold:#d8b45a;--muted:#9bb2a5;--text:#f2f5ef}*{box-sizing:border-box}body{margin:0;background:radial-gradient(circle at 85% 0,#173b2c,transparent 35%),var(--bg);color:var(--text);font-family:Tahoma,Arial,sans-serif}.shell{min-height:100vh;display:grid;grid-template-columns:245px 1fr}.side{background:#091f19;border-left:1px solid var(--line);padding:24px 16px;display:flex;flex-direction:column;gap:22px}.brand{padding:10px;border-bottom:1px solid var(--line)}.brand b{display:block;color:var(--gold);font-size:21px;margin-bottom:8px}.brand small,.sub{color:var(--muted)}nav{display:grid;gap:8px}button{font:inherit;cursor:pointer}nav button,.logout{border:1px solid transparent;background:transparent;color:#dce7df;text-align:right;padding:13px;border-radius:12px}nav button.active,nav button:hover{background:#18392c;border-color:#41644e;color:var(--gold)}.logout{margin-top:auto;border-color:var(--line)}main{padding:30px;max-width:1450px;width:100%;margin:auto}.top{display:flex;justify-content:space-between;align-items:center;margin-bottom:24px}h1{font-size:25px;margin:0 0 8px}.pill{border:1px solid #456b50;color:#b9d8bd;border-radius:99px;padding:8px 13px;font-size:12px}.cards{display:grid;grid-template-columns:repeat(4,1fr);gap:14px;margin:20px 0}.card,.panel{background:linear-gradient(145deg,#132e24,#0e241d);border:1px solid var(--line);border-radius:17px;padding:19px}.card label{display:block;color:var(--muted);font-size:13px}.card strong{display:block;color:var(--gold);font-size:27px;margin-top:12px}.panel{margin-top:16px}.panel h2{font-size:17px;margin:0 0 16px}.toolbar{display:flex;gap:10px;margin-bottom:14px}input{background:#081d16;border:1px solid var(--line);border-radius:10px;color:var(--text);padding:11px;min-width:220px}table{width:100%;border-collapse:collapse;font-size:13px}th,td{text-align:right;padding:12px 9px;border-bottom:1px solid #294438}th{color:var(--gold)}td{color:#dce7df}.status{border-radius:99px;padding:5px 9px;background:#1d4634;color:#a8e0b8;font-size:11px}.off{background:#492b28;color:#ffc1b8}.notice{color:var(--muted);padding:22px;text-align:center}.login{min-height:100vh;display:grid;place-items:center;padding:20px}.loginbox{width:min(440px,100%);text-align:center;background:var(--panel);border:1px solid var(--line);border-radius:22px;padding:38px 24px}.crown{font-size:44px;color:var(--gold)}.loginbox h1{color:var(--gold);margin:14px}.loginbox p{color:var(--muted);line-height:2}.widget{display:flex;justify-content:center;margin-top:24px}.hidden{display:none!important}@media(max-width:850px){.shell{grid-template-columns:1fr}.side{border:0;border-bottom:1px solid var(--line);padding:14px;gap:10px}nav{grid-template-columns:repeat(2,1fr)}.logout{margin:0}main{padding:17px}.cards{grid-template-columns:repeat(2,1fr)}}@media(max-width:520px){.top{align-items:flex-start;flex-direction:column;gap:12px}.card{padding:14px}.card strong{font-size:22px}.tablewrap{overflow:auto}table{min-width:620px}}
</style></head><body>
<div id="login" class="login"><div class="loginbox"><div class="crown">♛</div><h1>شاه شاهان</h1><p>دیوان عالی اداره امپراتوری‌ها<br>برای ورود امن با حساب تلگرام دارای دسترسی مدیریتی وارد شوید.</p><div class="widget" id="telegramWidget"><button type="button" id="retryTelegram" class="pill hidden" style="background:#168bd1;border:0;color:white;padding:12px 20px">تلاش مجدد برای بارگذاری ورود تلگرام</button></div><p id="widgetHelp" class="sub">در حال بارگذاری روش ورود امن تلگرام…</p><p id="loginmsg" class="sub"></p></div></div>
<div id="app" class="shell hidden"><aside class="side"><div class="brand"><b>♛ شاه شاهان ♛</b><small>سازمان بین‌الملل · دیوان عالی</small></div><nav><button class="active" data-view="overview">◈ نمای کلی</button><button data-view="players">♟ بازیکنان و کشورها</button><button data-view="requests">▤ درخواست‌های کشور</button><button data-view="audit">▧ دفتر ثبت عملیات</button></nav><button class="logout" id="logout">خروج امن از پنل ↩</button></aside>
<main><header class="top"><div><h1 id="heading">گزارش زنده دیوان</h1><div class="sub" id="welcome">سامانه مدیریت شاه شاهان</div></div><span class="pill">● اتصال امن · اطلاعات زنده</span></header>
<section id="overview" class="view"><div class="cards"><div class="card"><label>بازیکنان تأییدشده</label><strong id="playersCount">—</strong></div><div class="card"><label>کشورهای فعال</label><strong id="countriesCount">—</strong></div><div class="card"><label>درخواست‌های در انتظار</label><strong id="requestsCount">—</strong></div><div class="card"><label>فصل‌های فعال</label><strong id="seasonsCount">—</strong></div></div><div class="panel"><h2>وضعیت سامانه</h2><p class="sub">آمار از پایگاه داده اصلی بازی خوانده می‌شود و سطح دسترسی در هر درخواست دوباره بررسی می‌شود.</p><div id="roleText" class="sub"></div></div></section>
<section id="players" class="view hidden"><div class="panel"><h2>فهرست بازیکنان</h2><div class="toolbar"><input id="playerSearch" placeholder="جست‌وجو با نام، شناسه یا کشور"><button class="pill" id="searchPlayers">جست‌وجو</button></div><div class="tablewrap"><table><thead><tr><th>بازیکن</th><th>شناسه تلگرام</th><th>کشور</th><th>خزانه</th><th>وضعیت</th><th>ثبات</th></tr></thead><tbody id="playersRows"></tbody></table></div></div></section>
<section id="requests" class="view hidden"><div class="panel"><h2>درخواست‌های کشور</h2><div class="tablewrap"><table><thead><tr><th>بازیکن</th><th>شناسه تلگرام</th><th>کشور درخواستی</th><th>زمان درخواست</th><th>وضعیت</th></tr></thead><tbody id="requestsRows"></tbody></table></div></div></section>
<section id="audit" class="view hidden"><div class="panel"><h2>دفتر ثبت عملیات مدیریتی</h2><div class="tablewrap"><table><thead><tr><th>عملیات</th><th>مدیر</th><th>هدف</th><th>نتیجه</th><th>زمان</th><th>جزئیات</th></tr></thead><tbody id="auditRows"></tbody></table></div></div></section><div id="error" class="notice"></div></main></div>
<script>
const $=id=>document.getElementById(id),fmt=n=>Number(n||0).toLocaleString('fa-IR'),date=v=>v?new Date(v).toLocaleString('fa-IR'):'—',esc=v=>String(v??'—').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function loadTelegramWidget(){const host=$('telegramWidget');host.querySelectorAll('script,iframe').forEach(x=>x.remove());$('retryTelegram').classList.add('hidden');$('widgetHelp').textContent='در حال دریافت دکمه رسمی ورود تلگرام…';const s=document.createElement('script');s.async=true;s.src='https://telegram.org/js/telegram-widget.js?22';s.setAttribute('data-telegram-login',${JSON.stringify(username)});s.setAttribute('data-size','large');s.setAttribute('data-userpic','false');s.setAttribute('data-request-access','write');s.setAttribute('data-onauth','onTelegramAuth(user)');s.onload=()=>{setTimeout(()=>{if(!host.querySelector('iframe')){$('widgetHelp').textContent='دکمه رسمی تلگرام بارگذاری نشد. دامنه ربات در BotFather و دسترسی به telegram.org را بررسی کنید.';$('retryTelegram').classList.remove('hidden')}else{$('widgetHelp').textContent='برای ورود، روی دکمه رسمی تلگرام که در بالا ظاهر شده کلیک کنید.'}},1200)};s.onerror=()=>{$('widgetHelp').textContent='ارتباط با تلگرام برقرار نشد. اتصال مرورگر یا مسدودکننده اسکریپت را بررسی کنید.';$('retryTelegram').classList.remove('hidden')};host.appendChild(s)}
$('retryTelegram').addEventListener('click',loadTelegramWidget);loadTelegramWidget();
async function api(path,opts={}){const r=await fetch('/api/admin'+path,{credentials:'same-origin',...opts,headers:{'content-type':'application/json',...(opts.headers||{})}});const d=await r.json();if(!r.ok)throw Error(d.error||'خطای ارتباط با سرور');return d}
window.onTelegramAuth=async user=>{try{$('loginmsg').textContent='در حال بررسی هویت…';await api('/login',{method:'POST',body:JSON.stringify(user)});await boot()}catch(e){$('loginmsg').textContent=e.message}};
async function boot(){try{const me=await api('/me');$('login').classList.add('hidden');$('app').classList.remove('hidden');$('welcome').textContent=me.name+' · شناسه '+me.id;$('roleText').textContent='سطح دسترسی: '+me.role;await loadSummary()}catch(e){$('login').classList.remove('hidden');$('app').classList.add('hidden');$('loginmsg').textContent=e.message}}
async function loadSummary(){const d=await api('/summary');$('playersCount').textContent=fmt(d.players);$('countriesCount').textContent=fmt(d.countries);$('requestsCount').textContent=fmt(d.requests);$('seasonsCount').textContent=fmt(d.seasons)}
const titles={overview:'گزارش زنده دیوان',players:'بازیکنان و کشورها',requests:'درخواست‌های کشور',audit:'دفتر ثبت عملیات'};
async function view(n){document.querySelectorAll('.view').forEach(x=>x.classList.add('hidden'));$(n).classList.remove('hidden');document.querySelectorAll('nav button').forEach(x=>x.classList.toggle('active',x.dataset.view===n));$('heading').textContent=titles[n];$('error').textContent='';try{if(n==='players')await loadPlayers();if(n==='requests')await loadRequests();if(n==='audit')await loadAudit()}catch(e){$('error').textContent=e.message}}
document.querySelectorAll('nav button').forEach(b=>b.addEventListener('click',()=>view(b.dataset.view)));
async function loadPlayers(){const q=encodeURIComponent($('playerSearch').value.trim()),d=await api('/players?q='+q);$('playersRows').innerHTML=d.rows.map(p=>'<tr><td>'+esc(p.name)+'</td><td>'+esc(p.telegram_id)+'</td><td>'+esc(p.country_id)+'</td><td>'+fmt(p.treasury)+'</td><td><span class="status '+(p.blocked?'off':'')+'">'+(p.blocked?'مسدود':'فعال')+'</span></td><td>'+fmt(p.stability)+'</td></tr>').join('')||'<tr><td colspan="6" class="notice">بازیکنی پیدا نشد</td></tr>'}
async function loadRequests(){const d=await api('/requests');$('requestsRows').innerHTML=d.rows.map(p=>'<tr><td>'+esc(p.name)+'</td><td>'+esc(p.telegram_id)+'</td><td>'+esc(p.country_id)+'</td><td>'+date(p.created_at)+'</td><td><span class="status">'+esc(p.status)+'</span></td></tr>').join('')||'<tr><td colspan="5" class="notice">درخواستی وجود ندارد</td></tr>'}
async function loadAudit(){const d=await api('/audit');$('auditRows').innerHTML=d.rows.map(p=>'<tr><td>'+esc(p.action)+'</td><td>'+esc(p.actor_telegram_id)+'</td><td>'+esc(p.target_telegram_id)+'</td><td><span class="status '+(!p.success?'off':'')+'">'+(p.success?'موفق':'ناموفق')+'</span></td><td>'+date(p.created_at)+'</td><td>'+esc(JSON.stringify(p.details||{}).slice(0,100))+'</td></tr>').join('')||'<tr><td colspan="6" class="notice">سابقه‌ای ثبت نشده است</td></tr>'}
$('searchPlayers').addEventListener('click',()=>loadPlayers().catch(e=>$('error').textContent=e.message));$('playerSearch').addEventListener('keydown',e=>{if(e.key==='Enter')$('searchPlayers').click()});
$('logout').addEventListener('click',async()=>{await api('/logout',{method:'POST',body:'{}'});location.reload()});boot();
</script></body></html>`;

export async function handleWebAdminRequest(req, res, { pool, ownerTelegramId, bot, botToken }) {
  const pathname = new URL(req.url, "http://localhost").pathname;
  if (pathname !== "/admin" && !pathname.startsWith("/api/admin")) return false;
  const secret = process.env.WEB_ADMIN_SESSION_SECRET || botToken;
  if (!secret || secret.length < 32) {
    json(res, 503, { error: "کلید امن پنل تنظیم نشده است." });
    return true;
  }
  if (pathname === "/admin" || pathname === "/admin/") {
    try {
      const me = await bot.api.getMe(),
        username = String(process.env.BOT_USERNAME || me.username || "")
          .replace(/^@/, "")
          .trim();
      if (!/^[A-Za-z0-9_]{5,32}$/.test(username)) {
        json(res, 503, { error: "نام کاربری ربات برای ورود تلگرام تنظیم نشده است." });
        return true;
      }
      res.writeHead(200, {
        "content-type": "text/html; charset=utf-8",
        "cache-control": "no-store",
        "x-content-type-options": "nosniff",
        "referrer-policy": "same-origin",
        "content-security-policy":
          "default-src 'self'; script-src 'self' 'unsafe-inline' 'unsafe-eval' https://telegram.org https://oauth.telegram.org; style-src 'self' 'unsafe-inline'; frame-src https://oauth.telegram.org https://telegram.org; connect-src 'self' https://oauth.telegram.org; frame-ancestors 'none'",
      });
      res.end(page(username));
    } catch {
      json(res, 503, { error: "دریافت اطلاعات ربات برای ورود تلگرام ممکن نشد." });
    }
    return true;
  }
  const secure = req.headers["x-forwarded-proto"] === "https" || req.socket.encrypted;
  const setCookie = (value, age) =>
    "shah_admin=" +
    encodeURIComponent(value) +
    "; Path=/; HttpOnly; SameSite=Strict; Max-Age=" +
    age +
    (secure ? "; Secure" : "");
  if (pathname === "/api/admin/login" && req.method === "POST") {
    const ip = String(
        req.headers["x-forwarded-for"] || req.socket.remoteAddress || "unknown",
      ).split(",")[0],
      now = Date.now();
    const attempt = attempts.get(ip) || { count: 0, until: 0 };
    if (attempt.until > now) {
      json(res, 429, { error: "تلاش ورود موقتاً محدود شده است." });
      return true;
    }
    try {
      const auth = await body(req),
        hash = String(auth.hash || ""),
        authDate = Number(auth.auth_date || 0);
      if (
        !/^[a-f0-9]{64}$/i.test(hash) ||
        !auth.id ||
        !authDate ||
        Math.abs(now / 1000 - authDate) > 300
      )
        throw new Error("اطلاعات ورود تلگرام نامعتبر یا منقضی است.");
      const check = Object.keys(auth)
        .filter((k) => k !== "hash")
        .sort()
        .map((k) => k + "=" + auth[k])
        .join("\n");
      const telegramSecret = crypto.createHash("sha256").update(botToken).digest(),
        expected = crypto.createHmac("sha256", telegramSecret).update(check).digest("hex");
      const a = Buffer.from(hash, "hex"),
        b = Buffer.from(expected, "hex");
      if (a.length !== b.length || !crypto.timingSafeEqual(a, b))
        throw new Error("امضای ورود تلگرام معتبر نیست.");
      const id = String(auth.id),
        allowed =
          id === String(ownerTelegramId) ||
          (
            await pool.query(
              "SELECT 1 FROM game_admin_roles WHERE telegram_id=$1 AND active=TRUE",
              [id],
            )
          ).rowCount > 0;
      if (!allowed) throw new Error("این حساب تلگرام دسترسی مدیریتی ندارد.");
      attempts.delete(ip);
      json(
        res,
        200,
        { ok: true },
        { "set-cookie": setCookie(session(id, secret), SESSION_SECONDS) },
      );
    } catch (error) {
      attempt.count++;
      if (attempt.count >= 5) {
        attempt.count = 0;
        attempt.until = Date.now() + 600000;
      }
      attempts.set(ip, attempt);
      json(res, 401, { error: error.message || "ورود ناموفق بود." });
    }
    return true;
  }
  if (pathname === "/api/admin/logout" && req.method === "POST") {
    json(res, 200, { ok: true }, { "set-cookie": setCookie("", 0) });
    return true;
  }
  const id = sessionId(req, secret);
  if (!id) {
    json(res, 401, { error: "ابتدا با حساب تلگرام وارد شوید." });
    return true;
  }
  const roleRow =
    id === String(ownerTelegramId)
      ? { role: "chief" }
      : (
          await pool.query(
            "SELECT role FROM game_admin_roles WHERE telegram_id=$1 AND active=TRUE",
            [id],
          )
        ).rows[0];
  if (!roleRow) {
    json(res, 403, { error: "دسترسی مدیریتی شما لغو شده است." });
    return true;
  }
  const role = roleRow.role;
  try {
    if (pathname === "/api/admin/me" && req.method === "GET") {
      const p =
        id === String(ownerTelegramId)
          ? null
          : (
              await pool.query(
                "SELECT display_name,username FROM game_players WHERE telegram_id=$1",
                [id],
              )
            ).rows[0];
      json(res, 200, {
        id,
        role: role === "chief" ? "مدیر ارشد" : role === "executive" ? "مدیر اجرایی" : "ناظر",
        name:
          id === String(ownerTelegramId)
            ? "مدیر ارشد"
            : p?.display_name || (p?.username ? "@" + p.username : "مدیر"),
      });
    } else if (pathname === "/api/admin/summary" && req.method === "GET") {
      const [p, c, r, s] = await Promise.all([
        pool.query("SELECT COUNT(*)::int AS count FROM game_players WHERE approved=TRUE"),
        pool.query(
          "SELECT COUNT(DISTINCT country_id)::int AS count FROM game_players WHERE approved=TRUE AND country_id IS NOT NULL",
        ),
        pool.query(
          "SELECT COUNT(*)::int AS count FROM game_country_requests WHERE status='pending'",
        ),
        pool.query("SELECT COUNT(*)::int AS count FROM game_seasons WHERE status='active'"),
      ]);
      json(res, 200, {
        players: p.rows[0].count,
        countries: c.rows[0].count,
        requests: r.rows[0].count,
        seasons: s.rows[0].count,
      });
    } else if (pathname === "/api/admin/players" && req.method === "GET") {
      const q = String(new URL(req.url, "http://localhost").searchParams.get("q") || "")
        .trim()
        .slice(0, 80);
      const r = await pool.query(
        "SELECT telegram_id,display_name,username,country_id,treasury,stability,COALESCE(bot_blocked,FALSE) AS blocked FROM game_players WHERE approved=TRUE AND ($1='' OR display_name ILIKE $2 OR username ILIKE $2 OR telegram_id::text LIKE $3 OR country_id ILIKE $2) ORDER BY display_name NULLS LAST LIMIT 100",
        [q, "%" + q + "%", "%" + q + "%"],
      );
      json(res, 200, {
        rows: r.rows.map((p) => ({
          ...p,
          name: p.display_name || (p.username ? "@" + p.username : "بازیکن"),
        })),
      });
    } else if (pathname === "/api/admin/requests" && req.method === "GET") {
      const r = await pool.query(
        "SELECT r.id,r.telegram_id,r.country_id,r.status,r.created_at,p.display_name,p.username FROM game_country_requests r LEFT JOIN game_players p ON p.telegram_id=r.telegram_id ORDER BY CASE WHEN r.status='pending' THEN 0 ELSE 1 END,r.created_at DESC LIMIT 100",
      );
      json(res, 200, {
        rows: r.rows.map((p) => ({
          ...p,
          name: p.display_name || (p.username ? "@" + p.username : "بازیکن"),
        })),
      });
    } else if (pathname === "/api/admin/audit" && req.method === "GET") {
      const r = await pool.query(
        "SELECT actor_telegram_id,action,target_telegram_id,success,details,created_at FROM game_admin_audit ORDER BY id DESC LIMIT 100",
      );
      json(res, 200, { rows: r.rows });
    } else json(res, 404, { error: "مسیر موردنظر پیدا نشد." });
  } catch (error) {
    console.error("Web admin request failed:", error);
    json(res, 500, { error: "خطای داخلی در دریافت اطلاعات پنل رخ داد." });
  }
  return true;
}
