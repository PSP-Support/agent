import { Bot, InlineKeyboard, Keyboard } from "grammy";
import pg from "pg";
import http from "node:http";
import { handleWebAdminRequest } from "./web-admin.js";
import { countries } from "./data/countries.js";
import { countryWeapons, weaponResourceCosts } from "./data/weapons.js";
import { initDb } from "./db.js";
import { createCallbackGuard } from "./handlers/callback-guard.js";
import { registerAiWriter } from "./handlers/ai-writer.js";
import {
  registerAdminHandlers,
  handleLoanAdminText,
  handleChannelAdminText,
} from "./handlers/admin.js";
import { createAdminConsole } from "./handlers/admin-console.js";
import { registerSeasonHandlers } from "./handlers/seasons.js";
import { registerMarketHandlers } from "./handlers/market.js";
import { registerMilitaryHandlers } from "./handlers/military.js";
import { registerDiplomacyHandlers } from "./handlers/diplomacy.js";
import { publishNewsEvent, escapeNewsHtml } from "./news.js";
import { calcEconomy } from "./economy.js";
import { storeCats, storeDetails, storeIncomeDaily, storeItems } from "./data/buildings.js";
import {
  developmentResourceCosts,
  diplomacyResourceCosts,
  militaryUnitResourceCosts,
  strategicResourceCosts,
} from "./data/action-costs.js";
import {
  advanceSettlementTimestamp,
  calculateSettlementResources,
  calculateSettlementTicks,
} from "./settlement.js";
import {
  registerBackupFeatures,
  startBackupScheduler,
  runRestoreCli,
  maintenance,
} from "./backup.js";

// Change this scope for each release:
// "admin" = owner only, "all" = every registered player, "country" = one country's active player.
const releaseNotice = { scope: "admin", countryId: null };
const { Pool } = pg,
  appEnv = process.env.APP_ENV || "production",
  isTest = appEnv === "test",
  token = isTest ? process.env.TEST_BOT_TOKEN : process.env.BOT_TOKEN,
  databaseUrl = isTest ? process.env.TEST_DATABASE_URL : process.env.DATABASE_URL,
  PORT = Number(process.env.PORT || 3000);
if (!["production", "test"].includes(appEnv))
  throw new Error("APP_ENV must be either production or test");
if (!token)
  throw new Error(isTest ? "TEST_BOT_TOKEN is required in test mode" : "BOT_TOKEN is required");
if (!databaseUrl)
  throw new Error(
    isTest ? "TEST_DATABASE_URL is required in test mode" : "DATABASE_URL is required",
  );
if (isTest && process.env.DATABASE_URL && databaseUrl === process.env.DATABASE_URL)
  throw new Error("Test mode must use a separate TEST_DATABASE_URL");
if (isTest && !process.env.TEST_OWNER_TELEGRAM_ID)
  throw new Error("TEST_OWNER_TELEGRAM_ID is required in test mode");
const databaseSslMode = String(process.env.DATABASE_SSL || "auto").toLowerCase();
if (!["auto", "true", "1", "require", "false", "0", "disable"].includes(databaseSslMode))
  throw new Error("DATABASE_SSL must be auto, true, false, or require");
const databaseUrlParsed = new URL(databaseUrl);
const useDatabaseSsl =
  ["true", "1", "require"].includes(databaseSslMode) ||
  (databaseSslMode === "auto" &&
    (/railway|rlwy\.net/i.test(databaseUrlParsed.hostname) ||
      databaseUrlParsed.searchParams.get("sslmode") === "require"));
const pool = new Pool({
  connectionString: databaseUrl,
  ssl: useDatabaseSsl
    ? { rejectUnauthorized: false }
    : ["false", "0", "disable"].includes(databaseSslMode)
      ? false
      : undefined,
});
const bot = new Bot(token),
  period = 10800000,
  ownerTelegramId = isTest ? process.env.TEST_OWNER_TELEGRAM_ID : process.env.OWNER_TELEGRAM_ID;
if (!ownerTelegramId) throw new Error("OWNER_TELEGRAM_ID is required");
const backupAdminIds = isTest
  ? [String(ownerTelegramId)]
  : [
      ...new Set([
        String(ownerTelegramId),
        ...String(process.env.BACKUP_ADMIN_IDS || "")
          .split(",")
          .map((id) => id.trim())
          .filter(Boolean),
      ]),
    ];
const backupOptions = {
  pool,
  ownerId: ownerTelegramId,
  botToken: token,
  adminIds: backupAdminIds,
  passphrase: process.env.BACKUP_PASSPHRASE || undefined,
  dir: process.env.BACKUP_DIR || undefined,
  keep: Math.max(1, Math.floor(Number(process.env.BACKUP_KEEP ?? 8) || 1)),
  intervalMs: Math.max(0.1, Number(process.env.BACKUP_INTERVAL_HOURS) || 6) * 3600000,
};
if (!backupOptions.passphrase && !isTest)
  console.warn("BACKUP_PASSPHRASE is empty; backup files will not be encrypted.");
bot.use(createCallbackGuard());
// Use Telegram's native Rich Messages for bordered message cards.
// The API transformer keeps existing grammY handlers and keyboards intact while
// routing eligible text sends/edits through Bot API 10.1+.
const escapeRichHtml = (value) =>
  String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

const richEntityTags = {
  bold: ["<b>", "</b>"],
  italic: ["<i>", "</i>"],
  underline: ["<u>", "</u>"],
  strikethrough: ["<s>", "</s>"],
  spoiler: ["<tg-spoiler>", "</tg-spoiler>"],
  code: ["<code>", "</code>"],
  pre: ["<code>", "</code>"],
};

const entitiesToRichHtml = (text, entities) => {
  if (!Array.isArray(entities) || !entities.length) return escapeRichHtml(text);
  const events = new Map();
  const add = (offset, event) => {
    if (!events.has(offset)) events.set(offset, []);
    events.get(offset).push(event);
  };
  for (const entity of entities) {
    const start = Number(entity.offset);
    const end = start + Number(entity.length);
    if (
      !Number.isInteger(start) ||
      !Number.isInteger(end) ||
      start < 0 ||
      end > text.length ||
      end <= start
    )
      continue;
    let open = "";
    let close = "";
    const tags = richEntityTags[entity.type];
    if (tags) [open, close] = tags;
    else if (entity.type === "text_link" && entity.url) {
      open = '<a href="' + escapeRichHtml(entity.url) + '">';
      close = "</a>";
    } else if (entity.type === "text_mention" && entity.user?.id) {
      open = '<a href="tg://user?id=' + escapeRichHtml(entity.user.id) + '">';
      close = "</a>";
    } else if (entity.type === "custom_emoji" && entity.custom_emoji_id) {
      open = '<tg-emoji emoji-id="' + escapeRichHtml(entity.custom_emoji_id) + '">';
      close = "</tg-emoji>";
    }
    if (open) {
      add(start, { kind: "open", html: open, length: end - start });
      add(end, { kind: "close", html: close, length: end - start });
    }
  }
  let output = "";
  for (let i = 0; i <= text.length; i++) {
    const at = events.get(i) || [];
    for (const event of at
      .filter((item) => item.kind === "close")
      .sort((a, b) => a.length - b.length))
      output += event.html;
    for (const event of at
      .filter((item) => item.kind === "open")
      .sort((a, b) => b.length - a.length))
      output += event.html;
    if (i < text.length) output += escapeRichHtml(text[i]);
  }
  return output;
};

