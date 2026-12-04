const SECTION_DEFS = {
  tasks: {
    title: "♛ وظایف مدیریتی ♛",
    rows: [
      [{ text: "🪪 درخواست‌های کشور", callback_data: "intlrequests" }],
      [{ text: "🔍 بازیکنان و کشورها", callback_data: "intlplayers" }, { text: "🚫 سلب کشور", callback_data: "intlrevoke:list" }],
      [{ text: "💳 وام‌ها", callback_data: "intlloans" }, { text: "📦 افزودن منابع", callback_data: "intlresources" }],
      [{ text: "⛔ مسدودسازی بازیکن", callback_data: "intlblock" }],
    ],
  },
  players: {
    title: "♛ بازیکنان و کشورها ♛",
    rows: [
      [{ text: "👥 فهرست بازیکنان", callback_data: "intlplayers" }],
      [{ text: "🪪 صف درخواست‌ها", callback_data: "intlrequests" }],
      [{ text: "🚫 سلب کشور", callback_data: "intlrevoke:list" }],
    ],
  },
  economy: {
    title: "♛ اقتصاد و منابع ♛",
    rows: [
      [{ text: "📦 افزودن منابع", callback_data: "intlresources" }],
      [{ text: "💳 دفتر وام‌ها", callback_data: "intlloans" }],
    ],
  },
  security: {
    title: "♛ امنیت و دسترسی ♛",
    rows: [
      [{ text: "👑 مدیریت مدیران", callback_data: "adminpanel:roles" }],
      [{ text: "📜 دفتر ثبت عملیات", callback_data: "adminpanel:audit" }],
      [{ text: "⛔ مسدودسازی بازیکنان", callback_data: "intlblock" }],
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
      [{ text: "📜 دفتر ثبت عملیات", callback_data: "adminpanel:audit" }],
      [{ text: "🏆 آمار فصل‌ها", callback_data: "season:home" }],
    ],
  },
  backup: {
    title: "♛ پشتیبان‌گیری و خروجی‌ها ♛",
    rows: [[{ text: "💾 مدیریت پشتیبان‌ها", callback_data: "backup:menu" }]],
  },
};

const safeCount = (value) => Number(value || 0).toLocaleString("en-US");

