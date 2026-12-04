import crypto from "node:crypto";

const SECTION_DEFS = {
  tasks: {
    title: "♛ وظایف مدیریتی ♛",
    rows: [
      [
        { text: "🪪 درخواست‌های کشور", callback_data: "intlrequests" },
        { text: "🔍 بازیکنان و کشورها", callback_data: "intlplayers" },
      ],
      [
        { text: "🚫 سلب کشور", callback_data: "intlrevoke:list" },
        { text: "⛔ مسدودسازی", callback_data: "intlblock" },
      ],
      [
        { text: "💳 وام‌ها", callback_data: "intlloans" },
        { text: "📦 افزودن منابع", callback_data: "intlresources" },
      ],
    ],
  },
  players: {
    title: "♛ بازیکنان و کشورها ♛",
    rows: [
      [
        { text: "👥 فهرست بازیکنان", callback_data: "intlplayers" },
        { text: "🪪 صف درخواست‌ها", callback_data: "intlrequests" },
      ],
      [{ text: "🚫 سلب کشور", callback_data: "intlrevoke:list" }],
    ],
  },
  economy: {
    title: "♛ اقتصاد و منابع ♛",
    rows: [
      [
        { text: "📦 افزودن منابع", callback_data: "intlresources" },
        { text: "💳 دفتر وام‌ها", callback_data: "intlloans" },
      ],
    ],
  },
  security: {
    title: "♛ امنیت و دسترسی ♛",
    rows: [
      [
        { text: "👑 مدیریت مدیران", callback_data: "adminpanel:roles" },
        { text: "📜 دفتر ثبت عملیات", callback_data: "adminpanel:audit" },
      ],
      [{ text: "⛔ مسدودسازی بازیکنان", callback_data: "intlblock" }],
      [{ text: "🔑 بازنشانی رمز ورود پنل", callback_data: "adminpanel:web:reset" }],
    ],
  },
  communications: {
    title: "♛ ارتباطات و اطلاع‌رسانی ♛",
    rows: [[{ text: "📢 کانال‌ها و گروه‌ها", callback_data: "intlchats" }]],
  },
  seasons: {
    title: "♛ فصل‌ها و افتخارات ♛",
    rows: [[{ text: "🏆 مدیریت فصل‌ها و رتبه‌بندی", callback_data: "season:home" }]],
  },
  reports: {
    title: "♛ گزارش‌ها و تاریخچه ♛",
    rows: [
      [
        { text: "📜 دفتر ثبت عملیات", callback_data: "adminpanel:audit" },
        { text: "🏆 آمار فصل‌ها", callback_data: "season:home" },
      ],
    ],
  },
  backup: {
    title: "♛ پشتیبان‌گیری و خروجی‌ها ♛",
    rows: [[{ text: "💾 مدیریت پشتیبان‌ها", callback_data: "backup:menu" }]],
  },
};