const normalizeRichHtml = (value) =>
  String(value)
    .replace(/<br\s*\/?\s*>/gi, "\n")
    .replace(/<\/(?:p|div|h[1-6]|li|blockquote|ul|ol|pre)>/gi, "\n")
    .replace(/<(?:p|div|h[1-6])(?:\s+[^>]*)?>/gi, "")
    .replace(/<li(?:\s+[^>]*)?>/gi, "• ")
    .replace(/<\/?(?:ul|ol)(?:\s+[^>]*)?>/gi, "")
    .replace(/<hr\s*\/?\s*>/gi, "\n──────────\n")
    .replace(/<blockquote(?:\s+[^>]*)?>/gi, "")
    .replace(/<span\s+class=["']tg-spoiler["']\s*>/gi, "<tg-spoiler>")
    .replace(/<\/span>/gi, "</tg-spoiler>")
    .replace(/<pre(?:\s+[^>]*)?>/gi, "")
    .replace(/<\/pre>/gi, "");

const toRichMessage = (payload, textKey, entitiesKey) => {
  const text = payload?.[textKey];
  if (typeof text !== "string" || !text.trim()) return null;

  const parseMode = String(payload.parse_mode || "").toLowerCase();
  const entities = Array.isArray(payload[entitiesKey]) ? payload[entitiesKey] : [];
  if (parseMode && parseMode !== "html" && !entities.length) return null;

  const content = entities.length
    ? entitiesToRichHtml(text, entities)
    : parseMode === "html"
      ? normalizeRichHtml(text)
      : escapeRichHtml(text);

  return {
    html: "<table bordered compact><tr><td>" + content + "</td></tr></table>",
    is_rtl: true,
  };
};

bot.api.config.use((prev, method, payload, signal) => {
  if (method === "sendMessage") {
    const richMessage = toRichMessage(payload, "text", "entities");
    if (richMessage) {
      const { text, parse_mode, entities, disable_web_page_preview, ...options } = payload;
      return prev("sendRichMessage", { ...options, rich_message: richMessage }, signal).catch(
        (error) => {
          console.error("Rich message send failed:", {
            method,
            chatId: payload.chat_id,
            description: error?.description || error?.message || String(error),
          });
          throw error;
        },
      );
    }
  } else if (method === "editMessageText") {
    const richMessage = toRichMessage(payload, "text", "entities");
    if (richMessage) {
      const { text, parse_mode, entities, ...options } = payload;
      return prev("editMessageText", { ...options, rich_message: richMessage }, signal).catch(
        (error) => {
          console.error("Rich message edit failed:", {
            method,
            chatId: payload.chat_id,
            description: error?.description || error?.message || String(error),
          });
          throw error;
        },
      );
    }
  }

  return prev(method, payload, signal);
});
// Enforce admin roles centrally so legacy callback buttons cannot bypass the permission matrix.
bot.use(async (ctx, next) => {
  const data = String(ctx.callbackQuery?.data || "");
  if (!data) return next();
  const isOwner = String(ctx.from?.id) === String(ownerTelegramId);
  const adminAction =
    /^(adminpanel:|intl(?:home$|requests$|request:|players|player:|revoke|remove|block|chats$|chat:|activity:|resources|grant|news:|loans)|approve_country:|reject_country:|reject_country_reason:|season:|backup:|loan:admin:|loan:manage:|loan:exempt:|loan:forgive:)/.test(
      data,
    );
  if (!adminAction) return next();
  if (!isOwner) {
    const roleResult = await pool.query(
      "SELECT role FROM game_admin_roles WHERE telegram_id=$1 AND active=TRUE",
      [ctx.from.id],
    );
    const role = roleResult.rows[0]?.role || null;
    let permission = "chief";
    if (
      /^(adminpanel:home|adminpanel:section:|adminpanel:audit|intlhome$|intlrequests$|intlrequest:\\d+$|intlplayers$|intlplayers:(?:filter:(?:all|blocked|unblocked):\\d+|search)$|intlplayer:\\d+$|intlrevoke:list$|intlremove$|intlremove:\\d+$|intlremove:country:|intlblock$|intlchats$|intlchat:open:|intlactivity:\\d+$)/.test(
        data,
      )
    )
      permission = "read";
    if (
      /^(intlresources$|intlgrant|intlchat:(?!open:)|intlnews:|approve_country:|reject_country:|reject_country_reason:|intlremove:confirm:\\d+$|intlblock:\\d+$|intlblockplayer:\\d+$)/.test(
        data,
      )
    )
      permission = "execute";
    if (
      /^adminpanel:roles/.test(data) ||
      /^backup:/.test(data) ||
      /^intlloans/.test(data) ||
      /^loan:(admin:|manage:|exempt:|forgive:)/.test(data) ||
      /^season:(?!home$|rankings:\\d+$|rank:(activity|governance|diplomacy|development|defense|economy|operations|total):\\d+$|player:\\d+:\\d+$|archive$)/.test(
        data,
      )
    )
      permission = "chief";
    const allowed =
      (role === "executive" && ["read", "execute"].includes(permission)) ||
      (role === "observer" && permission === "read");
    if (!allowed) {
      await ctx.answerCallbackQuery({
        text: "سطح دسترسی شما برای این عملیات کافی نیست.",
        show_alert: true,
      });
      return;
    }
  }
  const mutation =
    /^(intlgrantconfirm|intlblock:\\d+$|intlblockplayer:\\d+$|intlremove:confirm:\\d+$|intlchat:(?!open:)|intlnews:publish|season:start|season:finish:confirm:|backup:restore)/.test(
      data,
    );
  try {
    await next();
    if (mutation) {
      const target =
        data.match(/^(?:intlblock|intlblockplayer|intlgrantpick):(\\d+)$/)?.[1] || null;
      await pool.query(
        "INSERT INTO game_admin_audit(actor_telegram_id,action,target_telegram_id,success,details) VALUES($1,$2,$3,TRUE,$4::jsonb)",
        [
          ctx.from.id,
          "admin_callback:" + data.split(":")[0],
          target,
          JSON.stringify({
            callbackData: data,
            messageId: ctx.callbackQuery?.message?.message_id || null,
          }),
        ],
      );
    }
  } catch (error) {
    if (mutation) {
      try {
        await pool.query(
          "INSERT INTO game_admin_audit(actor_telegram_id,action,success,details) VALUES($1,$2,FALSE,$3::jsonb)",
          [
            ctx.from.id,
            "admin_callback:" + data.split(":")[0],
            JSON.stringify({
              callbackData: data,
              error: String(error.message || error).slice(0, 300),
            }),
          ],
        );
      } catch (auditError) {
        console.error("Admin audit write failed:", auditError.message);
      }
    }
    throw error;
  }
});
registerBackupFeatures(bot, backupOptions);
bot.use(async (ctx, next) => {
  if (!ctx.from || String(ctx.from.id) === ownerTelegramId) return next();
  try {
    const p = await get(ctx.from.id);
    if (p?.bot_blocked) {
      if (ctx.callbackQuery)
        await ctx.answerCallbackQuery({
          text: "دسترسی شما به ربات توسط سازمان بین‌الملل مسدود شده است.",
          show_alert: true,
        });
      else if (ctx.message)
        await ctx.reply("⛔ دسترسی شما به شاه شاهان توسط سازمان بین‌الملل مسدود شده است.");
      return;
    }

    const callbackData = String(ctx.callbackQuery?.data || "");
    if (callbackData === "channel:check") {
      const requiredChats = (
        await pool.query(
          "SELECT chat_id,title,username,invite_link FROM game_managed_chats WHERE enabled=TRUE AND mandatory=TRUE ORDER BY title",
        )
      ).rows;
      const missing = [];
      for (const chat of requiredChats) {
        try {
          const member = await bot.api.getChatMember(chat.chat_id, ctx.from.id);
          if (
            !["creator", "administrator", "member"].includes(member.status) &&
            !(member.status === "restricted" && member.is_member)
          )
            missing.push(chat);
        } catch {
          missing.push(chat);
        }
      }
      if (missing.length) {
        await ctx.answerCallbackQuery({
          text: "هنوز عضویت شما در همه مقصدهای اجباری تأیید نشده است.",
          show_alert: true,
        });
        return;
      }
      return next();
    }
    const requiredChats = (
      await pool.query(
        "SELECT chat_id,title,username,invite_link FROM game_managed_chats WHERE enabled=TRUE AND mandatory=TRUE ORDER BY title",
      )
    ).rows;
    if (requiredChats.length) {
      const missing = [];
      for (const chat of requiredChats) {
        try {
          const member = await bot.api.getChatMember(chat.chat_id, ctx.from.id);
          if (
            !["creator", "administrator", "member"].includes(member.status) &&
            !(member.status === "restricted" && member.is_member)
          )
            missing.push(chat);
        } catch {
          missing.push(chat);
        }
      }
      if (missing.length) {
        const rows = missing
          .map((chat) => [
            {
              text: "📢 عضویت در " + chat.title,
              url: chat.username ? "https://t.me/" + chat.username : chat.invite_link,
            },
          ])
          .filter((row) => row[0].url);
        rows.push([{ text: "🔄 بررسی عضویت", callback_data: "channel:check" }]);
        const text =
          "🔒 برای استفاده از شاه شاهان، ابتدا در کانال‌ها و گروه‌های زیر عضو شوید و سپس «بررسی عضویت» را بزنید.\n\n" +
          missing.map((x) => "• " + x.title).join("\n");
        if (ctx.callbackQuery) {
          await ctx.answerCallbackQuery({
            text: "ابتدا عضویت اجباری را تکمیل کنید.",
            show_alert: true,
          });
          await ctx.reply(text, { reply_markup: playerK(rows) });
        } else if (ctx.message) {
          await ctx.reply(text, { reply_markup: playerK(rows) });
        }
        return;
      }
    }

    if (p?.approved) {
      const isRepayment = /^loan:repay:\\d+$/.test(String(ctx.callbackQuery?.data || ""));
      if (!isRepayment) {
        const overdue = (
          await pool.query(
            "SELECT id,amount,interest_pct,paid_amount FROM game_international_loans WHERE player_id=$1 AND status='active' AND forgiven_at IS NULL AND due_at<=NOW() AND (exempt_until IS NULL OR exempt_until<=NOW()) ORDER BY due_at",
            [ctx.from.id],
          )
        ).rows;
        if (overdue.length) {
          const rows = overdue.map((loan) => {
            const due = Math.max(
              0,
              Math.round(
                Number(loan.amount) * (1 + Number(loan.interest_pct) / 100) -
                  Number(loan.paid_amount),
              ),
            );
            return [
              { text: "💳 پرداخت بدهی " + money(due), callback_data: "loan:repay:" + loan.id },
            ];
          });
          if (ctx.callbackQuery)
            await ctx.answerCallbackQuery({
              text: "برای ادامه ابتدا وام را تسویه کنید.",
              show_alert: true,
            });
          else if (ctx.message)
            await ctx.reply(
              "⛔️ امکانات بازی شما تا تسویه وام سررسیدشده موقتاً قفل است. فقط بازپرداخت بدهی فعال است.",
              { reply_markup: playerK(rows) },
            );
          return;
        }
      }
    }
  } catch (e) {
    console.error("Access control:", e);
  }
  return next();
});
registerAiWriter(bot, {
  apiKey: process.env.GEMINI_API_KEY,
  model: process.env.GEMINI_MODEL || "gemini-3.5-flash-lite",
  pool,
  ownerId: ownerTelegramId,
});
let economyScale = 1;
const country = (id) => countries.find((c) => c[0] === id),
  money = (n) =>
    (Number((Number(n) || 0) / 1000000) || 0).toLocaleString("en-US", {
      maximumFractionDigits: 1,
    }) + " میلیون دلار",
  fmt = (n) => Math.round(Number(n) || 0).toLocaleString("fa-IR"),
  fmtAsset = (n) => Math.round((Number(n) || 0) * 1000).toLocaleString("fa-IR");
const mainReply = () =>
  new Keyboard()
    .text("🏛️ دربار و کشور")
    .row()
    .text("📜 تسویه‌ی نوبت")
    .text("📚 راهنما")
    .row()
    .text("✍️ دبیرخانه هوشمند")
    .resized();
const adminReply = () => new Keyboard().text("🌐 پنل سازمان بین‌الملل").resized();
const nationReply = () =>
  new Keyboard()
    .text("🏛️ دربار و کشور")
    .text("📜 تسویه‌ی نوبت")
    .row()
    .text("🏠 منوی اصلی")
    .resized();
const K = (rows) => new InlineKeyboard(rows);
const playerK = (rows) => {
  const actions = [];
  const backs = [];
  for (const row of rows) {
    const current = [];
    for (const button of row) {
      if (
        button &&
        typeof button.text === "string" &&
        (button.text.includes("بازگشت") || button.text.includes("↩️"))
      ) {
        backs.push({ ...button, text: "🔙 بازگشت" });
      } else {
        current.push(button);
      }
    }
    if (current.length) actions.push(current);
  }
  return new InlineKeyboard([...actions, ...backs]);
};
const main = () =>
  playerK([
    [{ text: "🏰 ورود به دربار", callback_data: "m:n" }],
    [{ text: "📚 راهنمای فرمانروا", callback_data: "help" }],
    [{ text: "⏳ پایان نوبت", callback_data: "turn" }],
  ]);
const nation = () =>
  playerK([
    [
      { text: "📜 گزارش قلمرو", callback_data: "n:status" },
      { text: "💰 خزانه", callback_data: "n:money" },
    ],
    [
      { text: "🧾 خراج", callback_data: "n:tax" },
      { text: "🏭 صنعت و کارگاه‌ها", callback_data: "n:industry" },
      { text: "👥 مردم", callback_data: "n:people" },
    ],
    [
      { text: "⚔️ سپاه", callback_data: "n:army" },
      { text: "🕊️ دیپلماسی", callback_data: "n:diplomacy" },
      { text: "🛒 بازار", callback_data: "n:stocks" },
    ],
    [
      { text: "✉️ مکاتبات", callback_data: "intlletters" },
      { text: "🧭 راهبرد", callback_data: "n:strategy" },
      { text: "🏛️ سیاست دربار", callback_data: "n:internal" },
    ],
    [{ text: "⚙️ تنظیمات", callback_data: "n:settings" }],
    [{ text: "🔙 بازگشت", callback_data: "m:main" }],
  ]);
const back = () => playerK([[{ text: "🔙 بازگشت", callback_data: "m:n" }]]);
const strategicMenu = () =>
  playerK([
    [
      { text: "🎖️ رزمایش", callback_data: "str:exercise" },
      { text: "🕵️ اطلاعات", callback_data: "str:intel" },
      { text: "🏅 فرماندهی", callback_data: "str:command" },
    ],
    [
      { text: "☢️ برنامه هسته‌ای", callback_data: "str:nuclear" },
      { text: "🏗️ پایگاه خارجی", callback_data: "str:base" },
      { text: "⚓ گشت ناوگان", callback_data: "str:navy" },
    ],
    [
      { text: "📍 پایگاه‌های من", callback_data: "str:mybases" },
      { text: "🗺️ پایگاه‌های کشور", callback_data: "str:territory" },
      { text: "🤝 پایگاه متحد", callback_data: "str:allybases" },
    ],
    [{ text: "🔙 بازگشت", callback_data: "m:n" }],
  ]);
async function refreshCommodities() {
  await pool.query(
    "`WITH due AS (SELECT symbol,price FROM game_commodities WHERE updated_at<NOW()-INTERVAL '15 minutes'), changed AS (SELECT symbol,price,GREATEST(${economyScale},ROUND(price*(1+(random()*0.06-0.03))/${economyScale})::bigint*${economyScale}) AS new_price FROM due) UPDATE game_commodities c SET price=x.new_price,change_pct=ROUND(((x.new_price-x.price)::numeric/NULLIF(x.price,0))*100,2),updated_at=NOW() FROM changed x WHERE c.symbol=x.symbol`",
  );
}
async function refreshStocks() {
  await pool.query(
    "`WITH due AS (SELECT symbol,price FROM game_stocks WHERE updated_at<NOW()-INTERVAL '15 minutes'), changed AS (SELECT symbol,price,GREATEST(${economyScale},ROUND(price*(1+(random()*0.10-0.05))/${economyScale})::bigint*${economyScale}) AS new_price FROM due) UPDATE game_stocks s SET price=c.new_price,change_pct=ROUND(((c.new_price-c.price)::numeric/NULLIF(c.price,0))*100,2),updated_at=NOW() FROM changed c WHERE s.symbol=c.symbol`",
  );
}
async function get(id) {
  return (await pool.query("SELECT * FROM game_players WHERE telegram_id=$1", [id])).rows[0];
}
async function ensure(ctx) {
  await pool.query(
    "INSERT INTO game_players(telegram_id,username,display_name) VALUES($1,$2,$3) ON CONFLICT(telegram_id) DO UPDATE SET username=EXCLUDED.username,display_name=EXCLUDED.display_name",
    [
      ctx.from.id,
      ctx.from.username || null,
      [ctx.from.first_name, ctx.from.last_name].filter(Boolean).join(" ") || "فرمانروا",
    ],
  );
  return get(ctx.from.id);
}
async function say(ctx, text, markup = main()) {
  await ctx.reply(text, { reply_markup: markup, parse_mode: "HTML" });
}
async function edit(ctx, text, markup = main()) {
  try {
    await ctx.editMessageText(text, { reply_markup: markup, parse_mode: "HTML" });
  } catch (e) {
    if (!String(e).includes("message is not modified")) await say(ctx, text, markup);
  }
}
async function sendStatusReport(ctx, report, replyMarkup = nation()) {
  const maxLength = 3500;
  const chunks = [];
  let chunk = "";
  for (const line of report.split("\n")) {
    if (line.length > maxLength) {
      if (chunk) chunks.push(chunk), (chunk = "");
      for (let i = 0; i < line.length; i += maxLength) chunks.push(line.slice(i, i + maxLength));
      continue;
    }
    const next = chunk ? chunk + "\n" + line : line;
    if (next.length > maxLength) {
      chunks.push(chunk);
      chunk = line;
    } else {
      chunk = next;
    }
  }
  if (chunk) chunks.push(chunk);
  if (!chunks.length) return;

  // Send a fresh native Rich Message instead of editing the old plain-text menu.
  // This guarantees Telegram receives the rich_message field on the report path.
  const sendRichReport = (text, replyMarkup) => {
    // Rich HTML table cells accept inline formatting; preserve report line breaks explicitly.
    // Keep literal newlines as text. Rich table cells accept inline formatting only;
    // inserting <br/> here creates a block element inside a cell and can break rendering.
    const safeHtml = normalizeRichHtml(text);
    return ctx.api.callApi("sendRichMessage", {
      chat_id: ctx.chat.id,
      rich_message: {
        html: `<table bordered><tr><td>${safeHtml}</td></tr></table>`,
        is_rtl: true,
      },
      ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
    });
  };

  await sendRichReport(chunks[0], replyMarkup);
  for (let i = 1; i < chunks.length; i++) {
    await sendRichReport(chunks[i]);
  }

  // Remove the previous callback-menu message only after the rich report is sent.
  if (ctx.callbackQuery?.message) {
    try {
      await ctx.deleteMessage();
    } catch (error) {
      console.warn("Could not remove previous status menu:", error.message);
    }
  }
}
const forceBases = {
  germany: [45, 15, 12, 3],
  britain: [28, 20, 8, 3],
  france: [42, 10, 9, 3],
  russia: [68, 8, 9, 2],
  austria: [22, 5, 3, 2],
  italy: [17, 5, 4, 1],
  ottoman: [11, 3, 1, 1],
  usa: [8, 8, 1, 1],
  japan: [15, 7, 1, 1],
  belgium: [6, 1, 1, 1],
  serbia: [5, 0, 1, 0],
  bulgaria: [4, 0, 0, 0],
  romania: [6, 1, 0, 0],
  persia: [3, 0, 0, 0],
  netherlands: [5, 3, 1, 1],
  portugal: [3, 2, 0, 0],
  greece: [4, 3, 0, 0],
  sweden: [5, 3, 0, 0],
  norway: [2, 1, 0, 0],
  denmark: [2, 1, 0, 0],
  china: [12, 2, 0, 0],
};
function historicForces(id, population = 0) {
  if (forceBases[id]) return forceBases[id];
  const pop = Number(population) || 1000000;
  return [Math.max(1, Math.min(18, Math.round(pop / 2500000))), 0, 0, 0];
}
async function ready(ctx) {
  const p = await get(ctx.from.id);
  if (!p?.approved) {
    await say(ctx, "🪪 برای آغاز بازی از /start استفاده کنید.");
    return null;
  }
  if (!p.forces_initialized) {
    const f = historicForces(p.country_id, p.population);
    await pool.query(
      "UPDATE game_players SET army=$2,navy=$3,air_force=$4,air_defense=$5,forces_initialized=TRUE WHERE telegram_id=$1",
      [ctx.from.id, ...f],
    );
    return get(ctx.from.id);
  }
  return p;
}
async function status(p) {
  const c = country(p.country_id),
    d = calcEconomy(p, economyScale);
  const owned = (
    await pool.query("SELECT building_key,level FROM game_buildings WHERE telegram_id=$1", [
      p.telegram_id,
    ])
  ).rows;
  const levels = owned.reduce((a, x) => ((a[x.building_key] = Number(x.level)), a), {}),
    lv = (k) => Number(levels[k] || 0);
  const buildingIncome =
    (Object.entries(storeIncomeDaily).reduce((sum, [key, amount]) => sum + lv(key) * amount, 0) *
      economyScale) /
    1000;
  const weapons = (
    await pool.query(
      "SELECT weapon_key,quantity,damaged FROM game_weapon_stock WHERE telegram_id=$1 AND quantity>0",
      [p.telegram_id],
    )
  ).rows;
  const oilStock = Number(p.oil_stock || 0),
    oilNeed = Math.max(1, d.oilConsumption),
    oilDays = oilStock / oilNeed,
    coldFoodCountries = [
      "russia",
      "canada",
      "sweden",
      "norway",
      "finland",
      "iceland",
      "denmark",
      "switzerland",
      "mongolia",
      "ukraine",
      "poland",
      "czech",
      "hungary",
      "serbia",
      "romania",
    ],
    aridFoodCountries = [
      "persia",
      "afghanistan",
      "saudi",
      "oman",
      "yemen",
      "egypt",
      "sudan",
      "libya",
      "algeria",
      "morocco",
      "iraq",
    ],
    tropicalFoodCountries = [
      "india",
      "indonesia",
      "vietnam",
      "burma",
      "malaya",
      "nigeria",
      "ghana",
      "kenya",
      "uganda",
      "congo",
      "brazil",
      "colombia",
      "venezuela",
      "philippines",
    ],
    foodFactor = aridFoodCountries.includes(p.country_id)
      ? 1.25
      : tropicalFoodCountries.includes(p.country_id)
        ? 1.1
        : coldFoodCountries.includes(p.country_id)
          ? 1.15
          : 1,
    dailyGrainConsumption = Math.max(1, (Number(p.population || 0) / 100000) * foodFactor),
    foodDays = Number(p.grain || 0) / dailyGrainConsumption,
    oilDaysDisplay = oilDays.toLocaleString("fa-IR", {
      maximumFractionDigits: 1,
      minimumFractionDigits: 1,
    });
  const buildingLines = owned.length
    ? owned
        .map((x) => {
          const label = buildingLabel(x.building_key);
          return label + " × " + fmt(x.level);
        })
        .join("\n")
    : "🏗️ هنوز ساختمانی ساخته نشده است.";
  const weaponLines = weapons.length
    ? weapons
        .map((w) => {
          const found = getCountryWeapons(p.country_id).find((x) => x[0] === w.weapon_key);
          return (
            "🛡️ " +
            (found?.[1] || weaponName(w.weapon_key, p.country_id)) +
            " × " +
            fmt(w.quantity) +
            " | سالم " +
            fmt(Number(w.quantity) - Number(w.damaged || 0)) +
            " | آسیب‌دیده " +
            fmt(w.damaged || 0)
          );
        })
        .join("\n")
    : "🛡️ انبار تسلیحات خالی است.";
  const statusMark =
    p.stability >= 75
      ? "🟢 باثبات"
      : p.stability >= 50
        ? "🟡 قابل کنترل"
        : p.stability >= 30
          ? "🟠 پرتنش"
          : "🔴 بحرانی";
  return `<blockquote><b>📊 گزارش ملی — ${c?.[1] || "کشور"}</b>
━━━━━━━━━━━━━━━━━━
🏳️ <b>کشور:</b> ${c?.[1] || "نامشخص"} | 👑 <b>فرمانروا:</b> ${p.ruler || p.display_name}
🏛️ <b>حکومت:</b> ${p.government || "نامشخص"}
${statusMark} <b>ثبات:</b> ${fmt(p.stability)}٪ | 👑 مشروعیت: ${fmt(p.legitimacy)}٪

<b>💰 اقتصاد و خزانه</b>
💵 موجودی خزانه: ${money(p.treasury)}
📈 درآمد روزانه: ${money(d.income + buildingIncome)}
   ├ 🧾 مالیات: ${money(d.tax)}
   ├ 🏭 تولید و تعرفه: ${money(d.production + d.tariff)}
   └ 🏗️ درآمد ساختمان‌ها: ${money(buildingIncome)}
🧾 مالیات: ${p.tax_rate}٪ | تعرفه: ${p.tariff}٪

<b>🏭 تولید و ذخایر کشور</b>
🏭 صنعت: ${fmt(p.industry)} | 🌾 کشاورزی: ${fmt(p.agriculture)}
🌾 غله: ${resourceAmount("grain", p.grain)} — حدود ${fmt(foodDays)} روز مصرف
🪨 زغال‌سنگ: ${resourceAmount("coal", p.coal)} | ⛓️ آهن: ${resourceAmount("iron", p.iron)} | 🧵 پارچه: ${resourceAmount("cloth", p.cloth)}
🪙 طلا: ${resourceAmount("gold_stock", p.gold_stock || 0)} | ⚡ برق: ${resourceAmount("electricity_stock", p.electricity_stock || 0)}
⛽ سوخت: ${resourceAmount("fuel_stock", p.fuel_stock || 0)} | 🛢️ نفت خام: ${resourceAmount("oil_stock", oilStock)}
   ├ تولید نفت خام: ${resourceAmount("oil_stock", d.oilProduction)} در روز
   ├ مصرف نفت خام: ${resourceAmount("oil_stock", d.oilConsumption)} در روز
   └ ذخیره نفت: ${oilDaysDisplay} روز
🧠 فناوری: ${fmt(p.technology)} | 🛤️ زیرساخت: ${fmt(p.infrastructure)}

<b>🏗️ دارایی‌ها و ساختمان‌ها</b>
${buildingLines}

<b>👥 جمعیت و خدمات عمومی</b>
👥 جمعیت: ${fmt(p.population)}
📚 آموزش: ${fmt(p.education)} | 🏥 سلامت: ${fmt(p.health)}


<b>🛡️ نیروهای مسلح</b>
🪖 نیروی زمینی: ${fmt(p.army)} واحد
✈️ نیروی هوایی: ${fmt(p.air_force || 0)} گروه (مقیاس بازی)
⚓ نیروی دریایی: ${fmt(p.navy)} واحد ناوگانی
🛡️ پدافند: ${fmt(p.air_defense || 0)} آتشبار
🎖️ روحیه: ${fmt(p.morale)}٪

<b>📦 انبار تسلیحات</b>
${weaponLines}

<b>⚠️ گزارش مدیریتی</b>
💵 درآمد دوره‌ای به خزانه افزوده می‌شود و برای خرید منابع در بازار قابل استفاده است.
${oilStock < oilNeed * 3 ? "🛢️ ذخیره نفت کمتر از سه روز است؛ واردات یا تولید را افزایش دهید." : "🟢 ذخیره نفت برای بیش از سه روز مصرف کافی است."}
${p.stability < 40 ? "⚠️ ثبات پایین است؛ احتمال ناآرامی را در نظر بگیرید." : "🟢 ثبات داخلی در محدوده قابل قبول است."}</blockquote>`;
}
const continentNames = {
  europe: "🌍 اروپا",
  asia: "🌏 آسیا",
  africa: "🌍 آفریقا",
  north_america: "🌎 آمریکای شمالی",
  south_america: "🌎 آمریکای جنوبی",
  oceania: "🌏 اقیانوسیه",
};
const continentSets = {
  europe:
    "ottoman germany russia austria britain france italy serbia bulgaria romania belgium netherlands portugal greece montenegro albania denmark sweden norway switzerland luxembourg ireland finland poland ukraine croatia czech slovakia hungary ireland_home iceland malta cyprus monaco liechtenstein san_marino vatican",
  asia: "persia japan china siam afghanistan korea vietnam philippines indonesia india russia_caucasus azerbaijan georgia armenia nepal bhutan oman yemen qatar kuwait bahrain uae saudi mongolia manchuria taiwan burma malaya cambodia laos persian_gulf libya iraq syria lebanon palestine kurdistan",
  africa:
    "ethiopia liberia egypt morocco south_africa tanzania namibia cameroon togo ghana nigeria kenya uganda sudan senegal algeria tunisia madagascar angola mozambique congo",
  north_america:
    "usa canada mexico cuba haiti dominican guatemala honduras el_salvador nicaragua costa_rica panama",
  south_america: "brazil argentina chile bolivia uruguay venezuela peru paraguay ecuador colombia",
  oceania: "australia new_zealand",
};
const continentOf = (id) =>
  Object.keys(continentSets).find((k) => continentSets[k].split(" ").includes(id)) || "asia";
const countryMenu = async (ctx, continent = "all", page = 0, editMode = false) => {
  const filtered = countries
    .filter((c) => continent === "all" || continentOf(c[0]) === continent)
    .sort((a, b) => a[1].localeCompare(b[1], "fa"));
  const size = 8,
    total = Math.max(1, Math.ceil(filtered.length / size)),
    p = Math.max(0, Math.min(page, total - 1)),
    items = filtered.slice(p * size, (p + 1) * size);
  const occupiedRows = (
    await pool.query(
      "SELECT country_id FROM game_players WHERE approved=TRUE AND country_id=ANY($1::text[])",
      [items.map((c) => c[0])],
    )
  ).rows;
  const occupied = new Set(occupiedRows.map((x) => x.country_id));
  const rows = items.map((c) => [
    {
      text: (occupied.has(c[0]) ? "🔒 " : "🌍 ") + c[1],
      callback_data: occupied.has(c[0]) ? "lockedcountry:" + c[0] : "c:" + c[0],
    },
  ]);
  const nav = [];
  if (p > 0) nav.push({ text: "⬅️ قبلی", callback_data: "cp:" + continent + ":" + (p - 1) });
  nav.push({
    text: "صفحه " + (p + 1) + "/" + total,
    callback_data: "pageinfo:" + (p + 1) + ":" + total,
  });
  if (p < total - 1)
    nav.push({ text: "بعدی ➡️", callback_data: "cp:" + continent + ":" + (p + 1) });
  rows.push(nav);
  rows.push([{ text: "🔎 جستجوی کشور", callback_data: "cs" }]);
  rows.push(
    [{ text: "↩️ قاره‌ها", callback_data: "start" }],
    [{ text: "لغو", callback_data: "m:main" }],
  );
  const title = continent === "all" ? "همه‌ی کشورها" : continentNames[continent];
  const text =
    "<b>مرحله ۱ از ۳ — انتخاب کشور</b>\n\nسناریو: سال ۱۹۱۴\nقاره: " +
    title +
    "\nکشورها: " +
    filtered.length +
    "\n\nکشور مورد نظر را انتخاب کنید:";
  if (editMode) await edit(ctx, text, playerK(rows));
  else await say(ctx, text, playerK(rows));
};
async function chooseCountry(ctx) {
  await say(
    ctx,
    "<b>مرحله ۱ از ۳ — انتخاب کشور</b>\n\nسناریوی تاریخی سال ۱۹۱۴. ابتدا قاره را انتخاب کنید یا در میان همه‌ی کشورها جستجو کنید:",
    playerK([
      [
        { text: continentNames.europe, callback_data: "cc:europe" },
        { text: continentNames.asia, callback_data: "cc:asia" },
      ],
      [
        { text: continentNames.africa, callback_data: "cc:africa" },
        { text: continentNames.north_america, callback_data: "cc:north_america" },
      ],
      [
        { text: continentNames.south_america, callback_data: "cc:south_america" },
        { text: continentNames.oceania, callback_data: "cc:oceania" },
      ],
      [{ text: "🌐 همه‌ی کشورها", callback_data: "cc:all" }],
      [{ text: "🔎 جستجوی کشور", callback_data: "cs" }],
      [{ text: "لغو", callback_data: "m:main" }],
    ]),
  );
}
const pendingCountrySearch = new Set();
const pendingTradeInput = new Map();
const pendingLetters = new Map();
const pendingAdminGrant = new Map();
const pendingRejectNotes = new Map();
const resourceNames = {
  grain: "غله",
  coal: "زغال‌سنگ",
  iron: "آهن",
  cloth: "پارچه",
  oil: "نفت خام",
  gold_stock: "طلا",
  cash: "دلار نقدی",
};
const resourceUnits = {
  grain: "تن",
  coal: "تن",
  iron: "تن",
  cloth: "طاقه",
  gold_stock: "گرم",
  electricity_stock: "مگاوات‌ساعت",
  fuel_stock: "تن",
  oil_stock: "بشکه",
};
const resourceAmount = (key, value) => fmtAsset(value) + " " + (resourceUnits[key] || "واحد");
const keyWords = {
  forward: "پیشرو",
  base: "پایگاه",
  foreign: "خارجی",
  operational: "عملیاتی",
  oil: "نفت",
  stock: "ذخیره",
  gold: "طلا",
  electricity: "برق",
  fuel: "سوخت",
  grain: "غله",
  coal: "زغال‌سنگ",
  iron: "آهن",
  cloth: "پارچه",
  cash: "وجه نقد",
  mine: "معدن",
  factory: "کارخانه",
  power: "نیروگاه",
  farm: "مزرعه",
  house: "مسکن",
  housing: "مسکونی",
  admin: "اداری",
  commercial: "تجاری",
  hotel: "هتل",
  highway: "بزرگراه",
  railway: "راه‌آهن",
  station: "ایستگاه",
  airport: "فرودگاه",
  port: "بندر",
  weapon: "تسلیحات",
  army: "ارتش",
  navy: "نیروی دریایی",
  air: "هوایی",
  repair: "تعمیر",
  alliance: "اتحاد",
  nonaggression: "عدم تعرض",
  trade: "تجاری",
  pact: "پیمان",
  ceasefire: "آتش‌بس",
  sanction: "تحریم",
  proposal: "پیشنهاد",
  neutral: "عادی",
};
const keyLabel = (value) => {
  const raw = String(value ?? "");
  if (!raw) return "نامشخص";
  return raw
    .split("_")
    .map((w) => keyWords[w] || w.replace(/\b[a-z]/g, (c) => c.toUpperCase()))
    .join(" ");
};
const resourceLabel = (value) => resourceNames[value] || keyLabel(value);
const resourceShortages = (row, costs) =>
  Object.entries(costs).filter(([resource, amount]) => Number(row?.[resource] || 0) < amount);
const resourceCostAssignments = (costs, firstParameter = 2) =>
  Object.keys(costs).map(
    (resource, index) =>
      resource + "=GREATEST(0," + resource + "-$" + (firstParameter + index) + ")",
  );
const resourceCostValues = (costs) => Object.values(costs);
const formatTradeQuantity = (resource, quantity) =>
  resource === "cash" ? money(quantity) : fmt(quantity);
const resourceCostDescription = (costs) =>
  Object.entries(costs)
    .map(([resource, amount]) => resourceLabel(resource) + " " + fmt(amount))
    .join("، ") || "بدون مصرف منابع";
const buildingLabel = (value) => {
  const item = storeItems().find((i) => i[0] === value);
  return item
    ? storeLabel(item)
    : { forward_base: "🌐 پایگاه عملیاتی خارجی" }[value] || "🏗️ " + keyLabel(value);
};
const weaponName = (value, countryId) =>
  getCountryWeapons(countryId).find((x) => x[0] === value)?.[1] ||
  Object.values(countryWeapons)
    .flat()
    .find((x) => x[0] === value)?.[1] ||
  keyLabel(value);

const storeEmoji = (id) =>
  ({
    gold_mine: "🪙",
    iron_mine: "⛓️",
    coal_mine: "🪨",
    oil_refinery: "🛢️",
    housing: "🏘️",
    admin: "🏛️",
    commercial: "🏬",
    hotel: "🏨",
    highway: "🛣️",
    railway: "🚆",
    station: "🚉",
    airport: "🛫",
    port: "⚓",
    wheat_farm: "🌾",
    plateau_farm: "🌱",
    grain_silo: "🏚️",
    coal_power: "⚡",
    hydro_power: "💧",
    oil_power: "🛢️",
    arms_factory: "🏭",
  })[id] || "🏗️";
const storeLabel = (x) =>
  storeEmoji(x[0]) + " " + x[1].replace(/^[\p{Emoji_Presentation}\uFE0F\s]+/u, "");
const weaponLabel = (w) =>
  (/ناو|زیردریایی|کشتی|دریایی/.test(w[1])
    ? "⚓ "
    : /توپ|پدافند/.test(w[1])
      ? "💣 "
      : /مسلسل/.test(w[1])
        ? "🔫 "
        : "🪖 ") + w[1];
const storeItemDetail = (x) =>
  (storeDetails[x[0]] || "📌 کاربرد و هزینه در توضیحات این کالا آمده است.") +
  "\n💵 درآمد نقدی پایه: " +
  money(storeIncomeDaily[x[0]] || 0) +
  " در هر روز بازی (هر نوبت سه‌ساعته یک‌هشتم این مبلغ؛ متناسب با سطح سازه).";
const militaryDetails = {
  army: "🪖 زمینی: واحد لشکر/تیپ برای دفاع و عملیات زمینی. مصرف ساخت: ۴۰ آهن، ۲۰ پارچه و ۵۰ غله؛ خزانه کسر نمی‌شود. نگهداری از بودجه محاسبه می‌شود. اعداد مقیاس بازی‌اند، نه شمار سرباز واقعی.",
  air: "✈️ هوایی: گروه هوایی برای پشتیبانی و برتری هوایی. مصرف ساخت: ۱۲۰ آهن، ۶۰ پارچه و ۲۰ سوخت؛ خزانه کسر نمی‌شود. نگهداری از بودجه محاسبه می‌شود. یک گروه نماینده چند هواپیما در مقیاس بازی است.",
  navy: "⚓ دریایی: واحد ناوگانی برای حفاظت مسیرهای آبراهی و قدرت دریایی. مصرف ساخت: ۶۰۰ آهن، ۳۰۰ زغال و ۱۰۰ سوخت؛ خزانه کسر نمی‌شود. نگهداری از بودجه محاسبه می‌شود. تعدادها مقیاس بازی‌اند.",
  defense:
    "🛡️ پدافند: آتشبار دفاع هوایی برای حفاظت از شهرها و تأسیسات. مصرف ساخت: ۸۰ آهن و ۵۰ زغال؛ خزانه کسر نمی‌شود. نگهداری از بودجه محاسبه می‌شود.",
};
const findStoreItem = (id) => storeItems().find((x) => x[0] === id);
const getCountryWeapons = (id) => countryWeapons[id] || [];
const weaponCategory = (w) =>
  /هواپیما|جنگنده|بالون|هوایی|هواگرد/.test(w[1])
    ? "air"
    : /ناو|زیردریایی|کشتی|دریایی/.test(w[1])
      ? "navy"
      : "land";
const weaponCategoryInfo = {
  land: { name: "🪖 نیروی زمینی", desc: "تفنگ، مسلسل و توپخانه‌ی زمینی" },
  air: { name: "✈️ نیروی هوایی", desc: "هواگردها و تجهیزات هوایی" },
  navy: { name: "⚓ نیروی دریایی", desc: "ناوها، زیردریایی‌ها و شناورهای جنگی" },
};
async function openStore(ctx) {
  await edit(
    ctx,
    "<b>🏪 فروشگاه کشور</b>\nساخت پروژه فقط مواد اولیه مصرف می‌کند؛ خزانه کسر نمی‌شود. ارزش مرجع برای مقایسه نمایش داده می‌شود.\nدسته را انتخاب کنید:",
    playerK([
      ...storeCats.map((c) => [{ text: c.name, callback_data: "shopcat:" + c.id }]),
      [{ text: "🛡️ تسلیحات مخصوص کشور", callback_data: "shopweapons" }],
      [{ text: "🏛️ بازگشت به دربار", callback_data: "m:n" }],
    ]),
  );
}
async function openStoreCategory(ctx, id) {
  const c = storeCats.find((x) => x.id === id);
  if (!c) return openStore(ctx);
  const rows = c.items.map((x) => [
    {
      text: "🏷️ " + storeLabel(x) + " · ارزش مرجع " + money(x[2]),
      callback_data: "shopdetail:" + x[0],
    },
  ]);
  rows.push([
    { text: "↩️ دسته‌ها", callback_data: "shop" },
    { text: "🏛️ دربار", callback_data: "m:n" },
  ]);
  await edit(
    ctx,
    "<b>" +
      c.name +
      "</b>\n\nابتدا نام و قیمت پروژه‌ها را ببینید. برای مشاهده‌ی کاربرد، اثر، مواد اولیه و هزینه‌های آن، پروژه را انتخاب کنید.\n\n💵 قیمت‌ها دلاری هستند.",
    playerK(rows),
  );
}

// Game balance for the 1914 setting: production is scaled for gameplay, not literal barrels.
const oilFields = {
  usa: { daily: 1000, reserves: 1000 * 365 * 30 },
  russia: { daily: 450, reserves: 450 * 365 * 30 },
  azerbaijan: { daily: 220, reserves: 220 * 365 * 30 },
  persia: { daily: 180, reserves: 180 * 365 * 30 },
  mexico: { daily: 160, reserves: 160 * 365 * 30 },
  romania: { daily: 100, reserves: 100 * 365 * 30 },
  austria: { daily: 90, reserves: 90 * 365 * 30 },
  indonesia: { daily: 130, reserves: 130 * 365 * 30 },
  burma: { daily: 30, reserves: 30 * 365 * 30 },
  egypt: { daily: 20, reserves: 20 * 365 * 30 },
  canada: { daily: 15, reserves: 15 * 365 * 30 },
  germany: { daily: 10, reserves: 10 * 365 * 30 },
  venezuela: { daily: 8, reserves: 8 * 365 * 30 },
  peru: { daily: 5, reserves: 5 * 365 * 30 },
};
const oilField = (id) => oilFields[id] || { daily: 0, reserves: 0 };
const oilStartingStock = (id) => Math.max(600, oilField(id).daily * 2);
bot.command("start", async (ctx) => {
  const p = await ensure(ctx);
  if (String(ctx.from.id) === ownerTelegramId) {
    await showAdminPanel(ctx);
    return;
  }
  if (p.approved) {
    await ctx.reply("به شاه شاهان بازگشتید. از دکمه‌های منوی پایین کشور را اداره کنید.", {
      reply_markup: nationReply(),
    });
    await say(ctx, "🏛️ دربار و کشور", nation());
    return;
  }
  await ctx.reply("منوی اصلی شاه شاهان — از دکمه‌های پایین استفاده کنید.", {
    reply_markup: mainReply(),
  });
  await say(
    ctx,
    "<b>شاه شاهان</b>\n\nبازی راهبرد و اداره‌ی کشور در جهان تاریخی سال ۱۹۱۴.\n\nبرای آغاز حکومت، کشور خود را انتخاب کنید.",
    playerK([[{ text: "📜 آغاز بازی", callback_data: "start" }]]),
  );
});
bot.command("admin", async (ctx) => {
  if (!(await internationalAllowed(ctx))) {
    await ctx.reply("⛔ این دستور فقط برای سازمان بین‌الملل است.");
    return;
  }
  await showAdminPanel(ctx);
});
bot.command("myid", async (ctx) => {
  await ctx.reply("Telegram ID: " + ctx.from.id);
});
bot.command("menu", async (ctx) => {
  await ensure(ctx);
  if (String(ctx.from.id) === ownerTelegramId) {
    await showAdminPanel(ctx);
    return;
  }
  await ctx.reply("منوی اصلی شاه شاهان — از دکمه‌های پایین استفاده کنید.", {
    reply_markup: mainReply(),
  });
  await say(ctx, "منوی اصلی شاه شاهان", main());
});
bot.command("status", async (ctx) => {
  if (String(ctx.from.id) === ownerTelegramId) {
    await showAdminPanel(ctx);
    return;
  }
  const p = await ready(ctx);
  if (p) await sendStatusReport(ctx, await status(p));
});
bot.command("help", async (ctx) => {
  await say(
    ctx,
    "<b>راهنمای بازی</b>\n۱) کشور را انتخاب و تأسیس کنید.\n۲) مالیات، تولید، خدمات و ارتش را از دربار اداره کنید.\n۳) هر سه ساعت درآمد کشور به خزانه اضافه و منابع بر اساس جمعیت، دارایی‌ها و جغرافیا مصرف می‌شوند؛ هزینه‌ی نقدی روزانه ندارید.\n۴) با دیگر فرمانروایان تجارت و پیمان برقرار کنید.",
    main(),
  );
});
bot.callbackQuery(/^shop$/, async (ctx) => {
  await ctx.answerCallbackQuery();
  const p = await ready(ctx);
  if (p) await openStore(ctx);
});
bot.callbackQuery(
  /^shopcat:(mining|buildings|transport|agriculture|energy|military)$/,
  async (ctx) => {
    await ctx.answerCallbackQuery();
    const p = await ready(ctx);
    if (p) await openStoreCategory(ctx, ctx.match[1]);
  },
);
bot.callbackQuery(/^shopweapons$/, async (ctx) => {
  await ctx.answerCallbackQuery();
  const p = await ready(ctx);
  if (!p) return;
  await edit(
    ctx,
    "<b>🛡️ صنایع و بازار تسلیحات</b>\n\nسلاح‌های بومی کشور در دسته‌ی مربوط تولید می‌شوند. سلاح خارجی فقط از کشورهایی که آن را در انبار دارند خریداری می‌شود.",
    playerK([
      [
        { text: "🪖 نیروی زمینی", callback_data: "weaponcat:land" },
        { text: "✈️ نیروی هوایی", callback_data: "weaponcat:air" },
      ],
      [{ text: "⚓ نیروی دریایی", callback_data: "weaponcat:navy" }],
      [{ text: "🛒 خرید از کشورهای دیگر", callback_data: "weaponmarket" }],
      [{ text: "📦 عرضه‌ی سلاح از انبار", callback_data: "weaponlist" }],
      [{ text: "🏭 کارخانه تسلیحات", callback_data: "shopdetail:arms_factory" }],
      [{ text: "↩️ فروشگاه", callback_data: "shop" }],
    ]),
  );
});
bot.callbackQuery(/^weaponcat:(land|air|navy)$/, async (ctx) => {
  await ctx.answerCallbackQuery();
  const p = await ready(ctx);
  if (!p) return;
  const cat = ctx.match[1],
    list = getCountryWeapons(p.country_id).filter((w) => weaponCategory(w) === cat),
    rows = list.map((w) => [
      { text: weaponLabel(w) + " — " + money(w[2]), callback_data: "weaponinfo:" + w[0] },
    ]);
  if (!rows.length)
    rows.push([
      { text: "📭 سلاح بومی قابل تولید در این دسته ثبت نشده است.", callback_data: "noop" },
    ]);
  rows.push([{ text: "↩️ دسته‌های تسلیحاتی", callback_data: "shopweapons" }]);
  await edit(
    ctx,
    "<b>" +
      weaponCategoryInfo[cat].name +
      "</b>\n\n" +
      weaponCategoryInfo[cat].desc +
      "\n\nفقط سلاح‌های بومی ثبت‌شده برای کشور شما در اینجا قابل تولید هستند.",
    playerK(rows),
  );
});
bot.callbackQuery(/^shopdetail:([a-z_]+)$/, async (ctx) => {
  await ctx.answerCallbackQuery();
  const p = await ready(ctx);
  if (!p) return;
  const item = findStoreItem(ctx.match[1]);
  if (!item) {
    await say(ctx, "این پروژه در فروشگاه نیست.");
    return;
  }
  const materials =
    Object.entries(item[3])
      .map(([r, n]) => resourceNames[r] + ": " + fmt(n))
      .join("، ") || "مواد اضافی ندارد";
  const cat = storeCats.find((c) => c.items.some((x) => x[0] === item[0]));
  await edit(
    ctx,
    "<b>🏗️ " +
      storeLabel(item) +
      "</b>\n\n🏷️ <b>ارزش مرجع:</b> " +
      money(item[2]) +
      "\n📖 <b>کاربرد:</b> " +
      storeItemDetail(item) +
      "\n📈 <b>اثر/تولید:</b> " +
      item[4] +
      "\n🧱 <b>مواد اولیه:</b> " +
      materials +
      "\n🔧 <b>هزینه‌های دوره‌ای:</b> پس از ساخت در گزارش مالی و وضعیت کشور محاسبه می‌شود.\n\nبا زدن دکمه‌ی تأیید، فقط مواد اولیه از انبار کم می‌شود؛ خزانه تغییری نمی‌کند.",
    playerK([
      [{ text: "✅ تأیید ساخت · بدون پرداخت نقدی", callback_data: "shopbuy:" + item[0] }],
      [{ text: "↩️ بازگشت به فهرست", callback_data: "shopcat:" + (cat?.id || "buildings") }],
      [{ text: "🏪 فروشگاه", callback_data: "shop" }],
    ]),
  );
});
bot.callbackQuery(/^shopbuy:([a-z_]+)$/, async (ctx) => {
  await ctx.answerCallbackQuery();
  const p = await ready(ctx);
  if (!p) return;
  const item = findStoreItem(ctx.match[1]);
  if (!item) {
    await say(ctx, "این کالا در فروشگاه نیست.", nation());
    return;
  }
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const row = (
      await client.query(
        "SELECT treasury,grain,coal,iron,cloth,oil_stock FROM game_players WHERE telegram_id=$1 FOR UPDATE",
        [ctx.from.id],
      )
    ).rows[0];
    const shortage = resourceShortages(row, item[3]);
    if (shortage.length) {
      await client.query("ROLLBACK");
      await say(
        ctx,
        "مواد اولیه برای ساخت کافی نیست.\n" +
          (shortage.length
            ? "کمبود: " +
              shortage
                .map(([r, n]) => resourceNames[r] + " " + fmt(n - Number(row[r] || 0)))
                .join("، ")
            : "موجودی پول کافی نیست."),
        playerK([
          [{ text: "🏪 فروشگاه", callback_data: "shop" }],
          [{ text: "🏛️ دربار", callback_data: "m:n" }],
        ]),
      );
      return;
    }
    const sets = [],
      args = [ctx.from.id];
    let idx = 2;
    for (const [r, n] of Object.entries(item[3])) {
      sets.push(r + "=" + r + "-$" + idx);
      args.push(n);
      idx++;
    }
    await client.query("UPDATE game_players SET " + sets.join(",") + " WHERE telegram_id=$1", args);
    await client.query(
      "INSERT INTO game_buildings(telegram_id,building_key,level) VALUES($1,$2,1) ON CONFLICT(telegram_id,building_key) DO UPDATE SET level=game_buildings.level+1",
      [ctx.from.id, item[0]],
    );
    await client.query(
      "UPDATE game_players SET population=population+$2,infrastructure=infrastructure+$3 WHERE telegram_id=$1",
      [
        ctx.from.id,
        item[0] === "housing" ? 1000 : 0,
        item[0] === "highway" ? 2 : item[0] === "railway" ? 3 : 0,
      ],
    );
    await client.query(
      "INSERT INTO game_ledger(telegram_id,description,amount,balance) VALUES($1,$2,$3,$4)",
      [ctx.from.id, "ساخت " + item[1] + " (هزینه منابع)", 0, Number(row.treasury)],
    );
    await client.query("COMMIT");
    await edit(
      ctx,
      "<b>✅ پروژه ساخته شد</b>\n\n🏗️ " +
        storeLabel(item) +
        "\n📖 " +
        storeItemDetail(item) +
        "\n\n📈 اثر ثبت‌شده: " +
        item[4] +
        "\n💵 پرداخت نقدی: صفر (طبق قواعد اقتصاد بازی)" +
        "\n🧱 مواد مصرف‌شده: " +
        (Object.entries(item[3])
          .map(([r, n]) => resourceNames[r] + ": " + fmt(n))
          .join("، ") || "مواد اضافی ندارد") +
        "\n💰 خزانه تغییر نکرد: " +
        money(Number(row.treasury)) +
        "\n\n🔧 هزینه‌های نگهداری/درآمد دوره‌ای در بخش وضعیت کشور و گزارش مالی قابل مشاهده است.",
      playerK([
        [
          {
            text: "🏪 ادامه ساخت",
            callback_data:
              "shopcat:" + storeCats.find((c) => c.items.some((x) => x[0] === item[0])).id,
          },
        ],
        [{ text: "🛡️ تسلیحات", callback_data: "shopweapons" }],
        [{ text: "🏛️ دربار", callback_data: "m:n" }],
      ]),
    );
  } catch (e) {
    await client.query("ROLLBACK");
    throw e;
  } finally {
    client.release();
  }
});
bot.callbackQuery(/^weaponlist$/, async (ctx) => {
  await ctx.answerCallbackQuery();
  const p = await ready(ctx);
  if (!p) return;
  const r = await pool.query(
    "SELECT weapon_key,quantity,damaged FROM game_weapon_stock WHERE telegram_id=$1 AND quantity>COALESCE(damaged,0) ORDER BY weapon_key",
    [ctx.from.id],
  );
  const list = getCountryWeapons(p.country_id),
    rows = r.rows
      .map((x) => {
        const w =
          list.find((z) => z[0] === x.weapon_key) ||
          Object.values(countryWeapons)
            .flat()
            .find((z) => z[0] === x.weapon_key);
        return w
          ? [
              {
                text:
                  weaponLabel(w) +
                  " ×" +
                  (Number(x.quantity) - Number(x.damaged || 0)) +
                  " سالم · عرضه یک واحد",
                callback_data: "weaponoffer:" + x.weapon_key,
              },
            ]
          : null;
      })
      .filter(Boolean);
  if (!rows.length) rows.push([{ text: "📭 انبار تسلیحات شما خالی است.", callback_data: "noop" }]);
  rows.push([{ text: "↩️ بازار تسلیحات", callback_data: "shopweapons" }]);
  await edit(
    ctx,
    "<b>📦 عرضه‌ی تسلیحات از انبار</b>\n\nبا انتخاب هر سلاح، یک واحد از انبار برای فروش عرضه می‌شود. قیمت فروش ۱۲۵٪ قیمت پایه‌ی تولید است و پس از معامله به خزانه‌ی شما واریز می‌شود.",
    playerK(rows),
  );
});
bot.callbackQuery(/^weaponoffer:([a-z0-9_]+)$/, async (ctx) => {
  await ctx.answerCallbackQuery();
  const p = await ready(ctx);
  if (!p) return;
  const key = ctx.match[1],
    w = Object.values(countryWeapons)
      .flat()
      .find((z) => z[0] === key);
  if (!w) {
    await say(ctx, "سلاح معتبر نیست.");
    return;
  }
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const stock = (
      await client.query(
        "SELECT quantity,damaged FROM game_weapon_stock WHERE telegram_id=$1 AND weapon_key=$2 FOR UPDATE",
        [ctx.from.id, key],
      )
    ).rows[0];
    if (!stock || Number(stock.quantity) - Number(stock.damaged || 0) < 1) {
      await client.query("ROLLBACK");
      await say(ctx, "این سلاح در انبار شما موجود نیست.");
      return;
    }
    const price = Math.round(Number(w[2]) * 1.25);
    await client.query(
      "UPDATE game_weapon_stock SET quantity=quantity-1 WHERE telegram_id=$1 AND weapon_key=$2",
      [ctx.from.id, key],
    );
    await client.query(
      "INSERT INTO game_weapon_market(seller_id,weapon_key,quantity,unit_price) VALUES($1,$2,1,$3)",
      [ctx.from.id, key, price],
    );
    await client.query("COMMIT");
    await say(
      ctx,
      "📨 یک واحد " + weaponLabel(w) + " با قیمت " + money(price) + " برای فروش عرضه شد.",
      playerK([
        [{ text: "🛒 مشاهده‌ی بازار", callback_data: "weaponmarket" }],
        [{ text: "📦 انبار", callback_data: "weaponlist" }],
      ]),
    );
  } catch (e) {
    await client.query("ROLLBACK");
    throw e;
  } finally {
    client.release();
  }
});
bot.callbackQuery(/^weaponmarket$/, async (ctx) => {
  await ctx.answerCallbackQuery();
  const p = await ready(ctx);
  if (!p) return;
  const r = await pool.query(
    "SELECT m.id,m.seller_id,m.weapon_key,m.quantity,m.unit_price,g.country_id,g.display_name FROM game_weapon_market m JOIN game_players g ON g.telegram_id=m.seller_id WHERE m.status='open' AND m.seller_id<>$1 AND g.approved=TRUE AND g.country_id IS NOT NULL ORDER BY m.created_at LIMIT 30",
    [ctx.from.id],
  );
  const rows = r.rows
    .map((x) => {
      const w = Object.values(countryWeapons)
        .flat()
        .find((z) => z[0] === x.weapon_key);
      return w
        ? [
            {
              text:
                weaponLabel(w) +
                " · " +
                (country(x.country_id)?.[1] || x.display_name) +
                " · " +
                money(x.unit_price),
              callback_data: "weaponmarketbuy:" + x.id,
            },
          ]
        : null;
    })
    .filter(Boolean);
  if (!rows.length)
    rows.push([{ text: "📭 فعلاً سلاحی برای خرید عرضه نشده است.", callback_data: "noop" }]);
  rows.push(
    [{ text: "📦 عرضه از انبار خود", callback_data: "weaponlist" }],
    [{ text: "↩️ تسلیحات", callback_data: "shopweapons" }],
  );
  await edit(
    ctx,
    "<b>🛒 بازار بین‌المللی تسلیحات</b>\n\nسلاح‌های عرضه‌شده توسط دیگر کشورها را بخرید. مبلغ معامله مستقیم به خزانه‌ی فروشنده واریز می‌شود.",
    playerK(rows),
  );
});
bot.callbackQuery(/^weaponmarketbuy:(\d+)$/, async (ctx) => {
  await ctx.answerCallbackQuery();
  const p = await ready(ctx);
  if (!p) return;
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const offer = (
      await client.query(
        "SELECT * FROM game_weapon_market WHERE id=$1 AND status='open' FOR UPDATE",
        [Number(ctx.match[1])],
      )
    ).rows[0];
    if (!offer || Number(offer.seller_id) === Number(ctx.from.id)) {
      await client.query("ROLLBACK");
      await say(ctx, "این عرضه دیگر فعال نیست.");
      return;
    }
    const buyer = (
      await client.query(
        "SELECT treasury,country_id FROM game_players WHERE telegram_id=$1 FOR UPDATE",
        [ctx.from.id],
      )
    ).rows[0];
    if (!buyer || Number(buyer.treasury) < Number(offer.unit_price)) {
      await client.query("ROLLBACK");
      await say(ctx, "خزانه برای خرید این سلاح کافی نیست.");
      return;
    }
    const seller = (
      await client.query("SELECT treasury FROM game_players WHERE telegram_id=$1 FOR UPDATE", [
        offer.seller_id,
      ])
    ).rows[0];
    await client.query("UPDATE game_players SET treasury=treasury-$2 WHERE telegram_id=$1", [
      ctx.from.id,
      offer.unit_price,
    ]);
    await client.query("UPDATE game_players SET treasury=treasury+$2 WHERE telegram_id=$1", [
      offer.seller_id,
      offer.unit_price,
    ]);
    await client.query(
      "INSERT INTO game_weapon_stock(telegram_id,weapon_key,quantity) VALUES($1,$2,$3) ON CONFLICT(telegram_id,weapon_key) DO UPDATE SET quantity=game_weapon_stock.quantity+EXCLUDED.quantity",
      [ctx.from.id, offer.weapon_key, offer.quantity],
    );
    await client.query("UPDATE game_weapon_market SET status='sold' WHERE id=$1", [offer.id]);
    const w = Object.values(countryWeapons)
      .flat()
      .find((z) => z[0] === offer.weapon_key);
    await client.query(
      "INSERT INTO game_ledger(telegram_id,description,amount,balance) VALUES($1,$2,$3,$4)",
      [
        ctx.from.id,
        "خرید سلاح از کشور دیگر: " + (w?.[1] || offer.weapon_key),
        -Number(offer.unit_price),
        Number(buyer.treasury) - Number(offer.unit_price),
      ],
    );
    await client.query(
      "INSERT INTO game_ledger(telegram_id,description,amount,balance) VALUES($1,$2,$3,$4)",
      [
        offer.seller_id,
        "فروش سلاح به کشور دیگر: " + (w?.[1] || offer.weapon_key),
        Number(offer.unit_price),
        Number(seller.treasury) + Number(offer.unit_price),
      ],
    );
    await client.query("COMMIT");
    await say(
      ctx,
      "✅ خرید انجام شد.\n\nسلاح به انبار تسلیحات شما اضافه شد.\nپرداخت: " +
        money(offer.unit_price) +
        "\nخزانه‌ی شما: " +
        money(Number(buyer.treasury) - Number(offer.unit_price)),
      playerK([
        [{ text: "🛒 بازار تسلیحات", callback_data: "weaponmarket" }],
        [{ text: "🛡️ تسلیحات", callback_data: "shopweapons" }],
      ]),
    );
  } catch (e) {
    await client.query("ROLLBACK");
    throw e;
  } finally {
    client.release();
  }
});
bot.callbackQuery(/^weaponinfo:([a-z0-9_]+)$/, async (ctx) => {
  await ctx.answerCallbackQuery();
  const p = await ready(ctx);
  if (!p) return;
  const w = getCountryWeapons(p.country_id).find((x) => x[0] === ctx.match[1]);
  if (!w) {
    await say(ctx, "این سلاح برای کشور شما تعریف نشده است.");
    return;
  }
  const use = /ناو|زیردریایی|کشتی/.test(w[1])
    ? "قدرت دریایی و کنترل آبراه‌ها"
    : /توپ/.test(w[1])
      ? "پشتیبانی آتش زمینی"
      : /مسلسل/.test(w[1])
        ? "آتش پشتیبانی و دفاع موضعی"
        : "تجهیز نیروهای زمینی";
  await edit(
    ctx,
    "<b>🛡️ " +
      weaponLabel(w) +
      "</b>\n\n🏷️ <b>ارزش مرجع بازار:</b> " +
      money(w[2]) +
      "\n📌 <b>کاربرد:</b> " +
      use +
      "\n🏭 <b>پیش‌نیاز:</b> کارخانه تسلیحات فعال\n📦 <b>محل تحویل:</b> انبار تسلیحات کشور\n🔧 <b>نگهداری:</b> تجهیزات مصرف‌شده در نیروها هزینه نگهداری دارند؛ موجودی انبار به‌تنهایی نیروی فعال محسوب نمی‌شود.\n\nبرای تولید یک واحد، تأیید کنید.",
    playerK([
      [{ text: "✅ تولید با مصرف منابع", callback_data: "weaponbuy:" + w[0] }],
      [{ text: "↩️ فهرست تسلیحات", callback_data: "shopweapons" }],
    ]),
  );
});
bot.callbackQuery(/^weaponbuy:([a-z0-9_]+)$/, async (ctx) => {
  await ctx.answerCallbackQuery();
  const p = await ready(ctx);
  if (!p) return;
  const w = getCountryWeapons(p.country_id).find((x) => x[0] === ctx.match[1]);
  if (!w) {
    await say(ctx, "این سلاح برای کشور شما تعریف نشده است.", nation());
    return;
  }
  const costs = weaponResourceCosts(w),
    client = await pool.connect();
  try {
    await client.query("BEGIN");
    const row = (
        await client.query(
          "SELECT treasury,iron,coal,cloth,fuel_stock FROM game_players WHERE telegram_id=$1 FOR UPDATE",
          [ctx.from.id],
        )
      ).rows[0],
      factory = (
        await client.query(
          "SELECT level FROM game_buildings WHERE telegram_id=$1 AND building_key='arms_factory' FOR UPDATE",
          [ctx.from.id],
        )
      ).rows[0];
    if (!factory || Number(factory.level) < 1) {
      await client.query("ROLLBACK");
      await say(
        ctx,
        "برای تولید سلاح ابتدا کارخانه تسلیحات بسازید.",
        playerK([
          [{ text: "🏭 ساخت کارخانه", callback_data: "shopbuy:arms_factory" }],
          [{ text: "↩️ تسلیحات", callback_data: "shopweapons" }],
        ]),
      );
      return;
    }
    const shortage = resourceShortages(row, costs);
    if (shortage.length) {
      await client.query("ROLLBACK");
      await say(
        ctx,
        "مواد اولیه برای تولید کافی نیست: " +
          resourceCostDescription(Object.fromEntries(shortage)) +
          ".",
        nation(),
      );
      return;
    }
    await client.query(
      "UPDATE game_players SET " +
        resourceCostAssignments(costs).join(",") +
        " WHERE telegram_id=$1",
      [ctx.from.id, ...resourceCostValues(costs)],
    );
    await client.query(
      "INSERT INTO game_weapon_stock(telegram_id,weapon_key,quantity) VALUES($1,$2,1) ON CONFLICT(telegram_id,weapon_key) DO UPDATE SET quantity=game_weapon_stock.quantity+1",
      [ctx.from.id, w[0]],
    );
    await client.query(
      "INSERT INTO game_ledger(telegram_id,description,amount,balance) VALUES($1,$2,$3,$4)",
      [ctx.from.id, "تولید " + w[1] + " (هزینه منابع)", 0, Number(row.treasury)],
    );
    await client.query("COMMIT");
    await edit(
      ctx,
      "🛡️ یک واحد " +
        weaponLabel(w) +
        " به انبار تسلیحات افزوده شد.\nمواد مصرف‌شده: " +
        resourceCostDescription(costs) +
        "\nخزانه تغییر نکرد: " +
        money(Number(row.treasury)),
      playerK([
        [{ text: "🛡️ ادامه تسلیحات", callback_data: "shopweapons" }],
        [{ text: "🏛️ دربار", callback_data: "m:n" }],
      ]),
    );
  } catch (e) {
    await client.query("ROLLBACK");
    throw e;
  } finally {
    client.release();
  }
});