export function createAdminConsole({ bot, pool, ownerTelegramId, edit, K }) {
  const sectionHistory = new Map();

  async function renderHome(ctx, useEdit = true) {
    const [players, countries, requests, season] = await Promise.all([
      pool.query("SELECT COUNT(*)::int AS count FROM game_players WHERE approved=TRUE"),
      pool.query("SELECT COUNT(DISTINCT country_id)::int AS count FROM game_players WHERE approved=TRUE AND country_id IS NOT NULL"),
      pool.query("SELECT COUNT(*)::int AS count FROM game_country_requests WHERE status='pending'"),
      pool.query("SELECT COUNT(*)::int AS count FROM game_seasons WHERE status='active'"),
    ]);
    const roleRow = (await pool.query(
      "SELECT role FROM game_admin_roles WHERE telegram_id=$1 AND active=TRUE",
      [ctx.from.id],
    )).rows[0];
    const role = String(ctx.from.id) === String(ownerTelegramId)
      ? "مدیر ارشد"
      : roleRow?.role === "executive" ? "مدیر اجرایی" : roleRow?.role === "observer" ? "ناظر" : "بدون سمت";
    const pending = requests.rows[0].count;
    const text = [
      "<b>♛ شاه شاهان ♛</b>",
      "<b>سازمان بین‌الملل</b>",
      "دیوان عالی اداره امپراتوری‌ها",
      "━━━━━━━━━━━━━━━━━━",
      "👑 سمت: " + role,
      "🆔 شناسه تلگرام: <code>" + ctx.from.id + "</code>",
      "🟢 وضعیت دسترسی: فعال",
      "━━━━━━━━━━━━━━━━━━",
      "📊 <b>گزارش زنده دیوان</b>",
      "👥 بازیکنان: " + safeCount(players.rows[0].count) +
        "   🌍 کشورهای فعال: " + safeCount(countries.rows[0].count),
      "🪪 درخواست‌های در انتظار: " + safeCount(pending) +
        "   🏆 فصل فعال: " + safeCount(season.rows[0].count),
      "━━━━━━━━━━━━━━━━━━",
      "<b>♛ وظایف مدیریتی ♛</b>",
    ].join("\n");
    const rows = [
      [{ text: "♜ وظایف مدیریتی" + (pending ? " · " + pending : ""), callback_data: "adminpanel:section:tasks" }],
      [{ text: "♜ بازیکنان و کشورها", callback_data: "adminpanel:section:players" }],
      [{ text: "♜ اقتصاد و منابع", callback_data: "adminpanel:section:economy" }],
      [{ text: "♜ امنیت و دسترسی", callback_data: "adminpanel:section:security" }],
      [{ text: "♜ ارتباطات و اطلاع‌رسانی", callback_data: "adminpanel:section:communications" }],
      [{ text: "♜ فصل‌ها و افتخارات", callback_data: "adminpanel:section:seasons" }],
      [{ text: "♜ گزارش‌ها و تاریخچه", callback_data: "adminpanel:section:reports" }],
      [{ text: "♜ پشتیبان‌گیری و خروجی‌ها", callback_data: "adminpanel:section:backup" }],
    ];
    if (useEdit && ctx.callbackQuery) await edit(ctx, text, K(rows));
    else await ctx.reply(text, { parse_mode: "HTML", reply_markup: K(rows) });
  }

  bot.callbackQuery(/^adminpanel:home$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    if (String(ctx.from.id) !== String(ownerTelegramId)) {
      const r = await pool.query("SELECT role FROM game_admin_roles WHERE telegram_id=$1 AND active=TRUE", [ctx.from.id]);
      if (!r.rows[0]) return ctx.answerCallbackQuery({ text: "دسترسی مدیریتی ندارید.", show_alert: true });
    }
    await renderHome(ctx, true);
  });

  bot.callbackQuery(/^adminpanel:section:(tasks|players|economy|security|communications|seasons|reports|backup)$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    if (String(ctx.from.id) !== String(ownerTelegramId)) {
      const r = await pool.query("SELECT role FROM game_admin_roles WHERE telegram_id=$1 AND active=TRUE", [ctx.from.id]);
      if (!r.rows[0]) return ctx.answerCallbackQuery({ text: "دسترسی مدیریتی ندارید.", show_alert: true });
    }
    const key = ctx.match[1];
    const section = SECTION_DEFS[key];
    sectionHistory.set(ctx.from.id, key);
    const rows = section.rows.map((row) => row.map((button) => ({ ...button })));
    rows.push([{ text: "♜ بازگشت به دیوان قبل", callback_data: "adminpanel:home" }]);
    await edit(ctx, "<b>" + section.title + "</b>\n━━━━━━━━━━━━━━━━━━\nبخش موردنظر را انتخاب کنید.", K(rows));
  });

  bot.callbackQuery(/^adminpanel:roles$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    if (String(ctx.from.id) !== String(ownerTelegramId)) return ctx.answerCallbackQuery({ text: "فقط مدیر ارشد مجاز است.", show_alert: true });
    const rows = (await pool.query(
      "SELECT telegram_id,role,created_at FROM game_admin_roles WHERE active=TRUE ORDER BY created_at DESC LIMIT 50",
    )).rows;
    const text = ["<b>♛ مدیریت مدیران ♛</b>", "مدیران فعال ثبت‌شده:", ...rows.map((r) =>
      "• " + r.telegram_id + " — " + (r.role === "executive" ? "مدیر اجرایی" : "ناظر"))].join("\n");
    await edit(ctx, text, K([[{ text: "♜ بازگشت به دیوان قبل", callback_data: "adminpanel:section:security" }]]));
  });

  bot.callbackQuery(/^adminpanel:audit$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    if (String(ctx.from.id) !== String(ownerTelegramId)) {
      const r = await pool.query("SELECT role FROM game_admin_roles WHERE telegram_id=$1 AND active=TRUE", [ctx.from.id]);
      if (!r.rows[0]) return ctx.answerCallbackQuery({ text: "دسترسی مدیریتی ندارید.", show_alert: true });
    }
    const rows = (await pool.query(
      "SELECT actor_telegram_id,action,target_telegram_id,success,created_at,details FROM game_admin_audit ORDER BY id DESC LIMIT 15",
    )).rows;
    const lines = rows.map((r) => {
      const when = new Intl.DateTimeFormat("fa-IR", { dateStyle: "short", timeStyle: "short", timeZone: "Asia/Tehran" }).format(new Date(r.created_at));
      return "• " + r.action + " | مدیر " + r.actor_telegram_id + " | هدف " + (r.target_telegram_id || "—") + " | " + (r.success ? "موفق" : "ناموفق") + " | " + when;
    });
    await edit(ctx, "<b>♛ دفتر ثبت عملیات ♛</b>\n" + (lines.join("\n") || "هنوز سابقه‌ای ثبت نشده است."), K([[{ text: "♜ بازگشت به دیوان قبل", callback_data: "adminpanel:section:security" }]]));
  });

  return { renderHome };
}
