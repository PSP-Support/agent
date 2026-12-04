const escapeAdminHtml = (value) =>
  String(value ?? "—").replace(
    /[&<>"]/g,
    (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[ch],
  );

export const pendingLoanInputs = new Map();
export const pendingChannelActions = new Map();

export async function handleChannelAdminText(ctx, { ownerTelegramId, pool, bot }) {
  if (String(ctx.from?.id) !== String(ownerTelegramId)) return false;
  const state = pendingChannelActions.get(ctx.from.id);
  if (!state || !["add_chat", "news"].includes(state.step)) return false;
  const value = String(ctx.message?.text || "").trim();
  if (!value) {
    await ctx.reply("متن خالی است؛ دوباره ارسال کنید.");
    return true;
  }
  if (state.step === "add_chat") {
    if (!/^(?:@[A-Za-z0-9_]{5,}|-?\d{5,20})$/.test(value)) {
      await ctx.reply("شناسه معتبر بفرستید؛ مانند @MyGameChannel یا -1001234567890.");
      return true;
    }
    try {
      const chat = await bot.api.getChat(value);
      if (!["channel", "group", "supergroup"].includes(chat.type)) {
        await ctx.reply("فقط کانال یا گروه تلگرام قابل ثبت است.");
        return true;
      }
      const me = await bot.api.getMe();
      const botMember = await bot.api.getChatMember(chat.id, me.id);
      if (!["administrator", "creator"].includes(botMember.status)) {
        await ctx.reply("ابتدا ربات را در آن کانال/گروه ادمین کنید و دوباره شناسه را بفرستید.");
        return true;
      }
      let inviteLink = chat.username ? "https://t.me/" + chat.username : chat.invite_link || null;
      if (!inviteLink) {
        try {
          const invite = await bot.api.createChatInviteLink(chat.id, {
            name: "شاه شاهان - عضویت اجباری",
          });
          inviteLink = invite.invite_link;
        } catch {}
      }
      await pool.query(
        "INSERT INTO game_managed_chats(chat_id,title,username,chat_type,invite_link,added_by) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(chat_id) DO UPDATE SET title=EXCLUDED.title,username=EXCLUDED.username,chat_type=EXCLUDED.chat_type,invite_link=COALESCE(EXCLUDED.invite_link,game_managed_chats.invite_link),enabled=TRUE,updated_at=NOW()",
        [
          chat.id,
          chat.title || chat.username || String(chat.id),
          chat.username || null,
          chat.type,
          inviteLink,
          ctx.from.id,
        ],
      );
      pendingChannelActions.delete(ctx.from.id);
      await ctx.reply("✅ " + (chat.title || "کانال/گروه") + " به فهرست مدیریت اضافه شد.");
    } catch (error) {
      await ctx.reply(
        "❌ دریافت اطلاعات یا ثبت کانال/گروه ناموفق بود. مطمئن شوید ربات عضو آن است و شناسه درست است.\n" +
          String(error.message || "").slice(0, 250),
      );
    }
    return true;
  }
  if (state.step === "news") {
    if (value.length > 4000) {
      await ctx.reply("متن خبر بیش از حد طولانی است؛ حداکثر ۴۰۰۰ نویسه ارسال کنید.");
      return true;
    }
    state.text = value;
    state.step = "confirm_news";
    pendingChannelActions.set(ctx.from.id, state);
    await ctx.reply(
      "📰 پیش‌نمایش خبر\n\n" + value + "\n\nارسال به تمام کانال‌ها و گروه‌های فعال؟",
      {
        reply_markup: {
          inline_keyboard: [
            [{ text: "📣 انتشار خبر", callback_data: "intlnews:publish" }],
            [{ text: "❌ لغو", callback_data: "intlnews:cancel" }],
          ],
        },
      },
    );
    return true;
  }
  return false;
}

export async function handleLoanAdminText(
  ctx,
  { ownerTelegramId, money, getEconomyScale = () => 1 },
) {
  if (String(ctx.from?.id) !== String(ownerTelegramId)) return false;
  const d = pendingLoanInputs.get(ctx.from.id);
  if (!d) return false;
  const raw = String(ctx.message?.text || "")
    .trim()
    .replace(/[٬,\s]/g, "");
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0) {
    await ctx.reply("عدد معتبر و غیرمنفی وارد کنید.");
    return true;
  }
  if (d.step === "amount") {
    if (n <= 0 || n > 1e9) {
      await ctx.reply("مبلغ باید بیشتر از صفر باشد.");
      return true;
    }
    d.amount = Math.round(n * 1e6 * getEconomyScale());
    d.step = "interest";
    await ctx.reply("درصد سود را وارد کنید (۰ تا ۱۰۰۰).");
    return true;
  }
  if (d.step === "interest") {
    if (n > 1000) {
      await ctx.reply("حداکثر سود ۱۰۰۰ درصد است.");
      return true;
    }
    d.interestPct = n;
    d.step = "days";
    await ctx.reply("مهلت بازپرداخت را به روز وارد کنید (۱ تا ۳۶۵۰).");
    return true;
  }
  if (d.step === "days") {
    if (!Number.isInteger(n) || n < 1 || n > 3650) {
      await ctx.reply("مهلت باید بین ۱ تا ۳۶۵۰ روز باشد.");
      return true;
    }
    d.days = n;
    d.step = "confirm";
    await ctx.reply(
      "🔎 تأیید وام\n👤 " +
        d.playerName +
        " · " +
        d.playerId +
        "\n💵 اصل: " +
        money(d.amount) +
        "\n📈 سود: " +
        d.interestPct +
        "٪\n💰 بازپرداخت: " +
        money(Math.round(d.amount * (1 + d.interestPct / 100))) +
        "\n📅 مهلت: " +
        d.days +
        " روز",
      {
        reply_markup: {
          inline_keyboard: [
            [{ text: "✅ ثبت وام", callback_data: "loan:admin:confirm" }],
            [{ text: "❌ لغو", callback_data: "loan:admin:cancel" }],
          ],
        },
      },
    );
    return true;
  }
  await ctx.reply("از دکمه‌های پیام تأیید استفاده کنید.");
  return true;
}

export function registerAdminHandlers({
  bot,
  pool,
  ownerTelegramId,
  internationalAllowed,
  showAdminPanel,
  country,
  gameChannelId = null,
  edit,
  K,
  say,
  get,
  money,
  fmt,
  getEconomyScale = () => 1,
}) {
  bot.command("admin", async (ctx) => showAdminPanel(ctx));
  bot.callbackQuery(/^intlrequests$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    if (!(await internationalAllowed(ctx))) return;
    const r = await pool.query(
      "SELECT r.id,r.telegram_id,r.country_id,COALESCE(p.display_name,CASE WHEN p.username IS NOT NULL THEN '@'||p.username END,'بازیکن') AS player_name,CASE WHEN p.username IS NOT NULL THEN '@'||p.username ELSE 'نام کاربری ثبت نشده' END AS player_handle FROM game_country_requests r LEFT JOIN game_players p ON p.telegram_id=r.telegram_id WHERE r.status='pending' ORDER BY r.created_at DESC NULLS LAST,r.id DESC LIMIT 50",
    );
    const rows = r.rows.map((x) => [
      {
        text: "👤 " + x.player_name + " · " + x.player_handle,
        callback_data: "intlrequest:" + x.id,
      },
    ]);
    if (!rows.length) rows.push([{ text: "درخواست معوقی نیست", callback_data: "noop" }]);
    rows.push([{ text: "↩️ سازمان بین‌الملل", callback_data: "intlhome" }]);
    await edit(
      ctx,
      "<b>🪪 درخواست‌های در انتظار</b>\nدرخواست را باز کنید تا تأیید یا رد شود.",
      K(rows),
    );
  });
  bot.callbackQuery(/^intlrequest:(\d+)$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    if (!(await internationalAllowed(ctx))) return;
    const id = Number(ctx.match[1]);
    const req = (
      await pool.query(
        "SELECT r.*,p.display_name,p.username,p.approved,p.bot_blocked FROM game_country_requests r LEFT JOIN game_players p ON p.telegram_id=r.telegram_id WHERE r.id=$1 AND r.status='pending'",
        [id],
      )
    ).rows[0];
    if (!req) {
      await edit(
        ctx,
        "این درخواست دیگر در صف بررسی نیست.",
        K([[{ text: "↩️ بازگشت به فهرست درخواست‌ها", callback_data: "intlrequests" }]]),
      );
      return;
    }
    const c = country(req.country_id);
    const playerName = req.display_name || (req.username ? "@" + req.username : "بازیکن");
    const safe = (value) =>
      String(value ?? "—").replace(
        /[&<>"]/g,
        (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[ch],
      );
    const submittedAt = req.created_at
      ? new Intl.DateTimeFormat("fa-IR", {
          dateStyle: "full",
          timeStyle: "short",
          timeZone: "Asia/Tehran",
        }).format(new Date(req.created_at))
      : "ثبت نشده";
    let membership = "نامشخص";
    if (gameChannelId) {
      try {
        const member = await bot.api.getChatMember(gameChannelId, req.telegram_id);
        membership =
          ["creator", "administrator", "member"].includes(member.status) ||
          (member.status === "restricted" && member.is_member)
            ? "✅ عضو کانال است"
            : "❌ عضو کانال نیست";
      } catch (error) {
        membership = "⚠️ قابل بررسی نیست (دسترسی ربات یا شناسه کانال را بررسی کنید)";
        console.warn("Country request channel membership check failed:", error.message);
      }
    } else {
      membership = "⚠️ شناسه کانال بازی تنظیم نشده است";
    }
    await edit(
      ctx,
      "<b>🪪 مشخصات درخواست کشور</b>\n━━━━━━━━━━━━━━━━━━" +
        "\n👤 نام بازیکن: " +
        safe(playerName) +
        "\n🔗 نام کاربری تلگرام: " +
        (req.username ? "@" + safe(req.username) : "نام کاربری ثبت نشده") +
        "\n🌍 کشور درخواستی: " +
        safe(c?.[1] || req.country_id) +
        "\n👑 فرمانروا: " +
        safe(c?.[2] || "—") +
        "\n🏙 پایتخت: " +
        safe(c?.[3] || "—") +
        "\n👥 جمعیت آغازین: " +
        (c ? fmt(c[4]) : "—") +
        "\n💰 خزانه آغازین: " +
        (c ? money(c[5]) : "—") +
        "\n🕒 زمان ثبت درخواست: " +
        safe(submittedAt) +
        "\n📢 عضویت در کانال بازی: " +
        safe(membership) +
        "\n🤖 وضعیت حساب در بازی: " +
        (req.approved ? "دارای کشور تأییدشده" : "هنوز تأیید نشده") +
        "\n⛔ مسدودیت ربات: " +
        (req.bot_blocked ? "بله" : "خیر") +
        "\n━━━━━━━━━━━━━━━━━━",
      K([
        [{ text: "✅ تأیید و واگذاری کشور", callback_data: "approve_country:" + id }],
        [{ text: "❌ رد درخواست", callback_data: "reject_country:" + id }],
        [{ text: "↩️ بازگشت به فهرست درخواست‌ها", callback_data: "intlrequests" }],
      ]),
    );
  });
  bot.callbackQuery(/^intlhome$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    if (!(await internationalAllowed(ctx))) return;
    await showAdminPanel(ctx);
  });
  bot.callbackQuery(/^intlchats$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    if (!(await internationalAllowed(ctx))) return;
    const r = await pool.query(
      "SELECT * FROM game_managed_chats ORDER BY enabled DESC,chat_type,title",
    );
    const rows = r.rows.map((x) => [
      {
        text:
          (x.enabled ? "🟢 " : "⚪ ") +
          (x.chat_type === "channel" ? "📢 " : "👥 ") +
          x.title +
          (x.mandatory ? " · ⭐ اجباری" : "") +
          (x.is_news_channel ? " · 📰 کانال خبری" : ""),
        callback_data: "intlchat:open:" + x.chat_id,
      },
    ]);
    if (!rows.length) rows.push([{ text: "هنوز کانال یا گروهی ثبت نشده", callback_data: "noop" }]);
    rows.push([{ text: "➕ افزودن کانال یا گروه", callback_data: "intlchat:add" }]);
    rows.push([{ text: "📰 ایجاد و ارسال خبر", callback_data: "intlnews:new" }]);
    rows.push([{ text: "↩️ سازمان بین‌الملل", callback_data: "intlhome" }]);
    await edit(
      ctx,
      "<b>📢 مدیریت کانال‌ها و گروه‌ها</b>\nربات باید در مقصد ادمین باشد. کانال/گروه اجباری برای ورود بازیکنان بررسی می‌شود.",
      K(rows),
    );
  });
  bot.callbackQuery(/^intlchat:add$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    if (!(await internationalAllowed(ctx))) return;
    pendingChannelActions.set(ctx.from.id, { step: "add_chat" });
    await say(
      ctx,
      "➕ شناسه کانال یا گروه را بفرستید؛ مثلاً @MyGameChannel یا -1001234567890. ربات باید در آن ادمین باشد.",
    );
  });
  bot.callbackQuery(/^intlchat:open:(-?\d+)$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    if (!(await internationalAllowed(ctx))) return;
    const chatId = ctx.match[1];
    const x = (await pool.query("SELECT * FROM game_managed_chats WHERE chat_id=$1", [chatId]))
      .rows[0];
    if (!x) return say(ctx, "این مقصد در فهرست وجود ندارد.");
    await edit(
      ctx,
      "<b>⚙️ تنظیمات مقصد</b>\n" +
        x.title +
        "\nآیدی تلگرام: <code>" +
        x.chat_id +
        "</code>\nنوع: " +
        x.chat_type +
        "\nکانال خبری: " +
        (x.is_news_channel ? "✅ انتخاب شده" : "خیر") +
        "\nعضویت اجباری: " +
        (x.mandatory ? "فعال" : "غیرفعال") +
        "\nوضعیت: " +
        (x.enabled ? "فعال" : "غیرفعال"),
      K([
        ...(x.chat_type === "channel" && x.enabled
          ? [
              [
                {
                  text: x.is_news_channel ? "📰 کانال خبری فعلی" : "📰 انتخاب به‌عنوان کانال خبری",
                  callback_data: "intlchat:news:" + x.chat_id,
                },
              ],
            ]
          : []),
        [
          {
            text: x.mandatory ? "🔕 غیرفعال‌کردن عضویت اجباری" : "⭐ اجباری‌کردن عضویت",
            callback_data: "intlchat:mandatory:" + x.chat_id,
          },
        ],
        [
          {
            text: x.enabled ? "⏸ غیرفعال‌کردن مقصد" : "▶️ فعال‌کردن مقصد",
            callback_data: "intlchat:enable:" + x.chat_id,
          },
        ],
        [{ text: "🗑 حذف از فهرست", callback_data: "intlchat:delete:" + x.chat_id }],
        [{ text: "↩️ بازگشت به فهرست", callback_data: "intlchats" }],
      ]),
    );
  });
  bot.callbackQuery(/^intlchat:news:(-?\d+)$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    if (!(await internationalAllowed(ctx))) return;
    const chatId = ctx.match[1];
    const target = (
      await pool.query(
        "SELECT chat_id,title,chat_type,enabled FROM game_managed_chats WHERE chat_id=$1",
        [chatId],
      )
    ).rows[0];
    if (!target || target.chat_type !== "channel" || !target.enabled)
      return say(ctx, "فقط یک کانال فعال می‌تواند کانال خبری باشد.");
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(
        "UPDATE game_managed_chats SET is_news_channel=FALSE WHERE is_news_channel=TRUE",
      );
      await client.query(
        "UPDATE game_managed_chats SET is_news_channel=TRUE,updated_at=NOW() WHERE chat_id=$1",
        [chatId],
      );
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
    await edit(
      ctx,
      "✅ کانال خبری شاه شاهان تعیین شد.\n\n📢 " +
        escapeAdminHtml(target.title) +
        "\n🆔 <code>" +
        escapeAdminHtml(chatId) +
        "</code>\n\nنامه‌های سرگشاده و اطلاعیه‌های خودکار رویدادهای بازی به این کانال ارسال خواهند شد.",
      K([
        [{ text: "⚙️ تنظیمات کانال", callback_data: "intlchat:open:" + chatId }],
        [{ text: "↩️ فهرست کانال‌ها", callback_data: "intlchats" }],
      ]),
    );
  });
  bot.callbackQuery(/^intlchat:mandatory:(-?\d+)$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    if (!(await internationalAllowed(ctx))) return;
    const q = (
      await pool.query("SELECT * FROM game_managed_chats WHERE chat_id=$1", [ctx.match[1]])
    ).rows[0];
    if (!q) return say(ctx, "مقصد یافت نشد.");
    if (!q.mandatory && !q.username && !q.invite_link)
      return say(
        ctx,
        "برای اجباری‌کردن این مقصد، ابتدا لینک دعوت بسازید یا یک کانال/گروه عمومی ثبت کنید.",
      );
    await pool.query(
      "UPDATE game_managed_chats SET mandatory=NOT mandatory,updated_at=NOW() WHERE chat_id=$1",
      [ctx.match[1]],
    );
    const updated = (
      await pool.query("SELECT * FROM game_managed_chats WHERE chat_id=$1", [ctx.match[1]])
    ).rows[0];
    await edit(
      ctx,
      "<b>⚙️ تنظیمات مقصد</b>\n" +
        updated.title +
        "\nعضویت اجباری: " +
        (updated.mandatory ? "فعال" : "غیرفعال"),
      K([
        [
          {
            text: updated.mandatory ? "🔕 غیرفعال‌کردن عضویت اجباری" : "⭐ اجباری‌کردن عضویت",
            callback_data: "intlchat:mandatory:" + updated.chat_id,
          },
        ],
        [
          {
            text: updated.enabled ? "⏸ غیرفعال‌کردن مقصد" : "▶️ فعال‌کردن مقصد",
            callback_data: "intlchat:enable:" + updated.chat_id,
          },
        ],
        [{ text: "🗑 حذف از فهرست", callback_data: "intlchat:delete:" + updated.chat_id }],
        [{ text: "↩️ بازگشت به فهرست", callback_data: "intlchats" }],
      ]),
    );
  });
  bot.callbackQuery(/^channel:check$/, async (ctx) => {
    await ctx.answerCallbackQuery({ text: "✅ عضویت شما تأیید شد." });
    await ctx.reply(
      "اکنون می‌توانید از منوی شاه شاهان استفاده کنید. اگر منو نمایش داده نشد، /start را بفرستید.",
    );
  });
  bot.callbackQuery(/^intlchat:enable:(-?\d+)$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    if (!(await internationalAllowed(ctx))) return;
    await pool.query(
      "UPDATE game_managed_chats SET enabled=NOT enabled,is_news_channel=CASE WHEN enabled=TRUE THEN FALSE ELSE is_news_channel END,updated_at=NOW() WHERE chat_id=$1",
      [ctx.match[1]],
    );
    await edit(
      ctx,
      "✅ وضعیت مقصد تغییر کرد.",
      K([[{ text: "↩️ بازگشت به فهرست", callback_data: "intlchats" }]]),
    );
  });
  bot.callbackQuery(/^intlchat:delete:(-?\d+)$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    if (!(await internationalAllowed(ctx))) return;
    await pool.query("DELETE FROM game_managed_chats WHERE chat_id=$1", [ctx.match[1]]);
    await edit(
      ctx,
      "🗑 مقصد از فهرست مدیریت حذف شد.",
      K([[{ text: "↩️ بازگشت به فهرست", callback_data: "intlchats" }]]),
    );
  });
  bot.callbackQuery(/^intlnews:new$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    if (!(await internationalAllowed(ctx))) return;
    const count = (
      await pool.query(
        "SELECT COUNT(*)::int AS n FROM game_managed_chats WHERE enabled=TRUE AND is_news_channel=TRUE AND chat_type='channel'",
      )
    ).rows[0].n;
    if (!count)
      return say(
        ctx,
        "ابتدا از بخش مدیریت کانال‌ها، یک کانال فعال را به‌عنوان کانال خبری شاه شاهان انتخاب کنید.",
      );
    pendingChannelActions.set(ctx.from.id, { step: "news" });
    await say(
      ctx,
      "📰 متن خبر را ارسال کنید. این خبر پس از تأیید شما فقط در کانال خبری تعیین‌شده منتشر می‌شود.",
    );
  });
  bot.callbackQuery(/^intlnews:publish$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    if (!(await internationalAllowed(ctx))) return;
    const state = pendingChannelActions.get(ctx.from.id);
    if (!state || state.step !== "confirm_news" || !state.text)
      return say(ctx, "پیش‌نویس خبر پیدا نشد؛ دوباره خبر را ایجاد کنید.");
    const targets = (
      await pool.query(
        "SELECT chat_id,title FROM game_managed_chats WHERE enabled=TRUE AND is_news_channel=TRUE AND chat_type='channel' ORDER BY title",
      )
    ).rows;
    let sent = 0,
      failed = 0;
    for (const target of targets) {
      try {
        await bot.api.sendMessage(target.chat_id, state.text, {
          link_preview_options: { is_disabled: false },
        });
        sent++;
      } catch (error) {
        failed++;
        console.warn("News publish failed:", target.chat_id, error.message);
      }
    }
    pendingChannelActions.delete(ctx.from.id);
    await edit(
      ctx,
      "📣 نتیجه انتشار خبر\n✅ موفق: " + sent + "\n❌ ناموفق: " + failed,
      K([
        [{ text: "📢 مدیریت کانال‌ها و گروه‌ها", callback_data: "intlchats" }],
        [{ text: "↩️ سازمان بین‌الملل", callback_data: "intlhome" }],
      ]),
    );
  });
  bot.callbackQuery(/^intlnews:cancel$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    if (!(await internationalAllowed(ctx))) return;
    pendingChannelActions.delete(ctx.from.id);
    await say(ctx, "❌ انتشار خبر لغو شد.");
  });

  const playerSearchState = new Map();
  async function showAdminPlayers(ctx, filter = "all", offset = 0, search = "") {
    const values = [];
    const where = ["approved=TRUE", "country_id IS NOT NULL"];
    if (filter === "blocked") where.push("COALESCE(bot_blocked,FALSE)=TRUE");
    if (filter === "unblocked") where.push("COALESCE(bot_blocked,FALSE)=FALSE");
    if (search) {
      values.push("%" + search + "%");
      const n = values.length;
      where.push(
        "(display_name ILIKE $" +
          n +
          " OR COALESCE(username,'') ILIKE $" +
          n +
          " OR telegram_id::text LIKE $" +
          n +
          " OR country_id ILIKE $" +
          n +
          ")",
      );
    }
    const total = Number(
      (
        await pool.query(
          "SELECT COUNT(*)::int AS n FROM game_players WHERE " + where.join(" AND "),
          values,
        )
      ).rows[0].n,
    );
    const pageSize = 20;
    const rowsData = (
      await pool.query(
        "SELECT telegram_id,display_name,country_id,bot_blocked FROM game_players WHERE " +
          where.join(" AND ") +
          " ORDER BY display_name LIMIT " +
          pageSize +
          " OFFSET " +
          Math.max(0, offset),
        values,
      )
    ).rows;
    const rows = [
      [
        { text: filter === "all" ? "🔘 همه" : "همه", callback_data: "intlplayers:filter:all:0" },
        {
          text: filter === "blocked" ? "🔘 مسدود" : "مسدود",
          callback_data: "intlplayers:filter:blocked:0",
        },
      ],
      [
        {
          text: filter === "unblocked" ? "🔘 آزاد" : "آزاد",
          callback_data: "intlplayers:filter:unblocked:0",
        },
      ],
      [
        {
          text: search
            ? "🔎 جست‌وجو: " + escapeAdminHtml(search.slice(0, 24))
            : "🔎 جست‌وجوی نام، شناسه یا کشور",
          callback_data: "intlplayers:search",
        },
      ],
    ];
    for (const player of rowsData) {
      rows.push([
        {
          text:
            (player.bot_blocked ? "⛔ " : "👤 ") +
            (country(player.country_id)?.[1] || player.country_id) +
            " · " +
            (player.display_name || "بازیکن") +
            " · " +
            player.telegram_id,
          callback_data: "intlplayer:" + player.telegram_id,
        },
      ]);
    }
    if (!rowsData.length) rows.push([{ text: "موردی پیدا نشد", callback_data: "noop" }]);
    const pages = Math.max(1, Math.ceil(total / pageSize));
    const current = Math.floor(offset / pageSize) + 1;
    const nav = [];
    if (offset > 0)
      nav.push({
        text: "⬅️ قبلی",
        callback_data: "intlplayers:filter:" + filter + ":" + Math.max(0, offset - pageSize),
      });
    nav.push({ text: current + " / " + pages, callback_data: "noop" });
    if (offset + pageSize < total)
      nav.push({
        text: "بعدی ➡️",
        callback_data: "intlplayers:filter:" + filter + ":" + (offset + pageSize),
      });
    if (nav.length) rows.push(nav);
    rows.push([{ text: "↩️ بازگشت به دیوان قبل", callback_data: "intlhome" }]);
    await edit(
      ctx,
      "<b>🔍 فهرست بازیکنان و کشورها</b>\nتعداد: " +
        total +
        (search ? "\nعبارت جست‌وجو: " + escapeAdminHtml(search) : "") +
        "\nفیلتر: " +
        (filter === "blocked" ? "مسدود" : filter === "unblocked" ? "آزاد" : "همه"),
      K(rows),
    );
  }
  bot.callbackQuery(/^intlplayers$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    if (!(await internationalAllowed(ctx))) return;
    await showAdminPlayers(ctx);
  });
  bot.callbackQuery(/^intlplayers:filter:(all|blocked|unblocked):(\d+)$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    if (!(await internationalAllowed(ctx))) return;
    await showAdminPlayers(ctx, ctx.match[1], Number(ctx.match[2]));
  });
  bot.callbackQuery(/^intlplayers:search$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    if (!(await internationalAllowed(ctx))) return;
    playerSearchState.set(ctx.from.id, { filter: "all" });
    await edit(
      ctx,
      "عبارت جست‌وجو را ارسال کنید؛ می‌توانید نام، شناسه تلگرام یا شناسه کشور را بنویسید.",
      K([[{ text: "❌ لغو جست‌وجو", callback_data: "intlplayers" }]]),
    );
  });
  bot.on("message:text", async (ctx, next) => {
    const search = playerSearchState.get(ctx.from.id);
    if (!search) return next();
    const term = String(ctx.message.text || "").trim();
    playerSearchState.delete(ctx.from.id);
    if (!term) {
      await ctx.reply("عبارت جست‌وجو خالی است؛ دوباره از فهرست اقدام کنید.");
      return;
    }
    await showAdminPlayers(ctx, search.filter, 0, term.slice(0, 80));
  });
  bot.callbackQuery(/^intlplayer:(\d+)$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    if (!(await internationalAllowed(ctx))) return;
    const id = ctx.match[1],
      p = await get(id);
    if (!p)
      return edit(
        ctx,
        "بازیکن یافت نشد.",
        K([[{ text: "↩️ فهرست بازیکنان", callback_data: "intlplayers" }]]),
      );
    const c = country(p.country_id);
    const joined = (
      await pool.query(
        "SELECT MIN(created_at) AS joined_at FROM game_country_requests WHERE telegram_id=$1",
        [id],
      )
    ).rows[0]?.joined_at;
    const activity = (
      await pool.query(
        "SELECT MAX(activity_at) AS last_activity FROM (" +
          "SELECT created_at AS activity_at FROM game_ledger WHERE telegram_id=$1 " +
          "UNION ALL SELECT created_at FROM game_diplomacy_log WHERE player_id=$1 " +
          "UNION ALL SELECT created_at FROM game_trade WHERE seller_id=$1 OR buyer_id=$1 " +
          "UNION ALL SELECT created_at FROM game_trade_contracts WHERE proposer_id=$1 OR recipient_id=$1 " +
          "UNION ALL SELECT created_at FROM game_battles WHERE attacker_id=$1 OR defender_id=$1" +
          ") events",
        [id],
      )
    ).rows[0]?.last_activity;
    let membership = "قابل بررسی نیست";
    if (gameChannelId) {
      try {
        const member = await bot.api.getChatMember(gameChannelId, Number(id));
        membership =
          ["creator", "administrator", "member"].includes(member.status) ||
          (member.status === "restricted" && member.is_member)
            ? "عضو کانال"
            : "عضو نیست";
      } catch {
        membership = "بررسی ناموفق؛ دسترسی ربات/کانال را بررسی کنید";
      }
    } else membership = "شناسه کانال تنظیم نشده";
    const date = (value) =>
      value
        ? new Intl.DateTimeFormat("fa-IR", {
            dateStyle: "medium",
            timeStyle: "short",
            timeZone: "Asia/Tehran",
          }).format(new Date(value))
        : "ثبت نشده";
    await edit(
      ctx,
      "<b>🔍 پرونده کامل بازیکن</b>\n━━━━━━━━━━━━━━━━━━" +
        "\n👤 نام: " +
        (p.display_name || "—") +
        "\n🔗 نام کاربری تلگرام: " +
        (p.username ? "@" + p.username : "نام کاربری ثبت نشده") +
        "\n🌍 کشور: " +
        (c?.[1] || "بدون کشور") +
        "\n👑 فرمانروا: " +
        (p.ruler || "—") +
        "\n🏛 حکومت: " +
        (p.government || "—") +
        "\n📅 تاریخ ورود: " +
        date(joined) +
        "\n🕒 آخرین فعالیت ثبت‌شده: " +
        date(activity) +
        "\n📢 عضویت کانال رسمی: " +
        membership +
        "\n💰 خزانه: " +
        money(p.treasury) +
        "\n👥 جمعیت: " +
        fmt(p.population) +
        "\n📊 ثبات: " +
        fmt(p.stability) +
        "٪ · مشروعیت: " +
        fmt(p.legitimacy) +
        "٪" +
        "\n📦 منابع: غله " +
        fmt(p.grain) +
        " · زغال " +
        fmt(p.coal) +
        " · آهن " +
        fmt(p.iron) +
        " · پارچه " +
        fmt(p.cloth) +
        " · نفت " +
        fmt(p.oil_stock) +
        "\n⛔ مسدودیت ربات: " +
        (p.bot_blocked ? "فعال" : "غیرفعال") +
        "\n━━━━━━━━━━━━━━━━━━\nعملیات مدیریتی:",
      K([
        [
          { text: "📦 افزودن پول و منابع", callback_data: "intlgrantpick:" + id },
          { text: "🚫 سلب کشور", callback_data: "intlremove:" + id },
        ],
        [
          {
            text: p.bot_blocked ? "🔓 رفع مسدودی" : "⛔ مسدودسازی",
            callback_data: "intlblock:" + id,
          },
          { text: "📈 گزارش فعالیت", callback_data: "intlactivity:" + id },
        ],
        [{ text: "💳 مدیریت وام‌ها", callback_data: "loan:manage:" + id }],
        [{ text: "↩️ بازگشت به فهرست", callback_data: "intlplayers" }],
      ]),
    );
  });
  bot.callbackQuery(/^intlactivity:(\d+)$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    if (!(await internationalAllowed(ctx))) return;
    const id = ctx.match[1];
    const [ledger, diplomacy, trades, battles] = await Promise.all([
      pool.query(
        "SELECT COUNT(*)::int AS n,MAX(created_at) AS last_at FROM game_ledger WHERE telegram_id=$1",
        [id],
      ),
      pool.query("SELECT COUNT(*)::int AS n FROM game_diplomacy_log WHERE player_id=$1", [id]),
      pool.query("SELECT COUNT(*)::int AS n FROM game_trade WHERE seller_id=$1 OR buyer_id=$1", [
        id,
      ]),
      pool.query(
        "SELECT COUNT(*)::int AS n FROM game_battles WHERE attacker_id=$1 OR defender_id=$1",
        [id],
      ),
    ]);
    const date = ledger.rows[0]?.last_at
      ? new Intl.DateTimeFormat("fa-IR", {
          dateStyle: "full",
          timeStyle: "short",
          timeZone: "Asia/Tehran",
        }).format(new Date(ledger.rows[0].last_at))
      : "ثبت نشده";
    await edit(
      ctx,
      "<b>📈 گزارش فعالیت بازیکن</b>\n🆔 <code>" +
        id +
        "</code>" +
        "\n📒 رویدادهای دفتر مالی: " +
        ledger.rows[0].n +
        "\n🤝 رویدادهای دیپلماسی: " +
        diplomacy.rows[0].n +
        "\n📦 معاملات: " +
        trades.rows[0].n +
        "\n⚔️ نبردها: " +
        battles.rows[0].n +
        "\n🕒 آخرین رویداد مالی: " +
        date,
      K([[{ text: "↩️ بازگشت به پرونده بازیکن", callback_data: "intlplayer:" + id }]]),
    );
  });
  bot.callbackQuery(/^intlloans$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    if (!(await internationalAllowed(ctx))) return;
    const r = await pool.query(
      "SELECT p.telegram_id,p.display_name,COALESCE(SUM(CASE WHEN l.status='active' AND l.forgiven_at IS NULL THEN GREATEST(0,l.amount+ROUND(l.amount*l.interest_pct/100)::BIGINT-l.paid_amount) ELSE 0 END),0) outstanding FROM game_players p LEFT JOIN game_international_loans l ON l.player_id=p.telegram_id WHERE p.approved=TRUE AND p.country_id IS NOT NULL GROUP BY p.telegram_id,p.display_name ORDER BY p.display_name LIMIT 30",
    );
    const rows = r.rows.map((x) => [
      {
        text: x.display_name + " · مانده " + money(x.outstanding),
        callback_data: "intlplayer:" + x.telegram_id,
      },
    ]);
    if (!rows.length) rows.push([{ text: "بازیکنی ثبت نشده", callback_data: "noop" }]);
    rows.push([{ text: "↩️ سازمان بین‌الملل", callback_data: "intlhome" }]);
    await edit(ctx, "<b>💳 دفتر وام‌ها</b>\nبازیکن را انتخاب کنید:", K(rows));
  });
  bot.callbackQuery(/^loan:manage:(\d+)$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    if (!(await internationalAllowed(ctx))) return;
    const id = ctx.match[1],
      r = await pool.query(
        "SELECT id,amount,interest_pct,paid_amount,due_at,exempt_until,status FROM game_international_loans WHERE player_id=$1 ORDER BY created_at DESC LIMIT 20",
        [id],
      );
    if (!r.rows.length) return say(ctx, "برای این بازیکن وامی ثبت نشده است.");
    const rows = [];
    for (const l of r.rows) {
      const total = Math.round(Number(l.amount) * (1 + Number(l.interest_pct) / 100)),
        remaining = Math.max(0, total - Number(l.paid_amount));
      rows.push([
        {
          text: "وام #" + l.id + " · " + money(remaining) + " · " + l.status,
          callback_data: "noop",
        },
      ]);
      if (l.status === "active") {
        rows.push([
          { text: "⏳ معافیت ۷ روز", callback_data: "loan:exempt:" + l.id + ":7" },
          { text: "⏳ ۳۰ روز", callback_data: "loan:exempt:" + l.id + ":30" },
          { text: "⏳ ۹۰ روز", callback_data: "loan:exempt:" + l.id + ":90" },
        ]);
        rows.push([{ text: "♾️ معافیت کلی / بخشودگی", callback_data: "loan:forgive:" + l.id }]);
      }
    }
    rows.push([{ text: "↩️ بازگشت به بازیکن", callback_data: "intlplayer:" + id }]);
    await edit(
      ctx,
      "<b>🧾 مدیریت وام‌ها</b>\nبرای هر وام می‌توانید مهلت موقت بدهید یا کل بدهی را ببخشید.",
      K(rows),
    );
  });
  bot.callbackQuery(/^loan:admin:new:(\d+)$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    if (!(await internationalAllowed(ctx))) return;
    const id = ctx.match[1],
      p = await get(id);
    if (!p) return say(ctx, "بازیکن یافت نشد.");
    pendingLoanInputs.set(ctx.from.id, {
      step: "amount",
      playerId: id,
      playerName: p.display_name,
    });
    await say(ctx, "💳 مبلغ وام را به میلیون دلار وارد کنید؛ مثلاً ۷۵ یعنی ۷۵ میلیون دلار.");
  });
  bot.callbackQuery(/^loan:admin:confirm$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    if (!(await internationalAllowed(ctx))) return;
    const d = pendingLoanInputs.get(ctx.from.id);
    if (!d || d.step !== "confirm") return say(ctx, "پیش‌نویس وام منقضی شده است.");
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const p = (
        await client.query("SELECT treasury FROM game_players WHERE telegram_id=$1 FOR UPDATE", [
          d.playerId,
        ])
      ).rows[0];
      if (!p) throw new Error("بازیکن یافت نشد");
      const due = new Date(Date.now() + d.days * 86400000),
        balance = Number(p.treasury) + d.amount;
      const loan = (
        await client.query(
          "INSERT INTO game_international_loans(player_id,admin_id,amount,reason,interest_pct,due_at,status) VALUES($1,$2,$3,'وام سازمان بین‌الملل',$4,$5,'active') RETURNING id",
          [d.playerId, ctx.from.id, d.amount, d.interestPct, due],
        )
      ).rows[0];
      await client.query("UPDATE game_players SET treasury=$2 WHERE telegram_id=$1", [
        d.playerId,
        balance,
      ]);
      await client.query(
        "INSERT INTO game_international_audit(admin_id,target_id,action,details) VALUES($1,$2,'loan',$3)",
        [
          ctx.from.id,
          d.playerId,
          JSON.stringify({
            loanId: loan.id,
            amount: d.amount,
            interestPct: d.interestPct,
            days: d.days,
          }),
        ],
      );
      await client.query(
        "INSERT INTO game_ledger(telegram_id,description,amount,balance) VALUES($1,$2,$3,$4)",
        [d.playerId, "وام سازمان بین‌الملل", d.amount, balance],
      );
      await client.query("COMMIT");
      pendingLoanInputs.delete(ctx.from.id);
      await say(
        ctx,
        "✅ وام ثبت شد. اصل: " +
          money(d.amount) +
          " · سود: " +
          d.interestPct +
          "٪ · بازپرداخت: " +
          money(Math.round(d.amount * (1 + d.interestPct / 100))) +
          " · سررسید: " +
          due.toLocaleDateString("fa-IR"),
      );
      try {
        await bot.api.sendMessage(
          d.playerId,
          "🌐 وام سازمان بین‌الملل ثبت شد. مبلغ: " +
            money(d.amount) +
            "\nسود: " +
            d.interestPct +
            "٪\nبازپرداخت: " +
            money(Math.round(d.amount * (1 + d.interestPct / 100))) +
            "\nمهلت: " +
            d.days +
            " روز.",
        );
      } catch {}
    } catch (e) {
      await client.query("ROLLBACK");
      throw e;
    } finally {
      client.release();
    }
  });
  bot.callbackQuery(/^loan:admin:cancel$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    pendingLoanInputs.delete(ctx.from.id);
    await say(ctx, "ثبت وام لغو شد.");
  });
  bot.callbackQuery(/^loan:exempt:(\d+):(\d+)$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    if (!(await internationalAllowed(ctx))) return;
    const r = await pool.query(
      "UPDATE game_international_loans SET exempt_until=NOW()+($2::TEXT||' days')::INTERVAL,updated_at=NOW() WHERE id=$1 AND status='active' RETURNING player_id",
      [ctx.match[1], Number(ctx.match[2])],
    );
    if (!r.rowCount) return say(ctx, "وام فعال یافت نشد.");
    await say(ctx, "✅ مهلت معافیت موقت تمدید شد.");
  });
  bot.callbackQuery(/^loan:forgive:(\d+)$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    if (!(await internationalAllowed(ctx))) return;
    const r = await pool.query(
      "UPDATE game_international_loans SET forgiven_at=NOW(),status='forgiven',updated_at=NOW() WHERE id=$1 AND status='active' RETURNING player_id",
      [ctx.match[1]],
    );
    if (!r.rowCount) return say(ctx, "وام فعال یافت نشد.");
    await pool.query(
      "INSERT INTO game_international_audit(admin_id,target_id,action,details) VALUES($1,$2,'loan_forgiven',$3)",
      [ctx.from.id, r.rows[0].player_id, "loan_id=" + ctx.match[1]],
    );
    await say(ctx, "✅ بدهی به‌طور کامل بخشوده شد.");
  });
  bot.callbackQuery(/^loan:repay:(\d+)$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    const id = ctx.match[1],
      client = await pool.connect();
    try {
      await client.query("BEGIN");
      const l = (
        await client.query(
          "SELECT * FROM game_international_loans WHERE id=$1 AND player_id=$2 AND status='active' AND forgiven_at IS NULL FOR UPDATE",
          [id, ctx.from.id],
        )
      ).rows[0];
      if (!l) {
        await client.query("ROLLBACK");
        return say(ctx, "وام فعال پیدا نشد.");
      }
      const p = (
          await client.query("SELECT treasury FROM game_players WHERE telegram_id=$1 FOR UPDATE", [
            ctx.from.id,
          ])
        ).rows[0],
        due = Math.max(
          0,
          Math.round(Number(l.amount) * (1 + Number(l.interest_pct) / 100) - Number(l.paid_amount)),
        );
      if (Number(p.treasury) < due) {
        await client.query("ROLLBACK");
        return say(ctx, "موجودی خزانه کافی نیست. مبلغ لازم: " + money(due));
      }
      const balance = Number(p.treasury) - due;
      await client.query("UPDATE game_players SET treasury=$2 WHERE telegram_id=$1", [
        ctx.from.id,
        balance,
      ]);
      await client.query(
        "UPDATE game_international_loans SET paid_amount=amount+ROUND(amount*interest_pct/100)::BIGINT,status='paid',updated_at=NOW() WHERE id=$1",
        [id],
      );
      await client.query(
        "INSERT INTO game_ledger(telegram_id,description,amount,balance) VALUES($1,'بازپرداخت وام سازمان بین‌الملل',$2,$3)",
        [ctx.from.id, -due, balance],
      );
      await client.query("COMMIT");
      await say(
        ctx,
        "✅ وام تسویه شد. پرداخت: " + money(due) + " · مانده خزانه: " + money(balance),
      );
    } catch (e) {
      await client.query("ROLLBACK");
      throw e;
    } finally {
      client.release();
    }
  });
  bot.callbackQuery(/^intlresources$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    if (!(await internationalAllowed(ctx))) return;
    const r = await pool.query(
      "SELECT telegram_id,display_name,country_id FROM game_players WHERE approved=TRUE AND country_id IS NOT NULL ORDER BY country_id LIMIT 100",
    );
    const rows = r.rows.map((x) => [
      {
        text: "🌍 " + (country(x.country_id)?.[1] || "کشور") + " · " + x.display_name,
        callback_data: "intlgrant:" + x.telegram_id,
      },
    ]);
    if (!rows.length) rows.push([{ text: "کشور فعالی ثبت نشده است", callback_data: "noop" }]);
    rows.push([{ text: "↩️ سازمان بین‌الملل", callback_data: "intlhome" }]);
    await edit(ctx, "<b>📦 انتخاب کشور برای اعطای منابع</b>\nابتدا کشور را انتخاب کنید:", K(rows));
  });
  bot.callbackQuery(/^intlgrant:(\d+)$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    if (!(await internationalAllowed(ctx))) return;
    const id = ctx.match[1];
    const player = await get(id);
    if (!player?.approved || !player.country_id)
      return say(ctx, "این بازیکن دیگر کشور فعالی ندارد. فهرست را دوباره باز کنید.");
    await edit(
      ctx,
      "<b>📦 بسته‌ی منابع</b>\nکشور: " +
        (country(player.country_id)?.[1] || "کشور") +
        "\nبازیکن: " +
        player.display_name +
        "\nمقدار بسته‌ی حمایتی را انتخاب کنید.",
      K([
        [
          { text: "🌾 غله +10,000", callback_data: "intlresource:" + id + ":grain:10000" },
          { text: "🪨 زغال +5,000", callback_data: "intlresource:" + id + ":coal:5000" },
        ],
        [
          { text: "⛓ آهن +3,000", callback_data: "intlresource:" + id + ":iron:3000" },
          { text: "🧵 پارچه +2,000", callback_data: "intlresource:" + id + ":cloth:2000" },
        ],
        [
          { text: "🛢 نفت +5,000", callback_data: "intlresource:" + id + ":oil_stock:5000" },
          {
            text: "⚡ برق +5,000",
            callback_data: "intlresource:" + id + ":electricity_stock:5000",
          },
        ],
        [{ text: "↩️ بازگشت", callback_data: "intlplayer:" + id }],
      ]),
    );
  });
  bot.callbackQuery(
    /^intlresource:(\d+):(grain|coal|iron|cloth|oil_stock|electricity_stock):(\d+)$/,
    async (ctx) => {
      await ctx.answerCallbackQuery();
      if (!(await internationalAllowed(ctx))) return;
      const id = ctx.match[1],
        col = ctx.match[2],
        amount = Number(ctx.match[3]);
      if (!["grain", "coal", "iron", "cloth", "oil_stock", "electricity_stock"].includes(col))
        return;
      const granted = await pool.query(
        "UPDATE game_players SET " +
          col +
          "=COALESCE(" +
          col +
          ",0)+$2 WHERE telegram_id=$1 AND approved=TRUE AND country_id IS NOT NULL",
        [id, amount],
      );
      if (!granted.rowCount) return say(ctx, "این کشور دیگر فعال نیست؛ منبعی اضافه نشد.");
      await pool.query(
        "INSERT INTO game_international_audit(admin_id,target_id,action,details) VALUES($1,$2,'resource_grant',$3)",
        [ctx.from.id, id, col + " +" + amount],
      );
      await say(ctx, "✅ " + amount + " واحد " + col + " به ذخایر بازیکن افزوده شد.");
      try {
        await bot.api.sendMessage(
          id,
          "🌐 سازمان بین‌الملل " + amount + " واحد " + col + " به ذخایر کشور شما افزود.",
        );
      } catch {}
    },
  );
  bot.callbackQuery(/^(?:intlremove|intlrevoke:list)$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    if (!(await internationalAllowed(ctx))) return;
    const r = await pool.query(
      "SELECT DISTINCT ON (country_id) country_id FROM game_players WHERE approved=TRUE AND country_id IS NOT NULL ORDER BY country_id",
    );
    const rows = r.rows.map((x) => [
      {
        text: country(x.country_id)?.[1] || x.country_id,
        callback_data: "intlremove:country:" + x.country_id,
      },
    ]);
    if (!rows.length)
      rows.push([{ text: "هیچ کشور فعالی برای سلب وجود ندارد", callback_data: "noop" }]);
    rows.push([{ text: "↩️ سازمان بین‌الملل", callback_data: "intlhome" }]);
    await edit(ctx, "<b>🚫 سلب کشور</b>\nابتدا کشور موردنظر را از فهرست انتخاب کنید.", K(rows));
  });
  bot.callbackQuery(/^intlremove:country:([A-Za-z0-9_-]+)$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    if (!(await internationalAllowed(ctx))) return;
    const countryId = ctx.match[1];
    const p = (
      await pool.query(
        "SELECT telegram_id,display_name,country_id FROM game_players WHERE approved=TRUE AND country_id=$1 ORDER BY display_name LIMIT 1",
        [countryId],
      )
    ).rows[0];
    if (!p) {
      await say(ctx, "این کشور دیگر بازیکن فعالی ندارد.");
      return;
    }
    await edit(
      ctx,
      "<b>🚫 بررسی سلب کشور</b>\n\n🌍 کشور: " +
        (country(p.country_id)?.[1] || p.country_id) +
        "\n👤 نام بازیکن: " +
        p.display_name +
        "\n🔗 نام کاربری تلگرام: " +
        (p.username ? "@" + p.username : "نام کاربری ثبت نشده") +
        "\n\nبا تأیید، فقط مالکیت کشور از این بازیکن گرفته می‌شود؛ دسترسی او به ربات مسدود نخواهد شد.",
      K([
        [{ text: "↩️ بازگشت به فهرست کشورها", callback_data: "intlrevoke:list" }],
        [{ text: "🚫 تأیید سلب کشور", callback_data: "intlremove:confirm:" + p.telegram_id }],
      ]),
    );
  });
  bot.callbackQuery(/^intlremove:(\d+)$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    if (!(await internationalAllowed(ctx))) return;
    const id = ctx.match[1];
    const p = (
      await pool.query(
        "SELECT telegram_id,display_name,username,country_id FROM game_players WHERE telegram_id=$1 AND approved=TRUE",
        [id],
      )
    ).rows[0];
    if (!p) {
      await say(ctx, "این بازیکن دیگر کشور فعالی ندارد.");
      return;
    }
    await edit(
      ctx,
      "<b>🚫 بررسی سلب کشور</b>\n\n🌍 کشور: " +
        (country(p.country_id)?.[1] || p.country_id) +
        "\n👤 نام بازیکن: " +
        p.display_name +
        "\n🔗 نام کاربری تلگرام: " +
        (p.username ? "@" + p.username : "نام کاربری ثبت نشده") +
        "\n\nبا تأیید، فقط مالکیت کشور از این بازیکن گرفته می‌شود؛ دسترسی او به ربات مسدود نخواهد شد.",
      K([
        [{ text: "↩️ بازگشت به فهرست کشورها", callback_data: "intlrevoke:list" }],
        [{ text: "🚫 تأیید سلب کشور", callback_data: "intlremove:confirm:" + id }],
      ]),
    );
  });
  bot.callbackQuery(/^intlremove:confirm:(\d+)$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    if (!(await internationalAllowed(ctx))) return;
    const id = ctx.match[1];
    if (id === ownerTelegramId) {
      await say(ctx, "حساب سازمان بین‌الملل را نمی‌توان از کشور سلب کرد.");
      return;
    }
    const client = await pool.connect();
    let player;
    try {
      await client.query("BEGIN");
      player = (
        await client.query(
          "SELECT telegram_id,display_name,country_id FROM game_players WHERE telegram_id=$1 AND approved=TRUE FOR UPDATE",
          [id],
        )
      ).rows[0];
      if (!player) {
        await client.query("ROLLBACK");
        await say(ctx, "این بازیکن دیگر کشور فعالی ندارد؛ فهرست کشورها را به‌روزرسانی کنید.");
        return;
      }
      await client.query(
        "UPDATE game_players SET approved=FALSE,country_id=NULL,ruler=NULL,government=NULL,selected_country_id=NULL,last_settlement=NOW() WHERE telegram_id=$1",
        [id],
      );
      await client.query(
        "INSERT INTO game_international_audit(admin_id,target_id,action,details) VALUES($1,$2,'country_revoke',$3)",
        [ctx.from.id, id, "کشور سلب شد: " + (country(player.country_id)?.[1] || player.country_id)],
      );
      await client.query("COMMIT");
    } catch (e) {
      await client.query("ROLLBACK");
      throw e;
    } finally {
      client.release();
    }
    await edit(
      ctx,
      "✅ کشور " +
        (country(player.country_id)?.[1] || player.country_id) +
        " از " +
        player.display_name +
        " سلب شد.\nدسترسی بازیکن به ربات همچنان فعال است.",
      K([
        [{ text: "↩️ بازگشت به فهرست کشورها", callback_data: "intlrevoke:list" }],
        [{ text: "🌐 سازمان بین‌الملل", callback_data: "intlhome" }],
      ]),
    );
    try {
      await bot.api.sendMessage(
        id,
        "🌐 سازمان بین‌الملل کشور را از حساب شما سلب کرد. دسترسی ربات مسدود نشده؛ برای انتخاب کشور جدید /start را بفرستید.",
      );
    } catch {}
  });
  bot.callbackQuery(/^intlblock$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    if (!(await internationalAllowed(ctx))) return;
    const r = await pool.query(
      "SELECT telegram_id,display_name,bot_blocked FROM game_players WHERE approved=TRUE AND country_id IS NOT NULL ORDER BY display_name LIMIT 25",
    );
    const rows = r.rows.map((x) => [
      {
        text: (x.bot_blocked ? "🔓 رفع مسدودی · " : "⛔ مسدودسازی · ") + x.display_name,
        callback_data: "intlblock:" + x.telegram_id,
      },
    ]);
    rows.push([{ text: "↩️ سازمان بین‌الملل", callback_data: "intlhome" }]);
    await edit(ctx, "<b>⛔ مسدودسازی کامل از ربات</b>\nاین کنترل جدا از سلب کشور است.", K(rows));
  });
  bot.callbackQuery(/^intlblock:(\d+)$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    if (!(await internationalAllowed(ctx))) return;
    const id = ctx.match[1];
    if (id === ownerTelegramId) {
      await say(ctx, "حساب سازمان بین‌الملل قابل مسدودسازی نیست.");
      return;
    }
    const p = await get(id);
    if (!p) {
      await say(ctx, "بازیکن یافت نشد.");
      return;
    }
    const blocked = !p.bot_blocked;
    await pool.query("UPDATE game_players SET bot_blocked=$2 WHERE telegram_id=$1", [id, blocked]);
    await pool.query(
      "INSERT INTO game_international_audit(admin_id,target_id,action,details) VALUES($1,$2,'bot_block',$3)",
      [ctx.from.id, id, blocked ? "blocked" : "unblocked"],
    );
    await say(
      ctx,
      blocked ? "⛔ دسترسی این بازیکن به ربات مسدود شد." : "🔓 دسترسی بازیکن به ربات آزاد شد.",
    );
  });
}