bot.callbackQuery(/^start$/, async (ctx) => {
  await ctx.answerCallbackQuery();
  await chooseCountry(ctx);
});
bot.callbackQuery(
  /^cc:(all|europe|asia|africa|north_america|south_america|oceania)$/,
  async (ctx) => {
    await ctx.answerCallbackQuery();
    await countryMenu(ctx, ctx.match[1], 0, true);
  },
);
bot.callbackQuery(
  /^cp:(all|europe|asia|africa|north_america|south_america|oceania):(\d+)$/,
  async (ctx) => {
    await ctx.answerCallbackQuery();
    await countryMenu(ctx, ctx.match[1], Number(ctx.match[2]), true);
  },
);
bot.callbackQuery(/^cs$/, async (ctx) => {
  await ctx.answerCallbackQuery();
  pendingCountrySearch.add(ctx.from.id);
  await ctx.reply(
    "🔎 <b>جستجوی کشور</b>\n\nنام کشور یا بخشی از نام آن را ارسال کنید. برای لغو، /cancel را بفرستید.",
    { parse_mode: "HTML", reply_markup: { force_reply: true, selective: true } },
  );
});
bot.callbackQuery(/^noop$/, async (ctx) => {
  await ctx.answerCallbackQuery();
});
bot.command("cancel", async (ctx) => {
  pendingCountrySearch.delete(ctx.from.id);
  pendingTradeInput.delete(ctx.from.id);
  pendingLetters.delete(ctx.from.id);
  await say(ctx, "عملیات جاری لغو شد.", main());
});
bot.on("message:text", async (ctx) => {
  const letterState = pendingLetters.get(ctx.from.id);
  if (letterState?.step === "text") {
    const text = String(ctx.message.text || "").trim();
    if (!text || text.length > 3000) {
      await ctx.reply("متن باید بین ۱ تا ۳۰۰۰ نویسه باشد؛ دوباره ارسال کنید.");
      return;
    }
    letterState.text = text;
    letterState.step = "confirm";
    pendingLetters.set(ctx.from.id, letterState);
    const preview =
      letterState.kind === "public"
        ? "<b>پیش‌نمایش نامه سرگشاده</b>\n\n" +
          "<b>خطاب:</b> سازمان بین‌الملل و همه کشورها\n" +
          "<b>فرستنده:</b> " +
          escapeNewsHtml(letterState.countryName) +
          "\n\n<blockquote>" +
          escapeNewsHtml(text) +
          "</blockquote>"
        : "<b>پیش‌نمایش پیام محرمانه دیپلماتیک</b>\n\n" +
          "<b>گیرنده:</b> " +
          escapeNewsHtml(letterState.targetCountry) +
          "\n\n<blockquote>" +
          escapeNewsHtml(text) +
          "</blockquote>";
    await ctx.reply(preview, {
      parse_mode: "HTML",
      reply_markup: playerK([
        [{ text: "✅ تأیید و ارسال", callback_data: "letter:confirm" }],
        [{ text: "❌ انصراف", callback_data: "letter:cancel" }],
      ]),
    });
    return;
  }
  const rejection = pendingRejectNotes.get(ctx.from.id);
  if (rejection) {
    const note = String(ctx.message.text || "")
      .trim()
      .slice(0, 500);
    if (!note) {
      await ctx.reply("توضیح خالی است؛ لطفاً توضیح کوتاهی ارسال کنید.");
      return;
    }
    pendingRejectNotes.delete(ctx.from.id);
    await finalizeCountryRejection(ctx, rejection.requestId, rejection.reason, note);
    return;
  }
  if (await handleChannelAdminText(ctx, { ownerTelegramId, pool, bot })) return;
  if (
    await handleLoanAdminText(ctx, { ownerTelegramId, money, getEconomyScale: () => economyScale })
  )
    return;
  const menuText = ctx.message.text.trim();
  if (String(ctx.from.id) === String(ownerTelegramId)) {
    const grant = pendingAdminGrant.get(ctx.from.id);
    if (grant && grant.step === "player") {
      const targetId = menuText.replace(/[\s,٬]/g, "");
      if (!/^\d{5,20}$/.test(targetId)) {
        await ctx.reply(
          "لطفاً شناسه عددی تلگرام بازیکن را ارسال کنید؛ یا برای لغو دکمه لغو را بزنید.",
        );
        return;
      }
      const target = (
        await pool.query(
          "SELECT telegram_id,display_name,country_id,approved FROM game_players WHERE telegram_id=$1",
          [targetId],
        )
      ).rows[0];
      if (!target) {
        await ctx.reply("بازیکنی با این شناسه در بازی ثبت نشده است. شناسه را دوباره بفرستید.");
        return;
      }
      if (!target.approved) {
        await ctx.reply("این بازیکن هنوز کشور تأییدشده ندارد؛ ابتدا درخواست کشورش را تأیید کنید.");
        return;
      }
      grant.targetId = String(target.telegram_id);
      grant.targetName = target.display_name || "بازیکن";
      grant.countryId = target.country_id;
      grant.step = "resource";
      pendingAdminGrant.set(ctx.from.id, grant);
      await ctx.reply(
        "📦 اعطای منابع به " +
          grant.targetName +
          "\n🆔 " +
          grant.targetId +
          "\n🌐 " +
          (country(target.country_id)?.[1] || "کشور") +
          "\n\nنوع منبع را انتخاب کنید:",
        {
          reply_markup: playerK([
            [
              { text: "🌾 غله (تن)", callback_data: "intlgrantresource:grain" },
              { text: "🪨 زغال‌سنگ (تن)", callback_data: "intlgrantresource:coal" },
            ],
            [
              { text: "⛓️ آهن (تن)", callback_data: "intlgrantresource:iron" },
              { text: "🧵 پارچه (طاقه)", callback_data: "intlgrantresource:cloth" },
            ],
            [
              { text: "🛢️ نفت خام (بشکه)", callback_data: "intlgrantresource:oil_stock" },
              { text: "🪙 طلا (گرم)", callback_data: "intlgrantresource:gold_stock" },
            ],
            [
              {
                text: "⚡ برق (مگاوات‌ساعت)",
                callback_data: "intlgrantresource:electricity_stock",
              },
              { text: "⛽ سوخت (تن)", callback_data: "intlgrantresource:fuel_stock" },
            ],
            [{ text: "💵 خزانه (میلیون دلار)", callback_data: "intlgrantresource:cash" }],
            [{ text: "لغو", callback_data: "intlgrantcancel" }],
          ]),
        },
      );
      return;
    }
    if (grant && grant.step === "amount") {
      const amount = Number(menuText.replace(/[\s,٬]/g, ""));
      if (
        !Number.isFinite(amount) ||
        amount <= 0 ||
        (grant.resource !== "cash" && !Number.isSafeInteger(amount))
      ) {
        await ctx.reply("مقدار باید عدد مثبت باشد؛ منابع غیرپولی را به‌صورت عدد صحیح وارد کنید.");
        return;
      }
      grant.amount = amount;
      grant.step = "confirm";
      pendingAdminGrant.set(ctx.from.id, grant);
      const unit =
        grant.resource === "cash" ? "میلیون دلار" : resourceUnits[grant.resource] || "واحد";
      await ctx.reply(
        "🔎 تأیید اعطای منابع\n👤 " +
          grant.targetName +
          "\n🆔 " +
          grant.targetId +
          "\n🌐 " +
          (country(grant.countryId)?.[1] || "کشور") +
          "\n📦 " +
          (grant.resource === "cash" ? "خزانه" : resourceNames[grant.resource] || grant.resource) +
          "\n🔢 مقدار: " +
          (grant.resource === "cash"
            ? amount.toLocaleString("fa-IR", { maximumFractionDigits: 1 })
            : fmt(amount)) +
          " " +
          unit +
          "\n\nآیا این اعطا انجام شود؟",
        {
          reply_markup: playerK([
            [
              { text: "✅ تأیید و اعطا", callback_data: "intlgrantconfirm" },
              { text: "❌ لغو", callback_data: "intlgrantcancel" },
            ],
          ]),
        },
      );
      return;
    }
  }
  if (String(ctx.from.id) === ownerTelegramId) {
    if (
      menuText === "🌐 پنل سازمان بین‌الملل" ||
      menuText === "🏛️ پنل مدیریت" ||
      menuText === "🏠 منوی اصلی" ||
      menuText === "📊 وضعیت"
    ) {
      await showAdminPanel(ctx);
      return;
    }
    if (menuText === "🪪 درخواست‌های کشور") {
      await ctx.reply("درخواست‌های کشور:", {
        reply_markup: playerK([
          [{ text: "🪪 باز کردن درخواست‌ها", callback_data: "intlrequests" }],
        ]),
      });
      return;
    }
    if (menuText === "🔍 بازرسی") {
      await ctx.reply("بازرسی کشورها:", {
        reply_markup: playerK([[{ text: "🔍 فهرست بازیکنان", callback_data: "intlplayers" }]]),
      });
      return;
    }
    if (menuText === "💳 وام‌دهی") {
      await ctx.reply("وام‌دهی:", {
        reply_markup: playerK([[{ text: "💳 دفتر وام‌ها", callback_data: "intlloans" }]]),
      });
      return;
    }
    if (menuText === "📦 افزودن منابع") {
      await ctx.reply("افزودن منابع:", {
        reply_markup: playerK([[{ text: "📦 انتخاب کشور", callback_data: "intlresources" }]]),
      });
      return;
    }
  }
  if (menuText === "🏛️ دربار و کشور") {
    const p = await ready(ctx);
    if (p) {
      await ctx.reply("دربار و کشور — دکمه‌های پایین را برای ورود به بخش‌ها بزنید.", {
        reply_markup: nationReply(),
      });
      await say(ctx, "🏛️ دربار و کشور", nation());
    }
    return;
  }
  if (menuText === "🏪 فروشگاه") {
    const p = await ready(ctx);
    if (p) await openStore(ctx);
    return;
  }
  if (menuText === "🏠 منوی اصلی") {
    if (String(ctx.from.id) === ownerTelegramId) {
      await ctx.reply("منوی سازمان بین‌الملل", { reply_markup: adminReply() });
      await showAdminPanel(ctx);
      return;
    }
    await ctx.reply("منوی اصلی شاه شاهان", { reply_markup: mainReply() });
    await say(ctx, "منوی اصلی شاه شاهان", main());
    return;
  }
  if (menuText === "📚 راهنما") {
    await ctx.reply(
      "راهنمای شاه شاهان\n۱) کشور را انتخاب و تأسیس کنید.\n۲) اقتصاد و خدمات را از دربار اداره کنید.\n۳) هر سه ساعت تسویه‌ی مالی انجام می‌شود.\n۴) با دیگر کشورها تجارت و پیمان برقرار کنید.",
      { parse_mode: "HTML", reply_markup: mainReply() },
    );
    return;
  }
  if (menuText === "📜 تسویه‌ی نوبت") {
    const p = await ready(ctx);
    if (p) {
      const result = await settleOne(ctx.from.id);
      await ctx.reply(
        result
          ? `📜 تسویه‌ی نوبت\nتعداد: ${result.ticks}\nدرآمد سازه‌ها: ${money(result.buildingIncome)}\nتغییر خزانه: ${money(result.net)}\nمانده: ${money(result.balance)}`
          : "هنوز زمان تسویه‌ی سه‌ساعته نرسیده است.",
        { reply_markup: nationReply() },
      );
    }
    return;
  }
  const menuMap = {
    "📊 وضعیت": "status",
    "📊 وضعیت کشور": "status",
    "💰 خزانه": "money",
    "🧾 مالیات": "tax",
    "🏭 تولید": "industry",
    "👥 جمعیت": "people",
    "🛡️ ارتش": "army",
    "🤝 دیپلماسی": "diplomacy",
    "🛒 تجارت و بورس": "stocks",
    "🛒 بورس و تجارت": "stocks",
    "⚙️ تنظیمات": "settings",
    "🎯 ستاد توسعه و اقدامات راهبردی": "strategy",
  };
  if (menuMap[menuText]) {
    const p = await ready(ctx);
    if (!p) return;
    const k = menuMap[menuText];
    if (k === "strategy") {
      await ctx.reply(
        "<b>🎯 ستاد توسعه و اقدامات راهبردی</b>\n\nاقدامات راهبردی کشور را انتخاب کنید.",
        { parse_mode: "HTML", reply_markup: strategicMenu() },
      );
      return;
    }
    if (k === "status") {
      await sendStatusReport(ctx, await status(p), nationReply());
      return;
    }
    if (k === "money") {
      const d = calcEconomy(p, economyScale);
      await ctx.reply(
        `<blockquote><b>💰 خزانه‌داری امپراتوری</b>\n━━━━━━━━━━━━━━━━━━━━\n🏦 <b>موجودی فعلی خزانه</b>\n${money(p.treasury)}\n\n📈 <b>درآمد روزانه قابل دریافت</b>\n${money(d.income)}\n━━━━━━━━━━━━━━━━━━━━\n🏛️ <b>موارد مصرف خزانه</b>\n• ساخت و توسعه ساختمان‌ها\n• ارتقای زیرساخت و کشور\n• خرید منابع و تجهیزات\n\nℹ️ هزینه نقدی روزانه ثابت وجود ندارد؛ مصرف منابع بر اساس جمعیت و دارایی‌ها محاسبه می‌شود.</blockquote>`,
        { parse_mode: "HTML", reply_markup: nationReply() },
      );
      await ctx.reply("دفتر حساب:", {
        reply_markup: playerK([[{ text: "📒 دفتر حساب", callback_data: "ledger" }]]),
      });
      return;
    }
    if (k === "tax") {
      await ctx.reply(`<b>🧾 مالیات و تعرفه</b>\nمالیات: ${p.tax_rate}٪ | تعرفه: ${p.tariff}٪`, {
        parse_mode: "HTML",
        reply_markup: nationReply(),
      });
      await ctx.reply("تنظیم مالیات و تعرفه:", {
        reply_markup: playerK([
          [
            { text: "➖ مالیات", callback_data: "adj:tax:-1" },
            { text: "➕ مالیات", callback_data: "adj:tax:1" },
          ],
          [
            { text: "➖ تعرفه", callback_data: "adj:tariff:-1" },
            { text: "➕ تعرفه", callback_data: "adj:tariff:1" },
          ],
        ]),
      });
      return;
    }
    if (k === "industry") {
      await ctx.reply(
        `<b>🏭 تولید و منابع</b>\nصنعت: ${p.industry} | کشاورزی: ${p.agriculture}\nغله: ${p.grain} | زغال: ${p.coal} | آهن: ${p.iron} | پارچه: ${p.cloth}`,
        { parse_mode: "HTML", reply_markup: nationReply() },
      );
      await ctx.reply("توسعه‌ی تولید:", {
        reply_markup: playerK([
          [{ text: "🏭 توسعه‌ی صنعت", callback_data: "build:industry" }],
          [{ text: "🌾 توسعه‌ی کشاورزی", callback_data: "build:agriculture" }],
          [{ text: "🛤 بهبود زیرساخت", callback_data: "build:infrastructure" }],
        ]),
      });
      return;
    }
    if (k === "people") {
      await ctx.reply(
        `<b>👥 جمعیت و خدمات</b>\nجمعیت: ${fmt(p.population)}\nآموزش: ${p.education} | سلامت: ${p.health}\nحقوق متوسط: ${money(p.wage)}\nخدمات عمومی با منابع کشور پشتیبانی می‌شود؛ هزینه‌ی نقدی روزانه ندارد.`,
        { parse_mode: "HTML", reply_markup: nationReply() },
      );
      await ctx.reply("تنظیم حقوق و خدمات:", {
        reply_markup: playerK([
          [
            { text: "➖ حقوق", callback_data: "adj:wage:-10" },
            { text: "➕ حقوق", callback_data: "adj:wage:10" },
          ],
          [
            { text: "➖ خدمات", callback_data: "adj:service_budget:-100" },
            { text: "➕ خدمات", callback_data: "adj:service_budget:100" },
          ],
        ]),
      });
      return;
    }
    if (k === "army") {
      await ctx.reply(
        `<b>🛡️ نیروهای مسلح</b>\n🪖 زمینی: ${fmt(p.army)} واحد لشکر/تیپ\n✈️ هوایی: ${fmt(p.air_force || 0)} گروه هوایی\n⚓ دریایی: ${fmt(p.navy)} واحد ناوگانی\n🛡️ پدافند: ${fmt(p.air_defense || 0)} آتشبار\n🎖️ روحیه: ${p.morale}٪`,
        { parse_mode: "HTML", reply_markup: nationReply() },
      );
      await ctx.reply(
        "🧭 <b>راهنمای تجهیز نیروها</b>\n\n" +
          Object.values(militaryDetails).join("\n\n") +
          "\n\n👇 نوع تجهیز را انتخاب کنید:",
        {
          parse_mode: "HTML",
          reply_markup: playerK([
            [{ text: "🪖 واحد زمینی — 40 آهن +20 پارچه +50 غله", callback_data: "mil:army" }],
            [{ text: "✈️ گروه هوایی — 120 آهن +60 پارچه +20 سوخت", callback_data: "mil:air" }],
            [{ text: "⚓ واحد ناوگانی — 600 آهن +300 زغال +100 سوخت", callback_data: "mil:navy" }],
            [{ text: "🛡️ آتشبار پدافند — 80 آهن +50 زغال", callback_data: "mil:defense" }],
          ]),
        },
      );
      return;
    }
    if (k === "diplomacy") {
      const incoming = (
        await pool.query(
          "SELECT COUNT(*)::int AS n FROM game_relations r JOIN game_players p ON p.telegram_id=r.player_id WHERE r.other_id=$1 AND r.relation LIKE 'proposal_%' AND p.approved=TRUE AND p.country_id IS NOT NULL",
          [ctx.from.id],
        )
      ).rows[0].n;
      const contracts = (
        await pool.query(
          "SELECT COUNT(*)::int AS n FROM game_trade_contracts WHERE (recipient_id=$1 OR proposer_id=$1) AND status='pending'",
          [ctx.from.id],
        )
      ).rows[0].n;
      await ctx.reply(
        "<b>🌐 دیپلماسی و روابط بین‌الملل</b>\n\n📨 پیشنهادهای دیپلماتیک در انتظار: " +
          incoming +
          "\n📋 قراردادهای تجاری در انتظار: " +
          contracts +
          "\n\nاز بخش موردنظر انتخاب کنید:",
        {
          parse_mode: "HTML",
          reply_markup: playerK([
            [{ text: "📈 بورس بین‌المللی کالاها · نفت، طلا و غلات", callback_data: "n:stocks" }],
            [{ text: "📋 قراردادها و پیمان‌های من · پیگیری", callback_data: "tc:center" }],
            [{ text: "📜 پیشنهاد قرارداد تجاری", callback_data: "tradeoffer" }],
            [{ text: "🏅 خرید، فروش و انتقال تسلیحات", callback_data: "shopweapons" }],
            [{ text: "🚩 مأموریت راهبردی · اعزام هیئت", callback_data: "dipmissions" }],
            [{ text: "📜 نامه سرگشاده به سازمان بین‌الملل", callback_data: "letter:public" }],
            [{ text: "✉️ پیام محرمانه به یک کشور", callback_data: "dipmsg:list" }],
            [{ text: "✉️ پیشنهادهای دیپلماتیک دریافتی", callback_data: "dipinbox" }],
            [{ text: "📜 دفتر روابط و سوابق مذاکرات", callback_data: "diprelations" }],
            [{ text: "🏛️ سفارت‌ها و ارتقای روابط", callback_data: "dipembassies" }],
            [{ text: "🤝 اتحادها و تحریم‌های اقتصادی", callback_data: "dipcountries" }],
            [{ text: "↩️ بازگشت به دربار", callback_data: "m:n" }],
          ]),
        },
      );
      return;
    }
    if (k === "stocks") {
      await ctx.reply("🛒 تجارت و بورس کشورها", { reply_markup: nationReply() });
      await say(
        ctx,
        "🛒 بازار بین کشورها",
        playerK([
          [{ text: "📈 ورود به بورس و کالا", callback_data: "n:stocks" }],
          [{ text: "📜 مرکز قراردادهای تجاری", callback_data: "tc:center" }],
        ]),
      );
      return;
    }
    if (k === "settings") {
      await ctx.reply("⚙️ تنظیمات اداره", { reply_markup: nationReply() });
      await ctx.reply("مقادیر اداره:", {
        reply_markup: playerK([
          [
            { text: "➖ مالیات", callback_data: "adj:tax:-1" },
            { text: "➕ مالیات", callback_data: "adj:tax:1" },
          ],
          [
            { text: "➖ تعرفه", callback_data: "adj:tariff:-1" },
            { text: "➕ تعرفه", callback_data: "adj:tariff:1" },
          ],
          [
            { text: "➖ حقوق", callback_data: "adj:wage:-10" },
            { text: "➕ حقوق", callback_data: "adj:wage:10" },
          ],
          [
            { text: "➖ خدمات", callback_data: "adj:service_budget:-100" },
            { text: "➕ خدمات", callback_data: "adj:service_budget:100" },
          ],
        ]),
      });
      return;
    }
  }
  const tradeState = pendingTradeInput.get(ctx.from.id);
  if (tradeState?.marketAsset && !ctx.message.text.startsWith("/")) {
    const val = Number(ctx.message.text.trim().replace(/[٬,]/g, ""));
    if (!Number.isSafeInteger(val) || val <= 0) {
      await ctx.reply("لطفاً یک عدد صحیح مثبت وارد کنید.");
      return;
    }
    const p = await ready(ctx);
    if (!p) {
      pendingTradeInput.delete(ctx.from.id);
      return;
    }
    if (tradeState.step === "quantity") {
      const h =
        tradeState.assetType === "stock"
          ? (
              await pool.query(
                "SELECT shares AS qty FROM game_stock_holdings WHERE telegram_id=$1 AND symbol=$2",
                [ctx.from.id, tradeState.symbol],
              )
            ).rows[0]
          : (
              await pool.query(
                "SELECT units AS qty FROM game_commodity_holdings WHERE telegram_id=$1 AND symbol=$2",
                [ctx.from.id, tradeState.symbol],
              )
            ).rows[0];
      if (!h || val > Number(h.qty)) {
        await ctx.reply("موجودی کافی نیست. حداکثر مقدار قابل عرضه: " + fmt(h?.qty || 0));
        return;
      }
      tradeState.quantity = val;
      tradeState.step = "price";
      pendingTradeInput.set(ctx.from.id, tradeState);
      await ctx.reply(
        "<b>مرحله ۲ از ۲ — قیمت فروش</b>\nمقدار: " +
          fmt(val) +
          "\nقیمت هر واحد را به میلیون دلار وارد کنید. ارزش کل سفارش: مقدار × قیمت (میلیون دلار).",
        { parse_mode: "HTML", reply_markup: { force_reply: true, selective: true } },
      );
      return;
    }
    if (tradeState.step === "price") {
      const price = val * 1000000;
      if (!Number.isSafeInteger(price) || val > 100000000) {
        await ctx.reply("قیمت واحد خیلی بالاست؛ مبلغ پایین‌تری وارد کنید.");
        return;
      }
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        if (tradeState.assetType === "stock") {
          const h = (
            await client.query(
              "SELECT shares FROM game_stock_holdings WHERE telegram_id=$1 AND symbol=$2 FOR UPDATE",
              [ctx.from.id, tradeState.symbol],
            )
          ).rows[0];
          if (!h || Number(h.shares) < tradeState.quantity) {
            await client.query("ROLLBACK");
            pendingTradeInput.delete(ctx.from.id);
            await ctx.reply("موجودی سهام تغییر کرده؛ سفارش لغو شد.");
            return;
          }
          await client.query(
            "UPDATE game_stock_holdings SET shares=shares-$3 WHERE telegram_id=$1 AND symbol=$2",
            [ctx.from.id, tradeState.symbol, tradeState.quantity],
          );
        } else {
          const h = (
            await client.query(
              "SELECT units FROM game_commodity_holdings WHERE telegram_id=$1 AND symbol=$2 FOR UPDATE",
              [ctx.from.id, tradeState.symbol],
            )
          ).rows[0];
          if (!h || Number(h.units) < tradeState.quantity) {
            await client.query("ROLLBACK");
            pendingTradeInput.delete(ctx.from.id);
            await ctx.reply("موجودی کالا تغییر کرده؛ سفارش لغو شد.");
            return;
          }
          await client.query(
            "UPDATE game_commodity_holdings SET units=units-$3 WHERE telegram_id=$1 AND symbol=$2",
            [ctx.from.id, tradeState.symbol, tradeState.quantity],
          );
        }
        const o = (
          await client.query(
            "INSERT INTO game_exchange_orders(seller_id,asset_type,symbol,quantity,unit_price) VALUES($1,$2,$3,$4,$5) RETURNING id",
            [ctx.from.id, tradeState.assetType, tradeState.symbol, tradeState.quantity, price],
          )
        ).rows[0];
        await client.query("COMMIT");
        pendingTradeInput.delete(ctx.from.id);
        await ctx.reply(
          "📤 سفارش فروش به بورس کشورها ثبت شد.\n\nنماد: " +
            tradeState.symbol +
            "\nمقدار: " +
            fmt(tradeState.quantity) +
            "\nقیمت واحد: " +
            money(price) +
            "\nارزش کل: " +
            money(tradeState.quantity * price) +
            "\n\nدارایی تا فروش یا لغو سفارش در امانت بازار است.",
          {
            reply_markup: playerK([
              [{ text: "📈 مشاهده‌ی سفارش‌ها", callback_data: "n:stocks" }],
              [{ text: "💼 پشتوانه بورسی", callback_data: "assetportfolio" }],
            ]),
          },
        );
      } catch (e) {
        await client.query("ROLLBACK");
        throw e;
      } finally {
        client.release();
      }
      return;
    }
  }
  if (tradeState && tradeState.step?.startsWith("contract_") && !ctx.message.text.startsWith("/")) {
    const val = Number(ctx.message.text.trim().replace(/[٬,]/g, ""));
    if (!Number.isSafeInteger(val) || val <= 0) {
      await ctx.reply("لطفاً عدد صحیح مثبت وارد کنید.");
      return;
    }
    const p = await ready(ctx);
    if (!p) {
      pendingTradeInput.delete(ctx.from.id);
      return;
    }
    if (tradeState.step === "contract_offer_qty") {
      const cashOfferRaw = val * 1000000;
      if (
        (tradeState.offer_resource === "cash" ? cashOfferRaw : val) >
        Number(tradeState.offer_resource === "cash" ? p.treasury : p[tradeState.offer_resource])
      ) {
        await ctx.reply(
          "موجودی کافی نیست؛ حداکثر " +
            formatTradeQuantity(
              tradeState.offer_resource,
              Number(
                tradeState.offer_resource === "cash" ? p.treasury : p[tradeState.offer_resource],
              ),
            ) +
            " وارد کنید.",
        );
        return;
      }
      const offerAmount = tradeState.offer_resource === "cash" ? val * 1000000 : val,
        available = Number(
          tradeState.offer_resource === "cash" ? p.treasury : p[tradeState.offer_resource],
        );
      if (!Number.isSafeInteger(offerAmount) || offerAmount > available) {
        await ctx.reply(
          "موجودی کافی نیست؛ حداکثر " +
            formatTradeQuantity(tradeState.offer_resource, available) +
            " وارد کنید.",
        );
        return;
      }
      tradeState.offer_quantity = offerAmount;
      tradeState.step = "contract_choose_want";
      pendingTradeInput.set(ctx.from.id, tradeState);
      await edit(
        ctx,
        "مرحله ۲: منبعی را که در مقابل می‌خواهید دریافت کنید انتخاب کنید.",
        playerK([
          [
            { text: "🌾 غله", callback_data: "tc:want:grain" },
            { text: "🪨 زغال", callback_data: "tc:want:coal" },
          ],
          [
            { text: "⛓ آهن", callback_data: "tc:want:iron" },
            { text: "🧵 پارچه", callback_data: "tc:want:cloth" },
          ],
          [
            { text: "🛢 نفت", callback_data: "tc:want:oil" },
            { text: "🪙 طلا", callback_data: "tc:want:gold_stock" },
          ],
          [{ text: "💵 دلار نقدی", callback_data: "tc:want:cash" }],
        ]),
      );
      return;
    }
    if (tradeState.step === "contract_want_qty") {
      const wantAmount = tradeState.want_resource === "cash" ? val * 1000000 : val;
      if (!Number.isSafeInteger(wantAmount)) {
        await ctx.reply("مبلغ نقدی بیش از حد بزرگ است؛ عدد پایین‌تری وارد کنید.");
        return;
      }
      tradeState.want_quantity = wantAmount;
      tradeState.step = "contract_choose_route";
      pendingTradeInput.set(ctx.from.id, tradeState);
      await edit(
        ctx,
        "مرحله ۳: مسیر انتقال را انتخاب کنید.\n\n🚢 دریایی: " +
          money(economyScale) +
          " به‌ازای هر واحد حمل\n🚆 زمینی: " +
          money(economyScale * 2) +
          " به‌ازای هر واحد حمل\n✈️ هوایی: " +
          money(economyScale * 4) +
          " به‌ازای هر واحد حمل",
        playerK([
          [{ text: "🚢 دریایی", callback_data: "tc:route:sea" }],
          [{ text: "🚆 زمینی", callback_data: "tc:route:land" }],
          [{ text: "✈️ هوایی", callback_data: "tc:route:air" }],
        ]),
      );
      return;
    }
  }
  if (tradeState && !ctx.message.text.startsWith("/")) {
    const val = Number(ctx.message.text.trim().replace(/[٬,]/g, ""));
    if (!Number.isSafeInteger(val) || val <= 0) {
      await ctx.reply("لطفاً یک عدد صحیح مثبت ارسال کنید.");
      return;
    }
    const p = await ready(ctx);
    if (!p) {
      pendingTradeInput.delete(ctx.from.id);
      return;
    }
    if (tradeState.step === "quantity") {
      if (val > Number(p[tradeState.resource])) {
        await ctx.reply(
          "موجودی کافی نیست. مقدار کمتر از " + fmt(p[tradeState.resource]) + " وارد کنید.",
        );
        return;
      }
      tradeState.quantity = val;
      tradeState.step = "price";
      pendingTradeInput.set(ctx.from.id, tradeState);
      await ctx.reply(
        "<b>مرحله ۳ از ۳ — قیمت واحد</b>\nمقدار: " +
          fmt(val) +
          " " +
          resourceNames[tradeState.resource] +
          "\nقیمت هر واحد را به میلیون دلار وارد کنید. مبلغ کل: تعداد × قیمت واحد (میلیون دلار).",
        { parse_mode: "HTML", reply_markup: { force_reply: true, selective: true } },
      );
      return;
    }
    if (tradeState.step === "price") {
      const price = val * 1000000;
      if (!Number.isSafeInteger(price) || val > 100000000) {
        await ctx.reply("قیمت واحد بیش از حد بزرگ است؛ مبلغ کمتری وارد کنید.");
        return;
      }
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const locked = (
          await client.query(
            "SELECT " +
              tradeState.resource +
              " AS stock FROM game_players WHERE telegram_id=$1 FOR UPDATE",
            [ctx.from.id],
          )
        ).rows[0];
        if (!locked || Number(locked.stock) < tradeState.quantity) {
          await client.query("ROLLBACK");
          pendingTradeInput.delete(ctx.from.id);
          await ctx.reply("موجودی منبع تغییر کرده و کافی نیست. دوباره عرضه را آغاز کنید.");
          return;
        }
        await client.query(
          "UPDATE game_players SET " +
            tradeState.resource +
            "=" +
            tradeState.resource +
            "-$2 WHERE telegram_id=$1",
          [ctx.from.id, tradeState.quantity],
        );
        const offer = (
          await client.query(
            "INSERT INTO game_trade(seller_id,resource,quantity,unit_price) VALUES($1,$2,$3,$4) RETURNING id",
            [ctx.from.id, tradeState.resource, tradeState.quantity, price],
          )
        ).rows[0];
        await client.query("COMMIT");
        pendingTradeInput.delete(ctx.from.id);
        await ctx.reply(
          "📦 پیشنهاد در بازار ثبت شد.\n\nمنبع: " +
            resourceNames[tradeState.resource] +
            "\nمقدار: " +
            fmt(tradeState.quantity) +
            "\nقیمت واحد: " +
            money(price) +
            "\nارزش کل: " +
            money(tradeState.quantity * price) +
            "\n\nمنابع تا زمان فروش در امانت بازار نگه داشته می‌شوند.",
          {
            reply_markup: playerK([
              [{ text: "🛒 مشاهده‌ی بازار", callback_data: "n:trade" }],
              [{ text: "🏛️ دربار", callback_data: "m:n" }],
            ]),
          },
        );
      } catch (e) {
        await client.query("ROLLBACK");
        throw e;
      } finally {
        client.release();
      }
      return;
    }
  }
  if (!pendingCountrySearch.has(ctx.from.id) || ctx.message.text.startsWith("/")) return;
  pendingCountrySearch.delete(ctx.from.id);
  const q = ctx.message.text.trim().toLocaleLowerCase("fa");
  const matches = countries
    .filter((c) => (c[1] + " " + c[0] + " " + c[2]).toLocaleLowerCase("fa").includes(q))
    .sort((a, b) => a[1].localeCompare(b[1], "fa"))
    .slice(0, 20);
  if (!matches.length) {
    await say(
      ctx,
      "کشوری با این عبارت پیدا نشد. دوباره جستجو کنید.",
      playerK([
        [{ text: "🔎 جستجوی دوباره", callback_data: "cs" }],
        [{ text: "↩️ قاره‌ها", callback_data: "start" }],
      ]),
    );
    return;
  }
  const occupiedRows = (
    await pool.query(
      "SELECT country_id FROM game_players WHERE approved=TRUE AND country_id=ANY($1::text[])",
      [matches.map((c) => c[0])],
    )
  ).rows;
  const occupied = new Set(occupiedRows.map((x) => x.country_id));
  const rows = matches.map((c) => [
    {
      text: (occupied.has(c[0]) ? "🔒 " : "🌍 ") + c[1],
      callback_data: occupied.has(c[0]) ? "lockedcountry:" + c[0] : "c:" + c[0],
    },
  ]);
  rows.push(
    [{ text: "🔎 جستجوی دوباره", callback_data: "cs" }],
    [{ text: "↩️ قاره‌ها", callback_data: "start" }],
  );
  await say(ctx, "<b>نتایج جستجو</b>\n\nنتایج: " + matches.length, playerK(rows));
});
bot.callbackQuery(/^lockedcountry:(.+)$/, async (ctx) => {
  await ctx.answerCallbackQuery({
    text: "🔒 این کشور در اختیار یک بازیکن است و امکان درخواست آن وجود ندارد.",
    show_alert: true,
  });
});
bot.callbackQuery(/^c:(.+)$/, async (ctx) => {
  await ctx.answerCallbackQuery();
  if (String(ctx.from.id) === ownerTelegramId) {
    await say(
      ctx,
      "حساب سازمان بین‌الملل کشور انتخاب نمی‌کند؛ از /admin برای مدیریت بازی استفاده کنید.",
    );
    return;
  }
  const c = country(ctx.match[1]);
  if (!c) return;
  const occupied = (
    await pool.query(
      "SELECT telegram_id FROM game_players WHERE country_id=$1 AND approved=TRUE LIMIT 1",
      [c[0]],
    )
  ).rows[0];
  if (occupied) {
    await say(
      ctx,
      "🔒 این کشور در اختیار بازیکن دیگری است و نمی‌توانید برای آن درخواست بدهید.",
      playerK([[{ text: "🌍 انتخاب کشور دیگر", callback_data: "start" }]]),
    );
    return;
  }
  await pool.query(
    "UPDATE game_players SET selected_country_id=$2 WHERE telegram_id=$1 AND approved=FALSE",
    [ctx.from.id, c[0]],
  );
  await say(
    ctx,
    "<b>تأیید انتخاب کشور</b>\n\nآیا می‌خواهید درخواست تصاحب این کشور را برای مدیر بازی ارسال کنید؟\n\nنام و مشخصات کشور تا زمان تأیید نمایش داده نمی‌شود.",
    playerK([
      [{ text: "✅ تأیید و ارسال درخواست", callback_data: "request_country" }],
      [{ text: "🔄 انتخاب دوباره", callback_data: "start" }],
    ]),
  );
});
bot.callbackQuery(/^request_country$/, async (ctx) => {
  await ctx.answerCallbackQuery();
  const p = await get(ctx.from.id);
  if (!p || p.approved || !p.selected_country_id) {
    await say(
      ctx,
      "ابتدا یک کشور انتخاب کنید.",
      playerK([[{ text: "انتخاب کشور", callback_data: "start" }]]),
    );
    return;
  }
  const pending = (
    await pool.query(
      "SELECT id FROM game_country_requests WHERE telegram_id=$1 AND status='pending' ORDER BY id DESC LIMIT 1",
      [ctx.from.id],
    )
  ).rows[0];
  if (pending) {
    await say(ctx, "درخواست شما قبلاً ارسال شده و در انتظار بررسی مدیر است.");
    return;
  }
  const c = country(p.selected_country_id);
  if (!c) return;
  const occupied = (
    await pool.query(
      "SELECT telegram_id FROM game_players WHERE country_id=$1 AND approved=TRUE LIMIT 1",
      [c[0]],
    )
  ).rows[0];
  if (occupied) {
    await pool.query("UPDATE game_players SET selected_country_id=NULL WHERE telegram_id=$1", [
      ctx.from.id,
    ]);
    await say(
      ctx,
      "🔒 این کشور همین حالا به بازیکن دیگری واگذار شده است. لطفاً کشور دیگری انتخاب کنید.",
      playerK([[{ text: "🌍 انتخاب کشور دیگر", callback_data: "start" }]]),
    );
    return;
  }
  const req = (
    await pool.query(
      "INSERT INTO game_country_requests(telegram_id,country_id) VALUES($1,$2) RETURNING id",
      [ctx.from.id, c[0]],
    )
  ).rows[0];
  const playerName =
    [ctx.from.first_name, ctx.from.last_name].filter(Boolean).join(" ") || "Player";
  try {
    await bot.api.sendMessage(
      ownerTelegramId,
      "🏛 درخواست تصاحب کشور — شاه شاهان\n\n👤 بازیکن: " +
        playerName +
        "\n🔗 نام کاربری تلگرام: " +
        (ctx.from.username ? "@" + ctx.from.username : "نام کاربری ثبت نشده") +
        "\n🌐 کشور: " +
        c[1] +
        "\n👑 فرمانروا: " +
        c[2] +
        "\n🏙 پایتخت: " +
        c[3] +
        "\n👥 جمعیت: " +
        fmt(c[4]) +
        "\n💵 خزانه‌ی آغازین: " +
        money(c[5]),
      {
        reply_markup: playerK([
          [{ text: "✅ تأیید و واگذاری", callback_data: "approve_country:" + req.id }],
          [{ text: "❌ رد درخواست", callback_data: "reject_country:" + req.id }],
        ]),
      },
    );
  } catch (e) {
    await pool.query(
      "UPDATE game_country_requests SET status='delivery_failed',processed_at=NOW() WHERE id=$1",
      [req.id],
    );
    await say(ctx, "ارسال درخواست به مدیر بازی انجام نشد. لطفاً بعداً تلاش کنید.");
    return;
  }
  await say(ctx, "📨 درخواست شما برای مدیر بازی ارسال شد. پس از بررسی، نتیجه اعلام می‌شود.");
});
bot.callbackQuery(/^approve_country:(\d+)$/, async (ctx) => {
  await ctx.answerCallbackQuery();
  if (!(await intlAdminOnly(ctx, "requests"))) return;
  const id = Number(ctx.match[1]),
    client = await pool.connect();
  try {
    await client.query("BEGIN");
    const req = (
      await client.query("SELECT * FROM game_country_requests WHERE id=$1 FOR UPDATE", [id])
    ).rows[0];
    if (!req || req.status !== "pending") {
      await client.query("ROLLBACK");
      await say(ctx, "این درخواست قبلاً بررسی شده یا وجود ندارد.");
      return;
    }
    const c = country(req.country_id);
    if (!c) {
      await client.query("ROLLBACK");
      await say(ctx, "کشور پیدا نشد.");
      return;
    }
    const taken = (
      await client.query(
        "SELECT telegram_id FROM game_players WHERE country_id=$1 AND approved=TRUE AND telegram_id<>$2 LIMIT 1",
        [c[0], req.telegram_id],
      )
    ).rows[0];
    if (taken) {
      await client.query(
        "UPDATE game_country_requests SET status='rejected',processed_at=NOW() WHERE id=$1",
        [id],
      );
      await client.query(
        "INSERT INTO game_admin_audit(actor_telegram_id,action,target_telegram_id,target_country_id,success,details) VALUES($1,'country_request_auto_rejected',$2,$3,TRUE,$4::jsonb)",
        [
          ctx.from.id,
          req.telegram_id,
          req.country_id,
          JSON.stringify({ reason: "country_already_assigned" }),
        ],
      );
      await client.query("COMMIT");
      try {
        await bot.api.sendMessage(
          req.telegram_id,
          "❌ این کشور قبلاً واگذار شده است؛ درخواست رد شد.",
        );
      } catch {}
      await say(ctx, "کشور قبلاً واگذار شده بود؛ درخواست رد شد.");
      return;
    }
    await client.query(
      "UPDATE game_players SET country_id=$2,ruler=$3,government=$4,population=$5,treasury=$6,oil_field_level=$7,oil_reserves=$8,oil_stock=$9,oil_initialized=TRUE,approved=TRUE,last_settlement=NOW() WHERE telegram_id=$1",
      [
        req.telegram_id,
        c[0],
        c[2],
        c[1],
        c[4],
        Number(c[5]),
        oilField(c[0]).daily,
        oilField(c[0]).reserves,
        oilStartingStock(c[0]),
      ],
    );
    await client.query(
      "UPDATE game_country_requests SET status='approved',processed_at=NOW() WHERE id=$1",
      [id],
    );
    await client.query(
      "INSERT INTO game_ledger(telegram_id,description,amount,balance) VALUES($1,'خزانه‌ی آغاز حکومت',$2,$2)",
      [req.telegram_id, Number(c[5])],
    );
    await client.query(
      "INSERT INTO game_admin_audit(actor_telegram_id,action,target_telegram_id,target_country_id,success,details) VALUES($1,'country_request_approved',$2,$3,TRUE,$4::jsonb)",
      [ctx.from.id, req.telegram_id, req.country_id, JSON.stringify({ countryName: c[1] })],
    );
    await client.query("COMMIT");
    try {
      await bot.api.sendMessage(
        req.telegram_id,
        "✅ درخواست کشور شما تأیید شد.\n\nحکومت شما در " + c[1] + " آغاز شد.",
        { reply_markup: nation() },
      );
    } catch {}
    await edit(
      ctx,
      "✅ درخواست تأیید شد و کشور واگذار شد.",
      playerK([
        [{ text: "↩️ بازگشت به فهرست درخواست‌ها", callback_data: "intlrequests" }],
        [{ text: "🌐 سازمان بین‌الملل", callback_data: "intlhome" }],
      ]),
    );
  } catch (e) {
    await client.query("ROLLBACK");
    throw e;
  } finally {
    client.release();
  }
});
bot.callbackQuery(/^reject_country:(\d+)$/, async (ctx) => {
  await ctx.answerCallbackQuery();
  const id = Number(ctx.match[1]);
  const reasons = [
    ["1", "کشور قبلاً به بازیکن دیگری واگذار شده است"],
    ["2", "عضویت در کانال رسمی بازی تأیید نشده است"],
    ["3", "اطلاعات درخواست ناقص یا نامعتبر است"],
    ["4", "شرایط ورود بازیکن احراز نشده است"],
    ["5", "درخواست تکراری است"],
    ["6", "سایر موارد (ثبت توضیح مدیر)"],
  ];
  const rows = reasons.map(([code, label]) => [
    { text: label, callback_data: "reject_country_reason:" + id + ":" + code },
  ]);
  rows.push([{ text: "↩️ بازگشت به مشخصات درخواست", callback_data: "intlrequest:" + id }]);
  await edit(
    ctx,
    "<b>❌ علت رد درخواست را انتخاب کنید</b>\nبازیکن علت رد را به‌صورت شخصی‌سازی‌شده دریافت می‌کند.",
    playerK(rows),
  );
});
bot.callbackQuery(/^reject_country_reason:(\d+):([1-6])$/, async (ctx) => {
  await ctx.answerCallbackQuery();
  const id = Number(ctx.match[1]),
    code = ctx.match[2];
  const labels = {
    1: "کشور قبلاً به بازیکن دیگری واگذار شده است",
    2: "عضویت در کانال رسمی بازی تأیید نشده است",
    3: "اطلاعات درخواست ناقص یا نامعتبر است",
    4: "شرایط ورود بازیکن احراز نشده است",
    5: "درخواست تکراری است",
    6: "سایر موارد",
  };
  if (code === "6") {
    pendingRejectNotes.set(ctx.from.id, { requestId: id, reason: labels[code] });
    await edit(
      ctx,
      "توضیح تکمیلی علت رد را ارسال کنید. برای لغو به فهرست درخواست‌ها بازگردید.",
      playerK([[{ text: "↩️ بازگشت به درخواست", callback_data: "intlrequest:" + id }]]),
    );
    return;
  }
  await finalizeCountryRejection(ctx, id, labels[code], "");
});
async function finalizeCountryRejection(ctx, id, reason, note) {
  const req = (
    await pool.query(
      "UPDATE game_country_requests SET status='rejected',processed_at=NOW() WHERE id=$1 AND status='pending' RETURNING telegram_id,country_id",
      [id],
    )
  ).rows[0];
  if (!req) {
    await edit(
      ctx,
      "این درخواست قبلاً بررسی شده یا وجود ندارد.",
      playerK([[{ text: "↩️ فهرست درخواست‌ها", callback_data: "intlrequests" }]]),
    );
    return;
  }
  const player = (
    await pool.query("SELECT display_name,username FROM game_players WHERE telegram_id=$1", [
      req.telegram_id,
    ])
  ).rows[0];
  const countryName = country(req.country_id)?.[1] || req.country_id;
  let notificationSent = false;
  await pool.query(
    "INSERT INTO game_admin_audit(actor_telegram_id,action,target_telegram_id,target_country_id,success,details) VALUES($1,'country_request_rejected',$2,$3,TRUE,$4::jsonb)",
    [ctx.from.id, req.telegram_id, req.country_id, JSON.stringify({ reason, note })],
  );
  try {
    await bot.api.sendMessage(
      req.telegram_id,
      "❌ نتیجه بررسی درخواست کشور\n\n👤 بازیکن: " +
        (player?.display_name || (player?.username ? "@" + player.username : "فرمانروا")) +
        "\n🌍 کشور درخواستی: " +
        countryName +
        "\n📋 علت رد: " +
        reason +
        (note ? "\n📝 توضیح سازمان: " + note : "") +
        "\n\nمی‌توانید پس از رفع مورد اعلام‌شده، کشور دیگری را انتخاب و درخواست جدید ثبت کنید.",
      { reply_markup: playerK([[{ text: "🌍 انتخاب کشور دیگر", callback_data: "start" }]]) },
    );
    notificationSent = true;
  } catch (error) {
    await pool.query(
      "INSERT INTO game_admin_audit(actor_telegram_id,action,target_telegram_id,target_country_id,success,details) VALUES($1,'country_rejection_notification_failed',$2,$3,FALSE,$4::jsonb)",
      [
        ctx.from.id,
        req.telegram_id,
        req.country_id,
        JSON.stringify({ error: String(error.message || error).slice(0, 300) }),
      ],
    );
  }
  await edit(
    ctx,
    "❌ درخواست رد شد و نتیجه برای بازیکن ارسال شد.",
    playerK([
      [{ text: "↩️ بازگشت به فهرست درخواست‌ها", callback_data: "intlrequests" }],
      [{ text: "🌐 بازگشت به سازمان بین‌الملل", callback_data: "intlhome" }],
    ]),
  );
}
bot.callbackQuery(/^n:status$/, async (ctx) => {
  try {
    await ctx.answerCallbackQuery();
  } catch (e) {
    console.error("Status callback acknowledgement failed:", e);
  }
  if (String(ctx.from.id) === ownerTelegramId) {
    await showAdminPanel(ctx);
    return;
  }
  let p;
  try {
    p = await ready(ctx);
    if (!p) return;
    const report = await status(p);
    await sendStatusReport(ctx, report);
  } catch (e) {
    console.error("National status report failed:", e);
    if (!p) {
      await ctx.reply("⚠️ گزارش وضعیت اجرا نشد. لطفاً از /start وارد بازی شوید.");
      return;
    }
    const fallback =
      "📊 گزارش ملی — " +
      (country(p.country_id)?.[1] || "کشور") +
      "\n" +
      "👑 فرمانروا: " +
      (p.ruler || p.display_name || "نامشخص") +
      "\n" +
      "💰 خزانه: " +
      money(p.treasury) +
      "\n" +
      "👥 جمعیت: " +
      fmt(p.population) +
      "\n" +
      "🪖 نیروی زمینی: " +
      fmt(p.army) +
      "\n" +
      "⚓ نیروی دریایی: " +
      fmt(p.navy) +
      "\n" +
      "✈️ نیروی هوایی: " +
      fmt(p.air_force || 0) +
      "\n" +
      "🛡️ پدافند: " +
      fmt(p.air_defense || 0) +
      "\n\n" +
      "⚠️ بخشی از گزارش کامل در دسترس نبود؛ اطلاعات پایه نمایش داده شد.";
    await ctx.reply(fallback, { reply_markup: nation() });
  }
});

