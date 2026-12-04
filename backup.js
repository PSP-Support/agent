import zlib from "node:zlib";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { InputFile, InlineKeyboard } from "grammy";

const FORMAT = "shah-shahanshah-backup";
const VERSION = 1;
const MAGIC = Buffer.from("SHBK1");
const SEND_LIMIT = 49 * 1024 * 1024;
const DOWNLOAD_LIMIT = 20 * 1024 * 1024;
const FILE_RE = /\.json(?:\.gz)?(?:\.enc)?$/i;
export const maintenance = { on: false };

export class BackupError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

const quoteIdent = (name) => {
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name))
    throw new BackupError("BAD_IDENT", "Unsafe SQL identifier");
  return '"' + name + '"';
};
const sha256 = (buffer) => crypto.createHash("sha256").update(buffer).digest("hex");
const formatBytes = (n) =>
  n >= 1048576 ? (n / 1048576).toFixed(2) + " MB" : Math.max(1, Math.round(n / 1024)) + " KB";
const stamp = (date) => date.toISOString().replace(/[:.]/g, "-");

async function gameTables(client) {
  const result = await client.query(
    "SELECT table_name FROM information_schema.tables WHERE table_schema=current_schema() AND table_type='BASE TABLE' AND table_name LIKE 'game\\_%' ORDER BY table_name",
  );
  return result.rows.map((row) => row.table_name);
}

async function tableColumns(client, tables) {
  const columns = new Map(tables.map((table) => [table, []]));
  if (!tables.length) return columns;
  const result = await client.query(
    "SELECT table_name,column_name FROM information_schema.columns WHERE table_schema=current_schema() AND table_name=ANY($1) ORDER BY table_name,ordinal_position",
    [tables],
  );
  for (const row of result.rows) columns.get(row.table_name).push(row.column_name);
  return columns;
}

function encrypt(buffer, passphrase) {
  const salt = crypto.randomBytes(16);
  const iv = crypto.randomBytes(12);
  const key = crypto.scryptSync(passphrase, salt, 32);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([cipher.update(buffer), cipher.final()]);
  return Buffer.concat([MAGIC, salt, iv, cipher.getAuthTag(), encrypted]);
}

function decrypt(buffer, passphrase) {
  if (!passphrase)
    throw new BackupError(
      "NEEDS_PASSPHRASE",
      "این بکاپ رمزگذاری شده است؛ BACKUP_PASSPHRASE را تنظیم کن.",
    );
  if (buffer.length < 49) throw new BackupError("BAD_FILE", "فایل رمزگذاری‌شده ناقص است.");
  const key = crypto.scryptSync(passphrase, buffer.subarray(5, 21), 32);
  const decipher = crypto.createDecipheriv("aes-256-gcm", key, buffer.subarray(21, 33));
  decipher.setAuthTag(buffer.subarray(33, 49));
  try {
    return Buffer.concat([decipher.update(buffer.subarray(49)), decipher.final()]);
  } catch {
    throw new BackupError("BAD_PASSPHRASE", "رمز بکاپ اشتباه است یا فایل آسیب دیده است.");
  }
}

export async function createBackup(pool, { passphrase, compress = true } = {}) {
  const client = await pool.connect();
  let tables;
  try {
    await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    const names = await gameTables(client);
    const columns = await tableColumns(client, names);
    tables = {};
    for (const name of names) {
      const table = quoteIdent(name);
      const result = await client.query(
        `SELECT COUNT(*)::bigint AS count, COALESCE(json_agg(row_data),'[]'::json)::text AS data FROM (SELECT * FROM ${table}) row_data`,
      );
      tables[name] = {
        columns: columns.get(name),
        count: Number(result.rows[0].count),
        data: result.rows[0].data,
      };
    }
    await client.query("COMMIT");
  } catch (error) {
    try {
      await client.query("ROLLBACK");
    } catch {}
    throw error;
  } finally {
    client.release();
  }

  const envelope = {
    format: FORMAT,
    version: VERSION,
    createdAt: new Date().toISOString(),
    tables,
  };
  let buffer = Buffer.from(JSON.stringify(envelope));
  if (compress) buffer = zlib.gzipSync(buffer, { level: 9 });
  const encrypted = Boolean(passphrase);
  if (encrypted) buffer = encrypt(buffer, passphrase);
  const counts = Object.fromEntries(
    Object.entries(tables).map(([name, value]) => [name, value.count]),
  );
  const meta = {
    createdAt: envelope.createdAt,
    tableCount: Object.keys(counts).length,
    totalRows: Object.values(counts).reduce((sum, count) => sum + count, 0),
    players: counts.game_players ?? 0,
    size: buffer.length,
    sha256: sha256(buffer),
    encrypted,
  };
  return {
    buffer,
    filename: `shah-backup-${stamp(new Date(envelope.createdAt))}.json${compress ? ".gz" : ""}${encrypted ? ".enc" : ""}`,
    meta,
  };
}