const safeCount = (value) => Number(value || 0).toLocaleString("en-US");
const escapeHtml = (value) =>
  String(value ?? "—").replace(
    /[&<>"]/g,
    (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[ch],
  );
const roleTitle = (role) => (role === "executive" ? "مدیر اجرایی" : "ناظر");
const backRow = (callback = "adminpanel:section:security") => [
  { text: "♜ بازگشت به دیوان قبل ♜", callback_data: callback },
];

export function createAdminConsole({ bot, pool, ownerTelegramId, edit, K }) {
  const pendingOtp = new Map();
  const otpLocks = new Map();

  async function audit(actor, action, target = null, success = true, details = {}) {
    await pool.query(
      "INSERT INTO game_admin_audit(actor_telegram_id,action,target_telegram_id,success,details) VALUES($1,$2,$3,$4,$5::jsonb)",
      [actor, action, target, success, JSON.stringify(details)],
    );
  }

  async function requireChief(ctx) {
    if (String(ctx.from.id) === String(ownerTelegramId)) return true;
    await ctx.answerCallbackQuery({
      text: "این عملیات فقط در اختیار مدیر ارشد است.",
      show_alert: true,
    });
    return false;
  }

  async function runPanelSetup(ctx) {
    if (!(await requireChief(ctx))) return;
    await ctx.answerCallbackQuery({ text: "بررسی و آماده‌سازی پنل آغاز شد…" });
    const checks = [];
    let baseUrl = "";
    try {
      await pool.query("SELECT 1");
      checks.push(["اتصال پایگاه داده", true, "اتصال برقرار است"]);
    } catch (error) {
      checks.push(["اتصال پایگاه داده", false, error.message]);
    }
    try {
      const required = [
        "game_players",
        "game_country_requests",
        "game_admin_roles",
        "game_admin_audit",
        "game_admin_security",
        "game_web_admin_auth",
        "game_seasons",
      ];
      const result = await pool.query(
        "SELECT name, to_regclass('public.' || name) IS NOT NULL AS present FROM unnest($1::text[]) AS t(name)",
        [required],
      );
      const missing = result.rows.filter((row) => !row.present).map((row) => row.name);
      checks.push([
        "ساختار دیتابیس پنل",
        missing.length === 0,
        missing.length ? "جدول‌های ناقص: " + missing.join(", ") : "جداول اصلی موجودند",
      ]);
      const migrations = await pool.query("SELECT version FROM schema_migrations ORDER BY version");
      const applied = new Set(migrations.rows.map((row) => row.version));
      const requiredVersions = ["001", "003", "004", "005", "006", "007", "008"];
      const missingVersions = requiredVersions.filter((version) => !applied.has(version));
      checks.push([
        "مهاجرت‌های دیتابیس",
        missingVersions.length === 0,
        missingVersions.length
          ? "نسخه‌های ضروری اجرا نشده: " + missingVersions.join(", ")
          : "مهاجرت‌های ضروری موجودند؛ مهاجرت ۰۰۲ در صورت عدم تأیید مقیاس اقتصادی عمداً اختیاری است",
      ]);
    } catch (error) {
      checks.push(["ساختار دیتابیس پنل", false, error.message]);
    }
    try {
      const current = (
        await pool.query("SELECT password_hash FROM game_web_admin_auth WHERE telegram_id=$1", [
          ownerTelegramId,
        ])
      ).rows[0];
      if (!current?.password_hash) {
        const password = crypto.randomBytes(24).toString("base64url");
        const salt = crypto.randomBytes(16).toString("hex");
        const hash = crypto.scryptSync(password, salt, 64).toString("hex");
        await pool.query(
          "INSERT INTO game_web_admin_auth(telegram_id,password_salt,password_hash,updated_at) VALUES($1,$2,$3,NOW()) ON CONFLICT(telegram_id) DO UPDATE SET password_salt=EXCLUDED.password_salt,password_hash=EXCLUDED.password_hash,password_failures=0,password_locked_until=NULL,session_token_hash=NULL,session_expires_at=NULL,updated_at=NOW()",
          [ownerTelegramId, salt, hash],
        );
        try {
          await bot.api.sendMessage(
            Number(ownerTelegramId),
            "🔐 <b>رمز اولیه پنل شاه شاهان</b>\n\n<code>" +
              password +
              "</code>\n\nاین رمز فقط یک‌بار تولید شده است. آن را در جای امن نگه دارید و با هیچ‌کس به اشتراک نگذارید.",
            { parse_mode: "HTML" },
          );
          checks.push([
            "ساخت رمز اولیه و ارسال خصوصی",
            true,
            "رمز قوی ساخته و فقط برای مدیر ارشد ارسال شد",
          ]);
        } catch (error) {
          checks.push([
            "ساخت رمز اولیه و ارسال خصوصی",
            false,
            "رمز ساخته شد اما پیام خصوصی ارسال نشد؛ از گزینه بازنشانی رمز استفاده کنید: " +
              error.message,
          ]);
        }
      } else {
        checks.push([
          "رمز اولیه پنل",
          true,
          "رمز قبلاً تنظیم شده؛ برای تغییر آن از گزینه بازنشانی رمز استفاده کنید",
        ]);
      }
    } catch (error) {
      checks.push(["رمز اولیه پنل", false, error.message]);
    }
    try {
      const me = await bot.api.getMe();
      checks.push(["اتصال ربات تلگرام", true, "@" + (me.username || "بدون نام کاربری")]);
    } catch (error) {
      checks.push(["اتصال ربات تلگرام", false, error.message]);
    }
    const rawBase =
      process.env.PUBLIC_BASE_URL ||
      process.env.RAILWAY_PUBLIC_DOMAIN ||
      process.env.RAILWAY_STATIC_URL ||
      process.env.RENDER_EXTERNAL_URL ||
      "";
    if (rawBase) {
      try {
        const candidate = new URL(/^https?:\/\//i.test(rawBase) ? rawBase : "https://" + rawBase);
        if (!["https:", "http:"].includes(candidate.protocol))
          throw new Error("پروتکل آدرس معتبر نیست");
        baseUrl = candidate.origin;
        checks.push(["نشانی عمومی پنل", true, baseUrl]);
      } catch (error) {
        checks.push(["نشانی عمومی پنل", false, error.message]);
      }
    } else
      checks.push([
        "نشانی عمومی پنل",
        false,
        "PUBLIC_BASE_URL یا دامنه عمومی Railway تنظیم نشده است",
      ]);
    if (baseUrl) {
      try {
        const response = await fetch(baseUrl + "/admin", {
          method: "GET",
          redirect: "manual",
          signal: AbortSignal.timeout(8000),
        });
        checks.push(["دسترسی به صفحه ورود", response.status === 200, "HTTP " + response.status]);
      } catch (error) {
        checks.push(["دسترسی به صفحه ورود", false, "سرور از این محیط پاسخ نداد: " + error.message]);
      }
    }
    try {
      await pool.query(
        "DELETE FROM game_admin_audit WHERE created_at < NOW() - INTERVAL '30 days'",
      );
      checks.push([
        "پاک‌سازی سوابق منقضی",
        true,
        "فقط سوابق مدیریتی قدیمی‌تر از ۳۰ روز پاک‌سازی شدند",
      ]);
    } catch (error) {
      checks.push(["پاک‌سازی سوابق منقضی", false, error.message]);
    }
    try {
      await audit(
        ctx.from.id,
        "web_panel_auto_setup_check",
        null,
        checks.every((item) => item[1]),
        {
          checks: checks.map(([name, ok]) => ({ name, success: ok })),
        },
      );
    } catch (error) {
      checks.push(["ثبت گزارش امنیتی", false, error.message]);
    }
    const lines = checks.map(
      ([name, ok, detail]) =>
        (ok ? "✅ " : "⚠️ ") + "<b>" + escapeHtml(name) + "</b>\n" + escapeHtml(detail),
    );
    const ready = checks.every((item) => item[1]);
    const authNotice =
      "🔐 <b>روش ورود فعلی:</b> ویجت رسمی تلگرام. ورود با رمز عبور + کد یک‌بارمصرف و نشست تک‌دستگاهی هنوز باید تکمیل شود؛ بنابراین این گزارش به‌تنهایی به معنی تکمیل امنیت نهایی نیست.";
    const link = baseUrl
      ? '\n\n🔗 <b>نشانی پنل:</b> <a href="' +
        escapeHtml(baseUrl + "/admin") +
        '">ورود به دیوان عالی</a>'
      : "";
    const message =
      "<b>🚀 گزارش راه‌اندازی خودکار پنل شاه شاهان</b>\n━━━━━━━━━━━━━━━━━━\n" +
      lines.join("\n\n") +
      "\n\n" +
      authNotice +
      link +
      "\n\n" +
      (ready
        ? "🟢 بررسی‌های زیرساختی موفق بود."
        : "🟠 برخی مراحل نیازمند تنظیم یا تکمیل هستند؛ پنل را تکمیل‌شده تلقی نکنید.");
    await ctx.reply(message, {
      parse_mode: "HTML",
      reply_markup: K([
        [{ text: "🔄 اجرای دوباره بررسی", callback_data: "adminpanel:web:setup" }],
        backRow("adminpanel:home"),
      ]),
    });
  }

  async function renderHome(ctx, useEdit = true) {
    const [players, countries, requests, season, roleRow] = await Promise.all([
      pool.query("SELECT COUNT(*)::int AS count FROM game_players WHERE approved=TRUE"),
      pool.query(
        "SELECT COUNT(DISTINCT country_id)::int AS count FROM game_players WHERE approved=TRUE AND country_id IS NOT NULL",
      ),
      pool.query("SELECT COUNT(*)::int AS count FROM game_country_requests WHERE status='pending'"),
      pool.query("SELECT COUNT(*)::int AS count FROM game_seasons WHERE status='active'"),
      pool.query("SELECT role FROM game_admin_roles WHERE telegram_id=$1 AND active=TRUE", [
        ctx.from.id,
      ]),
    ]);
    const role =
      String(ctx.from.id) === String(ownerTelegramId)
        ? "مدیر ارشد"
        : roleRow.rows[0]
          ? roleTitle(roleRow.rows[0].role)
          : "بدون سمت";
    const pending = requests.rows[0].count;
    const message = [
      "<b>♛ شاه شاهان ♛</b>",
      "<b>سازمان بین‌الملل</b>",
      "دیوان عالی اداره امپراتوری‌ها",
      "━━━━━━━━━━━━━━━━━━",
      "👑 سمت: " + role,
      "🔗 نام کاربری تلگرام: " +
        (ctx.from.username ? "@" + ctx.from.username : "نام کاربری ثبت نشده"),
      "🟢 وضعیت دسترسی: فعال",
      "━━━━━━━━━━━━━━━━━━",
      "📊 <b>گزارش زنده دیوان</b>",
      "👥 بازیکنان: " +
        safeCount(players.rows[0].count) +
        "   🌍 کشورهای فعال: " +
        safeCount(countries.rows[0].count),
      "🪪 درخواست‌های در انتظار: " +
        safeCount(pending) +
        "   🏆 فصل فعال: " +
        safeCount(season.rows[0].count),
      "━━━━━━━━━━━━━━━━━━",
      "<b>♛ وظایف مدیریتی ♛</b>",
    ].join("\n");
    // Primary sections intentionally remain full-width; nested actions use two columns.
    const rows = [
      [{ text: "🚀 راه‌اندازی و مدیریت خودکار پنل", callback_data: "adminpanel:web:setup" }],
      [
        {
          text: "♜ وظایف مدیریتی" + (pending ? " · " + pending : ""),
          callback_data: "adminpanel:section:tasks",
        },
      ],
      [{ text: "♜ بازیکنان و کشورها", callback_data: "adminpanel:section:players" }],
      [{ text: "♜ اقتصاد و منابع", callback_data: "adminpanel:section:economy" }],
      [{ text: "♜ امنیت و دسترسی", callback_data: "adminpanel:section:security" }],
      [{ text: "♜ ارتباطات و اطلاع‌رسانی", callback_data: "adminpanel:section:communications" }],
      [{ text: "♜ فصل‌ها و افتخارات", callback_data: "adminpanel:section:seasons" }],
      [{ text: "♜ گزارش‌ها و تاریخچه", callback_data: "adminpanel:section:reports" }],
      [{ text: "♜ پشتیبان‌گیری و خروجی‌ها", callback_data: "adminpanel:section:backup" }],
    ];
    if (useEdit && ctx.callbackQuery) await edit(ctx, message, K(rows));
    else await ctx.reply(message, { parse_mode: "HTML", reply_markup: K(rows) });
  }

  async function issueOtp(ctx, operation) {
    const now = Date.now();
    const lock = otpLocks.get(ctx.from.id);
    const persistedLock = (
      await pool.query("SELECT locked_until FROM game_admin_security WHERE telegram_id=$1", [
        ownerTelegramId,
      ])
    ).rows[0]?.locked_until;
    if ((lock && lock > now) || (persistedLock && new Date(persistedLock).getTime() > now)) {
      await ctx.answerCallbackQuery({
        text: "به‌دلیل تلاش‌های ناموفق، ورود کد موقتاً قفل است.",
        show_alert: true,
      });
      return;
    }
    const code = String(crypto.randomInt(0, 1000000)).padStart(6, "0");
    const hash = crypto.createHash("sha256").update(code).digest("hex");
    await pool.query(
      "INSERT INTO game_admin_security(telegram_id,failed_attempts,locked_until,code_hash,code_expires_at,updated_at) VALUES($1,0,NULL,$2,NOW()+INTERVAL '3 minutes',NOW()) ON CONFLICT(telegram_id) DO UPDATE SET failed_attempts=CASE WHEN game_admin_security.locked_until IS NOT NULL AND game_admin_security.locked_until<=NOW() THEN 0 ELSE game_admin_security.failed_attempts END,locked_until=CASE WHEN game_admin_security.locked_until<=NOW() THEN NULL ELSE game_admin_security.locked_until END,code_hash=EXCLUDED.code_hash,code_expires_at=EXCLUDED.code_expires_at,updated_at=NOW()",
      [ownerTelegramId, hash],
    );
    pendingOtp.set(ctx.from.id, { step: "otp", operation, hash, expiresAt: now + 180000 });
    await bot.api.sendMessage(
      Number(ownerTelegramId),
      "🔐 کد امنیتی یک‌بارمصرف شاه شاهان: <code>" +
        code +
        "</code>\nاعتبار: ۳ دقیقه\nبرای لغو، /cancel را بزنید.",
      { parse_mode: "HTML" },
    );
    await edit(
      ctx,
      "🔐 کد یک‌بارمصرف به تلگرام مدیر ارشد ارسال شد. کد ۶ رقمی را در همین گفت‌وگو ارسال کنید.\nاعتبار کد: ۳ دقیقه",
      K([[{ text: "❌ لغو عملیات", callback_data: "adminpanel:roles:cancel" }], backRow()]),
    );
  }

  async function applyPendingOperation(ctx, operation) {
    if (operation.type === "web_password_reset") {
      const password = crypto.randomBytes(24).toString("base64url");
      const salt = crypto.randomBytes(16).toString("hex");
      const hash = crypto.scryptSync(password, salt, 64).toString("hex");
      await pool.query(
        "UPDATE game_web_admin_auth SET password_salt=$2,password_hash=$3,password_failures=0,password_locked_until=NULL,otp_hash=NULL,otp_purpose=NULL,otp_expires_at=NULL,otp_failures=0,otp_locked_until=NULL,session_token_hash=NULL,session_expires_at=NULL,updated_at=NOW() WHERE telegram_id=$1",
        [ownerTelegramId, salt, hash],
      );
      let sent = true;
      try {
        await bot.api.sendMessage(
          Number(ownerTelegramId),
          "🔐 <b>رمز جدید پنل شاه شاهان</b>\n\n<code>" +
            password +
            "</code>\n\nنشست‌های قبلی بسته شدند. این رمز را در جای امن نگه دارید.",
          { parse_mode: "HTML" },
        );
      } catch {
        sent = false;
      }
      await audit(ctx.from.id, "web_admin_password_reset", ownerTelegramId, sent, {});
      pendingOtp.delete(ctx.from.id);
      await edit(
        ctx,
        sent
          ? "✅ رمز جدید ساخته و در پیام خصوصی مدیر ارشد ارسال شد. تمام نشست‌های قبلی نیز باطل شدند."
          : "⚠️ رمز جدید ثبت شد، اما ارسال پیام خصوصی موفق نبود. ابتدا گفت‌وگوی خصوصی ربات را باز کنید و دوباره بازنشانی را انجام دهید.",
        K([backRow("adminpanel:home")]),
      );
      return;
    }
    if (operation.type === "assign") {
      const existing = (
        await pool.query("SELECT role FROM game_admin_roles WHERE telegram_id=$1 AND active=TRUE", [
          operation.targetId,
        ])
      ).rows[0];
      if (existing) {
        pendingOtp.delete(ctx.from.id);
        await edit(
          ctx,
          "این شناسه هم‌اکنون مدیر فعال است. برای تغییر سمت، ابتدا دسترسی فعلی را به‌طور کامل لغو کنید.",
          K([backRow()]),
        );
        return;
      }
      await pool.query(
        "INSERT INTO game_admin_roles(telegram_id,role,active,assigned_by) VALUES($1,$2,TRUE,$3) ON CONFLICT(telegram_id) DO UPDATE SET role=EXCLUDED.role,active=TRUE,assigned_by=EXCLUDED.assigned_by,updated_at=NOW() WHERE game_admin_roles.active=FALSE",
        [operation.targetId, operation.role, ownerTelegramId],
      );
      await audit(ctx.from.id, "admin_role_assigned", operation.targetId, true, {
        role: operation.role,
      });
      try {
        await bot.api.sendMessage(
          Number(operation.targetId),
          "👑 دسترسی شما در شاه شاهان فعال شد: " + roleTitle(operation.role),
        );
      } catch {}
    } else {
      await pool.query(
        "UPDATE game_admin_roles SET active=FALSE,updated_at=NOW() WHERE telegram_id=$1 AND active=TRUE",
        [operation.targetId],
      );
      await audit(ctx.from.id, "admin_role_revoked", operation.targetId, true, {
        previousRole: operation.previousRole,
      });
      try {
        await bot.api.sendMessage(
          Number(operation.targetId),
          "🔒 دسترسی مدیریتی شما در شاه شاهان لغو شد.",
        );
      } catch {}
    }
    pendingOtp.delete(ctx.from.id);
    await edit(ctx, "✅ عملیات با موفقیت انجام شد و در دفتر ثبت عملیات ذخیره شد.", K([backRow()]));
  }

  bot.callbackQuery(/^adminpanel:home$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    if (String(ctx.from.id) !== String(ownerTelegramId)) {
      const r = await pool.query(
        "SELECT 1 FROM game_admin_roles WHERE telegram_id=$1 AND active=TRUE",
        [ctx.from.id],
      );
      if (!r.rows[0])
        return ctx.answerCallbackQuery({ text: "دسترسی مدیریتی ندارید.", show_alert: true });
    }
    await renderHome(ctx, true);
  });

  bot.callbackQuery(/^adminpanel:web:setup$/, runPanelSetup);

  bot.callbackQuery(/^adminpanel:web:reset$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    if (!(await requireChief(ctx))) return;
    await issueOtp(ctx, { type: "web_password_reset" });
  });

  bot.callbackQuery(
    /^adminpanel:section:(tasks|players|economy|security|communications|seasons|reports|backup)$/,
    async (ctx) => {
      await ctx.answerCallbackQuery();
      if (String(ctx.from.id) !== String(ownerTelegramId)) {
        const r = await pool.query(
          "SELECT 1 FROM game_admin_roles WHERE telegram_id=$1 AND active=TRUE",
          [ctx.from.id],
        );
        if (!r.rows[0])
          return ctx.answerCallbackQuery({ text: "دسترسی مدیریتی ندارید.", show_alert: true });
      }
      const section = SECTION_DEFS[ctx.match[1]];
      const rows = section.rows.map((row) => row.map((button) => ({ ...button })));
      rows.push(backRow("adminpanel:home"));
      await edit(
        ctx,
        "<b>" + section.title + "</b>\n━━━━━━━━━━━━━━━━━━\nبخش موردنظر را انتخاب کنید.",
        K(rows),
      );
    },
  );

  bot.callbackQuery(/^adminpanel:roles$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    if (!(await requireChief(ctx))) return;
    const roles = (
      await pool.query(
        "SELECT r.telegram_id,r.role,r.created_at,p.username FROM game_admin_roles r LEFT JOIN game_players p ON p.telegram_id=r.telegram_id WHERE r.active=TRUE ORDER BY r.created_at DESC LIMIT 50",
      )
    ).rows;
    const rows = [
      [{ text: "➕ افزودن مدیر از بازیکنان", callback_data: "adminpanel:roles:add:list" }],
      [{ text: "➕ افزودن با شناسه تلگرام", callback_data: "adminpanel:roles:add:manual" }],
    ];
    for (const role of roles)
      rows.push([
        {
          text:
            "👤 " +
            (role.username ? "@" + role.username : "نام کاربری ثبت نشده") +
            " · " +
            roleTitle(role.role),
          callback_data: "adminpanel:roles:revoke:" + role.telegram_id,
        },
      ]);
    rows.push(backRow());
    await edit(
      ctx,
      "<b>♛ مدیریت مدیران ♛</b>\nبرای لغو دسترسی، مدیر موردنظر را انتخاب کنید.\n" +
        (roles.length ? "مدیران فعال: " + roles.length : "مدیر فعالی ثبت نشده است."),
      K(rows),
    );
  });

  bot.callbackQuery(/^adminpanel:roles:add:list$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    if (!(await requireChief(ctx))) return;
    const players = (
      await pool.query(
        "SELECT telegram_id,display_name,username FROM game_players WHERE approved=TRUE ORDER BY display_name NULLS LAST LIMIT 60",
      )
    ).rows;
    const rows = [];
    for (let i = 0; i < players.length; i += 2) {
      rows.push(
        players.slice(i, i + 2).map((p) => ({
          text:
            "👤 " +
            String(p.display_name || (p.username ? "@" + p.username : "بازیکن")).slice(0, 24) +
            " · " +
            (p.username ? "@" + p.username : "نام کاربری ثبت نشده"),
          callback_data: "adminpanel:roles:target:" + p.telegram_id,
        })),
      );
    }
    if (!rows.length) rows.push([{ text: "بازیکن تأییدشده‌ای وجود ندارد", callback_data: "noop" }]);
    rows.push([{ text: "♜ بازگشت به مدیریت مدیران", callback_data: "adminpanel:roles" }]);
    await edit(ctx, "<b>انتخاب بازیکن برای اعطای سمت</b>\nبازیکن را انتخاب کنید:", K(rows));
  });

  bot.callbackQuery(/^adminpanel:roles:add:manual$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    if (!(await requireChief(ctx))) return;
    pendingOtp.set(ctx.from.id, { step: "manual_id" });
    await edit(
      ctx,
      "شناسه عددی تلگرام فرد را ارسال کنید. این شناسه باید معتبر باشد.",
      K([
        [{ text: "❌ لغو", callback_data: "adminpanel:roles:cancel" }],
        backRow("adminpanel:roles"),
      ]),
    );
  });

  bot.callbackQuery(/^adminpanel:roles:target:(\d+)$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    if (!(await requireChief(ctx))) return;
    const targetId = ctx.match[1];
    const player = (
      await pool.query(
        "SELECT telegram_id,display_name,username FROM game_players WHERE telegram_id=$1 AND approved=TRUE",
        [targetId],
      )
    ).rows[0];
    if (!player) {
      await edit(ctx, "بازیکن تأییدشده پیدا نشد.", K([backRow("adminpanel:roles:add:list")]));
      return;
    }
    pendingOtp.set(ctx.from.id, { step: "choose_role", targetId });
    await edit(
      ctx,
      "👤 " +
        escapeHtml(player.display_name || (player.username ? "@" + player.username : "بازیکن")) +
        "\n🔗 نام کاربری تلگرام: " +
        (player.username ? "@" + escapeHtml(player.username) : "نام کاربری ثبت نشده") +
        "\nسمت موردنظر را انتخاب کنید:",
      K([
        [
          {
            text: "🛡️ مدیر اجرایی",
            callback_data: "adminpanel:roles:choose:executive:" + targetId,
          },
          { text: "👁️ ناظر", callback_data: "adminpanel:roles:choose:observer:" + targetId },
        ],
        backRow("adminpanel:roles:add:list"),
      ]),
    );
  });

  bot.callbackQuery(/^adminpanel:roles:choose:(executive|observer):(\d+)$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    if (!(await requireChief(ctx))) return;
    const role = ctx.match[1],
      targetId = ctx.match[2];
    const target = (
      await pool.query("SELECT username FROM game_players WHERE telegram_id=$1", [targetId])
    ).rows[0];
    pendingOtp.set(ctx.from.id, { step: "confirm", operation: { type: "assign", targetId, role } });
    await edit(
      ctx,
      "🔎 تأیید اعطای سمت\nنام کاربری تلگرام: " +
        (target?.username ? "@" + target.username : "نام کاربری ثبت نشده") +
        "\nسمت: " +
        roleTitle(role) +
        "\nپس از تأیید، کد امنیتی برای مدیر ارشد ارسال می‌شود.",
      K([
        [{ text: "✅ تأیید و دریافت کد امنیتی", callback_data: "adminpanel:roles:confirm" }],
        [{ text: "❌ انصراف", callback_data: "adminpanel:roles:cancel" }],
      ]),
    );
  });

  bot.callbackQuery(/^adminpanel:roles:revoke:(\d+)$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    if (!(await requireChief(ctx))) return;
    const targetId = ctx.match[1];
    const role = (
      await pool.query(
        "SELECT r.role,p.username FROM game_admin_roles r LEFT JOIN game_players p ON p.telegram_id=r.telegram_id WHERE r.telegram_id=$1 AND r.active=TRUE",
        [targetId],
      )
    ).rows[0];
    if (!role) {
      await edit(ctx, "این مدیر فعال نیست.", K([backRow()]));
      return;
    }
    pendingOtp.set(ctx.from.id, {
      step: "confirm",
      operation: { type: "revoke", targetId, previousRole: role.role },
    });
    await edit(
      ctx,
      "⚠️ لغو کامل دسترسی مدیریتی\nنام کاربری تلگرام: " +
        (role.username ? "@" + role.username : "نام کاربری ثبت نشده") +
        "\nسمت فعلی: " +
        roleTitle(role.role) +
        "\nاین اقدام دسترسی را به‌طور کامل لغو می‌کند.",
      K([
        [{ text: "🔐 تأیید و دریافت کد امنیتی", callback_data: "adminpanel:roles:confirm" }],
        [{ text: "❌ انصراف", callback_data: "adminpanel:roles:cancel" }],
      ]),
    );
  });

  bot.callbackQuery(/^adminpanel:roles:confirm$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    if (!(await requireChief(ctx))) return;
    const state = pendingOtp.get(ctx.from.id);
    if (!state?.operation) {
      await edit(ctx, "عملیات معتبری برای تأیید وجود ندارد.", K([backRow()]));
      return;
    }
    await issueOtp(ctx, state.operation);
  });

  bot.callbackQuery(/^adminpanel:roles:cancel$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    pendingOtp.delete(ctx.from.id);
    await edit(ctx, "عملیات لغو شد.", K([backRow()]));
  });

  bot.callbackQuery(/^adminpanel:audit$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    if (String(ctx.from.id) !== String(ownerTelegramId)) {
      const r = await pool.query(
        "SELECT 1 FROM game_admin_roles WHERE telegram_id=$1 AND active=TRUE",
        [ctx.from.id],
      );
      if (!r.rows[0])
        return ctx.answerCallbackQuery({ text: "دسترسی مدیریتی ندارید.", show_alert: true });
    }
    const rows = (
      await pool.query(
        "SELECT a.actor_telegram_id,a.action,a.target_telegram_id,a.success,a.created_at,a.details,actor.username AS actor_username,target.username AS target_username FROM game_admin_audit a LEFT JOIN game_players actor ON actor.telegram_id=a.actor_telegram_id LEFT JOIN game_players target ON target.telegram_id=a.target_telegram_id ORDER BY a.id DESC LIMIT 15",
      )
    ).rows;
    const lines = rows.map((r) => {
      const when = new Intl.DateTimeFormat("fa-IR", {
        dateStyle: "short",
        timeStyle: "short",
        timeZone: "Asia/Tehran",
      }).format(new Date(r.created_at));
      const details = escapeHtml(JSON.stringify(r.details || {}).slice(0, 180));
      return (
        "• " +
        escapeHtml(r.action) +
        " | مدیر " +
        (r.actor_username ? "@" + r.actor_username : "نام کاربری ثبت نشده") +
        " | هدف " +
        (r.target_username ? "@" + r.target_username : "—") +
        " | " +
        (r.success ? "موفق" : "ناموفق") +
        " | " +
        when +
        "\\n  جزئیات: " +
        details
      );
    });
    await edit(
      ctx,
      "<b>♛ دفتر ثبت عملیات ♛</b>\n" + (lines.join("\n") || "هنوز سابقه‌ای ثبت نشده است."),
      K([backRow()]),
    );
  });

  bot.on("message:text", async (ctx, next) => {
    const state = pendingOtp.get(ctx.from.id);
    if (!state) return next();
    const text = String(ctx.message.text || "").trim();
    if (state.step === "manual_id") {
      if (!/^\d{5,20}$/.test(text)) {
        await ctx.reply("شناسه باید یک عدد ۵ تا ۲۰ رقمی باشد.");
        return;
      }
      const p = (
        await pool.query("SELECT telegram_id FROM game_players WHERE telegram_id=$1", [text])
      ).rows[0];
      pendingOtp.set(ctx.from.id, { step: "choose_role", targetId: text });
      await ctx.reply(
        (p ? "بازیکن ثبت‌شده" : "شناسه خارج از فهرست بازیکنان") + ". سمت را انتخاب کنید:",
        {
          reply_markup: K([
            [
              {
                text: "🛡️ مدیر اجرایی",
                callback_data: "adminpanel:roles:choose:executive:" + text,
              },
              { text: "👁️ ناظر", callback_data: "adminpanel:roles:choose:observer:" + text },
            ],
            [{ text: "❌ لغو", callback_data: "adminpanel:roles:cancel" }],
          ]),
        },
      );
      return;
    }
    if (!state.operation || (!state.hash && state.step !== "otp")) {
      await ctx.reply("برای ادامه از دکمه‌های همین منو استفاده کنید.");
      return;
    }
    if (state.step !== "otp") {
      await ctx.reply("ابتدا عملیات را از طریق دکمه تأیید کنید.");
      return;
    }
    const now = Date.now();
    if (now > state.expiresAt) {
      pendingOtp.delete(ctx.from.id);
      await ctx.reply("کد منقضی شد؛ عملیات لغو شد.");
      return;
    }
    if (
      !/^\d{6}$/.test(text) ||
      crypto.createHash("sha256").update(text).digest("hex") !== state.hash
    ) {
      const db = (
        await pool.query(
          "UPDATE game_admin_security SET failed_attempts=failed_attempts+1,locked_until=CASE WHEN failed_attempts+1>=3 THEN NOW()+INTERVAL '15 minutes' ELSE locked_until END,updated_at=NOW() WHERE telegram_id=$1 RETURNING failed_attempts,locked_until",
          [ownerTelegramId],
        )
      ).rows[0];
      await audit(ctx.from.id, "admin_otp_failed", null, false, {
        attempts: db?.failed_attempts || 1,
      });
      if ((db?.failed_attempts || 0) >= 3) {
        otpLocks.set(ctx.from.id, now + 900000);
        pendingOtp.delete(ctx.from.id);
        await ctx.reply("⛔ سه تلاش ناموفق؛ ورود کد برای ۱۵ دقیقه قفل شد.");
      } else await ctx.reply("کد نادرست است. تلاش باقی‌مانده: " + (3 - (db?.failed_attempts || 1)));
      return;
    }
    await pool.query(
      "UPDATE game_admin_security SET failed_attempts=0,locked_until=NULL,code_hash=NULL,code_expires_at=NULL,updated_at=NOW() WHERE telegram_id=$1",
      [ownerTelegramId],
    );
    await applyPendingOperation(ctx, state.operation);
  });

  return { renderHome };
}