bot.callbackQuery(/^m:(main|n)$/, async (ctx) => {
  await ctx.answerCallbackQuery();
  await edit(
    ctx,
    ctx.match[1] === "n"
      ? "<b>♛ دیوان سلطنتی امپراتوری‌ها</b>\n<code>سال ۱۹۱۴</code> · بخش مورد نظر را انتخاب کنید."
      : "<b>♛ شاه شاهان</b>\nدیوان عالی اداره‌ی امپراتوری‌ها · سال ۱۹۱۴",
    ctx.match[1] === "n" ? nation() : main(),
  );
});
bot.callbackQuery(/^help$/, async (ctx) => {
  await ctx.answerCallbackQuery();
  await edit(
    ctx,
    "<b>راهنمای شاه شاهان</b>\nکشور تاریخی انتخاب کنید، خزانه را مدیریت کنید و با تصمیم‌های مرحله‌ای بر آینده‌ی حکومت اثر بگذارید.",
    main(),
  );
});
bot.callbackQuery(
  /^n:(money|tax|industry|people|army|diplomacy|trade|settings|stocks|commodities|strategy)$/,
  async (ctx) => {
    await ctx.answerCallbackQuery();
    const p = await ready(ctx);
    if (!p) return;
    let s = ctx.match[1];
    if (s === "trade") s = "stocks";
    const d = calcEconomy(p, economyScale);
    if (s === "strategy") {
      await pool.query(
        "INSERT INTO game_maneuver_stats(owner_id) VALUES($1) ON CONFLICT(owner_id) DO NOTHING",
        [ctx.from.id],
      );
      const m = (
          await pool.query(
            "SELECT readiness,CASE WHEN last_maneuver_date=CURRENT_DATE THEN maneuvers_today ELSE 0 END AS maneuvers_today FROM game_maneuver_stats WHERE owner_id=$1",
            [ctx.from.id],
          )
        ).rows[0],
        bases = Number(
          (
            await pool.query("SELECT COUNT(*)::int n FROM game_strategic_bases WHERE owner_id=$1", [
              ctx.from.id,
            ])
          ).rows[0].n,
        ),
        navies = Number(
          (
            await pool.query(
              "SELECT COALESCE(SUM(units),0)::int n FROM game_naval_deployments WHERE owner_id=$1 AND status='active'",
              [ctx.from.id],
            )
          ).rows[0].n,
        );
      return edit(
        ctx,
        "<b>🎯 ستاد توسعه و اقدامات راهبردی</b>\n━━━━━━━━━━━━━━━━━━\n\n🛡️ آمادگی رزمی فعلی: " +
          fmt(m.readiness) +
          "٪\n🎖️ مانورهای برگزارشده امروز: " +
          Number(m.maneuvers_today) +
          " از 1\n🏗️ پایگاه‌های عملیاتی: " +
          fmt(bases) +
          "\n⚓ واحدهای ناوگان مستقر: " +
          fmt(navies) +
          "\n\nاقدامات راهبردی کشور را انتخاب کنید.",
        strategicMenu(),
      );
    }
    if (s === "money")
      return edit(
        ctx,
        `<blockquote><b>💰 خزانه‌داری امپراتوری</b>\n━━━━━━━━━━━━━━━━━━\n💰 <b>موجودی خزانه</b>\n${money(p.treasury)}\n\n📈 <b>درآمد روزانه قابل دریافت</b>\n${money(d.income)}\n━━━━━━━━━━━━━━━━━━\n🏛️ <b>کاربرد خزانه</b>\nساخت‌وساز، توسعه کشور و خرید منابع\n\nℹ️ هزینه نقدی روزانه ثابت اعمال نمی‌شود؛ منابع بر اساس جمعیت و دارایی‌ها مصرف می‌شوند.</blockquote>`,
        playerK([
          [{ text: "📒 دفتر حساب", callback_data: "ledger" }],
          [{ text: "🏗️ ارتقای کشور", callback_data: "shop" }],
          [{ text: "↩️ بازگشت", callback_data: "m:n" }],
        ]),
      );
    if (s === "tax")
      return edit(
        ctx,
        `<b>🧾 مالیات و تعرفه</b>\nمالیات: ${p.tax_rate}٪ | تعرفه: ${p.tariff}٪\n\nمالیات بیشتر درآمد را افزایش می‌دهد اما ثبات و مشروعیت را کاهش می‌دهد.`,
        playerK([
          [
            { text: "➖ مالیات", callback_data: "adj:tax:-1" },
            { text: "➕ مالیات", callback_data: "adj:tax:1" },
          ],
          [
            { text: "➖ تعرفه", callback_data: "adj:tariff:-1" },
            { text: "➕ تعرفه", callback_data: "adj:tariff:1" },
          ],
          [{ text: "↩️ بازگشت", callback_data: "m:n" }],
        ]),
      );
    if (s === "industry")
      return edit(
        ctx,
        `<b>🏭 تولید و منابع</b>\nصنعت: ${p.industry} | کشاورزی: ${p.agriculture}\nغله: ${resourceAmount("grain", p.grain)} | زغال‌سنگ: ${resourceAmount("coal", p.coal)} | آهن: ${resourceAmount("iron", p.iron)} | پارچه: ${resourceAmount("cloth", p.cloth)}\n🛢 نفت خام: ${resourceAmount("oil_stock", p.oil_stock || 0)}\nتولید نفت خام: ${resourceAmount("oil_stock", d.oilProduction)} در روز | مصرف نفت خام: ${resourceAmount("oil_stock", d.oilConsumption)} در روز\n\nتوسعه‌ی هر واحد نیازمند خزانه و مواد اولیه است.`,
        playerK([
          [
            { text: "🏭 صنعت", callback_data: "build:industry" },
            { text: "🌾 کشاورزی", callback_data: "build:agriculture" },
          ],
          [
            { text: "🛤 زیرساخت", callback_data: "build:infrastructure" },
            { text: "📦 عرضه‌ی منابع", callback_data: "tradeoffer" },
          ],
          [
            { text: "↩️ دربار", callback_data: "m:n" },
            { text: "🏠 خانه", callback_data: "m:main" },
          ],
        ]),
      );
    if (s === "people")
      return edit(
        ctx,
        `<b>👥 جمعیت و خدمات</b>\nجمعیت: ${fmt(p.population)}\nآموزش: ${p.education} | سلامت: ${p.health}\nحقوق متوسط: ${money(p.wage)}\nبودجه‌ی خدمات روزانه: ${money(p.service_budget)}`,
        playerK([
          [
            { text: "➖ حقوق", callback_data: "adj:wage:-10" },
            { text: "➕ حقوق", callback_data: "adj:wage:10" },
          ],
          [
            { text: "➖ خدمات", callback_data: "adj:service_budget:-100" },
            { text: "➕ خدمات", callback_data: "adj:service_budget:100" },
          ],
          [{ text: "↩️ بازگشت", callback_data: "m:n" }],
        ]),
      );
    if (s === "army")
      return edit(
        ctx,
        `<b>🛡️ ارتش و ناوگان</b>\nارتش: ${p.army} | ناوگان: ${p.navy}\nروحیه: ${p.morale}٪\nمصرف دوره‌ای: غله، نفت، زغال و تجهیزات بر اساس اندازه‌ی نیروها؛ هزینه‌ی نقدی روزانه ندارد.`,
        playerK([
          [{ text: "🪖 جذب ارتش", callback_data: "mil:army" }],
          [{ text: "⚓ ساخت ناوگان", callback_data: "mil:navy" }],
          [{ text: "🔧 تعمیر تسلیحات آسیب‌دیده", callback_data: "weaponrepair" }],
          [{ text: "↩️ بازگشت", callback_data: "m:n" }],
        ]),
      );
    if (s === "settings")
      return edit(
        ctx,
        "<b>⚙️ تنظیمات اداره</b>\nمقادیر مالیات، تعرفه، حقوق و بودجه‌ی خدمات را با دکمه‌های + و − تغییر دهید.",
        playerK([
          [
            { text: "➖ مالیات", callback_data: "adj:tax:-1" },
            { text: "➕ مالیات", callback_data: "adj:tax:1" },
          ],
          [
            { text: "➖ تعرفه", callback_data: "adj:tariff:-1" },
            { text: "➕ تعرفه", callback_data: "adj:tariff:1" },
          ],
          [
            { text: "➖ حقوق", callback_data: "adj:wage:-10" },
            { text: "➕ حقوق", callback_data: "adj:wage:10" },
          ],
          [
            { text: "➖ خدمات", callback_data: "adj:service_budget:-100" },
            { text: "➕ خدمات", callback_data: "adj:service_budget:100" },
          ],
          [{ text: "↩️ بازگشت", callback_data: "m:n" }],
        ]),
      );
    if (s === "diplomacy") {
      const incoming = (
        await pool.query(
          "SELECT COUNT(*)::int AS n FROM game_relations r JOIN game_players p ON p.telegram_id=r.player_id WHERE r.other_id=$1 AND r.relation LIKE 'proposal_%' AND p.approved=TRUE AND p.country_id IS NOT NULL",
          [ctx.from.id],
        )
      ).rows[0].n;
      const contracts = (
        await pool.query(
          "SELECT COUNT(*)::int AS n FROM game_trade_contracts WHERE (recipient_id=$1 OR proposer_id=$1) AND status='pending'",
          [ctx.from.id],
        )
      ).rows[0].n;
      return edit(
        ctx,
        "<b>🌐 دیپلماسی و روابط بین‌الملل</b>\n\n📨 پیشنهادهای دیپلماتیک در انتظار: " +
          incoming +
          "\n📋 قراردادهای تجاری در انتظار: " +
          contracts +
          "\n\nاز بخش موردنظر انتخاب کنید:",
        playerK([
          [{ text: "📈 بورس بین‌المللی کالاها · نفت، طلا و غلات", callback_data: "n:stocks" }],
          [{ text: "📋 قراردادها و پیمان‌های من · پیگیری", callback_data: "tc:center" }],
          [{ text: "📜 پیشنهاد قرارداد تجاری", callback_data: "tradeoffer" }],
          [{ text: "🏅 خرید، فروش و انتقال تسلیحات", callback_data: "shopweapons" }],
          [{ text: "🚩 مأموریت راهبردی · اعزام هیئت", callback_data: "dipmissions" }],
          [{ text: "✉️ پیشنهادهای دیپلماتیک دریافتی", callback_data: "dipinbox" }],
          [{ text: "📜 دفتر روابط و سوابق مذاکرات", callback_data: "diprelations" }],
          [{ text: "🏛️ سفارت‌ها و ارتقای روابط", callback_data: "dipembassies" }],
          [{ text: "🤝 اتحادها و تحریم‌های اقتصادی", callback_data: "dipcountries" }],
          [{ text: "↩️ بازگشت به دربار", callback_data: "m:n" }],
        ]),
      );
    }
    if (s === "commodities")
      return edit(
        ctx,
        "بازار نفت، طلا و غلات اکنون در بورس کالا ادغام شده است.",
        playerK([
          [{ text: "📈 ورود به بورس و کالا", callback_data: "n:stocks" }],
          [{ text: "↩️ بازگشت به دربار", callback_data: "m:n" }],
        ]),
      );
    if (s === "stocks") {
      const r = await pool.query(
        "SELECT t.*,p.display_name,p.country_id FROM game_trade t JOIN game_players p ON p.telegram_id=t.seller_id JOIN game_relations rel ON rel.player_id=$1 AND rel.other_id=t.seller_id AND rel.relation='trade_pact' WHERE t.status='open' AND t.seller_id<>$1 AND p.approved=TRUE AND p.country_id IS NOT NULL ORDER BY t.id DESC LIMIT 20",
        [ctx.from.id],
      );
      const own = await pool.query(
        "SELECT id,resource,quantity,unit_price FROM game_trade WHERE status='open' AND seller_id=$1 ORDER BY id DESC LIMIT 10",
        [ctx.from.id],
      );
      const rows = r.rows.map((t) => [
        {
          text:
            (country(t.country_id)?.[1] || t.display_name) +
            " | " +
            resourceLabel(t.resource) +
            " ×" +
            fmt(t.quantity) +
            " | " +
            money(t.unit_price) +
            "/واحد",
          callback_data: "buy:" + t.id,
        },
      ]);
      rows.push([
        { text: "📜 قرارداد تجاری جدید", callback_data: "tradeoffer" },
        { text: "📨 قراردادهای دریافتی", callback_data: "tc:inbox" },
      ]);
      for (const t of own.rows)
        rows.push([
          {
            text: "📤 محصول من: " + resourceLabel(t.resource) + " ×" + fmt(t.quantity) + " — لغو",
            callback_data: "tradecancel:" + t.id,
          },
        ]);
      if (!r.rows.length)
        rows.unshift([{ text: "هنوز محصولی از سوی کشورها عرضه نشده", callback_data: "noop" }]);
      rows.push([
        { text: "🔄 تازه‌سازی", callback_data: "n:stocks" },
        { text: "↩️ دربار", callback_data: "m:n" },
      ]);
      return edit(
        ctx,
        "<b>🌐 بازار تجارت و بورس کشورها</b>\n\nدر این بورس فقط محصولات و منابعی نمایش داده می‌شود که کشورهای بازیکنان خودشان عرضه کرده‌اند. هیچ کالایی از سیستم یا بازار پایه فروخته نمی‌شود.\n\nبرای خرید، محصول یک کشور را انتخاب کنید؛ برای فروش، محصول کشور خود را عرضه کنید.",
        playerK(rows),
      );
    }
  },
);
bot.callbackQuery("n:internal", async (ctx) => {
  await ctx.answerCallbackQuery();
  const p = await ready(ctx);
  if (!p) return;
  await edit(
    ctx,
    "<b>🏛️ سیاست داخلی و اداره کشور</b>\n━━━━━━━━━━━━━━━━━━\nبخش موردنظر را انتخاب کنید.",
    playerK([
      [
        { text: "👥 ساختار جمعیت", callback_data: "internal:population" },
        { text: "💰 سیاست مالیاتی", callback_data: "internal:tax" },
      ],
      [
        { text: "📊 افکار عمومی", callback_data: "internal:opinion" },
        { text: "🚨 بحران‌های داخلی", callback_data: "internal:crises" },
      ],
      [
        { text: "⚒️ فرمان‌های فوق‌العاده", callback_data: "internal:emergency" },
        { text: "🏛️ نهادهای حکومتی", callback_data: "internal:institutions" },
      ],
      [
        { text: "🗺️ ایالات و ولایات", callback_data: "internal:provinces" },
        { text: "🏥 سلامت همگانی", callback_data: "internal:health" },
      ],
      [
        { text: "🛡️ آمادگی ملی", callback_data: "internal:readiness" },
        { text: "📈 شاخص‌های ملی", callback_data: "internal:indicators" },
      ],
      [{ text: "📜 وقایع و رویدادها", callback_data: "internal:history" }],
      [
        { text: "📒 دفتر کل خزانه", callback_data: "internal:ledger" },
        { text: "💹 گزارش جریان مالی", callback_data: "internal:finance" },
      ],
      [{ text: "↩️ بازگشت به دربار", callback_data: "m:n" }],
    ]),
  );
});
bot.callbackQuery(
  /^internal:(population|tax|opinion|crises|emergency|institutions|provinces|health|readiness|indicators|history|ledger|finance)$/,
  async (ctx) => {
    await ctx.answerCallbackQuery();
    const p = await ready(ctx);
    if (!p) return;
    const key = ctx.match[1],
      d = calcEconomy(p, economyScale);
    const names = {
      population: "👥 ساختار جمعیت",
      tax: "💰 سیاست مالیاتی",
      opinion: "📊 افکار عمومی",
      crises: "🚨 بحران‌های داخلی",
      emergency: "⚒️ فرمان‌های فوق‌العاده",
      institutions: "🏛️ نهادهای حکومتی",
      provinces: "🗺️ ایالات و ولایات",
      health: "🏥 سلامت همگانی",
      readiness: "🛡️ آمادگی ملی",
      indicators: "📈 شاخص‌های ملی",
      history: "📜 وقایع و رویدادها",
      ledger: "📒 دفتر کل خزانه",
      finance: "💹 گزارش جریان مالی",
    };
    let body = "<b>" + names[key] + "</b>\n",
      rows = [];
    if (key === "population") {
      body +=
        "جمعیت: " +
        fmt(p.population) +
        "\nآموزش: " +
        fmt(p.education) +
        "\nسلامت: " +
        fmt(p.health) +
        "\nحقوق متوسط: " +
        money(p.wage) +
        "\nاعتبارات خدمات عمومی: " +
        money(p.service_budget);
      rows.push(
        [
          { text: "➖ حقوق", callback_data: "adj:wage:-10" },
          { text: "➕ حقوق", callback_data: "adj:wage:10" },
        ],
        [
          { text: "➖ خدمات", callback_data: "adj:service_budget:-100" },
          { text: "➕ خدمات", callback_data: "adj:service_budget:100" },
        ],
      );
    } else if (key === "tax") {
      body +=
        "مالیات: " +
        fmt(p.tax_rate) +
        "٪\nتعرفه: " +
        fmt(p.tariff) +
        "٪\nافزایش مالیات درآمد را بالا می‌برد اما ثبات و مشروعیت را کاهش می‌دهد.";
      rows.push(
        [
          { text: "➖ مالیات", callback_data: "adj:tax:-1" },
          { text: "➕ مالیات", callback_data: "adj:tax:1" },
        ],
        [
          { text: "➖ تعرفه", callback_data: "adj:tariff:-1" },
          { text: "➕ تعرفه", callback_data: "adj:tariff:1" },
        ],
      );
    } else if (key === "opinion") {
      body +=
        "ثبات: " +
        fmt(p.stability) +
        "٪\nمشروعیت: " +
        fmt(p.legitimacy) +
        "٪\nروحیه: " +
        fmt(p.morale) +
        "٪";
    } else if (key === "crises") {
      const c = [];
      if (p.stability < 30) c.push("🔴 ناآرامی گسترده: ثبات بسیار پایین");
      else if (p.stability < 50) c.push("🟠 تنش اجتماعی: ثبات پایین");
      if (p.legitimacy < 35) c.push("🟠 بحران مشروعیت");
      if (p.health < 35) c.push("🟠 بحران بهداشت عمومی");
      if (p.grain <= 0) c.push("🔴 کمبود غله");
      body += c.length ? c.join("\n") : "🟢 بر اساس شاخص‌های موجود بحران فعالی شناسایی نشد.";
    } else if (key === "emergency") {
      body +=
        "فرمان آرام‌سازی و آشتی ملی بدون کسر از خزانه اجرا می‌شود و ثبات و مشروعیت را بهبود می‌دهد.";
      rows.push([{ text: "🕊️ اجرای فرمان آرام‌سازی", callback_data: "internal:action:stability" }]);
    } else if (key === "institutions") {
      body +=
        "آموزش: " +
        fmt(p.education) +
        "\nسلامت: " +
        fmt(p.health) +
        "\nزیرساخت: " +
        fmt(p.infrastructure) +
        "\nصنعت: " +
        fmt(p.industry) +
        "\nکشاورزی: " +
        fmt(p.agriculture) +
        "\nاین شاخص‌ها نمایانگر ظرفیت نهادهای عمومی هستند.";
    } else if (key === "provinces") {
      body +=
        "در نسخه فعلی داده تفکیکی استان‌ها/ولایات در پایگاه داده وجود ندارد؛ برای جلوگیری از نمایش اطلاعات ساختگی، فقط آمار ملی ارائه می‌شود.";
    } else if (key === "health") {
      body +=
        "سلامت عمومی: " +
        fmt(p.health) +
        " از ۱۰۰\nکارزار بهداشت عمومی بدون کسر از خزانه اجرا می‌شود.";
      rows.push([
        { text: "💉 اجرای کارزار بهداشت عمومی", callback_data: "internal:action:health" },
      ]);
    } else if (key === "readiness") {
      const m = (
        await pool.query(
          "SELECT readiness,CASE WHEN last_maneuver_date=CURRENT_DATE THEN maneuvers_today ELSE 0 END AS maneuvers_today FROM game_maneuver_stats WHERE owner_id=$1",
          [ctx.from.id],
        )
      ).rows[0];
      body +=
        "ثبات: " +
        fmt(p.stability) +
        "٪\nروحیه: " +
        fmt(p.morale) +
        "٪\nآمادگی رزمی: " +
        fmt(m?.readiness || 0) +
        "٪\nمانورهای امروز: " +
        Number(m?.maneuvers_today || 0);
    } else if (key === "indicators") {
      body +=
        "ثبات: " +
        fmt(p.stability) +
        "٪\nمشروعیت: " +
        fmt(p.legitimacy) +
        "٪\nجمعیت: " +
        fmt(p.population) +
        "\nآموزش: " +
        fmt(p.education) +
        "\nسلامت: " +
        fmt(p.health) +
        "\nصنعت: " +
        fmt(p.industry) +
        "\nکشاورزی: " +
        fmt(p.agriculture) +
        "\nزیرساخت: " +
        fmt(p.infrastructure);
    } else if (key === "history" || key === "ledger") {
      const r = await pool.query(
        "SELECT description,amount,balance FROM game_ledger WHERE telegram_id=$1 ORDER BY id DESC LIMIT 15",
        [ctx.from.id],
      );
      body += r.rows.length
        ? r.rows
            .map(
              (x) =>
                "• " +
                x.description +
                " — " +
                (Number(x.amount) >= 0 ? "+" : "") +
                money(x.amount) +
                (key === "ledger" ? " | مانده: " + money(x.balance) : ""),
            )
            .join("\n")
        : "هنوز رویدادی در دفتر ثبت نشده است.";
    } else if (key === "finance") {
      body +=
        "درآمد روزانه: " +
        money(d.income) +
        "\nمالیات: " +
        money(d.tax) +
        "\nتولید و تعرفه: " +
        money(d.production + d.tariff) +
        "\nموجودی خزانه: " +
        money(p.treasury) +
        "\nهزینه نقدی روزانه ثابت اعمال نمی‌شود.";
    }
    rows.push(
      [{ text: "↩️ بازگشت به سیاست داخلی", callback_data: "n:internal" }],
      [{ text: "🏛️ بازگشت به دربار", callback_data: "m:n" }],
    );
    await edit(ctx, body, playerK(rows));
  },
);
bot.callbackQuery(/^internal:action:(stability|health)$/, async (ctx) => {
  await ctx.answerCallbackQuery();
  const p = await ready(ctx);
  if (!p) return;
  const action = ctx.match[1];
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    if (action === "stability") {
      await client.query(
        "UPDATE game_players SET stability=LEAST(100,stability+5),legitimacy=LEAST(100,legitimacy+2) WHERE telegram_id=$1",
        [ctx.from.id],
      );
    } else {
      await client.query(
        "UPDATE game_players SET health=LEAST(100,health+5) WHERE telegram_id=$1",
        [ctx.from.id],
      );
    }
    const fresh = (
      await client.query("SELECT treasury FROM game_players WHERE telegram_id=$1", [ctx.from.id])
    ).rows[0];
    await client.query(
      "INSERT INTO game_ledger(telegram_id,description,amount,balance) VALUES($1,$2,0,$3)",
      [
        ctx.from.id,
        action === "stability" ? "فرمان آرام‌سازی و آشتی ملی" : "کارزار بهداشت عمومی",
        fresh.treasury,
      ],
    );
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
  const fresh = await get(ctx.from.id);
  await edit(
    ctx,
    "✅ فرمان بدون کسر از خزانه اجرا شد.\nخزانه: " +
      money(fresh.treasury) +
      "\nثبات: " +
      fmt(fresh.stability) +
      "٪ | مشروعیت: " +
      fmt(fresh.legitimacy) +
      "٪ | سلامت: " +
      fmt(fresh.health) +
      "٪",
    playerK([
      [{ text: "🏛️ سیاست داخلی", callback_data: "n:internal" }],
      [{ text: "🏛️ دربار", callback_data: "m:n" }],
    ]),
  );
});
bot.callbackQuery(/^commodity:([A-Z]+)$/, async (ctx) => {
  await ctx.answerCallbackQuery();
  const p = await ready(ctx);
  if (!p) return;
  await refreshCommodities();
  const r = await pool.query(
    "SELECT c.*,COALESCE(h.units,0) AS units FROM game_commodities c LEFT JOIN game_commodity_holdings h ON h.symbol=c.symbol AND h.telegram_id=$1 WHERE c.symbol=$2",
    [ctx.from.id, ctx.match[1]],
  );
  const x = r.rows[0];
  if (!x) {
    await say(ctx, "کالا پیدا نشد.", nation());
    return;
  }
  await edit(
    ctx,
    "<b>" +
      x.name +
      "</b>\nقیمت هر واحد: " +
      money(x.price) +
      "\nتغییر: " +
      x.change_pct +
      "٪\nموجودی شما: " +
      fmt(x.units),
    playerK([
      [{ text: "🟢 خرید از بازار پایه", callback_data: "commoditybuy:" + x.symbol }],
      [{ text: "📤 عرضه به کشورهای دیگر", callback_data: "exoffer:commodity:" + x.symbol }],
      [{ text: "🔴 فروش به بازار پایه", callback_data: "commoditysell:" + x.symbol }],
      [{ text: "↩️ بازگشت به بازار بورس و کالا", callback_data: "n:stocks" }],
    ]),
  );
});
bot.callbackQuery(/^commoditybuy:([A-Z]+)$/, async (ctx) => {
  await ctx.answerCallbackQuery();
  const p = await ready(ctx);
  if (!p) return;
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const c = (
      await client.query("SELECT * FROM game_commodities WHERE symbol=$1 FOR UPDATE", [
        ctx.match[1],
      ])
    ).rows[0];
    const pl = (
      await client.query("SELECT treasury FROM game_players WHERE telegram_id=$1 FOR UPDATE", [
        ctx.from.id,
      ])
    ).rows[0];
    if (!c || !pl || Number(pl.treasury) < Number(c.price)) {
      await client.query("ROLLBACK");
      await say(ctx, "کالا موجود نیست یا خزانه برای خرید کافی نیست.", nation());
      return;
    }
    const bal = Number(pl.treasury) - Number(c.price);
    await client.query("UPDATE game_players SET treasury=$2 WHERE telegram_id=$1", [
      ctx.from.id,
      bal,
    ]);
    await client.query(
      "INSERT INTO game_commodity_holdings(telegram_id,symbol,units) VALUES($1,$2,1) ON CONFLICT(telegram_id,symbol) DO UPDATE SET units=game_commodity_holdings.units+1",
      [ctx.from.id, c.symbol],
    );
    await client.query(
      "INSERT INTO game_ledger(telegram_id,description,amount,balance) VALUES($1,$2,$3,$4)",
      [ctx.from.id, "خرید کالای " + c.symbol, -Number(c.price), bal],
    );
    await client.query("COMMIT");
    await say(
      ctx,
      "خرید انجام شد؛ " + money(c.price) + " از خزانه کسر شد.",
      playerK([
        [{ text: "🛢️ ادامه در بازار کالا", callback_data: "n:commodities" }],
        [{ text: "🏛️ بازگشت به دربار", callback_data: "m:n" }],
      ]),
    );
  } catch (e) {
    await client.query("ROLLBACK");
    throw e;
  } finally {
    client.release();
  }
});
bot.callbackQuery(/^commoditysell:([A-Z]+)$/, async (ctx) => {
  await ctx.answerCallbackQuery();
  const p = await ready(ctx);
  if (!p) return;
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const c = (
      await client.query("SELECT * FROM game_commodities WHERE symbol=$1 FOR UPDATE", [
        ctx.match[1],
      ])
    ).rows[0];
    const h = (
      await client.query(
        "SELECT units FROM game_commodity_holdings WHERE telegram_id=$1 AND symbol=$2 FOR UPDATE",
        [ctx.from.id, ctx.match[1]],
      )
    ).rows[0];
    const pl = (
      await client.query("SELECT treasury FROM game_players WHERE telegram_id=$1 FOR UPDATE", [
        ctx.from.id,
      ])
    ).rows[0];
    if (!c || !h || Number(h.units) < 1 || !pl) {
      await client.query("ROLLBACK");
      await say(ctx, "برای فروش، موجودی کافی ندارید.", nation());
      return;
    }
    const bal = Number(pl.treasury) + Number(c.price);
    await client.query(
      "UPDATE game_commodity_holdings SET units=units-1 WHERE telegram_id=$1 AND symbol=$2",
      [ctx.from.id, c.symbol],
    );
    await client.query("UPDATE game_players SET treasury=$2 WHERE telegram_id=$1", [
      ctx.from.id,
      bal,
    ]);
    await client.query(
      "INSERT INTO game_ledger(telegram_id,description,amount,balance) VALUES($1,$2,$3,$4)",
      [ctx.from.id, "فروش کالای " + c.symbol, Number(c.price), bal],
    );
    await client.query("COMMIT");
    await say(
      ctx,
      "فروش انجام شد؛ " + money(c.price) + " به خزانه افزوده شد.",
      playerK([
        [{ text: "🛢️ ادامه در بازار کالا", callback_data: "n:commodities" }],
        [{ text: "🏛️ بازگشت به دربار", callback_data: "m:n" }],
      ]),
    );
  } catch (e) {
    await client.query("ROLLBACK");
    throw e;
  } finally {
    client.release();
  }
});
bot.callbackQuery(/^commodityportfolio$/, async (ctx) => {
  await ctx.answerCallbackQuery();
  return edit(
    ctx,
    "سبد کالاها و سهام در بخش پشتوانه بورسی من یکپارچه شده است.",
    playerK([
      [{ text: "💼 پشتوانه بورسی من", callback_data: "assetportfolio" }],
      [{ text: "📈 بورس و کالا", callback_data: "n:stocks" }],
      [{ text: "🏛️ بازگشت به دربار", callback_data: "m:n" }],
    ]),
  );
});
bot.callbackQuery(/^stock:([A-Z]+)$/, async (ctx) => {
  await ctx.answerCallbackQuery();
  const p = await ready(ctx);
  if (!p) return;
  await refreshStocks();
  const r = await pool.query(
    "SELECT s.*,COALESCE(h.shares,0) AS shares FROM game_stocks s LEFT JOIN game_stock_holdings h ON h.symbol=s.symbol AND h.telegram_id=$1 WHERE s.symbol=$2",
    [ctx.from.id, ctx.match[1]],
  );
  const x = r.rows[0];
  if (!x) {
    await say(ctx, "نماد پیدا نشد.", nation());
    return;
  }
  await edit(
    ctx,
    "<b>" +
      x.name +
      " (" +
      x.symbol +
      ")</b>\nقیمت هر سهم: " +
      money(x.price) +
      "\nتغییر: " +
      x.change_pct +
      "٪\nسهام شما: " +
      fmt(x.shares),
    playerK([
      [{ text: "🟢 خرید از بازار پایه", callback_data: "stockbuy:" + x.symbol }],
      [{ text: "📤 عرضه به کشورهای دیگر", callback_data: "exoffer:stock:" + x.symbol }],
      [{ text: "🔴 فروش به بازار پایه", callback_data: "stocksell:" + x.symbol }],
      [{ text: "↩️ بازگشت به بورس", callback_data: "n:stocks" }],
    ]),
  );
});
bot.callbackQuery(/^stockbuy:([A-Z]+)$/, async (ctx) => {
  await ctx.answerCallbackQuery();
  const p = await ready(ctx);
  if (!p) return;
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const st = (
      await client.query("SELECT * FROM game_stocks WHERE symbol=$1 FOR UPDATE", [ctx.match[1]])
    ).rows[0];
    const pl = (
      await client.query("SELECT treasury FROM game_players WHERE telegram_id=$1 FOR UPDATE", [
        ctx.from.id,
      ])
    ).rows[0];
    if (!st || !pl || Number(pl.treasury) < Number(st.price)) {
      await client.query("ROLLBACK");
      await say(ctx, "نماد در دسترس نیست یا خزانه برای خرید سهم کافی نیست.", nation());
      return;
    }
    await client.query("UPDATE game_players SET treasury=treasury-$2 WHERE telegram_id=$1", [
      ctx.from.id,
      st.price,
    ]);
    await client.query(
      "INSERT INTO game_stock_holdings(telegram_id,symbol,shares) VALUES($1,$2,1) ON CONFLICT(telegram_id,symbol) DO UPDATE SET shares=game_stock_holdings.shares+1",
      [ctx.from.id, st.symbol],
    );
    await client.query(
      "INSERT INTO game_ledger(telegram_id,description,amount,balance) VALUES($1,$2,$3,$4)",
      [
        ctx.from.id,
        "خرید سهم " + st.symbol,
        -Number(st.price),
        Number(pl.treasury) - Number(st.price),
      ],
    );
    await client.query("COMMIT");
    await say(
      ctx,
      "✅ یک سهم " + st.symbol + " خریداری شد؛ مبلغ " + money(st.price) + " از خزانه کسر شد.",
      playerK([
        [{ text: "📈 ادامه در بورس", callback_data: "n:stocks" }],
        [{ text: "🏛 بازگشت به دربار", callback_data: "m:n" }],
      ]),
    );
  } catch (e) {
    await client.query("ROLLBACK");
    throw e;
  } finally {
    client.release();
  }
});
bot.callbackQuery(/^stocksell:([A-Z]+)$/, async (ctx) => {
  await ctx.answerCallbackQuery();
  const p = await ready(ctx);
  if (!p) return;
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const st = (
      await client.query("SELECT * FROM game_stocks WHERE symbol=$1 FOR UPDATE", [ctx.match[1]])
    ).rows[0];
    const h = (
      await client.query(
        "SELECT shares FROM game_stock_holdings WHERE telegram_id=$1 AND symbol=$2 FOR UPDATE",
        [ctx.from.id, ctx.match[1]],
      )
    ).rows[0];
    if (!st || !h || Number(h.shares) < 1) {
      await client.query("ROLLBACK");
      await say(ctx, "برای فروش، سهمی از این نماد در سبد شما نیست.", nation());
      return;
    }
    await client.query(
      "UPDATE game_stock_holdings SET shares=shares-1 WHERE telegram_id=$1 AND symbol=$2",
      [ctx.from.id, st.symbol],
    );
    await client.query("UPDATE game_players SET treasury=treasury+$2 WHERE telegram_id=$1", [
      ctx.from.id,
      st.price,
    ]);
    const balance = Number(p.treasury) + Number(st.price);
    await client.query(
      "INSERT INTO game_ledger(telegram_id,description,amount,balance) VALUES($1,$2,$3,$4)",
      [ctx.from.id, "فروش سهم " + st.symbol, Number(st.price), balance],
    );
    await client.query("COMMIT");
    await say(
      ctx,
      "✅ یک سهم " + st.symbol + " فروخته شد؛ " + money(st.price) + " به خزانه افزوده شد.",
      playerK([
        [{ text: "📈 ادامه در بورس", callback_data: "n:stocks" }],
        [{ text: "🏛 بازگشت به دربار", callback_data: "m:n" }],
      ]),
    );
  } catch (e) {
    await client.query("ROLLBACK");
    throw e;
  } finally {
    client.release();
  }
});
bot.callbackQuery(/^exorders$/, async (ctx) => {
  await ctx.answerCallbackQuery();
  const r = await pool.query(
    "SELECT o.*,p.display_name,p.country_id,COALESCE(st.name,cm.name) AS asset_name FROM game_exchange_orders o JOIN game_players p ON p.telegram_id=o.seller_id LEFT JOIN game_stocks st ON o.asset_type='stock' AND st.symbol=o.symbol LEFT JOIN game_commodities cm ON o.asset_type='commodity' AND cm.symbol=o.symbol WHERE o.status='open' AND o.seller_id<>$1 AND p.approved=TRUE AND p.country_id IS NOT NULL ORDER BY o.id DESC LIMIT 20",
    [ctx.from.id],
  );
  const rows = r.rows.map((o) => [
    {
      text: `${country(o.country_id)?.[1] || o.display_name} | ${o.asset_name} ×${fmt(o.quantity)} | ${money(o.unit_price)}/واحد`,
      callback_data: "exbuy:" + o.id,
    },
  ]);
  if (!rows.length) rows.push([{ text: "هنوز سفارش فعالی ثبت نشده", callback_data: "noop" }]);
  rows.push(
    [{ text: "↻ بازگشت به بورس", callback_data: "n:stocks" }],
    [{ text: "🏛 دربار", callback_data: "m:n" }],
  );
  return edit(
    ctx,
    "<b>🌐 سفارش‌های فعال کشورها</b>\nخرید از کشور دیگر: انتخاب سفارش و پرداخت از خزانه‌ی شما.",
    playerK(rows),
  );
});
bot.callbackQuery(/^exoffer:(stock|commodity):([A-Z]+)$/, async (ctx) => {
  await ctx.answerCallbackQuery();
  const p = await ready(ctx);
  if (!p) return;
  const type = ctx.match[1],
    symbol = ctx.match[2];
  const h =
    type === "stock"
      ? (
          await pool.query(
            "SELECT shares AS qty FROM game_stock_holdings WHERE telegram_id=$1 AND symbol=$2",
            [ctx.from.id, symbol],
          )
        ).rows[0]
      : (
          await pool.query(
            "SELECT units AS qty FROM game_commodity_holdings WHERE telegram_id=$1 AND symbol=$2",
            [ctx.from.id, symbol],
          )
        ).rows[0];
  if (!h || Number(h.qty) < 1) {
    await say(
      ctx,
      "برای عرضه، ابتدا باید این سهم یا کالا را در پشتوانه‌ی خود داشته باشید.",
      playerK([
        [{ text: "💼 پشتوانه بورسی من", callback_data: "assetportfolio" }],
        [{ text: "📈 بورس", callback_data: "n:stocks" }],
      ]),
    );
    return;
  }
  pendingTradeInput.set(ctx.from.id, {
    step: "quantity",
    marketAsset: true,
    assetType: type,
    symbol,
  });
  await ctx.reply(
    "<b>مرحله ۱ از ۲ — مقدار سفارش فروش</b>\nموجودی شما: " +
      fmt(h.qty) +
      "\nچند واحد را برای فروش به کشورهای دیگر عرضه می‌کنید؟",
    { parse_mode: "HTML", reply_markup: { force_reply: true, selective: true } },
  );
});
bot.callbackQuery(/^exbuy:(\d+)$/, async (ctx) => {
  await ctx.answerCallbackQuery();
  const p = await ready(ctx);
  if (!p) return;
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const o = (
      await client.query(
        "SELECT * FROM game_exchange_orders WHERE id=$1 AND status='open' FOR UPDATE",
        [Number(ctx.match[1])],
      )
    ).rows[0];
    if (!o || Number(o.seller_id) === Number(ctx.from.id)) {
      await client.query("ROLLBACK");
      await say(ctx, "این سفارش دیگر در دسترس نیست.", nation());
      return;
    }
    const buyer = (
      await client.query(
        "SELECT treasury,country_id FROM game_players WHERE telegram_id=$1 FOR UPDATE",
        [ctx.from.id],
      )
    ).rows[0];
    const total = Number(o.quantity) * Number(o.unit_price);
    if (!buyer || Number(buyer.treasury) < total) {
      await client.query("ROLLBACK");
      await say(ctx, "خزانه‌ی کشور برای خرید این سفارش کافی نیست.", nation());
      return;
    }
    const seller = (
      await client.query("SELECT country_id FROM game_players WHERE telegram_id=$1 FOR UPDATE", [
        o.seller_id,
      ])
    ).rows[0];
    await client.query("UPDATE game_players SET treasury=treasury-$2 WHERE telegram_id=$1", [
      ctx.from.id,
      total,
    ]);
    await client.query("UPDATE game_players SET treasury=treasury+$2 WHERE telegram_id=$1", [
      o.seller_id,
      total,
    ]);
    if (o.asset_type === "stock")
      await client.query(
        "INSERT INTO game_stock_holdings(telegram_id,symbol,shares) VALUES($1,$2,$3) ON CONFLICT(telegram_id,symbol) DO UPDATE SET shares=game_stock_holdings.shares+EXCLUDED.shares",
        [ctx.from.id, o.symbol, o.quantity],
      );
    else
      await client.query(
        "INSERT INTO game_commodity_holdings(telegram_id,symbol,units) VALUES($1,$2,$3) ON CONFLICT(telegram_id,symbol) DO UPDATE SET units=game_commodity_holdings.units+EXCLUDED.units",
        [ctx.from.id, o.symbol, o.quantity],
      );
    await client.query("UPDATE game_exchange_orders SET status='sold' WHERE id=$1", [o.id]);
    await client.query(
      "INSERT INTO game_ledger(telegram_id,description,amount,balance) VALUES($1,$2,$3,$4)",
      [
        ctx.from.id,
        "خرید " + o.symbol + " از " + (country(seller?.country_id)?.[1] || "کشور دیگر"),
        -total,
        Number(buyer.treasury) - total,
      ],
    );
    const sellerBal = (
      await client.query("SELECT treasury FROM game_players WHERE telegram_id=$1", [o.seller_id])
    ).rows[0];
    await client.query(
      "INSERT INTO game_ledger(telegram_id,description,amount,balance) VALUES($1,$2,$3,$4)",
      [
        o.seller_id,
        "فروش " + o.symbol + " به " + (country(buyer.country_id)?.[1] || "کشور دیگر"),
        total,
        sellerBal.treasury,
      ],
    );
    await client.query("COMMIT");
    await say(
      ctx,
      "🤝 معامله‌ی بورسی بین کشورها انجام شد.\n\nخریدار: " +
        (country(buyer.country_id)?.[1] || "کشور شما") +
        "\nفروشنده: " +
        (country(seller?.country_id)?.[1] || "کشور دیگر") +
        "\nنماد: " +
        o.symbol +
        " ×" +
        fmt(o.quantity) +
        "\nمبلغ: " +
        money(total),
      playerK([
        [{ text: "📈 ادامه‌ی بورس", callback_data: "n:stocks" }],
        [{ text: "🏛 دربار", callback_data: "m:n" }],
      ]),
    );
  } catch (e) {
    await client.query("ROLLBACK");
    throw e;
  } finally {
    client.release();
  }
});
bot.callbackQuery(/^excancel:(\d+)$/, async (ctx) => {
  await ctx.answerCallbackQuery();
  const p = await ready(ctx);
  if (!p) return;
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const o = (
      await client.query(
        "SELECT * FROM game_exchange_orders WHERE id=$1 AND seller_id=$2 AND status='open' FOR UPDATE",
        [Number(ctx.match[1]), ctx.from.id],
      )
    ).rows[0];
    if (!o) {
      await client.query("ROLLBACK");
      await say(ctx, "سفارش دیگر فعال نیست.", nation());
      return;
    }
    if (o.asset_type === "stock")
      await client.query(
        "INSERT INTO game_stock_holdings(telegram_id,symbol,shares) VALUES($1,$2,$3) ON CONFLICT(telegram_id,symbol) DO UPDATE SET shares=game_stock_holdings.shares+EXCLUDED.shares",
        [ctx.from.id, o.symbol, o.quantity],
      );
    else
      await client.query(
        "INSERT INTO game_commodity_holdings(telegram_id,symbol,units) VALUES($1,$2,$3) ON CONFLICT(telegram_id,symbol) DO UPDATE SET units=game_commodity_holdings.units+EXCLUDED.units",
        [ctx.from.id, o.symbol, o.quantity],
      );
    await client.query("UPDATE game_exchange_orders SET status='cancelled' WHERE id=$1", [o.id]);
    await client.query("COMMIT");
    await say(
      ctx,
      "سفارش لغو شد و دارایی به پشتوانه‌ی شما برگشت.",
      playerK([
        [{ text: "📈 بورس و کالا", callback_data: "n:stocks" }],
        [{ text: "💼 پشتوانه بورسی", callback_data: "assetportfolio" }],
      ]),
    );
  } catch (e) {
    await client.query("ROLLBACK");
    throw e;
  } finally {
    client.release();
  }
});
bot.callbackQuery(/^assetportfolio$/, async (ctx) => {
  await ctx.answerCallbackQuery();
  const p = await ready(ctx);
  if (!p) return;
  const a = await pool.query(
    "SELECT s.name,s.symbol,h.shares AS qty,s.price,h.shares*s.price AS value,'سهام' AS kind FROM game_stock_holdings h JOIN game_stocks s ON s.symbol=h.symbol WHERE h.telegram_id=$1 AND h.shares>0",
    [ctx.from.id],
  );
  const b = await pool.query(
    "SELECT c.name,c.symbol,h.units AS qty,c.price,h.units*c.price AS value,'کالا' AS kind FROM game_commodity_holdings h JOIN game_commodities c ON c.symbol=h.symbol WHERE h.telegram_id=$1 AND h.units>0",
    [ctx.from.id],
  );
  const all = [...a.rows, ...b.rows].sort((x, y) => Number(y.value) - Number(x.value));
  const total = all.reduce((n, x) => n + Number(x.value), 0);
  await edit(
    ctx,
    all.length
      ? "<b>💼 پشتوانه بورسی من</b>\nارزش کل: " +
          money(total) +
          "\n\n" +
          all
            .map(
              (x) =>
                x.kind +
                " — " +
                x.name +
                " (" +
                x.symbol +
                ")\nمقدار: " +
                fmt(x.qty) +
                " | ارزش: " +
                money(x.value),
            )
            .join("\n\n")
      : "<b>💼 پشتوانه بورسی من</b>\nهنوز سهام یا کالایی در سبد شما نیست.",
    playerK([
      [{ text: "📈 بازگشت به بورس و کالا", callback_data: "n:stocks" }],
      [{ text: "🏛️ بازگشت به دربار", callback_data: "m:n" }],
    ]),
  );
});
bot.callbackQuery(/^portfolio$/, async (ctx) => {
  await ctx.answerCallbackQuery();
  return edit(
    ctx,
    "سبد سهام و کالا در بخش پشتوانه بورسی من یکپارچه شده است.",
    playerK([
      [{ text: "💼 پشتوانه بورسی من", callback_data: "assetportfolio" }],
      [{ text: "📈 بورس و کالا", callback_data: "n:stocks" }],
      [{ text: "🏛️ بازگشت به دربار", callback_data: "m:n" }],
    ]),
  );
});
bot.callbackQuery(/^adj:(tax|tariff|wage|service_budget):(-?\d+)$/, async (ctx) => {
  await ctx.answerCallbackQuery();
  const p = await ready(ctx);
  if (!p) return;
  const f = ctx.match[1],
    rawDelta = Number(ctx.match[2]),
    delta = f === "wage" || f === "service_budget" ? rawDelta * economyScale : rawDelta,
    lim = {
      tax: [0, 60],
      tariff: [0, 50],
      wage: [10 * economyScale, 10000 * economyScale],
      service_budget: [0, 10000000 * economyScale],
    }[f],
    v = Math.max(lim[0], Math.min(lim[1], Number(p[f]) + delta));
  const q =
    f === "tax" && delta > 0
      ? "UPDATE game_players SET tax_rate=$2,stability=GREATEST(0,stability-1),legitimacy=GREATEST(0,legitimacy-1) WHERE telegram_id=$1"
      : `UPDATE game_players SET ${f}=$2 WHERE telegram_id=$1`;
  await pool.query(q, [ctx.from.id, v]);
  await say(ctx, "تغییر سیاست ثبت شد.\n\n" + (await status(await get(ctx.from.id))), nation());
});
bot.callbackQuery(/^build:(industry|agriculture|infrastructure)$/, async (ctx) => {
  await ctx.answerCallbackQuery();
  const p = await ready(ctx);
  if (!p) return;
  const f = ctx.match[1],
    need = developmentResourceCosts[f],
    shortage = resourceShortages(p, need);
  if (shortage.length) {
    await say(
      ctx,
      "مواد اولیه برای توسعه کافی نیست: " +
        resourceCostDescription(Object.fromEntries(shortage)) +
        ".",
      nation(),
    );
    return;
  }
  const changes = [
    f + "=" + f + "+1",
    ...Object.entries(need).map(([r, q]) => r + "=GREATEST(0," + r + "-" + q + ")"),
  ];
  await pool.query("UPDATE game_players SET " + changes.join(",") + " WHERE telegram_id=$1", [
    ctx.from.id,
  ]);
  await pool.query(
    "INSERT INTO game_ledger(telegram_id,description,amount,balance) VALUES($1,$2,$3,$4)",
    [ctx.from.id, "پروژه‌ی توسعه‌ی " + f + " (هزینه منابع)", 0, p.treasury],
  );
  await say(
    ctx,
    "پروژه تکمیل شد؛ منابع مصرف‌شده: " + resourceCostDescription(need) + ". خزانه تغییر نکرد.",
    nation(),
  );
});
bot.callbackQuery(/^ledger$/, async (ctx) => {
  await ctx.answerCallbackQuery();
  const r = await pool.query(
    "SELECT description,amount,balance FROM game_ledger WHERE telegram_id=$1 ORDER BY id DESC LIMIT 15",
    [ctx.from.id],
  );
  await edit(
    ctx,
    r.rows.length
      ? "<blockquote><b>📒 دفتر کل خزانه</b>\n━━━━━━━━━━━━━━━━━━\n" +
          r.rows
            .map(
              (x) =>
                "🧾 <b>" +
                x.description +
                "</b>\nتغییر موجودی: " +
                money(x.amount) +
                "\nمانده پس از عملیات: " +
                money(x.balance),
            )
            .join("\n\n━━━━━━━━━━━━━━━━━━\n\n") +
          "\n━━━━━━━━━━━━━━━━━━</blockquote>"
      : "<blockquote>📒 دفتر حساب خالی است.</blockquote>",
    back(),
  );
});
bot.callbackQuery(/^partnertrade:(\d+)$/, async (ctx) => {
  await ctx.answerCallbackQuery();
  const p = await ready(ctx);
  if (!p) return;
  const other = Number(ctx.match[1]),
    target = await get(other),
    rel = (
      await pool.query("SELECT relation FROM game_relations WHERE player_id=$1 AND other_id=$2", [
        ctx.from.id,
        other,
      ])
    ).rows[0];
  if (!target?.approved || rel?.relation !== "trade_pact") {
    await say(
      ctx,
      "برای تجارت مستقیم با این کشور، ابتدا پیمان تجاری را از وزارت امور خارجه بپذیرید.",
      playerK([
        [{ text: "📦 پیشنهاد پیمان تجاری", callback_data: "dipoffer:trade_pact:" + other }],
        [{ text: "↩️ پرونده دیپلماتیک", callback_data: "dip:" + other }],
      ]),
    );
    return;
  }
  const r = await pool.query(
    "SELECT id,resource,quantity,unit_price FROM game_trade WHERE seller_id=$1 AND status='open' ORDER BY id DESC LIMIT 20",
    [other],
  );
  const rows = r.rows.map((x) => [
    {
      text:
        resourceLabel(x.resource) + " ×" + fmt(x.quantity) + " · " + money(x.unit_price) + "/واحد",
      callback_data: "buy:" + x.id,
    },
  ]);
  if (!rows.length)
    rows.push([{ text: "📭 این کشور هنوز کالایی عرضه نکرده است.", callback_data: "noop" }]);
  rows.push(
    [{ text: "📤 عرضه‌ی منابع شما", callback_data: "tradeoffer" }],
    [{ text: "🔄 تازه‌سازی", callback_data: "partnertrade:" + other }],
    [{ text: "↩️ پرونده دیپلماتیک", callback_data: "dip:" + other }],
  );
  await edit(
    ctx,
    "<b>🛒 تجارت دوجانبه</b>\n\nکشور شریک: " +
      (country(target.country_id)?.[1] || target.display_name) +
      "\n🤝 پیمان تجاری فعال است.\n\nفقط پیشنهادهای همین کشور نمایش داده می‌شود. برای معامله، پیشنهاد کالا را انتخاب کنید یا منابع خود را عرضه کنید.",
    playerK(rows),
  );
});
bot.callbackQuery(/^tc:center$/, async (ctx) => {
  await ctx.answerCallbackQuery();
  const p = await ready(ctx);
  if (!p) return;
  const [incoming, outgoing] = await Promise.all([
    pool.query(
      "SELECT COUNT(*)::int AS n FROM game_trade_contracts WHERE recipient_id=$1 AND status='pending'",
      [ctx.from.id],
    ),
    pool.query(
      "SELECT COUNT(*)::int AS n FROM game_trade_contracts WHERE proposer_id=$1 AND status='pending'",
      [ctx.from.id],
    ),
  ]);
  await edit(
    ctx,
    "<b>📜 مرکز قراردادهای تجاری</b>\n\n📨 قراردادهای دریافتی: " +
      incoming.rows[0].n +
      "\n📤 پیشنهادهای ارسال‌شده و در انتظار پاسخ: " +
      outgoing.rows[0].n +
      "\n\nاز یک بخش وارد شوید:",
    playerK([
      [{ text: "✍️ ایجاد و ارسال قرارداد", callback_data: "tradeoffer" }],
      [{ text: "📨 بررسی قراردادهای دریافتی", callback_data: "tc:inbox" }],
      [{ text: "↩️ بازار تجارت", callback_data: "n:trade" }],
    ]),
  );
});
bot.callbackQuery(/^tradeoffer$/, async (ctx) => {
  await ctx.answerCallbackQuery();
  const p = await ready(ctx);
  if (!p) return;
  const rows = Object.keys(continentNames).map((k) => [
    { text: continentNames[k], callback_data: "tc:continent:" + k },
  ]);
  rows.push([{ text: "↩️ بازار تجارت", callback_data: "n:trade" }]);
  await edit(
    ctx,
    "<b>📜 پیشنهاد قرارداد تجاری</b>\n\nابتدا قاره را انتخاب کنید؛ سپس فهرست کشورها بر اساس قاره نمایش داده می‌شود.",
    playerK(rows),
  );
});
bot.callbackQuery(
  /^tc:continent:(europe|asia|africa|north_america|south_america|oceania)$/,
  async (ctx) => {
    await ctx.answerCallbackQuery();
    const p = await ready(ctx);
    if (!p) return;
    const region = ctx.match[1],
      ids = (
        await pool.query(
          "SELECT country_id FROM game_players WHERE approved=TRUE AND telegram_id<>$1 AND country_id IS NOT NULL",
          [ctx.from.id],
        )
      ).rows.map((x) => x.country_id),
      active = new Set(ids),
      list = countries
        .filter((c) => continentOf(c[0]) === region && active.has(c[0]))
        .sort((a, b) => a[1].localeCompare(b[1], "fa")),
      rows = [];
    for (let i = 0; i < list.length; i += 2)
      rows.push(
        list.slice(i, i + 2).map((c) => ({ text: c[1], callback_data: "tc:country:" + c[0] })),
      );
    if (!rows.length)
      rows.push([{ text: "در این قاره کشور بازیکن فعالی نیست", callback_data: "noop" }]);
    rows.push(
      [{ text: "↩️ بازگشت به قاره‌ها", callback_data: "tradeoffer" }],
      [{ text: "↩️ بازار تجارت", callback_data: "n:trade" }],
    );
    return edit(
      ctx,
      "<b>📜 پیشنهاد قرارداد تجاری</b>\nقاره: " +
        continentNames[region] +
        "\n\nفقط نام کشورها نمایش داده می‌شود. کشور موردنظر را انتخاب کنید:",
      playerK(rows),
    );
  },
);
bot.callbackQuery(/^tc:country:([a-z0-9_]+)$/, async (ctx) => {
  await ctx.answerCallbackQuery();
  const p = await ready(ctx);
  if (!p) return;
  const id = ctx.match[1],
    c = country(id);
  if (!c) {
    await say(ctx, "کشور انتخاب‌شده معتبر نیست.");
    return;
  }
  const target = (
    await pool.query(
      "SELECT telegram_id FROM game_players WHERE approved=TRUE AND country_id=$1 AND telegram_id<>$2 LIMIT 1",
      [id, ctx.from.id],
    )
  ).rows[0];
  if (!target) {
    await say(ctx, "این کشور بازیکن فعال ندارد؛ کشور دیگری انتخاب کنید.");
    return;
  }
  return edit(
    ctx,
    "<b>کشور طرف قرارداد</b>\n\n🌍 " + c[1] + "\n\nبرای ادامه، کشور را انتخاب کنید:",
    playerK([
      [{ text: c[1], callback_data: "tc:partner:" + target.telegram_id }],
      [{ text: "↩️ بازگشت به فهرست کشورها", callback_data: "tc:continent:" + continentOf(id) }],
    ]),
  );
});
bot.callbackQuery(/^tc:partner:(\d+)$/, async (ctx) => {
  await ctx.answerCallbackQuery();
  const p = await ready(ctx);
  if (!p) return;
  const other = Number(ctx.match[1]),
    target = await get(other),
    rel = (
      await pool.query("SELECT relation FROM game_relations WHERE player_id=$1 AND other_id=$2", [
        ctx.from.id,
        other,
      ])
    ).rows[0];
  if (!target?.approved || rel?.relation !== "trade_pact") {
    await say(
      ctx,
      "برای قرارداد تجاری باید ابتدا پیمان تجاری با این کشور فعال باشد.",
      playerK([
        [{ text: "📦 پیشنهاد پیمان تجاری", callback_data: "dipoffer:trade_pact:" + other }],
        [{ text: "↩️ بازگشت", callback_data: "n:trade" }],
      ]),
    );
    return;
  }
  pendingTradeInput.set(ctx.from.id, { step: "contract_offer_qty", partner: other });
  await edit(
    ctx,
    "<b>📜 قرارداد با " +
      (country(target.country_id)?.[1] || target.display_name) +
      "</b>\n\nمرحله ۱: منبعی را که شما می‌فرستید انتخاب کنید.",
    playerK([
      [
        { text: "🌾 غله", callback_data: "tc:offer:grain" },
        { text: "🪨 زغال", callback_data: "tc:offer:coal" },
      ],
      [
        { text: "⛓ آهن", callback_data: "tc:offer:iron" },
        { text: "🧵 پارچه", callback_data: "tc:offer:cloth" },
      ],
      [
        { text: "🛢 نفت", callback_data: "tc:offer:oil" },
        { text: "🪙 طلا", callback_data: "tc:offer:gold_stock" },
      ],
      [{ text: "💵 دلار نقدی", callback_data: "tc:offer:cash" }],
      [{ text: "لغو", callback_data: "n:trade" }],
    ]),
  );
});
bot.callbackQuery(/^tc:offer:(grain|coal|iron|cloth|oil|gold_stock|cash)$/, async (ctx) => {
  await ctx.answerCallbackQuery();
  const st = pendingTradeInput.get(ctx.from.id);
  if (!st?.partner) return;
  st.offer_resource = ctx.match[1];
  st.step = "contract_offer_qty";
  pendingTradeInput.set(ctx.from.id, st);
  await ctx.reply(
    "مقدار " +
      resourceNames[st.offer_resource] +
      (st.offer_resource === "cash" ? " (به میلیون دلار)" : "") +
      " که می‌فرستید را عددی وارد کنید. موجودی شما: " +
      (st.offer_resource === "cash"
        ? money((await get(ctx.from.id)).treasury)
        : fmt((await get(ctx.from.id))[st.offer_resource])),
    { reply_markup: { force_reply: true, selective: true } },
  );
});
bot.callbackQuery(/^tc:want:(grain|coal|iron|cloth|oil|gold_stock|cash)$/, async (ctx) => {
  await ctx.answerCallbackQuery();
  const st = pendingTradeInput.get(ctx.from.id);
  if (!st?.partner || !st.offer_quantity) return;
  if (ctx.match[1] === st.offer_resource) {
    await say(ctx, "برای جلوگیری از انتقال مبهم، منبع دریافتی باید با منبع ارسالی متفاوت باشد.");
    return;
  }
  st.want_resource = ctx.match[1];
  st.step = "contract_want_qty";
  pendingTradeInput.set(ctx.from.id, st);
  await ctx.reply(
    "مقدار " +
      resourceNames[st.want_resource] +
      (st.want_resource === "cash" ? " (به میلیون دلار)" : "") +
      " را که در ازای کالا می‌خواهید دریافت کنید، وارد کنید.",
    { reply_markup: { force_reply: true, selective: true } },
  );
});
bot.callbackQuery(/^tc:route:(sea|land|air)$/, async (ctx) => {
  await ctx.answerCallbackQuery();
  const st = pendingTradeInput.get(ctx.from.id);
  if (!st?.partner || !st.want_quantity) return;
  st.transport = ctx.match[1];
  st.transit_cost = Math.round(
    (st.want_resource === "cash" ? st.want_quantity / economyScale : st.want_quantity) *
      { sea: 1, land: 2, air: 4 }[st.transport] *
      economyScale,
  );
  st.step = "contract_payer";
  pendingTradeInput.set(ctx.from.id, st);
  await edit(
    ctx,
    "<b>مرحله ۴ — پرداخت ترانزیت</b>\n\nمسیر: " +
      { sea: "🚢 دریایی — ارزان‌ترین", land: "🚆 زمینی — قیمت متوسط", air: "✈️ هوایی — گران‌ترین" }[
        st.transport
      ] +
      "\nهزینه‌ی برآوردی: " +
      money(st.transit_cost) +
      "\n\nچه کسی هزینه‌ی حمل را می‌پردازد؟",
    playerK([
      [{ text: "📤 فرستنده / فروشنده", callback_data: "tc:payer:seller" }],
      [{ text: "📥 گیرنده / خریدار", callback_data: "tc:payer:buyer" }],
      [{ text: "لغو", callback_data: "n:trade" }],
    ]),
  );
});
bot.callbackQuery(/^tc:payer:(seller|buyer)$/, async (ctx) => {
  await ctx.answerCallbackQuery();
  const st = pendingTradeInput.get(ctx.from.id);
  if (!st?.partner || !st.transport) return;
  st.transit_payer = ctx.match[1];
  st.step = "contract_confirm";
  pendingTradeInput.set(ctx.from.id, st);
  await edit(
    ctx,
    "<b>📋 پیش‌نمایش قرارداد</b>\n\nشما می‌فرستید: " +
      resourceNames[st.offer_resource] +
      " × " +
      formatTradeQuantity(st.offer_resource, st.offer_quantity) +
      "\nدر مقابل دریافت: " +
      resourceNames[st.want_resource] +
      " × " +
      formatTradeQuantity(st.want_resource, st.want_quantity) +
      "\nمسیر: " +
      { sea: "دریایی", land: "زمینی", air: "هوایی" }[st.transport] +
      "\nترانزیت: " +
      money(st.transit_cost) +
      " — پرداخت توسط " +
      (st.transit_payer === "seller" ? "فرستنده" : "گیرنده") +
      "\n\nبا ارسال، کالاهای ارسالی شما تا قبول یا رد پیشنهاد رزرو می‌شوند.",
    playerK([
      [{ text: "📨 ارسال قرارداد", callback_data: "tc:send" }],
      [{ text: "❌ لغو", callback_data: "n:trade" }],
    ]),
  );
});
bot.callbackQuery(/^tc:send$/, async (ctx) => {
  await ctx.answerCallbackQuery();
  const st = pendingTradeInput.get(ctx.from.id);
  if (!st || st.step !== "contract_confirm") return;
  const blocked = (
    await pool.query(
      "SELECT EXISTS(SELECT 1 FROM game_sanctions WHERE active=TRUE AND ((issuer_id=$1 AND target_id=$2) OR (issuer_id=$2 AND target_id=$1))) AS blocked",
      [ctx.from.id, st.partner],
    )
  ).rows[0]?.blocked;
  if (blocked) {
    pendingTradeInput.delete(ctx.from.id);
    await say(ctx, "🚫 به‌دلیل تحریم اقتصادی، قرارداد با این کشور قابل ارسال نیست.");
    return;
  }
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const p = (
      await client.query(
        "SELECT " +
          (st.offer_resource === "cash" ? "treasury" : st.offer_resource) +
          " AS stock FROM game_players WHERE telegram_id=$1 FOR UPDATE",
        [ctx.from.id],
      )
    ).rows[0];
    if (!p || Number(p.stock) < st.offer_quantity) {
      await client.query("ROLLBACK");
      pendingTradeInput.delete(ctx.from.id);
      await say(ctx, "موجودی برای رزرو قرارداد کافی نیست. دوباره پیشنهاد بسازید.");
      return;
    }
    await client.query(
      "UPDATE game_players SET " +
        (st.offer_resource === "cash" ? "treasury" : st.offer_resource) +
        "=" +
        (st.offer_resource === "cash" ? "treasury" : st.offer_resource) +
        "-$2 WHERE telegram_id=$1",
      [ctx.from.id, st.offer_quantity],
    );
    const c = (
      await client.query(
        "INSERT INTO game_trade_contracts(proposer_id,recipient_id,offer_resource,offer_quantity,want_resource,want_quantity,transport,transit_payer,transit_cost) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id",
        [
          ctx.from.id,
          st.partner,
          st.offer_resource,
          st.offer_quantity,
          st.want_resource,
          st.want_quantity,
          st.transport,
          st.transit_payer,
          st.transit_cost,
        ],
      )
    ).rows[0];
    await client.query("COMMIT");
    pendingTradeInput.delete(ctx.from.id);
    await say(
      ctx,
      "📨 قرارداد شماره " + c.id + " ارسال شد؛ کالاهای پیشنهادی رزرو شدند.",
      playerK([
        [{ text: "📜 مرکز قراردادهای تجاری", callback_data: "tc:center" }],
        [{ text: "↩️ بازار", callback_data: "n:trade" }],
      ]),
    );
    try {
      await bot.api.sendMessage(
        st.partner,
        "📨 یک قرارداد تجاری جدید از کشور دیگر دریافت کردید. برای بررسی وارد بخش قراردادها شوید.",
      );
    } catch {}
  } catch (e) {
    await client.query("ROLLBACK");
    throw e;
  } finally {
    client.release();
  }
});
bot.callbackQuery(/^tc:inbox$/, async (ctx) => {
  await ctx.answerCallbackQuery();
  const p = await ready(ctx);
  if (!p) return;
  const r = await pool.query(
    "SELECT c.*,p.country_id,p.display_name FROM game_trade_contracts c JOIN game_players p ON p.telegram_id=c.proposer_id WHERE c.recipient_id=$1 AND c.status='pending' AND p.approved=TRUE AND p.country_id IS NOT NULL ORDER BY c.id DESC LIMIT 20",
    [ctx.from.id],
  );
  const rows = r.rows.map((x) => [
    {
      text: "📜 #" + x.id + " · " + (country(x.country_id)?.[1] || x.display_name),
      callback_data: "tc:view:" + x.id,
    },
  ]);
  if (!rows.length) rows.push([{ text: "قرارداد دریافتی ندارید", callback_data: "noop" }]);
  rows.push([{ text: "↩️ بازار", callback_data: "n:trade" }]);
  await edit(ctx, "<b>📨 قراردادهای تجاری دریافتی</b>", playerK(rows));
});
bot.callbackQuery(/^tc:view:(\d+)$/, async (ctx) => {
  await ctx.answerCallbackQuery();
  const x = (
    await pool.query(
      "SELECT c.*,p.country_id,p.display_name FROM game_trade_contracts c JOIN game_players p ON p.telegram_id=c.proposer_id WHERE c.id=$1 AND c.recipient_id=$2 AND c.status='pending' AND p.approved=TRUE AND p.country_id IS NOT NULL",
      [Number(ctx.match[1]), ctx.from.id],
    )
  ).rows[0];
  if (!x) {
    await say(ctx, "این قرارداد دیگر فعال نیست.");
    return;
  }
  await edit(
    ctx,
    "<b>📜 قرارداد شماره " +
      x.id +
      "</b>\n\nطرف قرارداد: " +
      (country(x.country_id)?.[1] || x.display_name) +
      "\nارسال: " +
      resourceLabel(x.offer_resource) +
      " × " +
      formatTradeQuantity(x.offer_resource, x.offer_quantity) +
      "\nدرخواست در مقابل: " +
      resourceLabel(x.want_resource) +
      " × " +
      formatTradeQuantity(x.want_resource, x.want_quantity) +
      "\nمسیر: " +
      { sea: "🚢 دریایی", land: "🚆 زمینی", air: "✈️ هوایی" }[x.transport] +
      "\nهزینه‌ی ترانزیت: " +
      money(x.transit_cost) +
      " — پرداخت توسط " +
      (x.transit_payer === "seller" ? "فرستنده" : "گیرنده") +
      "\n\nبا قبول قرارداد، کالاها و هزینه‌ی ترانزیت طبق توافق منتقل می‌شوند.",
    playerK([
      [{ text: "✅ قبول و اجرای قرارداد", callback_data: "tc:accept:" + x.id }],
      [{ text: "❌ رد قرارداد", callback_data: "tc:reject:" + x.id }],
      [{ text: "↩️ قراردادها", callback_data: "tc:inbox" }],
    ]),
  );
});
bot.callbackQuery(/^tc:reject:(\d+)$/, async (ctx) => {
  await ctx.answerCallbackQuery();
  const id = Number(ctx.match[1]),
    client = await pool.connect();
  try {
    await client.query("BEGIN");
    const x = (
      await client.query(
        "SELECT * FROM game_trade_contracts WHERE id=$1 AND recipient_id=$2 AND status='pending' FOR UPDATE",
        [id, ctx.from.id],
      )
    ).rows[0];
    if (!x) {
      await client.query("ROLLBACK");
      await say(ctx, "قرارداد دیگر فعال نیست.");
      return;
    }
    await client.query(
      "UPDATE game_players SET " +
        (x.offer_resource === "cash" ? "treasury" : x.offer_resource) +
        "=" +
        (x.offer_resource === "cash" ? "treasury" : x.offer_resource) +
        "+$2 WHERE telegram_id=$1",
      [x.proposer_id, x.offer_quantity],
    );
    await client.query("UPDATE game_trade_contracts SET status='rejected' WHERE id=$1", [id]);
    await client.query("COMMIT");
    await say(ctx, "قرارداد رد شد؛ کالای رزروشده به فرستنده بازگشت.");
    try {
      await bot.api.sendMessage(
        x.proposer_id,
        "❌ قرارداد تجاری شماره " + id + " رد شد و کالای رزروشده به ذخایر شما برگشت.",
      );
    } catch {}
  } catch (e) {
    await client.query("ROLLBACK");
    throw e;
  } finally {
    client.release();
  }
});
bot.callbackQuery(/^tc:accept:(\d+)$/, async (ctx) => {
  await ctx.answerCallbackQuery();
  const id = Number(ctx.match[1]),
    client = await pool.connect();
  try {
    await client.query("BEGIN");
    const x = (
      await client.query(
        "SELECT * FROM game_trade_contracts WHERE id=$1 AND recipient_id=$2 AND status='pending' FOR UPDATE",
        [id, ctx.from.id],
      )
    ).rows[0];
    if (!x) {
      await client.query("ROLLBACK");
      await say(ctx, "قرارداد دیگر فعال نیست.");
      return;
    }
    const blocked = (
      await client.query(
        "SELECT EXISTS(SELECT 1 FROM game_sanctions WHERE active=TRUE AND ((issuer_id=$1 AND target_id=$2) OR (issuer_id=$2 AND target_id=$1))) AS blocked",
        [ctx.from.id, x.proposer_id],
      )
    ).rows[0]?.blocked;
    if (blocked) {
      await client.query("ROLLBACK");
      await say(ctx, "🚫 اجرای این قرارداد به‌دلیل تحریم اقتصادی ممنوع است.");
      return;
    }
    const buyer = (
      await client.query(
        "SELECT " +
          (x.want_resource === "cash" ? "treasury" : x.want_resource) +
          " AS stock,treasury,country_id FROM game_players WHERE telegram_id=$1 FOR UPDATE",
        [ctx.from.id],
      )
    ).rows[0];
    const seller = (
      await client.query("SELECT treasury FROM game_players WHERE telegram_id=$1 FOR UPDATE", [
        x.proposer_id,
      ])
    ).rows[0];
    if (
      !buyer ||
      Number(buyer.stock) < Number(x.want_quantity) ||
      (x.want_resource === "cash" &&
        x.transit_payer === "buyer" &&
        Number(buyer.treasury) < Number(x.want_quantity) + Number(x.transit_cost))
    ) {
      await client.query("ROLLBACK");
      await say(ctx, "منابع یا خزانه‌ی شما برای اجرای قرارداد و هزینه‌ی ترانزیت کافی نیست.");
      return;
    }
    const payerId = x.transit_payer === "seller" ? x.proposer_id : ctx.from.id;
    const payer = payerId === Number(ctx.from.id) ? buyer : seller;
    if (!payer || Number(payer.treasury) < Number(x.transit_cost)) {
      await client.query("ROLLBACK");
      await say(ctx, "خزانه‌ی طرف پرداخت‌کننده برای هزینه‌ی ترانزیت کافی نیست.");
      return;
    }
    if (x.want_resource === "cash") {
      await client.query("UPDATE game_players SET treasury=treasury-$2 WHERE telegram_id=$1", [
        ctx.from.id,
        x.want_quantity,
      ]);
      await client.query("UPDATE game_players SET treasury=treasury+$2 WHERE telegram_id=$1", [
        x.proposer_id,
        x.want_quantity,
      ]);
    } else {
      await client.query(
        "UPDATE game_players SET " +
          x.want_resource +
          "=" +
          x.want_resource +
          "-$2 WHERE telegram_id=$1",
        [ctx.from.id, x.want_quantity],
      );
      await client.query(
        "UPDATE game_players SET " +
          x.want_resource +
          "=" +
          x.want_resource +
          "+$2 WHERE telegram_id=$1",
        [x.proposer_id, x.want_quantity],
      );
    }
    if (x.offer_resource === "cash") {
      await client.query("UPDATE game_players SET treasury=treasury+$2 WHERE telegram_id=$1", [
        ctx.from.id,
        x.offer_quantity,
      ]);
    } else {
      await client.query(
        "UPDATE game_players SET " +
          x.offer_resource +
          "=" +
          x.offer_resource +
          "+$2 WHERE telegram_id=$1",
        [ctx.from.id, x.offer_quantity],
      );
    }
    await client.query("UPDATE game_players SET treasury=treasury-$2 WHERE telegram_id=$1", [
      payerId,
      x.transit_cost,
    ]);
    await client.query("UPDATE game_trade_contracts SET status='completed' WHERE id=$1", [id]);
    await client.query("COMMIT");
    const proposerPlayer = await get(x.proposer_id);
    await publishNewsEvent(bot, pool, {
      heading: "📦 انتقال بین‌المللی بر اساس قرارداد",
      body:
        "<b>کشور طرف اول:</b> " +
        escapeNewsHtml(country(proposerPlayer?.country_id)?.[1] || "کشور فرستنده") +
        "\n<b>کشور طرف دوم:</b> " +
        escapeNewsHtml(country(buyer.country_id)?.[1] || "کشور گیرنده") +
        "\n<b>مبادله اول:</b> " +
        escapeNewsHtml(resourceLabel(x.offer_resource)) +
        " × " +
        escapeNewsHtml(formatTradeQuantity(x.offer_resource, x.offer_quantity)) +
        "\n<b>مبادله دوم:</b> " +
        escapeNewsHtml(resourceLabel(x.want_resource)) +
        " × " +
        escapeNewsHtml(formatTradeQuantity(x.want_resource, x.want_quantity)) +
        "\n<b>مسیر ترانزیت:</b> " +
        ({ sea: "دریایی", land: "زمینی", air: "هوایی" }[x.transport] || "ثبت‌شده") +
        "\n<b>هزینه ترانزیت:</b> " +
        escapeNewsHtml(money(x.transit_cost)) +
        "\n<b>وضعیت:</b> ✅ قرارداد اجرا و انتقال نهایی شد",
    });
    await say(
      ctx,
      "✅ قرارداد اجرا شد!\n\nدریافت شما: " +
        resourceLabel(x.offer_resource) +
        " × " +
        formatTradeQuantity(x.offer_resource, x.offer_quantity) +
        "\nارسال شما: " +
        resourceLabel(x.want_resource) +
        " × " +
        formatTradeQuantity(x.want_resource, x.want_quantity) +
        "\nترانزیت پرداخت‌شده: " +
        money(x.transit_cost),
      playerK([
        [{ text: "📨 قراردادهای دریافتی", callback_data: "tc:inbox" }],
        [{ text: "🛒 بازار", callback_data: "n:trade" }],
      ]),
    );
    try {
      await bot.api.sendMessage(
        x.proposer_id,
        "✅ قرارداد تجاری شماره " + id + " اجرا شد. کالای مورد توافق به ذخایر شما منتقل شد.",
      );
    } catch {}
  } catch (e) {
    await client.query("ROLLBACK");
    throw e;
  } finally {
    client.release();
  }
});
bot.callbackQuery(/^dipsanction:(\d+)$/, async (ctx) => {
  await ctx.answerCallbackQuery();
  const p = await ready(ctx);
  if (!p) return;
  const other = Number(ctx.match[1]),
    target = await get(other);
  if (other === ctx.from.id || !target?.approved) {
    await say(ctx, "کشور هدف معتبر نیست.");
    return;
  }
  const active = (
    await pool.query("SELECT active FROM game_sanctions WHERE issuer_id=$1 AND target_id=$2", [
      ctx.from.id,
      other,
    ])
  ).rows[0]?.active;
  if (active) {
    await pool.query("UPDATE game_sanctions SET active=FALSE WHERE issuer_id=$1 AND target_id=$2", [
      ctx.from.id,
      other,
    ]);
    await pool.query(
      "INSERT INTO game_diplomacy_log(player_id,other_id,event,details) VALUES($1,$2,'sanction_lifted','تحریم اقتصادی لغو شد')",
      [ctx.from.id, other],
    );
    await edit(
      ctx,
      "✅ تحریم اقتصادی لغو شد. تجارت دوباره ممکن است، مگر اینکه تحریم دیگری فعال باشد.",
      playerK([
        [{ text: "↩️ وزارت امور خارجه", callback_data: "n:diplomacy" }],
        [{ text: "📂 پرونده کشور", callback_data: "dip:" + other }],
      ]),
    );
    try {
      await bot.api.sendMessage(other, "✅ تحریم اقتصادی علیه کشور شما لغو شد.");
    } catch {}
    return;
  }
  await pool.query(
    "INSERT INTO game_sanctions(issuer_id,target_id,active) VALUES($1,$2,TRUE) ON CONFLICT(issuer_id,target_id) DO UPDATE SET active=TRUE,created_at=NOW()",
    [ctx.from.id, other],
  );
  await pool.query(
    "INSERT INTO game_diplomacy_log(player_id,other_id,event,details) VALUES($1,$2,'sanction','تحریم اقتصادی اعمال شد؛ تجارت دوجانبه مسدود شد')",
    [ctx.from.id, other],
  );
  await edit(
    ctx,
    "🚫 تحریم اقتصادی اعمال شد؛ تجارت و قراردادهای مستقیم با این کشور مسدود است.",
    playerK([
      [{ text: "↩️ وزارت امور خارجه", callback_data: "n:diplomacy" }],
      [{ text: "📂 پرونده کشور", callback_data: "dip:" + other }],
    ]),
  );
  try {
    await bot.api.sendMessage(
      other,
      "🚫 یک کشور علیه شما تحریم اقتصادی اعمال کرد؛ تجارت دوجانبه مسدود شد.",
    );
  } catch {}
});
bot.callbackQuery(/^intlletters$/, async (ctx) => {
  await ctx.answerCallbackQuery();
  const p = await ready(ctx);
  if (!p) return;
  await edit(
    ctx,
    "<b>🌐 دبیرخانه‌ی مکاتبات بین‌المللی</b>\\n\\nاز این بخش می‌توانید نامه‌ای عمومی خطاب به سازمان بین‌الملل و همه کشورها منتشر کنید یا پیام محرمانه‌ای فقط برای یک کشور بفرستید.",
    playerK([
      [
        {
          text: "📜 نامه سرگشاده به سازمان بین‌الملل و همه کشورها",
          callback_data: "letter:public",
        },
      ],
      [{ text: "✉️ پیام محرمانه به یک کشور", callback_data: "dipmsg:list" }],
      [{ text: "↩️ بازگشت به دیوان سلطنتی", callback_data: "m:n" }],
    ]),
  );
});
bot.callbackQuery(/^letter:public$/, async (ctx) => {
  await ctx.answerCallbackQuery();
  const p = await ready(ctx);
  if (!p) return;
  if (!p.country_id) return say(ctx, "ابتدا باید کشور شما تأیید و فعال شده باشد.");
  pendingLetters.set(ctx.from.id, {
    kind: "public",
    step: "text",
    countryName: country(p.country_id)?.[1] || p.display_name,
  });
  await ctx.reply(
    "📜 متن نامه سرگشاده خود را خطاب به سازمان بین‌الملل و همه کشورها بنویسید.\nحداکثر ۳۰۰۰ نویسه؛ پیش از انتشار، پیش‌نمایش و تأیید نهایی نمایش داده می‌شود.",
    { reply_markup: { force_reply: true, selective: true } },
  );
});
bot.callbackQuery(/^dipmsg:list$/, async (ctx) => {
  await ctx.answerCallbackQuery();
  const p = await ready(ctx);
  if (!p) return;
  const r = await pool.query(
    "SELECT telegram_id,country_id,display_name FROM game_players WHERE approved=TRUE AND country_id IS NOT NULL AND telegram_id<>$1 ORDER BY display_name LIMIT 50",
    [ctx.from.id],
  );
  const rows = r.rows.map((x) => [
    {
      text: "🌐 " + (country(x.country_id)?.[1] || x.display_name),
      callback_data: "dipmsg:to:" + x.telegram_id,
    },
  ]);
  if (!rows.length) rows.push([{ text: "کشور دیگری فعال نیست", callback_data: "noop" }]);
  rows.push([{ text: "↩️ بازگشت به دیپلماسی", callback_data: "n:diplomacy" }]);
  await edit(
    ctx,
    "<b>✉️ مکاتبه محرمانه دیپلماتیک</b>\n\nکشور گیرنده را انتخاب کنید. این پیام فقط برای همان کشور ارسال می‌شود و در کانال خبری منتشر نخواهد شد.",
    playerK(rows),
  );
});
bot.callbackQuery(/^dipmsg:to:(\d+)$/, async (ctx) => {
  await ctx.answerCallbackQuery();
  const p = await ready(ctx);
  if (!p) return;
  const targetId = Number(ctx.match[1]);
  const target = await get(targetId);
  if (!target?.approved || !target.country_id || targetId === Number(ctx.from.id))
    return say(ctx, "کشور گیرنده معتبر نیست.");
  pendingLetters.set(ctx.from.id, {
    kind: "private",
    step: "text",
    targetId,
    targetCountry: country(target.country_id)?.[1] || target.display_name,
    senderCountry: country(p.country_id)?.[1] || p.display_name,
  });
  await ctx.reply(
    "✉️ متن پیام محرمانه خطاب به " +
      (country(target.country_id)?.[1] || target.display_name) +
      " را ارسال کنید. این مکاتبه فقط به همان کشور می‌رسد.",
    { reply_markup: { force_reply: true, selective: true } },
  );
});
bot.callbackQuery(/^letter:cancel$/, async (ctx) => {
  await ctx.answerCallbackQuery();
  pendingLetters.delete(ctx.from.id);
  await say(
    ctx,
    "ارسال نامه لغو شد.",
    playerK([[{ text: "↩️ بازگشت به دیپلماسی", callback_data: "n:diplomacy" }]]),
  );
});
bot.callbackQuery(/^letter:confirm$/, async (ctx) => {
  await ctx.answerCallbackQuery();
  const state = pendingLetters.get(ctx.from.id);
  if (!state || state.step !== "confirm" || !state.text)
    return say(ctx, "پیش‌نویس نامه پیدا نشد؛ دوباره از بخش دیپلماسی شروع کنید.");
  if (state.kind === "public") {
    const sent = await publishNewsEvent(bot, pool, {
      heading: "📜 نامه سرگشاده به سازمان بین‌الملل",
      body:
        "<b>خطاب:</b> سازمان بین‌الملل و همه کشورهای جهان" +
        "\n<b>کشور فرستنده:</b> " +
        escapeNewsHtml(state.countryName) +
        "\n\n<blockquote>" +
        escapeNewsHtml(state.text) +
        "</blockquote>" +
        "\n━━━━━━━━━━━━━━━━━━\n<b>نام کاربری تلگرام:</b> " +
        escapeNewsHtml(ctx.from.username ? "@" + ctx.from.username : "نام کاربری ثبت نشده"),
    });
    if (!sent)
      return say(
        ctx,
        "انتشار انجام نشد. کانال خبری را در پنل بررسی کنید و مطمئن شوید ربات در آن دسترسی ارسال پیام دارد.",
      );
    pendingLetters.delete(ctx.from.id);
    return say(
      ctx,
      "✅ نامه سرگشاده با موفقیت در کانال خبری شاه شاهان منتشر شد.",
      playerK([[{ text: "↩️ بازگشت به دیپلماسی", callback_data: "n:diplomacy" }]]),
    );
  }
  if (state.kind === "private") {
    const target = await get(state.targetId);
    if (!target?.approved || !target.country_id) {
      pendingLetters.delete(ctx.from.id);
      return say(ctx, "کشور گیرنده دیگر فعال نیست؛ پیام ارسال نشد.");
    }
    try {
      await bot.api.sendMessage(
        state.targetId,
        "<b>♛ شاه شاهان | مکاتبه محرمانه دیپلماتیک</b>\n━━━━━━━━━━━━━━━━━━" +
          "\n<b>از کشور:</b> " +
          escapeNewsHtml(state.senderCountry) +
          "\n\n<blockquote>" +
          escapeNewsHtml(state.text) +
          "</blockquote>" +
          "\n━━━━━━━━━━━━━━━━━━",
        { parse_mode: "HTML" },
      );
      pendingLetters.delete(ctx.from.id);
      return say(
        ctx,
        "✅ پیام محرمانه فقط برای " + state.targetCountry + " ارسال شد.",
        playerK([[{ text: "↩️ بازگشت به دیپلماسی", callback_data: "n:diplomacy" }]]),
      );
    } catch (error) {
      console.warn("Private diplomatic message failed:", error?.message || error);
      return say(
        ctx,
        "ارسال پیام به کشور مقصد ناموفق بود. ممکن است ربات هنوز نتواند به آن بازیکن پیام خصوصی بدهد.",
      );
    }
  }
});
bot.callbackQuery(/^dip:(\d+)$/, async (ctx) => {
  await ctx.answerCallbackQuery();
  const other = Number(ctx.match[1]),
    target = await get(other);
  if (!target?.approved || other === ctx.from.id) {
    await say(ctx, "کشور در دسترس نیست.");
    return;
  }
  const rel = (
    await pool.query(
      "SELECT relation,trust FROM game_relations WHERE player_id=$1 AND other_id=$2",
      [ctx.from.id, other],
    )
  ).rows[0] || { relation: "neutral", trust: 0 };
  const labels = {
    alliance: "🤝 اتحاد",
    nonaggression: "🕊 عدم تعرض",
    trade_pact: "📦 پیمان تجاری",
    neutral: "⚪ عادی",
    proposal_alliance: "📨 پیشنهاد اتحاد",
    proposal_nonaggression: "📨 پیشنهاد عدم تعرض",
    proposal_trade_pact: "📨 پیشنهاد تجاری",
    war: "⚔️ جنگ",
  };
  await edit(
    ctx,
    "<b>🤝 پرونده‌ی دیپلماتیک</b>\n\n🏳️ کشور: " +
      (country(target.country_id)?.[1] || target.display_name) +
      "\n👑 فرمانروا: " +
      target.display_name +
      "\n📊 رابطه: " +
      (labels[rel.relation] || rel.relation) +
      "\n💗 اعتماد: " +
      rel.trust +
      "/100\n\n🤝 اتحاد: اعلام همکاری سیاسی و افزایش اعتماد.\n🕊 عدم تعرض: تعهد سیاسی؛ حمله‌ی نظامی این پیمان را نقض کرده و رابطه به وضعیت جنگ می‌رود.\n📦 پیمان تجاری: توافق برای همکاری اقتصادی؛ معامله همچنان از بازار منابع انجام می‌شود.\n\n🏛️ سفارت: " +
      Number(
        (
          await pool.query("SELECT level FROM game_embassies WHERE player_id=$1 AND other_id=$2", [
            ctx.from.id,
            other,
          ])
        ).rows[0]?.level || 0,
      ) +
      "/3\n\nنوع پیشنهاد یا اقدام را انتخاب کنید:\n\n• اتحاد: افزایش اعتماد و همکاری سیاسی.\n• عدم تعرض: پیمان دوطرفه؛ حمله، پیمان را نقض می‌کند.\n• تجاری: همکاری اقتصادی؛ خریدوفروش همچنان از بازار انجام می‌شود.\n• جنگ: با حمله آغاز می‌شود؛ برای پایان، آتش‌بس پیشنهاد دهید.\n• اعتماد: از ۰ تا ۱۰۰؛ با مذاکرات و پیمان‌ها تغییر می‌کند.",
    playerK([
      [{ text: "🤝 پیشنهاد اتحاد", callback_data: "dipoffer:alliance:" + other }],
      [{ text: "🕊 پیشنهاد عدم تعرض", callback_data: "dipoffer:nonaggression:" + other }],
      [{ text: "📦 پیمان و قرارداد تجاری", callback_data: "dipcommerce:" + other }],
      [{ text: "✉️ ارسال پیام محرمانه به این کشور", callback_data: "dipmsg:to:" + other }],
      [{ text: "🕊️ پیشنهاد آتش‌بس", callback_data: "dipoffer:ceasefire:" + other }],
      [{ text: "🧹 لغو پیمان", callback_data: "dipbreak:" + other }],
      [{ text: "⚔️ حمله به کشور", callback_data: "battlechoose:" + other }],
      [{ text: "↩️ فهرست کشورها", callback_data: "n:diplomacy" }],
    ]),
  );
});
bot.callbackQuery(/^dipcountries$/, async (ctx) => {
  await ctx.answerCallbackQuery();
  const r = await pool.query(
    "SELECT p.telegram_id,p.display_name,p.country_id,COALESCE(g.relation,'neutral') AS relation,EXISTS(SELECT 1 FROM game_sanctions s WHERE s.issuer_id=$1 AND s.target_id=p.telegram_id AND s.active=TRUE) AS sanctioned FROM game_players p LEFT JOIN game_relations g ON g.player_id=$1 AND g.other_id=p.telegram_id WHERE p.approved=TRUE AND p.country_id IS NOT NULL AND p.telegram_id<>$1 ORDER BY p.display_name LIMIT 30",
    [ctx.from.id],
  );
  const rows = [];
  for (const x of r.rows) {
    rows.push([
      {
        text:
          "🌐 " +
          (country(x.country_id)?.[1] || x.display_name) +
          " · " +
          ({
            alliance: "🤝 متحد",
            nonaggression: "🕊 عدم تعرض",
            trade_pact: "📦 تجاری",
            neutral: "⚪ عادی",
          }[x.relation] || "📨 " + keyLabel(x.relation)) +
          (x.sanctioned ? " · 🚫 تحریم" : ""),
        callback_data: "dip:" + x.telegram_id,
      },
    ]);
    rows.push([
      { text: "🤝 اتحاد", callback_data: "dipoffer:alliance:" + x.telegram_id },
      {
        text: x.sanctioned ? "✅ لغو تحریم" : "🚫 تحریم",
        callback_data: "dipsanction:" + x.telegram_id,
      },
    ]);
  }
  if (!rows.length) rows.push([{ text: "⏳ کشور دیگری فعال نیست", callback_data: "noop" }]);
  rows.push([{ text: "↩️ دیپلماسی", callback_data: "n:diplomacy" }]);
  return edit(
    ctx,
    "<b>🤝 اتحادها و تحریم‌های اقتصادی</b>\n\nکشور را انتخاب کنید. تحریم، تجارت مستقیم و قراردادهای تجاری را مسدود می‌کند.",
    playerK(rows),
  );
});
bot.callbackQuery(/^diplog:(\d+)$/, async (ctx) => {
  await ctx.answerCallbackQuery();
  const other = Number(ctx.match[1]),
    r = await pool.query(
      "SELECT details,created_at FROM game_diplomacy_log WHERE player_id=$1 AND other_id=$2 ORDER BY id DESC LIMIT 12",
      [ctx.from.id, other],
    );
  const lines = r.rows.map(
    (x) => "• " + x.details + " — " + new Date(x.created_at).toLocaleString("fa-IR"),
  );
  await edit(
    ctx,
    "<b>📜 تاریخچه‌ی مذاکرات</b>\n\n" + (lines.join("\n") || "هنوز اقدام دیپلماتیکی ثبت نشده است."),
    playerK([[{ text: "↩️ پرونده‌ی دیپلماتیک", callback_data: "dip:" + other }]]),
  );
});
bot.callbackQuery(/^dipbreak:(\d+)$/, async (ctx) => {
  await ctx.answerCallbackQuery();
  const other = Number(ctx.match[1]),
    rel = (
      await pool.query("SELECT relation FROM game_relations WHERE player_id=$1 AND other_id=$2", [
        ctx.from.id,
        other,
      ])
    ).rows[0];
  if (!rel || !["alliance", "nonaggression", "trade_pact"].includes(rel.relation)) {
    await say(ctx, "پیمان فعالی برای لغو وجود ندارد.");
    return;
  }
  for (const [a, b] of [
    [ctx.from.id, other],
    [other, ctx.from.id],
  ])
    await pool.query(
      "INSERT INTO game_relations(player_id,other_id,relation,trust) VALUES($1,$2,'neutral',0) ON CONFLICT(player_id,other_id) DO UPDATE SET relation='neutral',trust=GREATEST(0,game_relations.trust-10)",
      [a, b],
    );
  await pool.query(
    "INSERT INTO game_diplomacy_log(player_id,other_id,event,details) VALUES($1,$2,'break','پیمان لغو شد')",
    [ctx.from.id, other],
  );
  try {
    await bot.api.sendMessage(other, "⚠️ پیمان دیپلماتیک با کشور شما لغو شد؛ اعتماد کاهش یافت.");
  } catch {}
  await edit(
    ctx,
    "پیمان لغو شد؛ اعتماد دوطرفه ۱۰ واحد کاهش یافت.",
    playerK([[{ text: "↩️ پرونده‌ی دیپلماتیک", callback_data: "dip:" + other }]]),
  );
});
bot.callbackQuery(/^battlechoose:(\d+)$/, async (ctx) => {
  await ctx.answerCallbackQuery();
  const p = await ready(ctx);
  if (!p) return;
  const target = Number(ctx.match[1]);
  if (target === ctx.from.id || !(await get(target))?.approved) {
    await say(ctx, "کشور هدف معتبر نیست.");
    return;
  }
  const r = await pool.query(
    "SELECT weapon_key,quantity,damaged FROM game_weapon_stock WHERE telegram_id=$1 AND quantity>COALESCE(damaged,0) ORDER BY weapon_key",
    [ctx.from.id],
  );
  const rows = r.rows
    .map((x) => {
      const w =
        getCountryWeapons(p.country_id).find((z) => z[0] === x.weapon_key) ||
        Object.values(countryWeapons)
          .flat()
          .find((z) => z[0] === x.weapon_key);
      return w
        ? [
            {
              text: weaponLabel(w) + " · آماده: " + (Number(x.quantity) - Number(x.damaged || 0)),
              callback_data: "battleattack:" + target + ":" + x.weapon_key,
            },
          ]
        : null;
    })
    .filter(Boolean);
  if (!rows.length)
    rows.push([
      {
        text: "📭 تسلیحات سالمی برای حمله ندارید؛ تعمیر کنید یا تولید کنید.",
        callback_data: "weaponrepair",
      },
    ]);
  rows.push([{ text: "↩️ پرونده دیپلماتیک", callback_data: "dip:" + target }]);
  await edit(
    ctx,
    "<b>⚔️ انتخاب نیروی حمله</b>\n\nحمله جنگ را آغاز می‌کند و ممکن است انبار تسلیحات هر دو کشور آسیب ببیند. هزینه عملیات: 100 واحد سوخت؛ خزانه کسر نمی‌شود.",
    playerK(rows),
  );
});
bot.callbackQuery(/^battleattack:(\d+):([a-z0-9_]+)$/, async (ctx) => {
  await ctx.answerCallbackQuery();
  const p = await ready(ctx);
  if (!p) return;
  const target = Number(ctx.match[1]),
    key = ctx.match[2];
  if (target === ctx.from.id) {
    await say(ctx, "نمی‌توانید به کشور خودتان حمله کنید.");
    return;
  }
  const weapon = Object.values(countryWeapons)
    .flat()
    .find((x) => x[0] === key);
  if (!weapon) {
    await say(ctx, "این مدل در کاتالوگ تسلیحات ثبت نشده است.");
    return;
  }
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const ids = [Number(ctx.from.id), target].sort((a, b) => a - b);
    for (const id of ids)
      await client.query("SELECT telegram_id FROM game_players WHERE telegram_id=$1 FOR UPDATE", [
        id,
      ]);
    const attacker = (
        await client.query(
          "SELECT treasury,fuel_stock,iron FROM game_players WHERE telegram_id=$1 AND approved=TRUE",
          [ctx.from.id],
        )
      ).rows[0],
      defender = (
        await client.query(
          "SELECT telegram_id,country_id,stability,army FROM game_players WHERE telegram_id=$1 AND approved=TRUE",
          [target],
        )
      ).rows[0];
    const stock = (
      await client.query(
        "SELECT quantity,damaged FROM game_weapon_stock WHERE telegram_id=$1 AND weapon_key=$2 FOR UPDATE",
        [ctx.from.id, key],
      )
    ).rows[0];
    if (!attacker || !defender || !stock || Number(stock.quantity) <= Number(stock.damaged || 0)) {
      await client.query("ROLLBACK");
      await say(ctx, "کشور یا تسلیحات آماده‌ی حمله موجود نیست.");
      return;
    }
    const attackCosts = strategicResourceCosts.attack,
      attackShortage = resourceShortages(attacker, attackCosts);
    if (attackShortage.length) {
      await client.query("ROLLBACK");
      await say(
        ctx,
        "سوخت کافی برای حمله ندارید: " +
          resourceCostDescription(Object.fromEntries(attackShortage)) +
          ".",
      );
      return;
    }
    await client.query(
      "UPDATE game_players SET " +
        resourceCostAssignments(attackCosts).join(",") +
        " WHERE telegram_id=$1",
      [ctx.from.id, ...resourceCostValues(attackCosts)],
    );
    await client.query(
      "INSERT INTO game_ledger(telegram_id,description,amount,balance) VALUES($1,$2,0,$3)",
      [ctx.from.id, "عملیات نظامی (هزینه منابع)", Number(attacker.treasury)],
    );
    const enemy = (
      await client.query(
        "SELECT weapon_key,quantity,damaged FROM game_weapon_stock WHERE telegram_id=$1 AND quantity>COALESCE(damaged,0) ORDER BY random() LIMIT 1 FOR UPDATE",
        [target],
      )
    ).rows[0];
    let damagedKey = null;
    if (enemy) {
      damagedKey = enemy.weapon_key;
      await client.query(
        "UPDATE game_weapon_stock SET damaged=LEAST(quantity,COALESCE(damaged,0)+1) WHERE telegram_id=$1 AND weapon_key=$2",
        [target, damagedKey],
      );
    } else {
      await client.query(
        "UPDATE game_players SET stability=GREATEST(0,stability-5),army=GREATEST(0,army-1) WHERE telegram_id=$1",
        [target],
      );
    }
    let attackerHit = false;
    if (Math.random() < 0.25) {
      const own = (
        await client.query(
          "SELECT quantity,damaged FROM game_weapon_stock WHERE telegram_id=$1 AND weapon_key=$2 FOR UPDATE",
          [ctx.from.id, key],
        )
      ).rows[0];
      if (own && Number(own.quantity) > Number(own.damaged || 0)) {
        await client.query(
          "UPDATE game_weapon_stock SET damaged=LEAST(quantity,COALESCE(damaged,0)+1) WHERE telegram_id=$1 AND weapon_key=$2",
          [ctx.from.id, key],
        );
        attackerHit = true;
      }
    }
    await client.query(
      "INSERT INTO game_battles(attacker_id,defender_id,attacker_weapon,damaged_weapon,result) VALUES($1,$2,$3,$4,$5)",
      [ctx.from.id, target, key, damagedKey, enemy ? "equipment_damaged" : "stability_and_army"],
    );
    const wasAtWar =
      (
        await client.query(
          "SELECT relation FROM game_relations WHERE player_id=$1 AND other_id=$2",
          [ctx.from.id, target],
        )
      ).rows[0]?.relation === "war";
    await client.query(
      "INSERT INTO game_relations(player_id,other_id,relation,trust) VALUES($1,$2,'war',0) ON CONFLICT(player_id,other_id) DO UPDATE SET relation='war',trust=GREATEST(0,game_relations.trust-25)",
      [ctx.from.id, target],
    );
    await client.query(
      "INSERT INTO game_relations(player_id,other_id,relation,trust) VALUES($1,$2,'war',0) ON CONFLICT(player_id,other_id) DO UPDATE SET relation='war',trust=GREATEST(0,game_relations.trust-25)",
      [target, ctx.from.id],
    );
    await client.query("COMMIT");
    await publishNewsEvent(bot, pool, {
      heading: wasAtWar ? "⚔️ گزارش عملیات نظامی" : "🚨 اعلام آغاز جنگ",
      body:
        "<b>کشور مهاجم:</b> " +
        escapeNewsHtml(country((await get(ctx.from.id))?.country_id)?.[1] || "کشور مهاجم") +
        "\n<b>کشور هدف:</b> " +
        escapeNewsHtml(country(defender.country_id)?.[1] || "کشور هدف") +
        "\n<b>نیروی به‌کاررفته:</b> " +
        escapeNewsHtml(weaponLabel(weapon)) +
        "\n<b>نتیجه اولیه:</b> " +
        (enemy ? "آسیب به یک واحد از تجهیزات کشور هدف" : "آسیب به ثبات و ارتش کشور هدف") +
        "\n<b>وضعیت:</b> ثبت موفق در میدان نبرد",
    });
    const w = Object.values(countryWeapons)
      .flat()
      .find((x) => x[0] === damagedKey);
    await edit(
      ctx,
      "<b>⚔️ نتیجه‌ی عملیات</b>\n\n🎯 هدف: " +
        (country(defender.country_id)?.[1] || "کشور دشمن") +
        "\n🛡️ نیروی مهاجم: " +
        weaponLabel(weapon) +
        "\n" +
        (enemy
          ? "💥 آسیب دید: " + weaponLabel(w) + " (یک واحد)"
          : "💥 زرادخانه خالی بود؛ ثبات و ارتش هدف آسیب دید.") +
        "\n" +
        (attackerHit
          ? "⚠️ ضدحمله: یک واحد از تسلیحات شما نیز آسیب دید."
          : "✅ تسلیحات مهاجم سالم ماند.") +
        "\n\n🔧 آسیب‌ها قابل تعمیر هستند و برای تعمیر به خزانه و آهن نیاز دارید.",
      playerK([
        [{ text: "🔧 تعمیر تسلیحات", callback_data: "weaponrepair" }],
        [{ text: "🤝 پرونده روابط", callback_data: "dip:" + target }],
        [{ text: "🏛️ دربار", callback_data: "m:n" }],
      ]),
    );
    try {
      await bot.api.sendMessage(
        target,
        "⚠️ کشور شما مورد حمله قرار گرفت. " +
          (enemy
            ? "یک واحد " + (w?.[1] || weaponName(damagedKey, p.country_id)) + " آسیب دید."
            : "ثبات و ارتش کشور آسیب دید.") +
          " برای تعمیر تسلیحات وارد بخش ارتش شوید.",
      );
    } catch {}
  } catch (e) {
    await client.query("ROLLBACK");
    throw e;
  } finally {
    client.release();
  }
});
bot.callbackQuery(/^dipcommerce:(\d+)$/, async (ctx) => {
  await ctx.answerCallbackQuery();
  const p = await ready(ctx);
  if (!p) return;
  const other = Number(ctx.match[1]),
    target = await get(other),
    rel = (
      await pool.query("SELECT relation FROM game_relations WHERE player_id=$1 AND other_id=$2", [
        ctx.from.id,
        other,
      ])
    ).rows[0];
  if (!target?.approved || other === ctx.from.id) {
    await say(ctx, "کشور مقصد معتبر نیست.");
    return;
  }
  if (rel?.relation !== "trade_pact") {
    await edit(
      ctx,
      "<b>📦 پیمان و قرارداد تجاری</b>\n\nبا این کشور هنوز پیمان تجاری ندارید. ابتدا پیشنهاد پیمان را ارسال کنید؛ پس از پذیرش، همین گزینه برای تنظیم قرارداد کالا فعال می‌شود.",
      playerK([
        [{ text: "📨 پیشنهاد پیمان تجاری", callback_data: "dipoffer:trade_pact:" + other }],
        [{ text: "↩️ پرونده دیپلماتیک", callback_data: "dip:" + other }],
      ]),
    );
    return;
  }
  await edit(
    ctx,
    "<b>📦 پیمان تجاری فعال است</b>\n\nکشور طرف قرارداد: " +
      (country(target.country_id)?.[1] || target.display_name) +
      "\nاز اینجا قرارداد کالا ایجاد کنید یا قراردادهای دریافتی را بررسی کنید.",
    playerK([
      [{ text: "✍️ ایجاد قرارداد با این کشور", callback_data: "tc:partner:" + other }],
      [{ text: "📨 مرکز قراردادهای تجاری", callback_data: "tc:center" }],
      [{ text: "🛒 بازار مستقیم", callback_data: "partnertrade:" + other }],
      [{ text: "↩️ پرونده دیپلماتیک", callback_data: "dip:" + other }],
    ]),
  );
});
bot.callbackQuery(/^dipoffer:(alliance|nonaggression|trade_pact|ceasefire):(\d+)$/, async (ctx) => {
  await ctx.answerCallbackQuery();
  const type = ctx.match[1],
    other = Number(ctx.match[2]),
    target = await get(other),
    me = await get(ctx.from.id);
  if (other === ctx.from.id || !target?.approved) {
    await say(ctx, "کشور مقصد معتبر نیست.");
    return;
  }
  const active = (
    await pool.query("SELECT relation FROM game_relations WHERE player_id=$1 AND other_id=$2", [
      ctx.from.id,
      other,
    ])
  ).rows[0];
  if (type === "ceasefire" && active?.relation !== "war") {
    await say(ctx, "آتش‌بس فقط هنگام جنگ قابل پیشنهاد است.");
    return;
  }
  if (["alliance", "nonaggression", "trade_pact"].includes(active?.relation)) {
    await say(ctx, "با این کشور پیمان فعال دارید.");
    return;
  }
  const proposal = "proposal_" + type;
  await pool.query(
    "INSERT INTO game_relations(player_id,other_id,relation,trust) VALUES($1,$2,$3,0) ON CONFLICT(player_id,other_id) DO UPDATE SET relation=EXCLUDED.relation",
    [ctx.from.id, other, proposal],
  );
  const titles = {
      alliance: "اتحاد",
      nonaggression: "عدم تعرض",
      trade_pact: "پیمان تجاری",
      ceasefire: "آتش‌بس",
    },
    details = {
      alliance: "پیمان همکاری سیاسی و افزایش اعتماد دو کشور.",
      nonaggression: "تعهد دو کشور به عدم آغاز حمله؛ نقض آن رابطه را به جنگ می‌کشاند.",
      trade_pact: "پیمان همکاری تجاری؛ پس از پذیرش، قراردادهای کالا و تجارت دوجانبه فعال می‌شود.",
      ceasefire: "توقف جنگ و بازگشت رابطه به وضعیت عادی.",
    };
  const title = titles[type],
    senderName = me?.display_name || "کشوری",
    senderCountry = country(me?.country_id)?.[1] || "کشور فرستنده";
  const message =
    "📨 پیشنهاد دیپلماتیک جدید\n\n🏳️ فرستنده: " +
    senderCountry +
    "\n👤 فرمانروا: " +
    senderName +
    "\n📜 نوع پیشنهاد: " +
    title +
    "\n\n📝 جزئیات:\n" +
    details[type] +
    "\n\nمی‌توانید همین‌جا پیشنهاد را بپذیرید یا رد کنید.";
  try {
    await bot.api.sendMessage(other, message, {
      reply_markup: playerK([
        [
          {
            text: "✅ پذیرش " + title,
            callback_data: "dipanswer:accept:" + ctx.from.id + ":" + type,
          },
        ],
        [{ text: "❌ رد پیشنهاد", callback_data: "dipanswer:reject:" + ctx.from.id + ":" + type }],
      ]),
    });
  } catch (e) {
    console.error("Proposal notification failed:", e);
  }
  await edit(
    ctx,
    "📨 پیشنهاد «" + title + "» با جزئیات برای کشور مقصد ارسال شد.",
    playerK([
      [{ text: "📨 مشاهده پیشنهادهای دریافتی", callback_data: "dipinbox" }],
      [{ text: "↩️ پرونده دیپلماتیک", callback_data: "dip:" + other }],
    ]),
  );
});
bot.callbackQuery(
  /^dipanswer:(accept|reject):(\d+):(alliance|nonaggression|trade_pact|ceasefire)$/,
  async (ctx) => {
    await ctx.answerCallbackQuery();
    const ok = ctx.match[1] === "accept",
      other = Number(ctx.match[2]),
      type = ctx.match[3],
      pending = (
        await pool.query("SELECT relation FROM game_relations WHERE player_id=$1 AND other_id=$2", [
          other,
          ctx.from.id,
        ])
      ).rows[0];
    if (pending?.relation !== "proposal_" + type) {
      await say(ctx, "این پیشنهاد دیگر فعال نیست یا قبلاً بررسی شده است.");
      return;
    }
    const rel = ok ? (type === "ceasefire" ? "neutral" : type) : "neutral",
      trust = ok ? { alliance: 25, nonaggression: 15, trade_pact: 20, ceasefire: 10 }[type] : 0;
    for (const [a, b] of [
      [ctx.from.id, other],
      [other, ctx.from.id],
    ])
      await pool.query(
        "INSERT INTO game_relations(player_id,other_id,relation,trust) VALUES($1,$2,$3,$4) ON CONFLICT(player_id,other_id) DO UPDATE SET relation=EXCLUDED.relation,trust=LEAST(100,game_relations.trust+EXCLUDED.trust)",
        [a, b, rel, trust],
      );
    const titles = {
      alliance: "اتحاد",
      nonaggression: "عدم تعرض",
      trade_pact: "پیمان تجاری",
      ceasefire: "آتش‌بس",
    };
    const result = ok
      ? "✅ پیشنهاد " + titles[type] + " پذیرفته شد."
      : "❌ پیشنهاد " + titles[type] + " رد شد.";
    await edit(
      ctx,
      result,
      playerK([
        [{ text: "📨 پیشنهادهای دریافتی", callback_data: "dipinbox" }],
        [{ text: "📜 دفتر روابط", callback_data: "diprelations" }],
        [{ text: "↩️ دیپلماسی", callback_data: "n:diplomacy" }],
      ]),
    );
    try {
      await bot.api.sendMessage(
        other,
        "📬 پاسخ به پیشنهاد دیپلماتیک شما:\n" +
          result +
          "\nکشور: " +
          (country((await get(ctx.from.id))?.country_id)?.[1] || "کشور طرف مقابل"),
      );
    } catch {}
  },
);
bot.callbackQuery(/^dipinbox$/, async (ctx) => {
  await ctx.answerCallbackQuery();
  const r = await pool.query(
    "SELECT g.player_id,p.display_name,p.country_id,g.relation FROM game_relations g JOIN game_players p ON p.telegram_id=g.player_id WHERE g.other_id=$1 AND g.relation LIKE 'proposal_%' AND p.approved=TRUE AND p.country_id IS NOT NULL ORDER BY p.display_name LIMIT 10",
    [ctx.from.id],
  );
  const titles = {
      alliance: "اتحاد",
      nonaggression: "عدم تعرض",
      trade_pact: "پیمان تجاری",
      ceasefire: "آتش‌بس",
    },
    details = {
      alliance: "همکاری سیاسی و افزایش اعتماد دو کشور.",
      nonaggression: "تعهد به عدم آغاز حمله؛ نقض پیمان موجب جنگ می‌شود.",
      trade_pact: "همکاری تجاری و امکان تنظیم قراردادهای کالا.",
      ceasefire: "توقف جنگ و بازگشت رابطه به وضعیت عادی.",
    };
  const rows = [],
    texts = [];
  for (const x of r.rows) {
    const type = x.relation.replace("proposal_", ""),
      title = titles[type] || "پیمان";
    texts.push(
      "📨 پیشنهاد از: " +
        (country(x.country_id)?.[1] || x.display_name) +
        "\n📜 نوع: " +
        title +
        "\n📝 جزئیات: " +
        (details[type] || "پیشنهاد دیپلماتیک"),
    );
    rows.push([
      {
        text: "✅ پذیرش " + title + " · " + x.display_name.slice(0, 18),
        callback_data: "dipanswer:accept:" + x.player_id + ":" + type,
      },
      { text: "❌ رد", callback_data: "dipanswer:reject:" + x.player_id + ":" + type },
    ]);
  }
  if (!r.rows.length) texts.push("📭 پیشنهاد معوق ندارید.");
  rows.push([{ text: "↩️ بازگشت به دیپلماسی", callback_data: "n:diplomacy" }]);
  await edit(
    ctx,
    "<b>📨 پیشنهادهای دریافتی</b>\n\n" + texts.join("\n\n────────────\n\n"),
    playerK(rows),
  );
});
bot.callbackQuery(/^diprelations$/, async (ctx) => {
  await ctx.answerCallbackQuery();
  const r = await pool.query(
    "SELECT g.other_id,p.display_name,g.relation,g.trust FROM game_relations g JOIN game_players p ON p.telegram_id=g.other_id WHERE g.player_id=$1 AND p.approved=TRUE AND p.country_id IS NOT NULL ORDER BY p.display_name LIMIT 30",
    [ctx.from.id],
  );
  const lines = r.rows.map(
    (x) =>
      "• " +
      x.display_name +
      " — " +
      ({
        alliance: "🤝 اتحاد",
        nonaggression: "🕊 عدم تعرض",
        trade_pact: "📦 پیمان تجاری",
        neutral: "⚪ عادی",
        proposal_alliance: "📨 پیشنهاد اتحاد",
        proposal_nonaggression: "📨 پیشنهاد عدم تعرض",
        proposal_trade_pact: "📨 پیشنهاد تجاری",
      }[x.relation] || keyLabel(x.relation)) +
      " | اعتماد " +
      x.trust +
      "/100",
  );
  await edit(
    ctx,
    "<b>📜 دفتر روابط خارجی</b>\n\n" +
      (lines.join("\n") || "هنوز رابطه‌ای ثبت نشده است.") +
      "\n\nاعتماد فعلاً شاخص دیپلماتیک است و اثر اقتصادی/نظامی خودکار ندارد.",
    playerK([
      [{ text: "🌐 کشورها", callback_data: "n:diplomacy" }],
      [{ text: "↩️ دربار", callback_data: "m:n" }],
    ]),
  );
});
async function settleOne(id) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const row = (
      await client.query("SELECT * FROM game_players WHERE telegram_id=$1 FOR UPDATE", [id])
    ).rows[0];
    if (!row?.approved) {
      await client.query("COMMIT");
      return null;
    }
    const ticks = calculateSettlementTicks(row.last_settlement);
    if (ticks < 1) {
      await client.query("COMMIT");
      return null;
    }
    const buildings = (
      await client.query("SELECT building_key,level FROM game_buildings WHERE telegram_id=$1", [id])
    ).rows.reduce((o, x) => ((o[x.building_key] = Number(x.level)), o), {});
    const {
      lv,
      scale,
      oilProduced,
      rawOil,
      refineryOil,
      fuelMade,
      population,
      grainNeed,
      ironNeed,
      clothNeed,
      electricityNeed,
      oilNeed,
      coalNeed,
      grainMade,
      goldMade,
      ironMade,
      coalMade,
      coalUsed,
      electricityMade,
      ironUsed,
      grainUsed,
      clothUsed,
      electricityUsed,
      oilConsumed,
      oilShortage,
      oilStock,
      fuelStock,
      dailyBuildingIncome,
    } = calculateSettlementResources(row, buildings, ticks);
    const d = calcEconomy(row, economyScale),
      netChange = Math.round((d.net + (dailyBuildingIncome * economyScale) / 1000) * scale),
      balance = Math.max(0, Number(row.treasury) + netChange),
      net = balance - Number(row.treasury);
    const shortages =
      (grainUsed < grainNeed ? 1 : 0) +
      (coalUsed < coalNeed ? 1 : 0) +
      (ironUsed < ironNeed ? 1 : 0) +
      (clothUsed < clothNeed ? 1 : 0) +
      (electricityUsed < electricityNeed ? 1 : 0) +
      (oilShortage > 0 ? 1 : 0);
    const stability = Math.max(
      0,
      Math.min(
        100,
        Number(row.stability || 0) -
          (grainUsed < grainNeed ? 3 : 0) -
          (shortages > 2 ? 1 : 0) +
          (shortages === 0 ? 1 : 0),
      ),
    );
    const populationChange =
      grainUsed < grainNeed
        ? -Math.ceil(population * 0.00001 * scale)
        : Math.round(lv("housing") * 5 * scale);
    await client.query(
      "UPDATE game_players SET treasury=GREATEST(0,$2),oil_stock=$3,oil_reserves=GREATEST(0,oil_reserves-$4),gold_stock=gold_stock+$5,iron=GREATEST(0,iron-$6)+$7,coal=GREATEST(0,coal-$8)+$9,grain=GREATEST(0,grain-$10)+$11,cloth=GREATEST(0,cloth-$12),electricity_stock=GREATEST(0,electricity_stock+$14-$13),fuel_stock=$15,population=GREATEST(1000,population+$16),stability=$17,last_settlement=$18 WHERE telegram_id=$1",
      [
        id,
        balance,
        oilStock,
        oilProduced,
        goldMade,
        ironUsed,
        ironMade,
        coalUsed,
        coalMade,
        grainUsed,
        grainMade,
        clothUsed,
        electricityUsed,
        electricityMade,
        fuelStock,
        populationChange,
        stability,
        advanceSettlementTimestamp(row.last_settlement, ticks),
      ],
    );
    await client.query(
      "INSERT INTO game_ledger(telegram_id,description,amount,balance) VALUES($1,$2,$3,$4)",
      [id, "درآمد، حقوق، نگهداری و مصرف منابع در " + ticks + " نوبت", net, balance],
    );
    await client.query("COMMIT");
    return {
      ticks,
      net,
      balance,
      buildingIncome: Math.round(((dailyBuildingIncome * economyScale) / 1000) * scale),
      income: Math.round(d.income * scale),
      expense: Math.round(d.expense * scale),
      wages: Math.round(d.wages * scale),
      armyExpense: Math.round(d.army * scale),
      serviceExpense: Math.round(d.services * scale),
      grainNeed,
      grainUsed,
      coalNeed,
      coalUsed,
      ironNeed,
      ironUsed,
      clothNeed,
      clothUsed,
      electricityNeed,
      electricityUsed,
      oilNeed,
      oilConsumed,
      shortages,
    };
  } catch (e) {
    await client.query("ROLLBACK");
    throw e;
  } finally {
    client.release();
  }
}
function settlementReport(result, p) {
  const d = calcEconomy(p, economyScale),
    scale = result.ticks / 8,
    c = country(p.country_id),
    line = (label, value) => "• " + label + ": " + money(value * scale);
  return (
    "<b>📜 واریز درآمد و تسویه‌ی دوره‌ای — " +
    (c?.[1] || p.country_id) +
    "</b>\n━━━━━━━━━━━━━━━━━━\n\n<b>💵 درآمد این نوبت</b>\n" +
    line("مالیات وصول‌شده", d.tax) +
    "\n" +
    line("درآمد صنعت و کشاورزی", d.production) +
    "\n" +
    line("درآمد تعرفه‌ها", d.tariff) +
    "\n• درآمد سازه‌ها: " +
    money(result.buildingIncome) +
    "\n\n<b>💸 هزینه‌های خزانه</b>\n" +
    line("حقوق و دستمزد", d.wages) +
    "\n" +
    line("نگهداری نیروهای مسلح", d.army) +
    "\n" +
    line("بودجه خدمات عمومی", d.services) +
    "\n• جمع هزینه‌ها: " +
    money(result.expense) +
    "\n\n<b>💰 خزانه</b>\n• تغییر واقعی خزانه: " +
    money(result.net) +
    "\n• موجودی خزانه: " +
    money(result.balance) +
    "\n\n<b>📦 تولید و مصرف منابع</b>\n• غله (تن): مصرف " +
    resourceAmount("grain", result.grainUsed) +
    " / " +
    resourceAmount("grain", result.grainNeed) +
    " | موجودی " +
    resourceAmount("grain", p.grain) +
    "\n• زغال‌سنگ (تن): مصرف " +
    resourceAmount("coal", result.coalUsed) +
    " / " +
    resourceAmount("coal", result.coalNeed) +
    " | موجودی " +
    resourceAmount("coal", p.coal) +
    "\n• آهن (تن): مصرف " +
    resourceAmount("iron", result.ironUsed) +
    " / " +
    resourceAmount("iron", result.ironNeed) +
    " | موجودی " +
    resourceAmount("iron", p.iron) +
    "\n• پارچه (طاقه): مصرف " +
    resourceAmount("cloth", result.clothUsed) +
    " / " +
    resourceAmount("cloth", result.clothNeed) +
    " | موجودی " +
    resourceAmount("cloth", p.cloth) +
    "\n• برق (مگاوات‌ساعت): مصرف " +
    resourceAmount("electricity_stock", result.electricityUsed) +
    " / " +
    resourceAmount("electricity_stock", result.electricityNeed) +
    " | موجودی " +
    resourceAmount("electricity_stock", p.electricity_stock) +
    "\n• سوخت پالایش‌شده (تن): مصرف " +
    resourceAmount("fuel_stock", result.oilConsumed) +
    " / " +
    resourceAmount("fuel_stock", result.oilNeed) +
    " | موجودی " +
    resourceAmount("fuel_stock", p.fuel_stock) +
    "\n\n" +
    (result.shortages
      ? "⚠️ کمبود منابع ثبت شد؛ ثبات کشور کاهش یافت."
      : "✅ منابع موردنیاز تأمین شد.") +
    "\nℹ️ درآمد، حقوق، نگهداری نیروها و بودجه خدمات عمومی در تسویه محاسبه می‌شوند. خزانه زیر صفر نمی‌رود."
  );
}