export async function createSqlBackup(pool, { compress = false } = {}) {
  const client = await pool.connect();
  let tables;
  let order;
  try {
    await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    const names = await gameTables(client);
    const columns = await tableColumns(client, names);
    tables = {};
    for (const name of names) {
      const result = await client.query(
        `SELECT COUNT(*)::bigint AS count, COALESCE(json_agg(row_data),'[]'::json)::text AS data FROM (SELECT * FROM ${quoteIdent(name)}) row_data`,
      );
      tables[name] = {
        columns: columns.get(name),
        count: Number(result.rows[0].count),
        data: result.rows[0].data,
      };
    }
    order = await foreignKeyOrder(client, names);
    await client.query("COMMIT");
  } catch (error) {
    try {
      await client.query("ROLLBACK");
    } catch {}
    throw error;
  } finally {
    client.release();
  }

  const sql = [
    "-- شاه شاهان: SQL data backup",
    "-- مقصد باید قبلاً با نسخه‌ی سازگار بازی و migrationها آماده شده باشد.",
    '-- اجرا: psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f shah-backup.sql',
    "BEGIN;",
    "SET CONSTRAINTS ALL DEFERRED;",
    ...[...order].reverse().map((name) => `DELETE FROM ${quoteIdent(name)};`),
  ];
  for (const name of order) {
    const info = tables[name];
    if (!info.count || !info.columns.length) continue;
    const cols = info.columns.map(quoteIdent).join(", ");
    const json = info.data.replace(/'/g, "''");
    sql.push(
      `INSERT INTO ${quoteIdent(name)} (${cols}) SELECT ${cols} FROM json_populate_recordset(null::${quoteIdent(name)}, '${json}'::json);`,
    );
  }
  const sequences = [];
  for (const name of order) {
    for (const column of tables[name].columns) {
      const result = await pool.query(
        "SELECT is_identity, column_default FROM information_schema.columns WHERE table_schema=current_schema() AND table_name=$1 AND column_name=$2",
        [name, column],
      );
      const row = result.rows[0];
      if (
        row &&
        (row.is_identity === "YES" || String(row.column_default || "").includes("nextval("))
      ) {
        const tableLiteral = name.replace(/'/g, "''");
        const columnLiteral = column.replace(/'/g, "''");
        sequences.push(
          `SELECT setval(pg_get_serial_sequence('${tableLiteral}','${columnLiteral}'), COALESCE((SELECT MAX(${quoteIdent(column)}) FROM ${quoteIdent(name)}),0)+1, false);`,
        );
      }
    }
  }
  sql.push(...sequences, "COMMIT;", "");
  let buffer = Buffer.from(sql.join("\n"), "utf8");
  if (compress) buffer = zlib.gzipSync(buffer, { level: 9 });
  return {
    buffer,
    filename: `shah-backup-${stamp(new Date())}.sql${compress ? ".gz" : ""}`,
    meta: {
      tableCount: Object.keys(tables).length,
      totalRows: Object.values(tables).reduce((sum, item) => sum + item.count, 0),
      players: tables.game_players?.count ?? 0,
    },
  };
}

export function decodeBackup(buffer, { passphrase } = {}) {
  let payload = buffer;
  if (payload.length >= MAGIC.length && payload.subarray(0, MAGIC.length).equals(MAGIC))
    payload = decrypt(payload, passphrase);
  if (payload.length >= 2 && payload[0] === 0x1f && payload[1] === 0x8b) {
    try {
      payload = zlib.gunzipSync(payload, { maxOutputLength: 512 * 1024 * 1024 });
    } catch {
      throw new BackupError("BAD_FILE", "فایل فشرده خراب است یا از حد مجاز بزرگ‌تر است.");
    }
  }
  let envelope;
  try {
    envelope = JSON.parse(payload.toString("utf8"));
  } catch {
    throw new BackupError("BAD_FORMAT", "فایل ورودی ساختار یک بکاپ شاه شاهان را ندارد.");
  }
  if (
    envelope?.format !== FORMAT ||
    !Number.isInteger(envelope.version) ||
    envelope.version < 1 ||
    typeof envelope.createdAt !== "string" ||
    !Number.isFinite(Date.parse(envelope.createdAt)) ||
    !envelope.tables ||
    typeof envelope.tables !== "object" ||
    Array.isArray(envelope.tables)
  )
    throw new BackupError("BAD_FORMAT", "ساختار بکاپ معتبر نیست.");
  if (envelope.version > VERSION)
    throw new BackupError("TOO_NEW", "این بکاپ با نسخه‌ی جدیدتری از ربات ساخته شده است.");
  for (const [name, info] of Object.entries(envelope.tables)) {
    quoteIdent(name);
    if (
      !name.startsWith("game_") ||
      !info ||
      !Array.isArray(info.columns) ||
      typeof info.data !== "string" ||
      !Number.isInteger(info.count) ||
      info.count < 0
    )
      throw new BackupError("BAD_FILE", "اطلاعات جدول در فایل بکاپ معتبر نیست.");
    info.columns.forEach(quoteIdent);
  }
  return envelope;
}

export function summarize(envelope) {
  const counts = Object.fromEntries(
    Object.entries(envelope.tables).map(([name, value]) => [name, value.count]),
  );
  return {
    createdAt: envelope.createdAt,
    tableCount: Object.keys(counts).length,
    totalRows: Object.values(counts).reduce((sum, count) => sum + count, 0),
    players: counts.game_players ?? 0,
  };
}

async function foreignKeyOrder(client, tables) {
  const result = await client.query(
    `SELECT child.relname AS child,parent.relname AS parent
       FROM pg_constraint c
       JOIN pg_class child ON child.oid=c.conrelid
       JOIN pg_class parent ON parent.oid=c.confrelid
       JOIN pg_namespace n ON n.oid=child.relnamespace
      WHERE c.contype='f' AND n.nspname=current_schema()`,
  );
  const set = new Set(tables);
  const deps = new Map(tables.map((name) => [name, new Set()]));
  for (const { child, parent } of result.rows)
    if (set.has(child) && set.has(parent) && child !== parent) deps.get(child).add(parent);
  const order = [];
  const done = new Set();
  while (order.length < tables.length) {
    let changed = false;
    for (const name of tables) {
      if (!done.has(name) && [...deps.get(name)].every((parent) => done.has(parent))) {
        order.push(name);
        done.add(name);
        changed = true;
      }
    }
    if (!changed) {
      for (const name of tables) if (!done.has(name)) order.push(name);
      break;
    }
  }
  return order;
}

export async function restoreBackup(pool, envelope) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SET LOCAL lock_timeout='30s'");
    const currentTables = await gameTables(client);
    if (!currentTables.length)
      throw new BackupError(
        "NO_SCHEMA",
        "ابتدا ربات را روی دیتابیس مقصد اجرا کن تا جدول‌های بازی ساخته شوند.",
      );
    const backupSet = new Set(Object.keys(envelope.tables));
    const missing = currentTables.filter((name) => !backupSet.has(name));
    if (missing.length)
      throw new BackupError(
        "SCHEMA_MISMATCH",
        "این بکاپ با schema فعلی سازگار نیست؛ بازیابی برای جلوگیری از حذف داده متوقف شد: " +
          missing.join(", "),
      );
    const columns = await tableColumns(client, currentTables);
    const warnings = [];
    const load = [];
    for (const [name, info] of Object.entries(envelope.tables)) {
      if (!currentTables.includes(name)) {
        if (info.count)
          warnings.push(`جدول ${name} در این نسخه وجود ندارد؛ ${info.count} ردیف نادیده گرفته شد.`);
      } else load.push(name);
    }
    await client.query(
      "TRUNCATE " + currentTables.map(quoteIdent).join(", ") + " RESTART IDENTITY",
    );
    const restored = {};
    for (const name of await foreignKeyOrder(client, load)) {
      const info = envelope.tables[name];
      const current = new Set(columns.get(name));
      const use = info.columns.filter((column) => current.has(column));
      const dropped = info.columns.filter((column) => !current.has(column));
      if (dropped.length && info.count)
        warnings.push(`ستون‌های ${dropped.join(", ")} از جدول ${name} در schema مقصد وجود ندارند.`);
      if (!info.count || !use.length) {
        restored[name] = 0;
        continue;
      }
      const list = use.map(quoteIdent).join(", ");
      const result = await client.query(
        `INSERT INTO ${quoteIdent(name)} (${list}) SELECT ${list} FROM json_populate_recordset(null::${quoteIdent(name)}, $1::json)`,
        [info.data],
      );
      if (result.rowCount !== info.count)
        throw new BackupError(
          "COUNT_MISMATCH",
          `تعداد ردیف‌های ${name} با فایل بکاپ مطابقت ندارد.`,
        );
      restored[name] = result.rowCount;
    }
    const sequences = await client.query(
      "SELECT table_name,column_name FROM information_schema.columns WHERE table_schema=current_schema() AND table_name=ANY($1) AND (column_default LIKE 'nextval(%' OR is_identity='YES')",
      [currentTables],
    );
    for (const { table_name, column_name } of sequences.rows) {
      const table = quoteIdent(table_name);
      const column = quoteIdent(column_name);
      await client.query(
        `SELECT setval(pg_get_serial_sequence($1,$2),COALESCE((SELECT MAX(${column}) FROM ${table}),0)+1,false)`,
        [table, column_name],
      );
    }
    await client.query("COMMIT");
    return {
      restored,
      warnings,
      totalRows: Object.values(restored).reduce((sum, count) => sum + count, 0),
      players: restored.game_players ?? 0,
    };
  } catch (error) {
    try {
      await client.query("ROLLBACK");
    } catch {}
    if (error instanceof BackupError) throw error;
    if (error?.code === "55P03")
      throw new BackupError("LOCK_TIMEOUT", "دیتابیس مشغول است؛ کمی بعد دوباره تلاش کن.");
    throw error;
  } finally {
    client.release();
  }
}

function saveLocal(dir, keep, filename, buffer, log = console) {
  try {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const target = path.join(dir, filename);
    const temporary = target + ".tmp-" + process.pid;
    fs.writeFileSync(temporary, buffer, { mode: 0o600 });
    fs.renameSync(temporary, target);
    const files = fs
      .readdirSync(dir)
      .filter((name) => /^shah-backup-.*\.json(?:\.gz)?(?:\.enc)?$/i.test(name))
      .sort();
    for (const name of files.slice(0, Math.max(0, files.length - keep)))
      fs.unlinkSync(path.join(dir, name));
    return true;
  } catch (error) {
    log.error("Local backup copy failed:", error.message);
    return false;
  }
}

function saveSqlLocal(dir, keep, filename, buffer, log = console) {
  try {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const target = path.join(dir, filename);
    const temporary = target + ".tmp-" + process.pid;
    fs.writeFileSync(temporary, buffer, { mode: 0o600 });
    fs.renameSync(temporary, target);
    const files = fs
      .readdirSync(dir)
      .filter((name) => /^shah-backup-.*\.sql(?:\.gz)?$/i.test(name))
      .sort();
    for (const name of files.slice(0, Math.max(0, files.length - keep)))
      fs.unlinkSync(path.join(dir, name));
    return true;
  } catch (error) {
    log.error("Local SQL backup copy failed:", error.message);
    return false;
  }
}

function caption(meta, extra = "") {
  return `💾 بکاپ «شاه شاهان»${extra}\n🕒 ${meta.createdAt.replace("T", " ").slice(0, 16)} UTC\n👥 بازیکنان: ${meta.players} · جدول‌ها: ${meta.tableCount} · ردیف‌ها: ${meta.totalRows}\n📦 ${formatBytes(meta.size)} · ${meta.encrypted ? "رمزگذاری‌شده" : "بدون رمز"}\n🔎 SHA-256: ${meta.sha256.slice(0, 16)}…`;
}

async function sendBackup(bot, chatId, result, extra = "") {
  if (result.buffer.length > SEND_LIMIT) {
    await bot.api.sendMessage(
      chatId,
      "⚠️ فایل از حد ارسال تلگرام بزرگ‌تر است؛ BACKUP_DIR را روی فضای پایدار تنظیم کن.",
    );
    return false;
  }
  await bot.api.sendDocument(chatId, new InputFile(result.buffer, result.filename), {
    caption: caption(result.meta, extra),
  });
  return true;
}

export async function ensureBackupState(pool) {
  await pool.query(
    "CREATE TABLE IF NOT EXISTS bot_backup_state(id INT PRIMARY KEY,last_backup_at TIMESTAMPTZ NOT NULL DEFAULT 'epoch',last_status TEXT,last_error TEXT)",
  );
  await pool.query("INSERT INTO bot_backup_state(id) VALUES(1) ON CONFLICT(id) DO NOTHING");
}

export async function runDueBackup(bot, opts) {
  const { pool, adminIds, intervalMs, passphrase, dir, keep = 8, log = console } = opts;
  const previous = (await pool.query("SELECT last_backup_at FROM bot_backup_state WHERE id=1"))
    .rows[0]?.last_backup_at;
  if (!previous || Date.now() - new Date(previous).getTime() < intervalMs) return "not-due";
  const claim = await pool.query(
    "UPDATE bot_backup_state SET last_backup_at=NOW(),last_status='running' WHERE id=1 AND last_backup_at=$1 RETURNING 1",
    [previous],
  );
  if (!claim.rowCount) return "claimed-elsewhere";
  try {
    const result = await createBackup(pool, { passphrase });
    const localSaved = dir ? saveLocal(dir, keep, result.filename, result.buffer, log) : false;
    let sent = 0;
    for (const id of adminIds) {
      try {
        if (await sendBackup(bot, id, result)) sent++;
      } catch (error) {
        log.error(`Backup delivery to ${id} failed:`, error.message);
      }
    }
    if (!sent && !localSaved) throw new Error("backup was neither delivered nor saved locally");
    await pool.query("UPDATE bot_backup_state SET last_status=$1,last_error=NULL WHERE id=1", [
      sent ? "sent" : "saved-local",
    ]);
    return "done";
  } catch (error) {
    log.error("Scheduled backup failed:", error.message);
    await pool.query(
      "UPDATE bot_backup_state SET last_backup_at=NOW()-make_interval(secs=>$1),last_status='failed',last_error=$2 WHERE id=1",
      [Math.max(0, (intervalMs - 15 * 60 * 1000) / 1000), String(error.message).slice(0, 500)],
    );
    return "failed";
  }
}

export async function startBackupScheduler(bot, opts) {
  const { pool, log = console, checkEveryMs = 5 * 60 * 1000, firstDelayMs = 30 * 1000 } = opts;
  await ensureBackupState(pool);
  let busy = false;
  const tick = async () => {
    if (busy || maintenance.on) return;
    busy = true;
    try {
      await runDueBackup(bot, opts);
    } catch (error) {
      log.error("Backup scheduler error:", error.message);
    } finally {
      busy = false;
    }
  };
  const first = setTimeout(tick, firstDelayMs);
  const timer = setInterval(tick, checkEveryMs);
  first.unref?.();
  timer.unref?.();
  return {
    tick,
    stop: () => {
      clearTimeout(first);
      clearInterval(timer);
    },
  };
}

export function registerBackupFeatures(bot, opts) {
  const { pool, ownerId, botToken, adminIds, passphrase, dir, keep = 8, log = console } = opts;
  const owner = String(ownerId);
  const isAdmin = (ctx) =>
    adminIds.map(String).includes(String(ctx.from?.id)) && ctx.chat?.type === "private";
  const isOwner = (ctx) => String(ctx.from?.id) === owner && ctx.chat?.type === "private";
  let pending = null;
  const pendingTtl = 15 * 60 * 1000;

  bot.use(async (ctx, next) => {
    if (!maintenance.on || String(ctx.from?.id) === owner) return next();
    try {
      if (ctx.callbackQuery) await ctx.answerCallbackQuery({ text: "⏳ بازی در حال نگهداری است." });
      else if (ctx.chat?.type === "private")
        await ctx.reply("⏳ بازی موقتاً در حال نگهداری است؛ کمی بعد تلاش کن.");
    } catch {}
  });

  bot.command("backup_sql", async (ctx, next) => {
    if (!isAdmin(ctx)) return next();
    try {
      await ctx.reply("⏳ در حال ساخت فایل SQL…");
      const result = await createSqlBackup(pool);
      if (result.buffer.length > SEND_LIMIT) {
        const saved = dir ? saveSqlLocal(dir, keep, result.filename, result.buffer, log) : false;
        await ctx.reply(
          saved
            ? `⚠️ فایل SQL بزرگ است و در مسیر سرور ذخیره شد: ${path.join(dir, result.filename)}`
            : "⚠️ فایل SQL از حد ارسال تلگرام بزرگ‌تر است؛ BACKUP_DIR را روی فضای پایدار تنظیم کن.",
        );
        return;
      }
      await bot.api.sendDocument(ctx.chat.id, new InputFile(result.buffer, result.filename), {
        caption: `🧾 خروجی SQL آماده است\n👥 بازیکنان: ${result.meta.players} · جدول‌ها: ${result.meta.tableCount} · ردیف‌ها: ${result.meta.totalRows}\n\n⚠️ دیتابیس مقصد باید ابتدا با migrationهای همین نسخه ساخته شده باشد.`,
      });
    } catch (error) {
      log.error("SQL backup failed:", error);
      await ctx.reply("❌ ساخت SQL ناموفق بود: " + String(error.message).slice(0, 250));
    }
  });

  bot.command("backup", async (ctx, next) => {
    if (!isAdmin(ctx)) return next();
    try {
      await ctx.reply("⏳ در حال ساخت بکاپ…");
      const result = await createBackup(pool, { passphrase });
      const localSaved = dir ? saveLocal(dir, keep, result.filename, result.buffer, log) : false;
      const sent = await sendBackup(bot, ctx.chat.id, result, " (دستی)");
      if (!sent && !localSaved)
        await ctx.reply("⚠️ بکاپ نه ارسال شد و نه ذخیره‌ی محلی شد؛ تنظیم BACKUP_DIR را بررسی کن.");
    } catch (error) {
      log.error("Manual backup failed:", error);
      await ctx.reply("❌ بکاپ ناموفق بود: " + String(error.message).slice(0, 250));
    }
  });

  bot.callbackQuery("backup:menu", async (ctx, next) => {
    if (!isAdmin(ctx)) return next();
    await ctx.answerCallbackQuery();
    await ctx.reply(
      "💾 <b>مرکز پشتیبان‌گیری شاه شاهان</b>\nیکی از قالب‌های قابل دریافت را انتخاب کن:",
      {
        parse_mode: "HTML",
        reply_markup: new InlineKeyboard()
          .text("🧾 SQL استاندارد (.sql)", "backup:format:sql")
          .row()
          .text("🗜 SQL فشرده (.sql.gz)", "backup:format:sql.gz")
          .row()
          .text("📄 JSON خام (.json)", "backup:format:json")
          .row()
          .text("📦 JSON فشرده (.json.gz)", "backup:format:json.gz"),
      },
    );
  });

  bot.callbackQuery(/^backup:format:(json|json\.gz|sql|sql\.gz)$/, async (ctx, next) => {
    if (!isAdmin(ctx)) return next();
    const format = ctx.match[1];
    const isSql = format.startsWith("sql");
    const compressed = format.endsWith(".gz");
    await ctx.answerCallbackQuery({ text: "در حال ساخت فایل بکاپ…" });
    try {
      await ctx.reply("⏳ در حال تهیه فایل " + format + " …");
      const result = isSql
        ? await createSqlBackup(pool, { compress: compressed })
        : await createBackup(pool, { passphrase, compress: compressed });
      const localSaved = dir
        ? isSql
          ? saveSqlLocal(dir, keep, result.filename, result.buffer, log)
          : saveLocal(dir, keep, result.filename, result.buffer, log)
        : false;
      let sent = false;
      if (result.buffer.length <= SEND_LIMIT) {
        const description = isSql
          ? `🧾 بکاپ SQL
⚠️ برای PostgreSQL؛ دیتابیس مقصد باید با migrationهای همین نسخه آماده باشد.`
          : `📄 بکاپ کامل JSON
🔄 قابل بازیابی از بخش بازیابی بکاپ ربات.`;
        await bot.api.sendDocument(ctx.chat.id, new InputFile(result.buffer, result.filename), {
          caption: `${description}
👥 بازیکنان: ${result.meta.players} · جدول‌ها: ${result.meta.tableCount} · ردیف‌ها: ${result.meta.totalRows}
📦 حجم: ${formatBytes(result.buffer.length)}`,
        });
        sent = true;
      }
      await ctx.reply(
        (sent || localSaved ? "✅ فایل بکاپ آماده شد." : "⚠️ فایل ساخته شد اما ارسال/ذخیره نشد.") +
          (sent ? "\n📨 ارسال تلگرام: موفق" : "\n📨 ارسال تلگرام: انجام نشد (محدودیت حجم)") +
          (localSaved ? "\n💽 ذخیره محلی: موفق" : "\n💽 ذخیره محلی: انجام نشد") +
          (dir
            ? "\n📁 مسیر: " + dir
            : "\n⚠️ برای نگهداری روی هاست، BACKUP_DIR را به Volume/فضای پایدار متصل کن."),
      );
    } catch (error) {
      log.error("Backup format generation failed:", error);
      await ctx.reply("❌ ساخت بکاپ ناموفق بود: " + String(error.message).slice(0, 300));
    }
  });

  bot.callbackQuery("backup:sql", async (ctx, next) => {
    if (!isAdmin(ctx)) return next();
    await ctx.answerCallbackQuery({ text: "در حال تهیه خروجی SQL…" });
    try {
      await ctx.reply("⏳ در حال ساخت فایل SQL دیتابیس…");
      const result = await createSqlBackup(pool);
      const localSaved = dir ? saveSqlLocal(dir, keep, result.filename, result.buffer, log) : false;
      let sent = false;
      if (result.buffer.length <= SEND_LIMIT) {
        await bot.api.sendDocument(ctx.chat.id, new InputFile(result.buffer, result.filename), {
          caption: `🧾 خروجی SQL دیتابیس «شاه شاهان»
👥 بازیکنان: ${result.meta.players} · جدول‌ها: ${result.meta.tableCount} · ردیف‌ها: ${result.meta.totalRows}
📦 ${formatBytes(result.buffer.length)}
⚠️ دیتابیس مقصد باید ابتدا با migrationهای همین نسخه ساخته شده باشد.`,
        });
        sent = true;
      }
      await ctx.reply(
        (sent || localSaved
          ? "✅ خروجی SQL آماده شد."
          : "⚠️ فایل SQL ساخته شد اما ارسال/ذخیره نشد.") +
          (sent
            ? "\n📨 ارسال به تلگرام: موفق"
            : "\n📨 ارسال به تلگرام: انجام نشد (محدودیت حجم یا خطا)") +
          (localSaved ? "\n💽 ذخیره محلی: موفق" : "\n💽 ذخیره محلی: انجام نشد") +
          (dir ? "\n📁 مسیر: " + dir : "\n⚠️ مسیر ذخیره محلی تنظیم نشده است."),
      );
    } catch (error) {
      log.error("SQL backup from admin menu failed:", error);
      await ctx.reply("❌ تهیه خروجی SQL ناموفق بود: " + String(error.message).slice(0, 300));
    }
  });

  bot.callbackQuery("backup:manual", async (ctx, next) => {
    if (!isAdmin(ctx)) return next();
    await ctx.answerCallbackQuery({ text: "در حال تهیه بکاپ…" });
    try {
      await ctx.reply("⏳ در حال ساخت و ارسال بکاپ دیتابیس…");
      const result = await createBackup(pool, { passphrase });
      const localSaved = dir ? saveLocal(dir, keep, result.filename, result.buffer, log) : false;
      const sent = await sendBackup(bot, ctx.chat.id, result, " (از پنل مدیریت)");
      if (sent || localSaved) {
        await ctx.reply(
          "✅ بکاپ آماده شد." +
            (sent ? "\n📨 ارسال به تلگرام: موفق" : "\n📨 ارسال به تلگرام: ناموفق") +
            (localSaved ? "\n💽 ذخیره محلی: موفق" : "\n💽 ذخیره محلی: انجام نشد") +
            (dir ? "\n📁 مسیر: " + dir : "\n⚠️ مسیر ذخیره محلی تنظیم نشده است."),
        );
      } else {
        await ctx.reply("❌ بکاپ ساخته شد اما نه به تلگرام ارسال شد و نه در فضای محلی ذخیره شد.");
      }
    } catch (error) {
      log.error("Manual backup from admin menu failed:", error);
      await ctx.reply("❌ تهیه بکاپ ناموفق بود: " + String(error.message).slice(0, 300));
    }
  });

  bot.on("message:document", async (ctx, next) => {
    const document = ctx.message.document;
    if (!isOwner(ctx) || !FILE_RE.test(document.file_name || "")) return next();
    if (document.file_size > DOWNLOAD_LIMIT) {
      await ctx.reply(
        "⚠️ فایل بیش از ۲۰ مگابایت است. آن را روی سرور قرار بده و از دستور CLI در HOSTING.fa.md استفاده کن.",
      );
      return;
    }
    try {
      const file = await ctx.api.getFile(document.file_id);
      const response = await fetch(
        `https://api.telegram.org/file/bot${botToken}/${file.file_path}`,
      );
      if (!response.ok) throw new Error("Telegram file download failed: HTTP " + response.status);
      const envelope = decodeBackup(Buffer.from(await response.arrayBuffer()), { passphrase });
      const summary = summarize(envelope);
      pending = { envelope, at: Date.now() };
      await ctx.reply(
        `📂 بکاپ خوانده شد\n🕒 ${summary.createdAt.replace("T", " ").slice(0, 16)} UTC\n👥 بازیکنان: ${summary.players} · جدول‌ها: ${summary.tableCount} · ردیف‌ها: ${summary.totalRows}\n\n⚠️ بازیابی تمام داده‌های فعلی بازی را جایگزین می‌کند.`,
        { reply_markup: new InlineKeyboard().text("ادامه", "bk:restore").text("لغو", "bk:cancel") },
      );
    } catch (error) {
      await ctx.reply(
        "❌ " +
          (error instanceof BackupError ? error.message : String(error.message).slice(0, 250)),
      );
    }
  });

  bot.callbackQuery(/^bk:(restore|go|cancel)$/, async (ctx) => {
    try {
      await ctx.answerCallbackQuery();
    } catch {}
    if (!isOwner(ctx)) return;
    const action = ctx.match[1];
    if (action === "cancel") {
      pending = null;
      await ctx.editMessageText("لغو شد؛ داده‌ای تغییر نکرد.");
      return;
    }
    if (!pending || Date.now() - pending.at > pendingTtl) {
      pending = null;
      await ctx.editMessageText("درخواست منقضی شد؛ فایل بکاپ را دوباره بفرست.");
      return;
    }
    const summary = summarize(pending.envelope);
    if (action === "restore") {
      const current = Number(
        (await pool.query("SELECT COUNT(*)::int AS n FROM game_players")).rows[0].n,
      );
      await ctx.editMessageText(
        `تأیید نهایی\nبازیکنان فعلی: ${current}\nبازیکنان بکاپ: ${summary.players}\n\nقبل از بازیابی باید بکاپ ایمنی ارسال یا ذخیره شود.`,
        {
          reply_markup: new InlineKeyboard()
            .text("🔁 بازیابی کن", "bk:go")
            .text("لغو", "bk:cancel"),
        },
      );
      return;
    }

    const envelope = pending.envelope;
    pending = null;
    maintenance.on = true;
    try {
      await ctx.editMessageText("⏳ در حال بازیابی؛ بازی موقتاً متوقف است…");
      const safety = await createBackup(pool, { passphrase });
      const localSaved = dir ? saveLocal(dir, keep, safety.filename, safety.buffer, log) : false;
      const safetySent = await sendBackup(bot, ctx.chat.id, safety, " — پیش از بازیابی");
      if (!safetySent && !localSaved)
        throw new BackupError(
          "SAFETY_BACKUP_FAILED",
          "بکاپ ایمنی ارسال یا ذخیره نشد؛ بازیابی متوقف شد.",
        );
      const result = await restoreBackup(pool, envelope);
      await ctx.reply(
        `✅ بازیابی انجام شد\n👥 بازیکنان: ${result.players} · ردیف‌ها: ${result.totalRows}` +
          (result.warnings.length ? "\n\n⚠️ هشدارها:\n- " + result.warnings.join("\n- ") : "") +
          "\nاگر توکن جدید است، بازیکنان برای دریافت پیام باید یک‌بار /start بزنند.",
      );
    } catch (error) {
      log.error("Restore failed:", error);
      await ctx.reply(
        "❌ بازیابی ناموفق بود؛ transaction داده‌های قبلی را حفظ کرد. " +
          String(error.message).slice(0, 300),
      );
    } finally {
      maintenance.on = false;
    }
  });
}

export async function runRestoreCli(pool, file, { passphrase, yes, log = console } = {}) {
  let envelope;
  try {
    if (!file) throw new Error("مسیر فایل بکاپ مشخص نشده است.");
    envelope = decodeBackup(fs.readFileSync(file), { passphrase });
  } catch (error) {
    log.error("❌", error.message);
    return 1;
  }
  const summary = summarize(envelope);
  log.log(
    `Backup: ${summary.createdAt} · players ${summary.players} · tables ${summary.tableCount} · rows ${summary.totalRows}`,
  );
  if (!yes) {
    log.log("This replaces all game data in the target database. Re-run with --yes to proceed.");
    return 2;
  }
  try {
    const safety = await createBackup(pool, { passphrase });
    const safetyDir = process.env.BACKUP_DIR || path.resolve("backups");
    const keep = Math.max(1, Number(process.env.BACKUP_KEEP) || 8);
    if (!saveLocal(safetyDir, keep, safety.filename, safety.buffer, log)) {
      log.error("Safety backup could not be saved; restore was cancelled.");
      return 1;
    }
    log.log("Safety backup saved to", path.join(safetyDir, safety.filename));
    const result = await restoreBackup(pool, envelope);
    log.log(`Restored ${result.totalRows} rows (${result.players} players).`);
    result.warnings.forEach((warning) => log.log("Warning:", warning));
    return 0;
  } catch (error) {
    log.error("Restore failed; transaction rolled back:", error.message);
    return 1;
  }
}
