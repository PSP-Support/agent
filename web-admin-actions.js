import { ensureSeasonPlayers, calculateSeasonScores } from "./handlers/seasons.js";
const resources = new Set([
  "treasury",
  "grain",
  "coal",
  "iron",
  "cloth",
  "oil_stock",
  "gold_stock",
  "fuel_stock",
  "electricity_stock",
]);
const adjustments = {
  tax_rate: [0, 100],
  tariff: [0, 100],
  wage: [0, 1000000000],
  service_budget: [0, 1000000000],
  stability: [0, 100],
  legitimacy: [0, 100],
  population: [0, 10000000000],
  industry: [0, 1000000],
  agriculture: [0, 1000000],
  technology: [0, 1000000],
  infrastructure: [0, 1000000],
  education: [0, 100],
  health: [0, 100],
  army: [0, 100000000],
  navy: [0, 100000000],
  air_force: [0, 100000000],
  air_defense: [0, 100000000],
  morale: [0, 100],
};
const positiveId = (v) => {
  const s = String(v ?? "").trim();
  if (!/^\d{1,20}$/.test(s) || BigInt(s) <= 0n)
    throw new Error("شناسه تلگرام یا رکورد معتبر نیست.");
  return s;
};
const finite = (v, label, min, max) => {
  const n = Number(v);
  if (!Number.isFinite(n) || n < min || n > max)
    throw new Error(label + " خارج از محدوده مجاز است.");
  return n;
};
const audit = async (client, actor, action, target, details = {}) => {
  await client.query(
    "INSERT INTO game_admin_audit(actor_telegram_id,action,target_telegram_id,success,details) VALUES($1,$2,$3,TRUE,$4::jsonb)",
    [actor, action, target || null, JSON.stringify(details)],
  );
  if (target)
    await client.query(
      "INSERT INTO game_international_audit(admin_id,target_id,action,details) VALUES($1,$2,$3,$4)",
      [actor, target, action, JSON.stringify(details)],
    );
};
export async function executeWebAdminAction({
  pool,
  bot,
  ownerTelegramId,
  actorId,
  input,
  countries,
  oilField,
  oilStartingStock,
}) {
  if (String(actorId) !== String(ownerTelegramId))
    throw new Error("این عملیات فقط در اختیار مدیر ارشد است.");
  const action = String(input.action || "");
  const client = await pool.connect();
  let notify = null,
    broadcast = null,
    result = { ok: true };
  try {
    await client.query("BEGIN");
    if (action === "request.approve" || action === "request.reject") {
      const requestId = finite(input.requestId, "شناسه درخواست", 1, Number.MAX_SAFE_INTEGER);
      const req = (
        await client.query("SELECT * FROM game_country_requests WHERE id=$1 FOR UPDATE", [
          requestId,
        ])
      ).rows[0];
      if (!req || req.status !== "pending")
        throw new Error("درخواست پیدا نشد یا قبلاً بررسی شده است.");
      if (action === "request.reject") {
        await client.query(
          "UPDATE game_country_requests SET status='rejected',processed_at=NOW() WHERE id=$1",
          [requestId],
        );
        await audit(client, actorId, "web_country_request_rejected", req.telegram_id, {
          countryId: req.country_id,
        });
        notify = {
          id: req.telegram_id,
          text: "درخواست انتخاب کشور شما توسط سازمان بین‌الملل رد شد.",
        };
      } else {
        const c = countries.find((x) => x[0] === req.country_id);
        if (!c) throw new Error("اطلاعات کشور در فهرست رسمی پیدا نشد.");
        const occupied = (
          await client.query(
            "SELECT telegram_id FROM game_players WHERE country_id=$1 AND approved=TRUE AND telegram_id<>$2 LIMIT 1",
            [c[0], req.telegram_id],
          )
        ).rows[0];
        if (occupied) throw new Error("این کشور قبلاً به بازیکن دیگری واگذار شده است.");
        const oil = oilField(c[0]);
        await client.query(
          "UPDATE game_players SET country_id=$2,ruler=$3,government=$4,population=$5,treasury=$6,oil_field_level=$7,oil_reserves=$8,oil_stock=$9,oil_initialized=TRUE,approved=TRUE,last_settlement=NOW() WHERE telegram_id=$1",
          [
            req.telegram_id,
            c[0],
            c[2],
            c[1],
            c[4],
            Number(c[5]),
            oil.daily,
            oil.reserves,
            oilStartingStock(c[0]),
          ],
        );
        await client.query(
          "UPDATE game_country_requests SET status='approved',processed_at=NOW() WHERE id=$1",
          [requestId],
        );
        await client.query(
          "INSERT INTO game_ledger(telegram_id,description,amount,balance) VALUES($1,'خزانه‌ی آغاز حکومت',$2,$2)",
          [req.telegram_id, Number(c[5])],
        );
        await audit(client, actorId, "web_country_request_approved", req.telegram_id, {
          countryId: c[0],
          countryName: c[1],
        });
        notify = {
          id: req.telegram_id,
          text: "درخواست کشور شما تأیید شد. حکومت شما در " + c[1] + " آغاز شد.",
        };
        result.countryName = c[1];
      }
    } else if (action === "player.block" || action === "player.unblock") {
      const target = positiveId(input.targetId);
      if (target === String(ownerTelegramId))
        throw new Error("مسدودسازی حساب مدیر ارشد مجاز نیست.");
      const blocked = action === "player.block";
      const r = await client.query(
        "UPDATE game_players SET bot_blocked=$2 WHERE telegram_id=$1 RETURNING display_name",
        [target, blocked],
      );
      if (!r.rowCount) throw new Error("بازیکن پیدا نشد.");
      await audit(
        client,
        actorId,
        blocked ? "web_player_blocked" : "web_player_unblocked",
        target,
        {},
      );
      result.name = r.rows[0].display_name;
    } else if (action === "player.revoke_country") {
      const target = positiveId(input.targetId);
      if (target === String(ownerTelegramId))
        throw new Error("سلب کشور از حساب مدیر ارشد مجاز نیست.");
      const before = (
        await client.query(
          "SELECT country_id,display_name FROM game_players WHERE telegram_id=$1 AND approved=TRUE FOR UPDATE",
          [target],
        )
      ).rows[0];
      if (!before) throw new Error("بازیکن کشور فعال ندارد.");
      await client.query(
        "UPDATE game_players SET approved=FALSE,country_id=NULL,ruler=NULL,government=NULL,selected_country_id=NULL,last_settlement=NOW() WHERE telegram_id=$1",
        [target],
      );
      await audit(client, actorId, "web_country_revoked", target, { countryId: before.country_id });
      notify = {
        id: target,
        text: "سازمان بین‌الملل کشور شما را سلب کرد. دسترسی ربات شما همچنان فعال است؛ برای انتخاب کشور جدید /start را بفرستید.",
      };
      result.countryId = before.country_id;
    } else if (action === "player.grant") {
      const target = positiveId(input.targetId),
        field = String(input.resource || "");
      if (!resources.has(field)) throw new Error("نوع منبع مجاز نیست.");
      const amount = Math.round(finite(input.amount, "مقدار", 1, 1e15));
      const r = await client.query(
        "UPDATE game_players SET " +
          field +
          "=COALESCE(" +
          field +
          ",0)+$2 WHERE telegram_id=$1 AND approved=TRUE RETURNING " +
          field +
          " AS balance,display_name",
        [target, amount],
      );
      if (!r.rowCount) throw new Error("بازیکن فعال پیدا نشد.");
      if (field === "treasury")
        await client.query(
          "INSERT INTO game_ledger(telegram_id,description,amount,balance) VALUES($1,$2,$3,$4)",
          [target, "اعطای خزانه از پنل وب", amount, r.rows[0].balance],
        );
      await audit(client, actorId, "web_resource_granted", target, {
        resource: field,
        amount,
        balance: r.rows[0].balance,
      });
      result.balance = r.rows[0].balance;
      notify = {
        id: target,
        text:
          "یک منبع از سوی سازمان بین‌الملل به کشور شما افزوده شد: " +
          field +
          " · " +
          Number(amount).toLocaleString("en-US"),
      };
    } else if (action === "player.adjust") {
      const target = positiveId(input.targetId),
        field = String(input.field || "");
      const range = adjustments[field];
      if (!range) throw new Error("شاخص قابل تنظیم نیست.");
      const value = Math.round(finite(input.value, field, range[0], range[1]));
      const r = await client.query(
        "UPDATE game_players SET " +
          field +
          "=$2 WHERE telegram_id=$1 AND approved=TRUE RETURNING display_name",
        [target, value],
      );
      if (!r.rowCount) throw new Error("بازیکن فعال پیدا نشد.");
      await audit(client, actorId, "web_player_stat_adjusted", target, { field, value });
    } else if (action === "loan.issue") {
      const target = positiveId(input.targetId),
        amount = Math.round(finite(input.amount, "مبلغ وام", 1, 1e15));
      const interest = finite(input.interestPct ?? 0, "درصد سود", 0, 100),
        days = Math.round(finite(input.days ?? 30, "مهلت بازپرداخت", 1, 3650));
      const p = (
        await client.query(
          "SELECT treasury FROM game_players WHERE telegram_id=$1 AND approved=TRUE FOR UPDATE",
          [target],
        )
      ).rows[0];
      if (!p) throw new Error("بازیکن فعال پیدا نشد.");
      const balance = Number(p.treasury) + amount,
        dueAt = new Date(Date.now() + days * 86400000);
      const loan = (
        await client.query(
          "INSERT INTO game_international_loans(player_id,admin_id,amount,reason,interest_pct,due_at,status) VALUES($1,$2,$3,$4,$5,$6,'active') RETURNING id",
          [
            target,
            actorId,
            amount,
            String(input.reason || "وام سازمان بین‌الملل").slice(0, 200),
            interest,
            dueAt,
          ],
        )
      ).rows[0];
      await client.query("UPDATE game_players SET treasury=$2 WHERE telegram_id=$1", [
        target,
        balance,
      ]);
      await client.query(
        "INSERT INTO game_ledger(telegram_id,description,amount,balance) VALUES($1,'وام سازمان بین‌الملل',$2,$3)",
        [target, amount, balance],
      );
      await audit(client, actorId, "web_loan_issued", target, {
        loanId: loan.id,
        amount,
        interestPct: interest,
        days,
      });
      result = { ok: true, loanId: loan.id, dueAt };
      notify = {
        id: target,
        text:
          "وام سازمان بین‌الملل به خزانه شما واریز شد. مبلغ: " +
          amount +
          " دلار · سود: " +
          interest +
          "٪ · مهلت: " +
          days +
          " روز.",
      };
    } else if (action === "loan.exempt" || action === "loan.forgive") {
      const loanId = finite(input.loanId, "شناسه وام", 1, Number.MAX_SAFE_INTEGER);
      const r =
        action === "loan.exempt"
          ? await client.query(
              "UPDATE game_international_loans SET exempt_until=NOW()+($2::TEXT||' days')::INTERVAL,updated_at=NOW() WHERE id=$1 AND status='active' RETURNING player_id",
              [loanId, Math.round(finite(input.days ?? 7, "روز معافیت", 1, 3650))],
            )
          : await client.query(
              "UPDATE game_international_loans SET forgiven_at=NOW(),status='forgiven',updated_at=NOW() WHERE id=$1 AND status='active' RETURNING player_id",
              [loanId],
            );
      if (!r.rowCount) throw new Error("وام فعال پیدا نشد.");
      await audit(
        client,
        actorId,
        action === "loan.exempt" ? "web_loan_exempted" : "web_loan_forgiven",
        r.rows[0].player_id,
        { loanId },
      );
    } else if (action === "trade.cancel") {
      const kind = String(input.kind || "");
      const orderId = finite(input.orderId, "شناسه سفارش", 1, Number.MAX_SAFE_INTEGER);
      const tables = {
        resource: "game_trade",
        contract: "game_trade_contracts",
        exchange: "game_exchange_orders",
        weapon: "game_weapon_market",
      };
      const table = tables[kind];
      if (!table) throw new Error("نوع سفارش معتبر نیست.");
      const r = await client.query(
        "UPDATE " +
          table +
          " SET status='cancelled' WHERE id=$1 AND status IN ('open','pending') RETURNING id",
        [orderId],
      );
      if (!r.rowCount) throw new Error("سفارش باز پیدا نشد یا قبلاً بسته شده است.");
      await audit(client, actorId, "web_trade_cancelled", null, { kind, orderId });
    } else if (action === "diplomacy.sanction") {
      const issuer = positiveId(input.issuerId),
        target = positiveId(input.targetId),
        active = Boolean(input.active);
      if (issuer === target) throw new Error("اعمال تحریم علیه خود ممکن نیست.");
      await client.query(
        "INSERT INTO game_sanctions(issuer_id,target_id,active) VALUES($1,$2,$3) ON CONFLICT(issuer_id,target_id) DO UPDATE SET active=EXCLUDED.active,created_at=NOW()",
        [issuer, target, active],
      );
      await client.query(
        "INSERT INTO game_diplomacy_log(player_id,other_id,event,details) VALUES($1,$2,$3,$4)",
        [
          issuer,
          target,
          active ? "sanction" : "sanction_lifted",
          active ? "تحریم اقتصادی از پنل وب اعمال شد" : "تحریم اقتصادی از پنل وب لغو شد",
        ],
      );
      await audit(
        client,
        actorId,
        active ? "web_sanction_applied" : "web_sanction_lifted",
        target,
        { issuerId: issuer },
      );
    } else if (action === "diplomacy.relation") {
      const player = positiveId(input.playerId),
        other = positiveId(input.otherId),
        relation = String(input.relation || "");
      if (
        player === other ||
        !["neutral", "alliance", "nonaggression", "trade_pact", "ceasefire", "war"].includes(
          relation,
        )
      )
        throw new Error("رابطه دیپلماتیک معتبر نیست.");
      await client.query(
        "INSERT INTO game_relations(player_id,other_id,relation,trust) VALUES($1,$2,$3,0) ON CONFLICT(player_id,other_id) DO UPDATE SET relation=EXCLUDED.relation",
        [player, other, relation],
      );
      await client.query(
        "INSERT INTO game_diplomacy_log(player_id,other_id,event,details) VALUES($1,$2,'admin_relation_change',$3)",
        [player, other, "تغییر رابطه از پنل وب: " + relation],
      );
      await audit(client, actorId, "web_relation_changed", other, { playerId: player, relation });
    } else if (action === "military.repair") {
      const target = positiveId(input.targetId),
        weapon = String(input.weaponKey || "");
      if (!/^[a-z0-9_]{1,60}$/.test(weapon)) throw new Error("شناسه تجهیزات معتبر نیست.");
      const r = await client.query(
        "UPDATE game_weapon_stock SET damaged=0 WHERE telegram_id=$1 AND weapon_key=$2 RETURNING quantity",
        [target, weapon],
      );
      if (!r.rowCount) throw new Error("تجهیزات در انبار این بازیکن پیدا نشد.");
      await audit(client, actorId, "web_weapon_repaired", target, {
        weaponKey: weapon,
        quantity: r.rows[0].quantity,
      });
    } else if (action === "military.force") {
      const target = positiveId(input.targetId),
        field = String(input.force || "");
      if (!["army", "navy", "air_force", "air_defense"].includes(field))
        throw new Error("نوع نیرو معتبر نیست.");
      const value = Math.round(finite(input.value, "تعداد نیرو", 0, 100000000));
      const r = await client.query(
        "UPDATE game_players SET " +
          field +
          "=$2 WHERE telegram_id=$1 AND approved=TRUE RETURNING " +
          field,
        [target, value],
      );
      if (!r.rowCount) throw new Error("بازیکن فعال پیدا نشد.");
      await audit(client, actorId, "web_force_adjusted", target, { force: field, value });
    } else if (action === "military.weapon.grant") {
      const target = positiveId(input.targetId),
        weapon = String(input.weaponKey || "");
      if (!/^[a-z0-9_]{1,60}$/.test(weapon)) throw new Error("شناسه سلاح معتبر نیست.");
      const qty = Math.round(finite(input.quantity, "تعداد", 1, 1000000));
      await client.query(
        "INSERT INTO game_weapon_stock(telegram_id,weapon_key,quantity,damaged) VALUES($1,$2,$3,0) ON CONFLICT(telegram_id,weapon_key) DO UPDATE SET quantity=game_weapon_stock.quantity+EXCLUDED.quantity",
        [target, weapon, qty],
      );
      await audit(client, actorId, "web_weapon_granted", target, {
        weaponKey: weapon,
        quantity: qty,
      });
    } else if (action === "construction.set") {
      const target = positiveId(input.targetId),
        key = String(input.buildingKey || "");
      const allowed = new Set([
        "gold_mine",
        "iron_mine",
        "coal_mine",
        "oil_refinery",
        "housing",
        "admin",
        "commercial",
        "hotel",
        "highway",
        "railway",
        "station",
        "airport",
        "port",
        "wheat_farm",
        "plateau_farm",
        "grain_silo",
        "coal_power",
        "hydro_power",
        "oil_power",
        "arms_factory",
      ]);
      if (!allowed.has(key)) throw new Error("نوع ساختمان معتبر نیست.");
      const level = Math.round(finite(input.level, "سطح ساختمان", 0, 10000));
      if (level === 0)
        await client.query("DELETE FROM game_buildings WHERE telegram_id=$1 AND building_key=$2", [
          target,
          key,
        ]);
      else
        await client.query(
          "INSERT INTO game_buildings(telegram_id,building_key,level) VALUES($1,$2,$3) ON CONFLICT(telegram_id,building_key) DO UPDATE SET level=EXCLUDED.level",
          [target, key, level],
        );
      await audit(client, actorId, "web_building_level_set", target, { buildingKey: key, level });
    } else if (action === "market.price") {
      const kind = String(input.kind || ""),
        symbol = String(input.symbol || "").toUpperCase();
      if (!["stock", "commodity"].includes(kind) || !/^[A-Z0-9_]{1,20}$/.test(symbol))
        throw new Error("بازار یا نماد معتبر نیست.");
      const price = Math.round(finite(input.price, "قیمت", 1, 1e12));
      const table = kind === "stock" ? "game_stocks" : "game_commodities";
      const r = await client.query(
        "UPDATE " + table + " SET price=$2,updated_at=NOW() WHERE symbol=$1 RETURNING name",
        [symbol, price],
      );
      if (!r.rowCount) throw new Error("نماد بازار پیدا نشد.");
      await audit(client, actorId, "web_market_price_changed", null, { kind, symbol, price });
    } else if (action === "security.role") {
      const target = positiveId(input.targetId),
        role = String(input.role || "");
      if (target === String(ownerTelegramId) || !["executive", "observer"].includes(role))
        throw new Error("نقش مدیریتی یا شناسه هدف مجاز نیست.");
      await client.query(
        "INSERT INTO game_admin_roles(telegram_id,role,active,assigned_by,updated_at) VALUES($1,$2,TRUE,$3,NOW()) ON CONFLICT(telegram_id) DO UPDATE SET role=EXCLUDED.role,active=TRUE,assigned_by=EXCLUDED.assigned_by,updated_at=NOW()",
        [target, role, actorId],
      );
      await audit(client, actorId, "web_admin_role_assigned", target, { role });
    } else if (action === "security.role.revoke") {
      const target = positiveId(input.targetId);
      if (target === String(ownerTelegramId)) throw new Error("نقش مدیر ارشد قابل لغو نیست.");
      const r = await client.query(
        "UPDATE game_admin_roles SET active=FALSE,updated_at=NOW() WHERE telegram_id=$1 RETURNING role",
        [target],
      );
      if (!r.rowCount) throw new Error("سمت مدیریتی فعالی پیدا نشد.");
      await audit(client, actorId, "web_admin_role_revoked", target, { role: r.rows[0].role });
    } else if (action === "chat.toggle") {
      const chatId = String(input.chatId || "");
      if (!/^-?\d{5,20}$/.test(chatId)) throw new Error("شناسه کانال یا گروه معتبر نیست.");
      const field = String(input.field || "");
      if (!["enabled", "mandatory"].includes(field)) throw new Error("تنظیم کانال معتبر نیست.");
      const r = await client.query(
        "UPDATE game_managed_chats SET " +
          field +
          "=NOT " +
          field +
          ",updated_at=NOW() WHERE chat_id=$1 RETURNING title," +
          field,
        [chatId],
      );
      if (!r.rowCount) throw new Error("کانال یا گروه پیدا نشد.");
      await audit(client, actorId, "web_chat_setting_toggled", null, {
        chatId,
        field,
        value: r.rows[0][field],
      });
    } else if (action === "chat.delete") {
      const chatId = String(input.chatId || "");
      const r = await client.query(
        "DELETE FROM game_managed_chats WHERE chat_id=$1 RETURNING title",
        [chatId],
      );
      if (!r.rowCount) throw new Error("کانال یا گروه پیدا نشد.");
      await audit(client, actorId, "web_chat_deleted", null, { chatId });
    } else if (action === "chat.add") {
      const chatId = String(input.chatId || "");
      if (!/^-?\d{5,20}$/.test(chatId)) throw new Error("شناسه کانال یا گروه معتبر نیست.");
      const title = String(input.title || "")
          .trim()
          .slice(0, 150),
        type = String(input.chatType || "");
      if (!title || !["channel", "group", "supergroup"].includes(type))
        throw new Error("عنوان یا نوع کانال معتبر نیست.");
      await client.query(
        "INSERT INTO game_managed_chats(chat_id,title,chat_type,added_by) VALUES($1,$2,$3,$4) ON CONFLICT(chat_id) DO UPDATE SET title=EXCLUDED.title,chat_type=EXCLUDED.chat_type,enabled=TRUE,updated_at=NOW()",
        [chatId, title, type, actorId],
      );
      await audit(client, actorId, "web_chat_added", null, { chatId, title, type });
    } else if (action === "season.start") {
      const active = (
        await client.query("SELECT id FROM game_seasons WHERE status='active' LIMIT 1 FOR UPDATE")
      ).rows[0];
      if (active) throw new Error("یک فصل هم‌اکنون فعال است.");
      const count =
        Number((await client.query("SELECT COUNT(*)::int AS n FROM game_seasons")).rows[0].n) + 1;
      const name =
        String(input.name || "فصل " + count)
          .trim()
          .slice(0, 80) || "فصل " + count;
      const season = (
        await client.query(
          "INSERT INTO game_seasons(name,status,created_by) VALUES($1,'active',$2) RETURNING id,name",
          [name, actorId],
        )
      ).rows[0];
      await ensureSeasonPlayers(client, season.id);
      const players = Number(
        (
          await client.query(
            "SELECT COUNT(*)::int AS n FROM game_season_players WHERE season_id=$1",
            [season.id],
          )
        ).rows[0].n,
      );
      await audit(client, actorId, "web_season_started", null, {
        seasonId: season.id,
        name,
        players,
      });
      result = { ok: true, seasonId: season.id, players };
    } else if (action === "season.finish") {
      const seasonId = finite(input.seasonId, "شناسه فصل", 1, Number.MAX_SAFE_INTEGER);
      const season = (
        await client.query(
          "SELECT * FROM game_seasons WHERE id=$1 AND status='active' FOR UPDATE",
          [seasonId],
        )
      ).rows[0];
      if (!season) throw new Error("فصل فعال پیدا نشد.");
      const players = await calculateSeasonScores(client, season);
      for (const player of players)
        await client.query(
          "UPDATE game_season_players SET scores=$3::jsonb,total_score=$4,rank=$5,snapshot_at=NOW() WHERE season_id=$1 AND telegram_id=$2",
          [
            season.id,
            player.telegram_id,
            JSON.stringify(player.scores),
            player.total_score,
            player.rank,
          ],
        );
      await client.query(
        "UPDATE game_seasons SET status='finished',ends_at=NOW(),finished_at=NOW() WHERE id=$1",
        [season.id],
      );
      await audit(client, actorId, "web_season_finished", null, {
        seasonId: season.id,
        players: players.length,
        winner: players[0]?.telegram_id || null,
      });
      result = {
        ok: true,
        seasonId: season.id,
        players: players.length,
        winner: players[0]?.player_name || null,
      };
    } else if (action === "news.broadcast") {
      const message = String(input.message || "").trim();
      if (!message || message.length > 4000)
        throw new Error("متن خبر باید بین ۱ تا ۴۰۰۰ نویسه باشد.");
      const chats = (
        await client.query(
          "SELECT chat_id,title FROM game_managed_chats WHERE enabled=TRUE ORDER BY title",
        )
      ).rows;
      if (!chats.length) throw new Error("هیچ کانال یا گروه فعالی برای انتشار خبر ثبت نشده است.");
      broadcast = { message, chats };
      await audit(client, actorId, "web_news_broadcast_requested", null, {
        length: message.length,
        chats: chats.length,
      });
    } else if (action === "base.remove") {
      const baseId = finite(input.baseId, "شناسه پایگاه", 1, Number.MAX_SAFE_INTEGER);
      const r = await client.query(
        "DELETE FROM game_strategic_bases WHERE id=$1 RETURNING owner_id,host_country_id",
        [baseId],
      );
      if (!r.rowCount) throw new Error("پایگاه پیدا نشد.");
      await audit(client, actorId, "web_strategic_base_removed", r.rows[0].owner_id, {
        baseId,
        countryId: r.rows[0].host_country_id,
      });
    } else if (action === "naval.cancel") {
      const deploymentId = finite(input.deploymentId, "شناسه استقرار", 1, Number.MAX_SAFE_INTEGER);
      const r = await client.query(
        "UPDATE game_naval_deployments SET status='cancelled' WHERE id=$1 AND status='active' RETURNING owner_id,zone",
        [deploymentId],
      );
      if (!r.rowCount) throw new Error("استقرار فعال پیدا نشد.");
      await audit(client, actorId, "web_naval_deployment_cancelled", r.rows[0].owner_id, {
        deploymentId,
        zone: r.rows[0].zone,
      });
    } else {
      throw new Error("عملیات درخواستی هنوز در پنل تعریف نشده است.");
    }
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    client.release();
  }
  if (notify?.id && bot?.api)
    await bot.api.sendMessage(Number(notify.id), notify.text).catch(() => {});
  if (broadcast && bot?.api) {
    const outcomes = await Promise.all(
      broadcast.chats.map(async (chat) => {
        try {
          await bot.api.sendMessage(Number(chat.chat_id), broadcast.message);
          return true;
        } catch {
          return false;
        }
      }),
    );
    result = {
      ...result,
      sent: outcomes.filter(Boolean).length,
      failed: outcomes.filter((x) => !x).length,
      total: outcomes.length,
    };
    await pool.query(
      "INSERT INTO game_admin_audit(actor_telegram_id,action,success,details) VALUES($1,'web_news_broadcast_result',$2,$3::jsonb)",
      [
        actorId,
        result.failed === 0,
        JSON.stringify({ sent: result.sent, failed: result.failed, total: result.total }),
      ],
    );
  }
  return result;
}