bot.callbackQuery(/^turn$/, async (ctx) => {
  await ctx.answerCallbackQuery();
  const p = await ready(ctx);
  if (!p) return;
  const result = await settleOne(ctx.from.id);
  const fresh = await get(ctx.from.id);
  await edit(
    ctx,
    result ? settlementReport(result, fresh) : "هنوز زمان تسویه‌ی سه‌ساعته نرسیده است.",
    nation(),
  );
});
async function adminRole(ctx) {
  if (String(ctx.from.id) === String(ownerTelegramId)) return "chief";
  const result = await pool.query(
    "SELECT role FROM game_admin_roles WHERE telegram_id=$1 AND active=TRUE",
    [ctx.from.id],
  );
  return result.rows[0]?.role || null;
}
async function internationalAllowed(ctx) {
  return Boolean(await adminRole(ctx));
}
// Permission-aware guard: observers are read-only; executive admins get only approved operational rights.
const intlAdminOnly = async (ctx, permission = "execute") => {
  const role = await adminRole(ctx);
  const readPermissions = ["read"];
  const executivePermissions = [
    "read",
    "execute",
    "requests",
    "resources",
    "country",
    "block",
    "channels",
    "reports",
  ];
  const allowed =
    role === "chief" ||
    (role === "observer" && readPermissions.includes(permission)) ||
    (role === "executive" && executivePermissions.includes(permission));
  if (!allowed) {
    await ctx.answerCallbackQuery({
      text: "سطح دسترسی شما برای این عملیات کافی نیست.",
      show_alert: true,
    });
    return false;
  }
  return true;
};
bot.callbackQuery(/^(intlrequests|intlplayers|intlresources|intlblock)$/, async (ctx) => {
  const action = ctx.callbackQuery.data;
  const permission =
    action === "intlrequests" || action === "intlplayers"
      ? "read"
      : action === "intlresources"
        ? "resources"
        : "block";
  if (!(await intlAdminOnly(ctx, permission))) return;
  await ctx.answerCallbackQuery();
  if (action === "intlrequests") {
    const rows = (
      await pool.query(
        "SELECT r.id,r.telegram_id,r.country_id,r.created_at,p.display_name,p.username FROM game_country_requests r LEFT JOIN game_players p ON p.telegram_id=r.telegram_id WHERE r.status='pending' ORDER BY r.created_at DESC,r.id DESC LIMIT 50",
      )
    ).rows;
    const buttons = rows.map((r) => [
      {
        text:
          "👤 " +
          (r.display_name || (r.username ? "@" + r.username : "بازیکن")) +
          " · " +
          r.telegram_id,
        callback_data: "intlrequest:" + r.id,
      },
    ]);
    if (!buttons.length)
      buttons.push([{ text: "درخواست در انتظاری وجود ندارد", callback_data: "noop" }]);
    buttons.push([{ text: "↩️ بازگشت به سازمان بین‌الملل", callback_data: "intlhome" }]);
    await edit(
      ctx,
      "<b>🪪 فهرست درخواست‌های کشور</b>\nبرای مشاهده مشخصات، روی نام بازیکن بزنید.\n📨 درخواست‌های در انتظار: " +
        rows.length,
      K(buttons),
    );
    return;
  }
  if (action === "intlplayers") {
    const rows = (
      await pool.query(
        "SELECT p.telegram_id,p.display_name,p.country_id,p.approved, " +
          "(SELECT r.country_id FROM game_country_requests r WHERE r.telegram_id=p.telegram_id AND r.status='pending' ORDER BY r.id DESC LIMIT 1) AS pending_country_id, " +
          "EXISTS(SELECT 1 FROM game_country_requests r WHERE r.telegram_id=p.telegram_id AND r.status='pending') AS has_pending_request " +
          "FROM game_players p WHERE p.approved=TRUE AND p.country_id IS NOT NULL ORDER BY p.display_name",
      )
    ).rows;
    if (!rows.length) {
      await ctx.reply("بازیکنی ثبت نشده است.", { reply_markup: adminReply() });
      return;
    }
    const header = "🔍 <b>فهرست بازیکنان شاه شاهان</b>\n👥 تعداد کل: " + rows.length + "\n\n";
    const entries = rows.map((p, index) => {
      const c = country(p.country_id);
      return (
        index +
        1 +
        ") 👤 " +
        (p.display_name || "بازیکن") +
        "\n🆔 " +
        p.telegram_id +
        "\n🌐 " +
        (c?.[1] ||
          (p.pending_country_id
            ? country(p.pending_country_id)?.[1] || "کشور درخواستی"
            : "بدون کشور")) +
        "\n📌 وضعیت: " +
        (p.approved
          ? "فعال"
          : p.has_pending_request
            ? "در انتظار تأیید درخواست کشور"
            : "بدون درخواست فعال") +
        "\n━━━━━━━━━━━━━━"
      );
    });
    // Send a consolidated list, splitting only if Telegram's message length limit requires it.
    let chunk = header;
    let chunkNo = 1;
    for (const entry of entries) {
      if (chunk.length + entry.length + 2 > 3800) {
        await ctx.reply(chunk, { parse_mode: "HTML" });
        chunkNo++;
        chunk = "🔍 <b>فهرست بازیکنان — ادامه " + chunkNo + "</b>\n\n";
      }
      chunk += entry + "\n\n";
    }
    if (chunk.trim()) await ctx.reply(chunk, { parse_mode: "HTML", reply_markup: adminReply() });
    return;
  }
  if (action === "intlresources") {
    const activePlayers = (
      await pool.query(
        "SELECT DISTINCT ON (country_id) telegram_id,country_id FROM game_players WHERE approved=TRUE AND country_id IS NOT NULL ORDER BY country_id,telegram_id LIMIT 100",
      )
    ).rows;
    const rows = activePlayers.map((p) => [
      {
        text: "🌍 " + (country(p.country_id)?.[1] || "کشور"),
        callback_data: "intlgrantpick:" + p.telegram_id,
      },
    ]);
    if (!rows.length)
      rows.push([{ text: "کشور فعالی برای اعطای منابع وجود ندارد.", callback_data: "noop" }]);
    rows.push([{ text: "❌ لغو عملیات", callback_data: "intlgrantcancel" }]);
    await ctx.reply(
      "📦 <b>اعطای منابع از سازمان بین‌الملل</b>\nابتدا کشور موردنظر را انتخاب کنید:",
      {
        parse_mode: "HTML",
        reply_markup: K(rows),
      },
    );
    return;
  }
  if (action === "intlblock") {
    const rows = (
      await pool.query(
        "SELECT telegram_id,display_name,bot_blocked FROM game_players WHERE approved=TRUE AND country_id IS NOT NULL ORDER BY display_name LIMIT 30",
      )
    ).rows;
    if (!rows.length) {
      await ctx.reply("بازیکنی ثبت نشده است.", { reply_markup: adminReply() });
      return;
    }
    for (const p of rows) {
      await ctx.reply(
        "⛔ " +
          (p.display_name || "بازیکن") +
          "\n🆔 " +
          p.telegram_id +
          "\nوضعیت: " +
          (p.bot_blocked ? "مسدود" : "آزاد"),
        {
          reply_markup: K([
            [
              {
                text: p.bot_blocked ? "رفع مسدودی" : "مسدود کردن",
                callback_data: "intlblockplayer:" + p.telegram_id,
              },
            ],
          ]),
        },
      );
    }
  }
});
const adminGrantResources = {
  grain: { column: "grain", label: "غله", unit: "تن", divisor: 1000 },
  coal: { column: "coal", label: "زغال‌سنگ", unit: "تن", divisor: 1000 },
  iron: { column: "iron", label: "آهن", unit: "تن", divisor: 1000 },
  cloth: { column: "cloth", label: "پارچه", unit: "طاقه", divisor: 1000 },
  oil_stock: { column: "oil_stock", label: "نفت خام", unit: "بشکه", divisor: 1000 },
  gold_stock: { column: "gold_stock", label: "طلا", unit: "گرم", divisor: 1000 },
  electricity_stock: {
    column: "electricity_stock",
    label: "برق",
    unit: "مگاوات‌ساعت",
    divisor: 1000,
  },
  fuel_stock: { column: "fuel_stock", label: "سوخت", unit: "تن", divisor: 1000 },
  cash: {
    column: "treasury",
    label: "خزانه",
    unit: "میلیون دلار",
    divisor: 1 / 1000000,
  },
};
bot.callbackQuery(/^intlgrantpick:(\d+)$/, async (ctx) => {
  if (!(await intlAdminOnly(ctx, "resources"))) return;
  const id = ctx.match[1];
  const p = (
    await pool.query(
      "SELECT telegram_id,display_name,country_id FROM game_players WHERE telegram_id=$1 AND approved=TRUE AND country_id IS NOT NULL",
      [id],
    )
  ).rows[0];
  if (!p) {
    await ctx.answerCallbackQuery({
      text: "این کشور دیگر فعال نیست؛ فهرست را دوباره باز کنید.",
      show_alert: true,
    });
    return;
  }
  await ctx.answerCallbackQuery();
  pendingAdminGrant.set(ctx.from.id, {
    step: "resource",
    targetId: String(p.telegram_id),
    targetName: p.display_name || String(p.telegram_id),
    countryId: p.country_id,
  });
  await ctx.reply(
    "📦 کشور انتخاب‌شده: " +
      (country(p.country_id)?.[1] || "کشور") +
      "\n👤 بازیکن: " +
      (p.display_name || p.telegram_id) +
      "\nنوع منبع موردنظر را انتخاب کنید:",
    {
      reply_markup: K([
        [
          { text: "🌾 غله", callback_data: "intlgrantresource:grain" },
          { text: "🪨 زغال‌سنگ", callback_data: "intlgrantresource:coal" },
        ],
        [
          { text: "⛓️ آهن", callback_data: "intlgrantresource:iron" },
          { text: "🧵 پارچه", callback_data: "intlgrantresource:cloth" },
        ],
        [
          { text: "🛢️ نفت", callback_data: "intlgrantresource:oil_stock" },
          { text: "🥇 طلا", callback_data: "intlgrantresource:gold_stock" },
        ],
        [
          { text: "⚡ برق", callback_data: "intlgrantresource:electricity_stock" },
          { text: "⛽ سوخت", callback_data: "intlgrantresource:fuel_stock" },
        ],
        [{ text: "💵 خزانه (میلیون دلار)", callback_data: "intlgrantresource:cash" }],
        [{ text: "❌ لغو عملیات", callback_data: "intlgrantcancel" }],
      ]),
    },
  );
});
bot.callbackQuery(
  /^intlgrantresource:(grain|coal|iron|cloth|oil_stock|gold_stock|electricity_stock|fuel_stock|cash)$/,
  async (ctx) => {
    if (!(await intlAdminOnly(ctx))) return;
    const grant = pendingAdminGrant.get(ctx.from.id);
    if (!grant || grant.step !== "resource") {
      await ctx.answerCallbackQuery({
        text: "فرم اعطای منابع منقضی شده؛ دوباره از پنل شروع کنید.",
        show_alert: true,
      });
      return;
    }
    await ctx.answerCallbackQuery();
    grant.resource = ctx.match[1];
    grant.step = "amount";
    pendingAdminGrant.set(ctx.from.id, grant);
    const item = adminGrantResources[grant.resource];
    await ctx.reply(
      "🔢 مقدار " +
        item.label +
        " برای " +
        grant.targetName +
        " را به " +
        item.unit +
        " وارد کنید. برای خزانه مقدار را به میلیون دلار وارد کنید.",
      { reply_markup: K([[{ text: "❌ لغو عملیات", callback_data: "intlgrantcancel" }]]) },
    );
  },
);
bot.callbackQuery(/^intlgrantconfirm$/, async (ctx) => {
  if (!(await intlAdminOnly(ctx))) return;
  const grant = pendingAdminGrant.get(ctx.from.id);
  if (!grant || grant.step !== "confirm" || !adminGrantResources[grant.resource]) {
    await ctx.answerCallbackQuery({
      text: "فرم اعطا منقضی شده؛ دوباره شروع کنید.",
      show_alert: true,
    });
    return;
  }
  await ctx.answerCallbackQuery();
  const item = adminGrantResources[grant.resource];
  const storedAmount = grant.amount / item.divisor;
  const result = await pool.query(
    "UPDATE game_players SET " +
      item.column +
      "=COALESCE(" +
      item.column +
      ",0)+$1 WHERE telegram_id=$2 AND approved=TRUE AND country_id IS NOT NULL RETURNING " +
      item.column +
      " AS balance",
    [storedAmount, grant.targetId],
  );
  pendingAdminGrant.delete(ctx.from.id);
  if (!result.rows[0]) {
    await ctx.reply("بازیکن فعال پیدا نشد؛ اعطا انجام نشد.", { reply_markup: adminReply() });
    return;
  }
  await ctx.reply(
    "✅ اعطای منابع انجام شد.\n👤 " +
      grant.targetName +
      "\n🌐 " +
      (country(grant.countryId)?.[1] || "کشور") +
      "\n📦 " +
      item.label +
      ": " +
      (grant.resource === "cash"
        ? Number(grant.amount).toLocaleString("fa-IR", { maximumFractionDigits: 3 })
        : fmt(grant.amount)) +
      " " +
      item.unit +
      "\n📊 موجودی جدید: " +
      (grant.resource === "cash"
        ? money(result.rows[0].balance)
        : fmtAsset(result.rows[0].balance)) +
      " " +
      item.unit,
    { reply_markup: adminReply() },
  );
});
bot.callbackQuery(/^intlgrantcancel$/, async (ctx) => {
  if (!(await intlAdminOnly(ctx))) return;
  pendingAdminGrant.delete(ctx.from.id);
  await ctx.answerCallbackQuery({ text: "عملیات اعطای منابع لغو شد." });
  await ctx.reply("عملیات اعطای منابع لغو شد.", { reply_markup: adminReply() });
});
// Compatibility aliases for buttons sent by older admin-menu versions.
bot.callbackQuery(/^intlblockplayer:(\d+)$/, async (ctx) => {
  if (!(await intlAdminOnly(ctx))) return;
  await ctx.answerCallbackQuery();
  const id = ctx.match[1];
  const result = await pool.query(
    "UPDATE game_players SET bot_blocked=NOT COALESCE(bot_blocked,FALSE) WHERE telegram_id=$1 RETURNING bot_blocked,display_name",
    [id],
  );
  if (!result.rows[0]) {
    await ctx.reply("بازیکن پیدا نشد.");
    return;
  }
  const p = result.rows[0];
  await ctx.reply(
    (p.bot_blocked ? "⛔ بازیکن مسدود شد: " : "✅ مسدودی بازیکن برداشته شد: ") +
      (p.display_name || id),
  );
  try {
    await bot.api.sendMessage(
      Number(id),
      p.bot_blocked
        ? "⛔ دسترسی شما به شاه شاهان توسط سازمان بین‌الملل مسدود شد."
        : "✅ مسدودی شما از شاه شاهان برداشته شد.",
    );
  } catch {}
});
const adminConsole = createAdminConsole({ bot, pool, ownerTelegramId, edit, K });

async function showAdminPanel(ctx) {
  if (!(await internationalAllowed(ctx))) {
    await ctx.reply(
      "⛔ این پنل فقط برای سازمان بین‌الملل است.\nآیدی تلگرام شما: " +
        ctx.from.id +
        "\nآیدی تلگرام مدیر: " +
        ownerTelegramId +
        "\nاگر این شناسه متعلق به شماست، در Railway متغیر OWNER_TELEGRAM_ID را برابر شناسه‌ی بالا قرار دهید و Deploy کنید.",
    );
    return;
  }
  await adminConsole.renderHome(ctx, Boolean(ctx.callbackQuery));
}

async function finalizeForeignBase(ownerId, hostCountryId) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const me = (
      await client.query(
        "SELECT treasury,iron,coal FROM game_players WHERE telegram_id=$1 FOR UPDATE",
        [ownerId],
      )
    ).rows[0];
    const costs = strategicResourceCosts.foreignBase,
      shortage = resourceShortages(me, costs);
    if (!me || shortage.length) {
      await client.query("ROLLBACK");
      return false;
    }
    await client.query(
      "UPDATE game_players SET " +
        resourceCostAssignments(costs).join(",") +
        " WHERE telegram_id=$1",
      [ownerId, ...resourceCostValues(costs)],
    );
    await client.query(
      "INSERT INTO game_strategic_bases(owner_id,host_country_id,base_name) VALUES($1,$2,$3)",
      [ownerId, hostCountryId, "پایگاه عملیاتی خارجی"],
    );
    await client.query(
      "INSERT INTO game_buildings(telegram_id,building_key,level) VALUES($1,'forward_base',1) ON CONFLICT(telegram_id,building_key) DO UPDATE SET level=game_buildings.level+1",
      [ownerId],
    );
    await client.query(
      "INSERT INTO game_ledger(telegram_id,description,amount,balance) VALUES($1,$2,0,$3)",
      [
        ownerId,
        "ساخت پایگاه خارجی (هزینه منابع) در " + (country(hostCountryId)?.[1] || hostCountryId),
        Number(me.treasury),
      ],
    );
    await client.query("COMMIT");
    return true;
  } catch (e) {
    await client.query("ROLLBACK");
    throw e;
  } finally {
    client.release();
  }
}
bot.callbackQuery(
  /^str:basecontinent:(europe|asia|africa|north_america|south_america|oceania)$/,
  async (ctx) => {
    await ctx.answerCallbackQuery();
    const p = await ready(ctx);
    if (!p) return;
    const region = ctx.match[1],
      list = countries
        .filter((c) => continentOf(c[0]) === region && c[0] !== p.country_id)
        .sort((a, b) => a[1].localeCompare(b[1], "fa")),
      rows = [];
    for (let i = 0; i < list.length; i += 2)
      rows.push(
        list.slice(i, i + 2).map((c) => ({ text: c[1], callback_data: "str:basecountry:" + c[0] })),
      );
    rows.push(
      [{ text: "↩️ قاره‌ها", callback_data: "str:base" }],
      [{ text: "↩️ ستاد راهبردی", callback_data: "n:strategy" }],
    );
    return edit(
      ctx,
      "<b>🏗️ انتخاب کشور میزبان</b>\n\nقاره: " +
        continentNames[region] +
        "\nکشور میزبان را انتخاب کنید. اگر کشور بازیکن داشته باشد، درخواست باید توسط رهبر آن کشور تأیید شود.",
      K(rows),
    );
  },
);
bot.callbackQuery(/^str:basecountry:([a-z0-9_]+)$/, async (ctx) => {
  await ctx.answerCallbackQuery();
  const p = await ready(ctx);
  if (!p) return;
  const cid = ctx.match[1],
    c = country(cid);
  if (!c || cid === p.country_id) {
    await say(ctx, "کشور میزبان معتبر نیست.");
    return;
  }
  const host = (
    await pool.query(
      "SELECT telegram_id FROM game_players WHERE approved=TRUE AND country_id=$1 LIMIT 1",
      [cid],
    )
  ).rows[0];
  if (host) {
    const q = await pool.query(
        "INSERT INTO game_base_requests(owner_id,host_id,host_country_id) VALUES($1,$2,$3) RETURNING id",
        [ctx.from.id, host.telegram_id, cid],
      ),
      id = q.rows[0].id;
    try {
      await bot.api.sendMessage(
        host.telegram_id,
        "🏗️ درخواست ساخت پایگاه عملیاتی خارجی\nکشور درخواست‌کننده: " +
          (country(p.country_id)?.[1] || p.country_id) +
          "\nکشور میزبان: " +
          c[1] +
          "\n\nساخت پایگاه نیازمند تأیید شماست. کشور درخواست‌کننده ۳۰۰ آهن و ۲۰۰ زغال مصرف می‌کند؛ خزانه کسر نمی‌شود.",
        {
          reply_markup: K([
            [
              { text: "✅ تأیید استقرار", callback_data: "baseaccept:" + id },
              { text: "❌ رد درخواست", callback_data: "basereject:" + id },
            ],
          ]),
        },
      );
    } catch {}
    return say(
      ctx,
      "📨 درخواست پایگاه برای " +
        c[1] +
        " ارسال شد. تا تأیید رهبر آن کشور، هزینه‌ای از خزانه کسر نمی‌شود.",
      strategicMenu(),
    );
  }
  const ok = await finalizeForeignBase(ctx.from.id, cid);
  return say(
    ctx,
    ok
      ? "✅ پایگاه عملیاتی در " +
          c[1] +
          " ساخته شد.\nمصرف منابع: 300 آهن و 200 زغال؛ خزانه تغییر نکرد."
      : "مواد اولیه کافی نیست؛ نیاز: 300 آهن و 200 زغال.",
    strategicMenu(),
  );
});
bot.callbackQuery(/^baseaccept:(\d+)$/, async (ctx) => {
  await ctx.answerCallbackQuery();
  const req = (
    await pool.query(
      "SELECT * FROM game_base_requests WHERE id=$1 AND host_id=$2 AND status='pending'",
      [ctx.match[1], ctx.from.id],
    )
  ).rows[0];
  if (!req) {
    await say(ctx, "این درخواست وجود ندارد یا قبلاً پاسخ داده شده.");
    return;
  }
  const ok = await finalizeForeignBase(req.owner_id, req.host_country_id);
  await pool.query("UPDATE game_base_requests SET status=$2 WHERE id=$1", [
    req.id,
    ok ? "accepted" : "insufficient",
  ]);
  if (ok) {
    try {
      await bot.api.sendMessage(
        req.owner_id,
        "✅ درخواست پایگاه عملیاتی شما در " +
          (country(req.host_country_id)?.[1] || req.host_country_id) +
          " تأیید و پایگاه ساخته شد.",
      );
    } catch {}
    return say(ctx, "✅ درخواست تأیید شد و پایگاه ساخته شد.");
  }
  try {
    await bot.api.sendMessage(
      req.owner_id,
      "درخواست پایگاه پذیرفته شد، اما خزانه یا آهن کافی برای ساخت وجود نداشت.",
    );
  } catch {}
  return say(ctx, "درخواست پذیرفته شد؛ اما کشور درخواست‌کننده منابع کافی ندارد.");
});
bot.callbackQuery(/^basereject:(\d+)$/, async (ctx) => {
  await ctx.answerCallbackQuery();
  const q = await pool.query(
    "UPDATE game_base_requests SET status='rejected' WHERE id=$1 AND host_id=$2 AND status='pending' RETURNING owner_id,host_country_id",
    [ctx.match[1], ctx.from.id],
  );
  if (!q.rows.length) {
    await say(ctx, "درخواست معتبر یا در انتظار پاسخ نیست.");
    return;
  }
  try {
    await bot.api.sendMessage(
      q.rows[0].owner_id,
      "❌ درخواست پایگاه در " +
        (country(q.rows[0].host_country_id)?.[1] || q.rows[0].host_country_id) +
        " رد شد.",
    );
  } catch {}
  return say(ctx, "درخواست رد شد.");
});
bot.callbackQuery(
  /^str:(exercise|exercise:begin|intel|command|nuclear|base|mybases|territory|allybases|ally:(\d+)|navy|sea:(north|baltic|med|atlantic|pacific))$/,
  async (ctx) => {
    await ctx.answerCallbackQuery();
    const p = await ready(ctx);
    if (!p) return;
    const d = ctx.callbackQuery.data;
    if (d === "str:exercise") {
      await pool.query(
        "INSERT INTO game_maneuver_stats(owner_id) VALUES($1) ON CONFLICT(owner_id) DO NOTHING",
        [ctx.from.id],
      );
      const m = (
          await pool.query(
            "SELECT readiness,maneuvers_today,last_maneuver_date FROM game_maneuver_stats WHERE owner_id=$1",
            [ctx.from.id],
          )
        ).rows[0],
        today = new Date().toISOString().slice(0, 10),
        done =
          m.last_maneuver_date &&
          new Date(m.last_maneuver_date).toISOString().slice(0, 10) === today
            ? Number(m.maneuvers_today)
            : 0;
      return edit(
        ctx,
        "<b>🎯 ستاد برگزاری مانور و تمرینات رزمی</b>\n━━━━━━━━━━━━━━━━━━\n\n🛡️ شاخص آمادگی رزمی فعلی: " +
          fmt(m.readiness) +
          "٪\n🎖️ تعداد مانورهای برگزارشده امروز: " +
          done +
          " (باقی‌مانده: " +
          Math.max(0, 1 - done) +
          ")\n\n🛢️ مصرف سوخت: 100 واحد؛ خزانه کسر نمی‌شود\n\n🏆 دستاوردهای مانور:\n• افزایش آمادگی رزمی نیروها +5٪\n• افزایش روحیه و ثبات کشور\n\nسقف مجاز: یک مانور در هر روز\n\nآیا مایل به آغاز مانور رزمی هستید؟",
        K([
          [{ text: "✅ آغاز و اجرای مانور رزمی", callback_data: "str:exercise:begin" }],
          [{ text: "↩️ بازگشت به ستاد توسعه", callback_data: "n:strategy" }],
        ]),
      );
    }
    if (d === "str:exercise:begin") {
      await pool.query(
        "INSERT INTO game_maneuver_stats(owner_id) VALUES($1) ON CONFLICT(owner_id) DO NOTHING",
        [ctx.from.id],
      );
      const m = (
          await pool.query(
            "SELECT readiness,maneuvers_today,last_maneuver_date FROM game_maneuver_stats WHERE owner_id=$1 FOR UPDATE",
            [ctx.from.id],
          )
        ).rows[0],
        today =
          m.last_maneuver_date &&
          new Date(m.last_maneuver_date).toISOString().slice(0, 10) ===
            new Date().toISOString().slice(0, 10)
            ? Number(m.maneuvers_today)
            : 0;
      if (today >= 1) {
        await say(ctx, "⛔ سهمیه مانور امروز استفاده شده است؛ فردا دوباره امکان اجرا دارید.");
        return;
      }
      const me = (
        await pool.query(
          "SELECT treasury,fuel_stock,morale,stability FROM game_players WHERE telegram_id=$1",
          [ctx.from.id],
        )
      ).rows[0];
      const exerciseCosts = strategicResourceCosts.exercise,
        exerciseShortage = resourceShortages(me, exerciseCosts);
      if (!me || exerciseShortage.length) {
        await say(
          ctx,
          "منابع کافی نیست: " + resourceCostDescription(Object.fromEntries(exerciseShortage)) + ".",
        );
        return;
      }
      await pool.query(
        "UPDATE game_players SET fuel_stock=GREATEST(0,fuel_stock-$2),morale=LEAST(100,morale+4),stability=LEAST(100,stability+2),legitimacy=LEAST(100,legitimacy+1) WHERE telegram_id=$1",
        [ctx.from.id, exerciseCosts.fuel_stock],
      );
      await pool.query(
        "UPDATE game_maneuver_stats SET readiness=LEAST(100,readiness+5),maneuvers_today=CASE WHEN last_maneuver_date=CURRENT_DATE THEN maneuvers_today+1 ELSE 1 END,last_maneuver_date=CURRENT_DATE WHERE owner_id=$1",
        [ctx.from.id],
      );
      await pool.query("INSERT INTO game_maneuver_history(owner_id,country_id) VALUES($1,$2)", [
        ctx.from.id,
        p.country_id,
      ]);
      await pool.query(
        "INSERT INTO game_ledger(telegram_id,description,amount,balance) VALUES($1,$2,0,$3)",
        [ctx.from.id, "اجرای مانور رزمی (هزینه منابع)", Number(me.treasury)],
      );
      await publishNewsEvent(bot, pool, {
        heading: "🎖️ آغاز عملیات و مانور رزمی",
        body:
          "<b>کشور برگزارکننده:</b> " +
          escapeNewsHtml(country(p.country_id)?.[1] || p.display_name) +
          "\n<b>نوع رویداد:</b> مانور و تمرین رزمی" +
          "\n<b>وضعیت:</b> ✅ مانور با موفقیت ثبت و اجرا شد",
      });
      return say(
        ctx,
        "✅ مانور رزمی با موفقیت برگزار شد.\nآمادگی رزمی +5٪، روحیه +4، ثبات +2، مشروعیت +1.\nمصرف منابع: " +
          resourceCostDescription(exerciseCosts) +
          "؛ خزانه تغییر نکرد.",
        strategicMenu(),
      );
    }
    if (d === "str:command") {
      const costs = strategicResourceCosts.command,
        me = (
          await pool.query("SELECT treasury,iron FROM game_players WHERE telegram_id=$1", [
            ctx.from.id,
          ])
        ).rows[0],
        shortage = resourceShortages(me, costs);
      if (!me || shortage.length) {
        await say(
          ctx,
          "مواد اولیه برای فعال‌سازی کادر فرماندهی کافی نیست: " +
            resourceCostDescription(Object.fromEntries(shortage)) +
            ".",
          strategicMenu(),
        );
        return;
      }
      await pool.query(
        "UPDATE game_players SET " +
          resourceCostAssignments(costs).join(",") +
          ",morale=LEAST(100,morale+3),legitimacy=LEAST(100,legitimacy+2) WHERE telegram_id=$1",
        [ctx.from.id, ...resourceCostValues(costs)],
      );
      await pool.query(
        "INSERT INTO game_ledger(telegram_id,description,amount,balance) VALUES($1,$2,0,$3)",
        [ctx.from.id, "فعال‌سازی کادر فرماندهی (هزینه منابع)", Number(me.treasury)],
      );
      return edit(
        ctx,
        "<b>🏅 کادر فرماندهی و ستاد نظامی فعال شد</b>\n\n" +
          (country(p.country_id)?.[1] || p.country_id) +
          "\n🧱 منابع مصرف‌شده: " +
          resourceCostDescription(costs) +
          "\n📈 روحیه +3، مشروعیت +2\n💰 خزانه تغییر نکرد.",
        strategicMenu(),
      );
    }

    if (d === "str:mybases" || d === "str:territory") {
      const r =
        d === "str:mybases"
          ? await pool.query(
              "SELECT host_country_id,base_name FROM game_strategic_bases WHERE owner_id=$1 ORDER BY id DESC",
              [ctx.from.id],
            )
          : await pool.query(
              "SELECT owner_id,base_name FROM game_strategic_bases WHERE host_country_id=$1 ORDER BY id DESC",
              [p.country_id],
            );
      const body = r.rows
        .map(
          (x, i) =>
            "• " +
            (i + 1) +
            ". " +
            x.base_name +
            " — " +
            (d === "str:mybases"
              ? country(x.host_country_id)?.[1] || keyLabel(x.host_country_id)
              : Number(x.owner_id) === Number(ctx.from.id)
                ? "متعلق به شما"
                : "متعلق به کشور دیگر"),
        )
        .join("\n");
      return edit(
        ctx,
        d === "str:mybases"
          ? "<b>📍 پایگاه‌های عملیاتی من</b>\n\n" + (body || "هنوز پایگاهی ندارید.")
          : "<b>🗺️ پایگاه‌های مستقر در خاک کشور من</b>\n\n" +
              (body || "در خاک کشور شما پایگاهی ثبت نشده است."),
        strategicMenu(),
      );
    }
    if (d === "str:allybases") {
      const r = await pool.query(
        "SELECT r.other_id,pl.country_id,pl.display_name FROM game_relations r JOIN game_players pl ON pl.telegram_id=r.other_id WHERE r.player_id=$1 AND r.relation='alliance' AND pl.approved=TRUE AND pl.country_id IS NOT NULL",
        [ctx.from.id],
      );
      const rows = r.rows.map((x) => [
        {
          text: "🤝 " + (country(x.country_id)?.[1] || x.display_name),
          callback_data: "str:ally:" + x.other_id,
        },
      ]);
      if (!rows.length)
        rows.push([{ text: "ابتدا اتحاد فعال برقرار کنید", callback_data: "n:diplomacy" }]);
      rows.push([{ text: "↩️ ستاد راهبردی", callback_data: "n:strategy" }]);
      return edit(
        ctx,
        "<b>پایگاه در کشور متحد</b>\nمصرف منابع: 250 آهن و 150 زغال؛ خزانه کسر نمی‌شود.",
        K(rows),
      );
    }
    if (d === "str:navy")
      return edit(
        ctx,
        "<b>⚓ گشت و استقرار ناوگان</b>\nمصرف هر واحد: 200 واحد سوخت؛ خزانه کسر نمی‌شود.",
        K([
          [
            { text: "دریای شمال", callback_data: "str:sea:north" },
            { text: "دریای بالتیک", callback_data: "str:sea:baltic" },
          ],
          [
            { text: "مدیترانه", callback_data: "str:sea:med" },
            { text: "اقیانوس اطلس", callback_data: "str:sea:atlantic" },
          ],
          [{ text: "اقیانوس آرام", callback_data: "str:sea:pacific" }],
          [{ text: "↩️ ستاد راهبردی", callback_data: "n:strategy" }],
        ]),
      );
    if (d === "str:base") {
      const rows = Object.keys(continentNames).map((k) => [
        { text: continentNames[k], callback_data: "str:basecontinent:" + k },
      ]);
      rows.push([{ text: "↩️ بازگشت به ستاد راهبردی", callback_data: "n:strategy" }]);
      return edit(
        ctx,
        "<b>🏗️ ساخت پایگاه عملیاتی خارجی</b>\n\nقاره‌ی کشور میزبان را انتخاب کنید. ساخت پایگاه در کشور بازیکن دیگر نیازمند تأیید رهبر آن کشور است.",
        K(rows),
      );
    }
    if (d.startsWith("str:ally:")) {
      const ally = d.startsWith("str:ally:") ? Number(d.split(":")[2]) : null,
        host = ally ? await get(ally) : p;
      if (
        !host?.approved ||
        (ally &&
          (
            await pool.query(
              "SELECT relation FROM game_relations WHERE player_id=$1 AND other_id=$2",
              [ctx.from.id, ally],
            )
          ).rows[0]?.relation !== "alliance")
      ) {
        await say(ctx, "کشور مقصد معتبر نیست یا اتحاد فعال ندارید.");
        return;
      }
      const costs = ally ? strategicResourceCosts.alliedBase : strategicResourceCosts.foreignBase,
        me = await pool
          .query("SELECT treasury,iron,coal FROM game_players WHERE telegram_id=$1", [ctx.from.id])
          .then((result) => result.rows[0]),
        shortage = resourceShortages(me, costs);
      if (!me || shortage.length) {
        await say(
          ctx,
          "مواد اولیه برای پایگاه کافی نیست: " +
            resourceCostDescription(Object.fromEntries(shortage)) +
            ".",
        );
        return;
      }
      await pool.query(
        "UPDATE game_players SET " +
          resourceCostAssignments(costs).join(",") +
          " WHERE telegram_id=$1",
        [ctx.from.id, ...resourceCostValues(costs)],
      );
      await pool.query(
        "INSERT INTO game_strategic_bases(owner_id,host_country_id,base_name) VALUES($1,$2,$3)",
        [ctx.from.id, host.country_id, ally ? "پایگاه مشترک" : "پایگاه عملیاتی"],
      );
      await pool.query(
        "INSERT INTO game_buildings(telegram_id,building_key,level) VALUES($1,'forward_base',1) ON CONFLICT(telegram_id,building_key) DO UPDATE SET level=game_buildings.level+1",
        [ctx.from.id],
      );
      await pool.query(
        "INSERT INTO game_ledger(telegram_id,description,amount,balance) VALUES($1,$2,0,$3)",
        [ctx.from.id, "ساخت پایگاه عملیاتی (هزینه منابع)", Number(me.treasury)],
      );
      return say(
        ctx,
        "✅ پایگاه عملیاتی ساخته شد و در دارایی‌های کشور ثبت شد.\nمحل: " +
          (country(host.country_id)?.[1] || host.country_id),
        strategicMenu(),
      );
    }
    if (d.startsWith("str:sea:")) {
      const zone = {
        north: "دریای شمال",
        baltic: "دریای بالتیک",
        med: "مدیترانه",
        atlantic: "اقیانوس اطلس",
        pacific: "اقیانوس آرام",
      }[d.split(":")[2]];
      const active = Number(
          (
            await pool.query(
              "SELECT COALESCE(SUM(units),0)::int n FROM game_naval_deployments WHERE owner_id=$1 AND status='active'",
              [ctx.from.id],
            )
          ).rows[0].n,
        ),
        me = (
          await pool.query(
            "SELECT treasury,fuel_stock,navy FROM game_players WHERE telegram_id=$1",
            [ctx.from.id],
          )
        ).rows[0];
      if (
        !me ||
        Number(me.navy) - active < 1 ||
        Number(me.fuel_stock) < strategicResourceCosts.navalPatrol.fuel_stock
      ) {
        await say(
          ctx,
          "نیاز: یک واحد ناوگان و " +
            resourceCostDescription(strategicResourceCosts.navalPatrol) +
            ".",
        );
        return;
      }
      await pool.query(
        "UPDATE game_players SET fuel_stock=GREATEST(0,fuel_stock-$2) WHERE telegram_id=$1",
        [ctx.from.id, strategicResourceCosts.navalPatrol.fuel_stock],
      );
      await pool.query("INSERT INTO game_naval_deployments(owner_id,zone,units) VALUES($1,$2,1)", [
        ctx.from.id,
        zone,
      ]);
      await pool.query(
        "INSERT INTO game_ledger(telegram_id,description,amount,balance) VALUES($1,$2,0,$3)",
        [ctx.from.id, "گشت ناوگان در " + zone + " (هزینه منابع)", Number(me.treasury)],
      );
      await publishNewsEvent(bot, pool, {
        heading: "⚓ آغاز عملیات گشت دریایی",
        body:
          "<b>کشور:</b> " +
          escapeNewsHtml(country(p.country_id)?.[1] || p.display_name) +
          "\n<b>منطقه عملیاتی:</b> " +
          escapeNewsHtml(zone) +
          "\n<b>واحدهای مستقر:</b> " +
          escapeNewsHtml(active + 1) +
          "\n<b>وضعیت:</b> ✅ استقرار ناوگان ثبت شد",
      });
      return say(
        ctx,
        "⚓ گشت دریایی در " + zone + " ثبت شد. واحدهای مستقر: " + (active + 1),
        strategicMenu(),
      );
    }
    const action = {
      exercise: {
        title: "رزمایش نظامی",
        costs: strategicResourceCosts.exercise,
        updates: ["morale=LEAST(100,morale+6)", "stability=LEAST(100,stability+2)"],
        effect: "روحیه +6 و ثبات +2",
      },
      intel: {
        title: "اطلاعات و امنیت ملی",
        costs: strategicResourceCosts.intelligence,
        updates: ["technology=LEAST(100,technology+2)"],
        effect: "فناوری +2",
      },
      command: {
        title: "فرماندهی کل قوا",
        costs: strategicResourceCosts.command,
        updates: ["morale=LEAST(100,morale+3)", "legitimacy=LEAST(100,legitimacy+2)"],
        effect: "روحیه +3 و مشروعیت +2",
      },
      nuclear: {
        title: "برنامه توسعه هسته‌ای",
        costs: strategicResourceCosts.nuclear,
        updates: ["technology=LEAST(100,technology+3)"],
        effect: "فناوری +3",
      },
    }[d.split(":")[1]];
    if (!action) {
      await say(ctx, "اقدام نامعتبر است.");
      return;
    }
    const { title, costs, updates, effect } = action,
      me = (
        await pool.query(
          "SELECT treasury,fuel_stock,iron,coal,technology FROM game_players WHERE telegram_id=$1",
          [ctx.from.id],
        )
      ).rows[0],
      shortage = resourceShortages(me, costs);
    if (!me || shortage.length || (d === "str:nuclear" && Number(me.technology) < 20)) {
      await say(
        ctx,
        "منابع یا فناوری کافی نیست: " +
          resourceCostDescription(Object.fromEntries(shortage)) +
          (d === "str:nuclear" ? "، فناوری موردنیاز 20" : ""),
      );
      return;
    }
    const assignments = [...resourceCostAssignments(costs), ...updates];
    await pool.query("UPDATE game_players SET " + assignments.join(",") + " WHERE telegram_id=$1", [
      ctx.from.id,
      ...resourceCostValues(costs),
    ]);
    await pool.query(
      "INSERT INTO game_ledger(telegram_id,description,amount,balance) VALUES($1,$2,0,$3)",
      [ctx.from.id, "اقدام راهبردی: " + title + " (هزینه منابع)", Number(me.treasury)],
    );

    return say(
      ctx,
      "✅ " +
        title +
        " انجام شد.\nاثر: " +
        effect +
        "\n🧱 منابع مصرف‌شده: " +
        resourceCostDescription(costs) +
        "\n💰 خزانه تغییر نکرد: " +
        money(Number(me.treasury)),
      strategicMenu(),
    );
  },
);
bot.callbackQuery(/^pageinfo:(\d+):(\d+)$/, async (ctx) => {
  await ctx.answerCallbackQuery({
    text: "صفحه " + ctx.match[1] + " از " + ctx.match[2],
  });
});
bot.callbackQuery("noop", async (ctx) => {
  await ctx.answerCallbackQuery({
    text: "این فهرست در حال حاضر موردی ندارد.",
  });
});

let settlementLoopRunning = false;
setInterval(async () => {
  if (maintenance.on || settlementLoopRunning) return;
  settlementLoopRunning = true;
  try {
    const ids = (
      await pool.query(
        "SELECT telegram_id FROM game_players WHERE approved=TRUE AND (last_settlement IS NULL OR last_settlement <= NOW() - INTERVAL '3 hours')",
      )
    ).rows;
    let cursor = 0;
    const worker = async () => {
      while (cursor < ids.length) {
        const row = ids[cursor++];
        try {
          const result = await settleOne(row.telegram_id);
          if (result) {
            const fresh = await get(row.telegram_id);
            await bot.api.sendMessage(row.telegram_id, settlementReport(result, fresh), {
              parse_mode: "HTML",
            });
          }
        } catch (e) {
          console.error("Settlement processing failed for", row.telegram_id, e);
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(5, ids.length) }, () => worker()));
  } catch (e) {
    console.error("Automatic settlement error:", e);
  } finally {
    settlementLoopRunning = false;
  }
}, 60000).unref();
bot.catch(async (err) => {
  console.error("Unhandled bot update error:", err.error, {
    updateId: err.ctx?.update?.update_id,
  });
  try {
    if (err.ctx?.callbackQuery)
      await err.ctx.answerCallbackQuery({
        text: "در اجرای این گزینه خطایی رخ داد؛ دوباره تلاش کنید.",
      });
    else if (err.ctx?.message)
      await err.ctx.reply("در اجرای درخواست خطایی رخ داد؛ دوباره تلاش کنید.");
  } catch (replyError) {
    console.error("Could not send user-facing error:", replyError);
  }
});
const server = http.createServer((req, res) => {
  const pathname = String(req.url || "").split("?")[0];
  if (pathname === "/admin" || pathname === "/admin/" || pathname.startsWith("/api/admin")) {
    void handleWebAdminRequest(req, res, {
      pool,
      ownerTelegramId,
      bot,
      botToken: token,
      oilField,
      oilStartingStock,
      settleOne,
      gameChannelId:
        process.env.GAME_CHANNEL_ID ||
        process.env.REQUIRED_CHANNEL_ID ||
        process.env.CHANNEL_ID ||
        null,
      economyScale,
    }).catch((error) => {
      console.error("Web admin server error:", error);
      if (!res.headersSent) {
        res.writeHead(500, { "content-type": "application/json; charset=utf-8" });
        res.end(JSON.stringify({ error: "خطای داخلی پنل مدیریت" }));
      }
    });
    return;
  }
  res.writeHead(200, { "content-type": "application/json" });
  res.end(JSON.stringify({ status: "ok", game: "shah-shahanshah" }));
});
economyScale = await initDb({ pool, ownerTelegramId, oilField, oilStartingStock });

if (!isTest) {
  const releaseId =
    process.env.RAILWAY_GIT_COMMIT_SHA ||
    process.env.RAILWAY_DEPLOYMENT_ID ||
    process.env.RELEASE_NOTICE_ID ||
    "";
  const validScope = ["admin", "all", "country"].includes(releaseNotice.scope);
  if (!releaseId) {
    console.warn("Release notice skipped: Railway deployment/commit ID is unavailable.");
  } else if (!validScope) {
    console.warn("Release notice skipped: invalid releaseNotice.scope.");
  } else if (releaseNotice.scope === "country" && !releaseNotice.countryId) {
    console.warn("Release notice skipped: country scope requires releaseNotice.countryId.");
  } else {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS game_release_notifications (
        release_id TEXT PRIMARY KEY,
        scope TEXT NOT NULL,
        country_id TEXT,
        delivered_count INTEGER NOT NULL DEFAULT 0,
        failed_count INTEGER NOT NULL DEFAULT 0,
        sent_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);
    const claimed = await pool.query(
      "INSERT INTO game_release_notifications(release_id,scope,country_id) VALUES($1,$2,$3) ON CONFLICT(release_id) DO NOTHING RETURNING release_id",
      [releaseId, releaseNotice.scope, releaseNotice.countryId],
    );
    if (claimed.rowCount) {
      let recipients = [];
      if (releaseNotice.scope === "admin") {
        recipients = [{ telegram_id: ownerTelegramId }];
      } else if (releaseNotice.scope === "country") {
        recipients = (
          await pool.query(
            "SELECT telegram_id FROM game_players WHERE approved=TRUE AND country_id=$1 AND COALESCE(bot_blocked,FALSE)=FALSE",
            [releaseNotice.countryId],
          )
        ).rows;
      } else {
        recipients = (
          await pool.query(
            "SELECT telegram_id FROM game_players WHERE COALESCE(bot_blocked,FALSE)=FALSE",
          )
        ).rows;
        if (!recipients.some((p) => String(p.telegram_id) === String(ownerTelegramId)))
          recipients.push({ telegram_id: ownerTelegramId });
      }
      let delivered = 0,
        failed = 0;
      const noticeText =
        "🔄 نسخه جدید شاه شاهان فعال شد.\n\nبرای دریافت منوها و تغییرات جدید، لطفاً دستور /start را ارسال کنید.";
      for (const recipient of recipients) {
        try {
          await bot.api.sendMessage(recipient.telegram_id, noticeText);
          delivered++;
        } catch (error) {
          failed++;
          console.warn("Release notice delivery failed:", recipient.telegram_id, error.message);
        }
      }
      await pool.query(
        "UPDATE game_release_notifications SET delivered_count=$2,failed_count=$3,sent_at=NOW() WHERE release_id=$1",
        [releaseId, delivered, failed],
      );
      console.log("Release notice completed:", {
        releaseId,
        scope: releaseNotice.scope,
        delivered,
        failed,
      });
    } else {
      console.log("Release notice already sent for deployment:", releaseId);
    }
  }
}

const restoreIndex = process.argv.indexOf("--restore");
if (restoreIndex >= 0) {
  const restoreCode = await runRestoreCli(pool, process.argv[restoreIndex + 1], {
    passphrase: backupOptions.passphrase,
    yes: process.argv.includes("--yes"),
  });
  await pool.end();
  process.exit(restoreCode);
}
const backupScheduler =
  !isTest && process.env.BACKUP_ENABLED !== "false"
    ? await startBackupScheduler(bot, backupOptions)
    : null;
if (!isTest && process.env.BACKUP_ENABLED === "false")
  console.log("Automatic backups are disabled (BACKUP_ENABLED=false).");
server.listen(PORT, () => console.log("Shah Shahanshah health server on", PORT));
registerDiplomacyHandlers({
  bot,
  pool,
  ready,
  say,
  edit,
  K: playerK,
  get,
  country,
  diplomacyResourceCosts,
  resourceShortages,
  resourceCostDescription,
  resourceCostAssignments,
  resourceCostValues,
});

registerMilitaryHandlers({
  bot,
  pool,
  ready,
  say,
  edit,
  K: playerK,
  nation,
  money,
  getCountryWeapons,
  countryWeapons,
  weaponLabel,
  resourceShortages,
  resourceCostDescription,
  resourceCostAssignments,
  resourceCostValues,
});

registerMarketHandlers({
  bot,
  pool,
  ready,
  say,
  K: playerK,
  nation,
  resourceNames,
  resourceLabel,
  country,
  fmt,
  money,
});

registerAdminHandlers({
  bot,
  pool,
  ownerTelegramId,
  internationalAllowed,
  showAdminPanel,
  country,
  gameChannelId:
    process.env.GAME_CHANNEL_ID ||
    process.env.REQUIRED_CHANNEL_ID ||
    process.env.CHANNEL_ID ||
    null,
  edit,
  K,
  say,
  get,
  money,
  fmt,
  getEconomyScale: () => economyScale,
});

registerSeasonHandlers({
  bot,
  pool,
  internationalAllowed,
  edit,
  K,
  country,
  gameChannelId:
    process.env.GAME_CHANNEL_ID ||
    process.env.REQUIRED_CHANNEL_ID ||
    process.env.CHANNEL_ID ||
    null,
});

// Register the catch-all only after every feature handler so it cannot swallow valid callbacks.
bot.on("callback_query:data", async (ctx) => {
  const callbackData = String(ctx.callbackQuery?.data || "");
  console.warn("Unhandled callback_query:data", {
    userId: ctx.from?.id,
    callbackData,
  });
  try {
    await ctx.answerCallbackQuery({
      text:
        String(ctx.from.id) === ownerTelegramId
          ? "این دکمه به بخش مدیریتی متصل نیست یا متعلق به منوی قدیمی است."
          : "این دکمه در نسخه فعلی بازی فعال نیست.",
      show_alert: true,
    });
  } catch {}
  const p = await get(ctx.from.id);
  if (String(ctx.from.id) === ownerTelegramId) {
    return;
  }
  if (p?.approved) {
    await ctx.reply("🔄 دکمه‌ی قبلی به نسخه‌ی فعلی بازی هدایت شد.", {
      reply_markup: nationReply(),
    });
    await say(ctx, "🏛️ دربار و کشور — منوی فعلی", nation());
  } else {
    await ctx.reply("🔄 منوی فعلی بازی باز شد.", { reply_markup: mainReply() });
    await say(ctx, "منوی اصلی شاه شاهان", main());
  }
});

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.once(signal, () => {
    backupScheduler?.stop();
    try {
      bot.stop();
    } catch (error) {
      console.error("Bot shutdown:", error);
    }
    server.close();
  });
}
try {
  await bot.start({ onStart: (info) => console.log("Bot started:", info.username) });
} finally {
  backupScheduler?.stop();
  await pool.end().catch((error) => console.error("Database shutdown:", error));
}
