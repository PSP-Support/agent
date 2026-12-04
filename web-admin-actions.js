import { ensureSeasonPlayers, calculateSeasonScores } from "./handlers/seasons.js";
import { storeItems } from "./data/buildings.js";
import { developmentResourceCosts } from "./data/action-costs.js";
import { countryWeapons, weaponResourceCosts } from "./data/weapons.js";
import {
  militaryUnitResourceCosts,
  diplomacyResourceCosts,
  strategicResourceCosts,
} from "./data/action-costs.js";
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
const resourceColumns = new Set([
  "grain",
  "coal",
  "iron",
  "cloth",
  "oil_stock",
  "gold_stock",
  "fuel_stock",
  "electricity_stock",
]);
const resourceShortages = (row, costs) =>
  Object.entries(costs).filter(
    ([field, amount]) => !resourceColumns.has(field) || Number(row?.[field] || 0) < Number(amount),
  );
async function spendResources(client, target, costs, description) {
  const fields = Object.keys(costs);
  if (fields.some((field) => !resourceColumns.has(field))) throw new Error("منبع نامعتبر است.");
  const row = (
    await client.query(
      "SELECT treasury," +
        fields.join(",") +
        " FROM game_players WHERE telegram_id=$1 AND approved=TRUE FOR UPDATE",
      [target],
    )
  ).rows[0];
  if (!row) throw new Error("بازیکن فعال پیدا نشد.");
  const short = resourceShortages(row, costs);
  if (short.length)
    throw new Error(
      "منابع کافی نیست: " +
        short
          .map(
            ([field, amount]) => field + " نیاز " + amount + " · موجود " + Number(row[field] || 0),
          )
          .join("، "),
    );
  const assignments = fields.map((field, i) => field + "=" + field + "-$" + (i + 2));
  await client.query("UPDATE game_players SET " + assignments.join(",") + " WHERE telegram_id=$1", [
    target,
    ...fields.map((field) => costs[field]),
  ]);
  await client.query(
    "INSERT INTO game_ledger(telegram_id,description,amount,balance) VALUES($1,$2,0,$3)",
    [target, description, Number(row.treasury)],
  );
  return row;
}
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
  settleOne,
  maintenance,
  economyScale = 1,
}) {
  if (String(actorId) !== String(ownerTelegramId))
    throw new Error("این عملیات فقط در اختیار مدیر ارشد است.");
  const action = String(input.action || "");
  if (action === "settlement.run") {
    const target = positiveId(input.targetId);
    if (typeof settleOne !== "function") throw new Error("موتور تسویه در دسترس نیست.");
    const settlement = await settleOne(target);
    if (!settlement) throw new Error("هنوز زمان تسویه این کشور نرسیده است.");
    await pool.query(
      "INSERT INTO game_admin_audit(actor_telegram_id,action,target_telegram_id,success,details) VALUES($1,'web_manual_settlement', $2, TRUE, $3::jsonb)",
      [actorId, target, JSON.stringify({ settlementAt: new Date().toISOString() })],
    );
    return { ok: true, settled: true };
  }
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
    } else if (action === "player.adjust_policy") {
      const target = positiveId(input.targetId),
        field = String(input.field || ""),
        delta = Math.round(finite(input.delta, "میزان تغییر", -1e12, 1e12));
      const map = {
        tax_rate: [0, 60],
        tariff: [0, 50],
        wage: [10 * Number(economyScale), 10000 * Number(economyScale)],
        service_budget: [0, 10000000 * Number(economyScale)],
      };
      const range = map[field];
      if (!range || delta === 0) throw new Error("سیاست یا میزان تغییر معتبر نیست.");
      const row = (
        await client.query(
          "SELECT " +
            field +
            ",treasury FROM game_players WHERE telegram_id=$1 AND approved=TRUE FOR UPDATE",
          [target],
        )
      ).rows[0];
      if (!row) throw new Error("بازیکن فعال پیدا نشد.");
      const value = Math.max(range[0], Math.min(range[1], Number(row[field]) + delta));
      if (field === "tax_rate" && delta > 0)
        await client.query(
          "UPDATE game_players SET tax_rate=$2,stability=GREATEST(0,stability-1),legitimacy=GREATEST(0,legitimacy-1) WHERE telegram_id=$1",
          [target, value],
        );
      else
        await client.query("UPDATE game_players SET " + field + "=$2 WHERE telegram_id=$1", [
          target,
          value,
        ]);
      await audit(client, actorId, "web_player_policy_adjusted", target, { field, delta, value });
    } else if (action === "player.develop") {
      const target = positiveId(input.targetId),
        field = String(input.field || "");
      if (!["industry", "agriculture", "infrastructure"].includes(field))
        throw new Error("شاخص توسعه معتبر نیست.");
      const costs = developmentResourceCosts[field];
      await spendResources(client, target, costs, "پروژه توسعه " + field + " از پنل وب");
      await client.query(
        "UPDATE game_players SET " + field + "=" + field + "+1 WHERE telegram_id=$1",
        [target],
      );
      await audit(client, actorId, "web_player_development", target, { field, costs });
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
    } else if (action === "trade.offer") {
      const seller = positiveId(input.targetId),
        resource = String(input.resource || "");
      if (!["grain", "coal", "iron", "cloth", "oil_stock", "gold_stock"].includes(resource))
        throw new Error("منبع قابل عرضه نیست.");
      const quantity = Math.round(finite(input.quantity, "مقدار عرضه", 1, 1e12));
      const price =
        Math.round(finite(input.unitPriceMillions, "قیمت واحد به میلیون دلار", 1, 1e8)) * 1000000;
      const player = (
        await client.query(
          "SELECT " +
            resource +
            " AS stock FROM game_players WHERE telegram_id=$1 AND approved=TRUE FOR UPDATE",
          [seller],
        )
      ).rows[0];
      if (!player || Number(player.stock) < quantity)
        throw new Error("بازیکن فعال یا موجودی کافی پیدا نشد.");
      await client.query(
        "UPDATE game_players SET " + resource + "=" + resource + "-$2 WHERE telegram_id=$1",
        [seller, quantity],
      );
      const offer = (
        await client.query(
          "INSERT INTO game_trade(seller_id,resource,quantity,unit_price) VALUES($1,$2,$3,$4) RETURNING id",
          [seller, resource, quantity, price],
        )
      ).rows[0];
      await audit(client, actorId, "web_trade_offer_created", seller, {
        offerId: offer.id,
        resource,
        quantity,
        unitPrice: price,
      });
      result.offerId = offer.id;
    } else if (action === "trade.buy") {
      const buyerId = positiveId(input.targetId),
        offerId = finite(input.orderId, "شناسه پیشنهاد", 1, Number.MAX_SAFE_INTEGER);
      const offer = (
        await client.query("SELECT * FROM game_trade WHERE id=$1 AND status='open' FOR UPDATE", [
          offerId,
        ])
      ).rows[0];
      if (!offer || String(offer.seller_id) === buyerId)
        throw new Error("پیشنهاد باز پیدا نشد یا خرید از خود مجاز نیست.");
      if (!resourceColumns.has(offer.resource)) throw new Error("منبع پیشنهاد معتبر نیست.");
      const pact = (
        await client.query(
          "SELECT relation FROM game_relations WHERE player_id=$1 AND other_id=$2",
          [buyerId, offer.seller_id],
        )
      ).rows[0];
      if (pact?.relation !== "trade_pact")
        throw new Error("برای خرید از این کشور باید پیمان تجاری فعال باشد.");
      const blocked = (
        await client.query(
          "SELECT EXISTS(SELECT 1 FROM game_sanctions WHERE active=TRUE AND ((issuer_id=$1 AND target_id=$2) OR (issuer_id=$2 AND target_id=$1))) AS blocked",
          [buyerId, offer.seller_id],
        )
      ).rows[0]?.blocked;
      if (blocked) throw new Error("معامله به‌دلیل تحریم اقتصادی مسدود است.");
      const total = Number(offer.quantity) * Number(offer.unit_price);
      const buyer = (
        await client.query(
          "SELECT treasury,country_id FROM game_players WHERE telegram_id=$1 AND approved=TRUE FOR UPDATE",
          [buyerId],
        )
      ).rows[0];
      const seller = (
        await client.query(
          "SELECT treasury,country_id FROM game_players WHERE telegram_id=$1 FOR UPDATE",
          [offer.seller_id],
        )
      ).rows[0];
      if (!buyer || !seller || Number(buyer.treasury) < total)
        throw new Error("خزانه خریدار برای معامله کافی نیست.");
      await client.query(
        "UPDATE game_players SET treasury=treasury-$2," +
          offer.resource +
          "=" +
          offer.resource +
          "+$3 WHERE telegram_id=$1",
        [buyerId, total, offer.quantity],
      );
      await client.query("UPDATE game_players SET treasury=treasury+$2 WHERE telegram_id=$1", [
        offer.seller_id,
        total,
      ]);
      await client.query("UPDATE game_trade SET status='sold',buyer_id=$2 WHERE id=$1", [
        offerId,
        buyerId,
      ]);
      await client.query(
        "INSERT INTO game_ledger(telegram_id,description,amount,balance) VALUES($1,$2,$3,$4)",
        [buyerId, "خرید منبع از بازار", -total, Number(buyer.treasury) - total],
      );
      await client.query(
        "INSERT INTO game_ledger(telegram_id,description,amount,balance) VALUES($1,$2,$3,$4)",
        [offer.seller_id, "فروش منبع در بازار", total, Number(seller.treasury) + total],
      );
      await audit(client, actorId, "web_resource_trade_completed", buyerId, {
        offerId,
        sellerId: offer.seller_id,
        total,
        resource: offer.resource,
      });
      result.total = total;
    } else if (action === "trade.contract") {
      const proposer = positiveId(input.proposerId),
        recipient = positiveId(input.recipientId);
      const offerResource = String(input.offerResource || ""),
        wantResource = String(input.wantResource || "");
      const valid = new Set(["grain", "coal", "iron", "cloth", "oil_stock", "gold_stock", "cash"]);
      if (
        proposer === recipient ||
        !valid.has(offerResource) ||
        !valid.has(wantResource) ||
        offerResource === wantResource
      )
        throw new Error("طرفین یا منابع قرارداد معتبر نیستند.");
      const offerQuantity = Math.round(finite(input.offerQuantity, "مقدار ارسالی", 1, 1e15)),
        wantQuantity = Math.round(finite(input.wantQuantity, "مقدار درخواستی", 1, 1e15));
      const transport = String(input.transport || ""),
        transitPayer = String(input.transitPayer || "");
      if (
        !["sea", "land", "air"].includes(transport) ||
        !["seller", "buyer"].includes(transitPayer)
      )
        throw new Error("مسیر یا پرداخت‌کننده ترانزیت معتبر نیست.");
      const transitCost = Math.round(finite(input.transitCost, "هزینه ترانزیت", 0, 1e15));
      const column = offerResource === "cash" ? "treasury" : offerResource;
      const stock = (
        await client.query(
          "SELECT " +
            column +
            " AS balance FROM game_players WHERE telegram_id=$1 AND approved=TRUE FOR UPDATE",
          [proposer],
        )
      ).rows[0];
      if (!stock || Number(stock.balance) < offerQuantity)
        throw new Error("موجودی فرستنده برای رزرو قرارداد کافی نیست.");
      const pact = (
        await client.query(
          "SELECT relation FROM game_relations WHERE player_id=$1 AND other_id=$2",
          [proposer, recipient],
        )
      ).rows[0];
      if (pact?.relation !== "trade_pact")
        throw new Error("برای ارسال قرارداد باید پیمان تجاری با کشور مقصد فعال باشد.");
      const blocked = (
        await client.query(
          "SELECT EXISTS(SELECT 1 FROM game_sanctions WHERE active=TRUE AND ((issuer_id=$1 AND target_id=$2) OR (issuer_id=$2 AND target_id=$1))) AS blocked",
          [proposer, recipient],
        )
      ).rows[0]?.blocked;
      if (blocked) throw new Error("به‌دلیل تحریم فعال، قرارداد قابل ارسال نیست.");
      await client.query(
        "UPDATE game_players SET " + column + "=" + column + "-$2 WHERE telegram_id=$1",
        [proposer, offerQuantity],
      );
      const contract = (
        await client.query(
          "INSERT INTO game_trade_contracts(proposer_id,recipient_id,offer_resource,offer_quantity,want_resource,want_quantity,transport,transit_payer,transit_cost) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id",
          [
            proposer,
            recipient,
            offerResource,
            offerQuantity,
            wantResource,
            wantQuantity,
            transport,
            transitPayer,
            transitCost,
          ],
        )
      ).rows[0];
      await audit(client, actorId, "web_trade_contract_created", proposer, {
        contractId: contract.id,
        recipient,
        offerResource,
        offerQuantity,
        wantResource,
        wantQuantity,
        transport,
        transitPayer,
        transitCost,
      });
      result.contractId = contract.id;
      notify = {
        id: recipient,
        text:
          "یک قرارداد تجاری جدید از طریق دیوان عالی برای کشور شما ثبت شده است. شناسه قرارداد: " +
          contract.id,
      };
    } else if (action === "trade.contract.accept" || action === "trade.contract.reject") {
      const contractId = finite(input.contractId, "شناسه قرارداد", 1, Number.MAX_SAFE_INTEGER),
        recipient = positiveId(input.recipientId);
      const contract = (
        await client.query(
          "SELECT * FROM game_trade_contracts WHERE id=$1 AND recipient_id=$2 AND status='pending' FOR UPDATE",
          [contractId, recipient],
        )
      ).rows[0];
      if (!contract) throw new Error("قرارداد در انتظار این کشور پیدا نشد.");
      if (action === "trade.contract.reject") {
        const offerColumn =
          contract.offer_resource === "cash" ? "treasury" : contract.offer_resource;
        if (!resourceColumns.has(offerColumn) && offerColumn !== "treasury")
          throw new Error("منبع رزروشده قرارداد نامعتبر است.");
        await client.query(
          "UPDATE game_players SET " + offerColumn + "=" + offerColumn + "+$2 WHERE telegram_id=$1",
          [contract.proposer_id, contract.offer_quantity],
        );
        await client.query("UPDATE game_trade_contracts SET status='rejected' WHERE id=$1", [
          contractId,
        ]);
        await audit(client, actorId, "web_trade_contract_rejected", contract.proposer_id, {
          contractId,
          recipient,
        });
      } else {
        const blocked = (
          await client.query(
            "SELECT EXISTS(SELECT 1 FROM game_sanctions WHERE active=TRUE AND ((issuer_id=$1 AND target_id=$2) OR (issuer_id=$2 AND target_id=$1))) AS blocked",
            [recipient, contract.proposer_id],
          )
        ).rows[0]?.blocked;
        if (blocked) throw new Error("اجرای قرارداد به‌دلیل تحریم فعال ممنوع است.");
        const wantColumn = contract.want_resource === "cash" ? "treasury" : contract.want_resource;
        const offerColumn =
          contract.offer_resource === "cash" ? "treasury" : contract.offer_resource;
        if (
          (!resourceColumns.has(wantColumn) && wantColumn !== "treasury") ||
          (!resourceColumns.has(offerColumn) && offerColumn !== "treasury")
        )
          throw new Error("منبع قرارداد معتبر نیست.");
        const buyer = (
          await client.query(
            "SELECT treasury," +
              wantColumn +
              " AS stock FROM game_players WHERE telegram_id=$1 AND approved=TRUE FOR UPDATE",
            [recipient],
          )
        ).rows[0];
        const seller = (
          await client.query(
            "SELECT treasury FROM game_players WHERE telegram_id=$1 AND approved=TRUE FOR UPDATE",
            [contract.proposer_id],
          )
        ).rows[0];
        if (!buyer || !seller || Number(buyer.stock) < Number(contract.want_quantity))
          throw new Error("منابع کشور گیرنده برای اجرای قرارداد کافی نیست.");
        const payerId =
          contract.transit_payer === "seller" ? String(contract.proposer_id) : recipient;
        const payer = payerId === recipient ? buyer : seller;
        const payerNeed =
          Number(contract.transit_cost) +
          (contract.want_resource === "cash" && payerId === recipient
            ? Number(contract.want_quantity)
            : 0);
        if (Number(payer.treasury) < payerNeed)
          throw new Error("خزانه پرداخت‌کننده برای مبلغ قرارداد و هزینه ترانزیت کافی نیست.");
        await client.query(
          "UPDATE game_players SET " + wantColumn + "=" + wantColumn + "-$2 WHERE telegram_id=$1",
          [recipient, contract.want_quantity],
        );
        await client.query(
          "UPDATE game_players SET " + wantColumn + "=" + wantColumn + "+$2 WHERE telegram_id=$1",
          [contract.proposer_id, contract.want_quantity],
        );
        await client.query(
          "UPDATE game_players SET " + offerColumn + "=" + offerColumn + "+$2 WHERE telegram_id=$1",
          [recipient, contract.offer_quantity],
        );
        await client.query("UPDATE game_players SET treasury=treasury-$2 WHERE telegram_id=$1", [
          payerId,
          contract.transit_cost,
        ]);
        await client.query("UPDATE game_trade_contracts SET status='completed' WHERE id=$1", [
          contractId,
        ]);
        await audit(client, actorId, "web_trade_contract_completed", recipient, {
          contractId,
          proposer: contract.proposer_id,
          transitCost: contract.transit_cost,
        });
        notify = {
          id: contract.proposer_id,
          text: "قرارداد تجاری شماره " + contractId + " از سوی کشور طرف قرارداد اجرا شد.",
        };
      }
    } else if (action === "trade.cancel") {
      const kind = String(input.kind || ""),
        orderId = finite(input.orderId, "شناسه سفارش", 1, Number.MAX_SAFE_INTEGER);
      if (kind === "resource") {
        const offer = (
          await client.query("SELECT * FROM game_trade WHERE id=$1 AND status='open' FOR UPDATE", [
            orderId,
          ])
        ).rows[0];
        if (!offer) throw new Error("پیشنهاد باز پیدا نشد.");
        if (!resourceColumns.has(offer.resource))
          throw new Error("منبع رزروشده پیشنهاد معتبر نیست.");
        await client.query(
          "UPDATE game_players SET " +
            offer.resource +
            "=" +
            offer.resource +
            "+$2 WHERE telegram_id=$1",
          [offer.seller_id, offer.quantity],
        );
        await client.query("UPDATE game_trade SET status='cancelled' WHERE id=$1", [orderId]);
        await audit(client, actorId, "web_trade_offer_cancelled", offer.seller_id, { orderId });
      } else if (kind === "contract") {
        const contract = (
          await client.query(
            "SELECT * FROM game_trade_contracts WHERE id=$1 AND status='pending' FOR UPDATE",
            [orderId],
          )
        ).rows[0];
        if (!contract) throw new Error("قرارداد در انتظار پیدا نشد.");
        const field = contract.offer_resource === "cash" ? "treasury" : contract.offer_resource;
        if (!resourceColumns.has(field) && field !== "treasury")
          throw new Error("منبع رزروشده قرارداد نامعتبر است.");
        await client.query(
          "UPDATE game_players SET " + field + "=" + field + "+$2 WHERE telegram_id=$1",
          [contract.proposer_id, contract.offer_quantity],
        );
        await client.query("UPDATE game_trade_contracts SET status='cancelled' WHERE id=$1", [
          orderId,
        ]);
        await audit(client, actorId, "web_trade_contract_cancelled", contract.proposer_id, {
          orderId,
        });
      } else if (kind === "exchange") {
        const order = (
          await client.query(
            "SELECT * FROM game_exchange_orders WHERE id=$1 AND status='open' FOR UPDATE",
            [orderId],
          )
        ).rows[0];
        if (!order) throw new Error("سفارش باز پیدا نشد.");
        const table =
            order.asset_type === "stock" ? "game_stock_holdings" : "game_commodity_holdings",
          column = order.asset_type === "stock" ? "shares" : "units";
        await client.query(
          "INSERT INTO " +
            table +
            "(telegram_id,symbol," +
            column +
            ") VALUES($1,$2,$3) ON CONFLICT(telegram_id,symbol) DO UPDATE SET " +
            column +
            "=" +
            table +
            "." +
            column +
            "+EXCLUDED." +
            column,
          [order.seller_id, order.symbol, order.quantity],
        );
        await client.query("UPDATE game_exchange_orders SET status='cancelled' WHERE id=$1", [
          orderId,
        ]);
        await audit(client, actorId, "web_exchange_order_cancelled", order.seller_id, { orderId });
      } else if (kind === "weapon") {
        const order = (
          await client.query(
            "SELECT * FROM game_weapon_market WHERE id=$1 AND status='open' FOR UPDATE",
            [orderId],
          )
        ).rows[0];
        if (!order) throw new Error("عرضه تسلیحاتی باز پیدا نشد.");
        await client.query(
          "INSERT INTO game_weapon_stock(telegram_id,weapon_key,quantity,damaged) VALUES($1,$2,$3,0) ON CONFLICT(telegram_id,weapon_key) DO UPDATE SET quantity=game_weapon_stock.quantity+EXCLUDED.quantity",
          [order.seller_id, order.weapon_key, order.quantity],
        );
        await client.query("UPDATE game_weapon_market SET status='cancelled' WHERE id=$1", [
          orderId,
        ]);
        await audit(client, actorId, "web_weapon_offer_cancelled", order.seller_id, { orderId });
      } else throw new Error("نوع سفارش معتبر نیست.");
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
    } else if (action === "military.attack") {
      const attackerId = positiveId(input.targetId),
        defenderId = positiveId(input.defenderId),
        key = String(input.weaponKey || "");
      if (attackerId === defenderId) throw new Error("کشور نمی‌تواند به خودش حمله کند.");
      if (!/^[a-z0-9_]{1,60}$/.test(key)) throw new Error("شناسه سلاح معتبر نیست.");
      const weapon = Object.values(countryWeapons)
        .flat()
        .find((x) => x[0] === key);
      if (!weapon) throw new Error("سلاح در کاتالوگ بازی پیدا نشد.");
      const ids = [attackerId, defenderId].sort((a, b) =>
        BigInt(a) < BigInt(b) ? -1 : BigInt(a) > BigInt(b) ? 1 : 0,
      );
      for (const playerId of ids)
        await client.query("SELECT telegram_id FROM game_players WHERE telegram_id=$1 FOR UPDATE", [
          playerId,
        ]);
      const attacker = (
        await client.query(
          "SELECT treasury,fuel_stock,iron FROM game_players WHERE telegram_id=$1 AND approved=TRUE",
          [attackerId],
        )
      ).rows[0];
      const defender = (
        await client.query(
          "SELECT telegram_id,country_id,stability,army FROM game_players WHERE telegram_id=$1 AND approved=TRUE",
          [defenderId],
        )
      ).rows[0];
      const stock = (
        await client.query(
          "SELECT quantity,damaged FROM game_weapon_stock WHERE telegram_id=$1 AND weapon_key=$2 FOR UPDATE",
          [attackerId, key],
        )
      ).rows[0];
      if (!attacker || !defender || !stock || Number(stock.quantity) <= Number(stock.damaged || 0))
        throw new Error("کشور یا تسلیحات آماده حمله موجود نیست.");
      const costs = strategicResourceCosts.attack,
        short = resourceShortages(attacker, costs);
      if (short.length)
        throw new Error(
          "سوخت کافی برای حمله ندارید: " +
            short
              .map(
                ([field, amount]) =>
                  field + " نیاز " + amount + " · موجود " + Number(attacker[field] || 0),
              )
              .join("، "),
        );
      await spendResources(client, attackerId, costs, "عملیات نظامی از پنل وب");
      const enemy = (
        await client.query(
          "SELECT weapon_key,quantity,damaged FROM game_weapon_stock WHERE telegram_id=$1 AND quantity>COALESCE(damaged,0) ORDER BY random() LIMIT 1 FOR UPDATE",
          [defenderId],
        )
      ).rows[0];
      let damagedKey = null;
      if (enemy) {
        damagedKey = enemy.weapon_key;
        await client.query(
          "UPDATE game_weapon_stock SET damaged=LEAST(quantity,COALESCE(damaged,0)+1) WHERE telegram_id=$1 AND weapon_key=$2",
          [defenderId, damagedKey],
        );
      } else
        await client.query(
          "UPDATE game_players SET stability=GREATEST(0,stability-5),army=GREATEST(0,army-1) WHERE telegram_id=$1",
          [defenderId],
        );
      let attackerHit = false;
      if (Math.random() < 0.25) {
        const own = (
          await client.query(
            "SELECT quantity,damaged FROM game_weapon_stock WHERE telegram_id=$1 AND weapon_key=$2 FOR UPDATE",
            [attackerId, key],
          )
        ).rows[0];
        if (own && Number(own.quantity) > Number(own.damaged || 0)) {
          await client.query(
            "UPDATE game_weapon_stock SET damaged=LEAST(quantity,COALESCE(damaged,0)+1) WHERE telegram_id=$1 AND weapon_key=$2",
            [attackerId, key],
          );
          attackerHit = true;
        }
      }
      await client.query(
        "INSERT INTO game_battles(attacker_id,defender_id,attacker_weapon,damaged_weapon,result) VALUES($1,$2,$3,$4,$5)",
        [
          attackerId,
          defenderId,
          key,
          damagedKey,
          enemy ? "equipment_damaged" : "stability_and_army",
        ],
      );
      for (const [a, b] of [
        [attackerId, defenderId],
        [defenderId, attackerId],
      ])
        await client.query(
          "INSERT INTO game_relations(player_id,other_id,relation,trust) VALUES($1,$2,'war',0) ON CONFLICT(player_id,other_id) DO UPDATE SET relation='war',trust=GREATEST(0,game_relations.trust-25)",
          [a, b],
        );
      await audit(client, actorId, "web_military_attack", defenderId, {
        attackerId,
        weaponKey: key,
        damagedKey,
        attackerHit,
      });
      notify = {
        id: defenderId,
        text:
          "کشور شما مورد حمله قرار گرفت؛ " +
          (enemy ? "یک واحد از تسلیحات شما آسیب دید." : "ثبات و ارتش کشور آسیب دید."),
      };
      result = { ok: true, damagedKey, attackerHit, defenderCountry: defender.country_id };
    } else if (action === "military.weapon.offer") {
      const seller = positiveId(input.targetId),
        key = String(input.weaponKey || "");
      if (!/^[a-z0-9_]{1,60}$/.test(key)) throw new Error("شناسه سلاح معتبر نیست.");
      const quantity = Math.round(finite(input.quantity, "تعداد عرضه", 1, 1000000)),
        price = Math.round(finite(input.unitPrice, "قیمت واحد", 1, 1e12));
      const stock = (
        await client.query(
          "SELECT quantity,damaged FROM game_weapon_stock WHERE telegram_id=$1 AND weapon_key=$2 FOR UPDATE",
          [seller, key],
        )
      ).rows[0];
      if (!stock || Number(stock.quantity) - Number(stock.damaged || 0) < quantity)
        throw new Error("تعداد سلاح سالم برای عرضه کافی نیست.");
      await client.query(
        "UPDATE game_weapon_stock SET quantity=quantity-$3 WHERE telegram_id=$1 AND weapon_key=$2",
        [seller, key, quantity],
      );
      const offer = (
        await client.query(
          "INSERT INTO game_weapon_market(seller_id,weapon_key,quantity,unit_price) VALUES($1,$2,$3,$4) RETURNING id",
          [seller, key, quantity, price],
        )
      ).rows[0];
      await audit(client, actorId, "web_weapon_market_offer_created", seller, {
        offerId: offer.id,
        weaponKey: key,
        quantity,
        price,
      });
      result.offerId = offer.id;
    } else if (action === "military.weapon.buy") {
      const buyerId = positiveId(input.targetId),
        offerId = finite(input.orderId, "شناسه عرضه", 1, Number.MAX_SAFE_INTEGER);
      const offer = (
        await client.query(
          "SELECT * FROM game_weapon_market WHERE id=$1 AND status='open' FOR UPDATE",
          [offerId],
        )
      ).rows[0];
      if (!offer || String(offer.seller_id) === buyerId)
        throw new Error("عرضه باز پیدا نشد یا خرید از خود مجاز نیست.");
      const total = Number(offer.unit_price) * Number(offer.quantity);
      const buyer = (
        await client.query(
          "SELECT treasury FROM game_players WHERE telegram_id=$1 AND approved=TRUE FOR UPDATE",
          [buyerId],
        )
      ).rows[0];
      const seller = (
        await client.query("SELECT treasury FROM game_players WHERE telegram_id=$1 FOR UPDATE", [
          offer.seller_id,
        ])
      ).rows[0];
      if (!buyer || !seller || Number(buyer.treasury) < total)
        throw new Error("خزانه خریدار کافی نیست.");
      await client.query("UPDATE game_players SET treasury=treasury-$2 WHERE telegram_id=$1", [
        buyerId,
        total,
      ]);
      await client.query("UPDATE game_players SET treasury=treasury+$2 WHERE telegram_id=$1", [
        offer.seller_id,
        total,
      ]);
      await client.query(
        "INSERT INTO game_weapon_stock(telegram_id,weapon_key,quantity,damaged) VALUES($1,$2,$3,0) ON CONFLICT(telegram_id,weapon_key) DO UPDATE SET quantity=game_weapon_stock.quantity+EXCLUDED.quantity",
        [buyerId, offer.weapon_key, offer.quantity],
      );
      await client.query("UPDATE game_weapon_market SET status='sold' WHERE id=$1", [offerId]);
      await client.query(
        "INSERT INTO game_ledger(telegram_id,description,amount,balance) VALUES($1,$2,$3,$4)",
        [buyerId, "خرید تسلیحات از بازار", -total, Number(buyer.treasury) - total],
      );
      await client.query(
        "INSERT INTO game_ledger(telegram_id,description,amount,balance) VALUES($1,$2,$3,$4)",
        [offer.seller_id, "فروش تسلیحات در بازار", total, Number(seller.treasury) + total],
      );
      await audit(client, actorId, "web_weapon_market_offer_bought", buyerId, {
        offerId,
        sellerId: offer.seller_id,
        total,
      });
      result.total = total;
    } else if (action === "military.repair") {
      const target = positiveId(input.targetId),
        weapon = String(input.weaponKey || "");
      if (!/^[a-z0-9_]{1,60}$/.test(weapon)) throw new Error("شناسه تجهیزات معتبر نیست.");
      const player = (
        await client.query(
          "SELECT iron FROM game_players WHERE telegram_id=$1 AND approved=TRUE FOR UPDATE",
          [target],
        )
      ).rows[0];
      const stock = (
        await client.query(
          "SELECT quantity,damaged FROM game_weapon_stock WHERE telegram_id=$1 AND weapon_key=$2 FOR UPDATE",
          [target, weapon],
        )
      ).rows[0];
      if (!player || !stock || Number(stock.damaged) < 1)
        throw new Error("بازیکن یا تجهیزات آسیب‌دیده پیدا نشد.");
      if (Number(player.iron) < Number(strategicResourceCosts.repair.iron))
        throw new Error("برای تعمیر هر واحد به ۵۰ آهن نیاز است.");
      await client.query("UPDATE game_players SET iron=iron-$2 WHERE telegram_id=$1", [
        target,
        strategicResourceCosts.repair.iron,
      ]);
      await client.query(
        "UPDATE game_weapon_stock SET damaged=GREATEST(0,damaged-1) WHERE telegram_id=$1 AND weapon_key=$2",
        [target, weapon],
      );
      await audit(client, actorId, "web_weapon_repaired", target, {
        weaponKey: weapon,
        ironSpent: 50,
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
    } else if (action === "player.build") {
      const target = positiveId(input.targetId),
        key = String(input.buildingKey || "");
      const item = storeItems().find((x) => x[0] === key);
      if (!item) throw new Error("ساختمان در فروشگاه بازی وجود ندارد.");
      await spendResources(client, target, item[3], "ساخت " + item[1] + " از پنل وب");
      await client.query(
        "INSERT INTO game_buildings(telegram_id,building_key,level) VALUES($1,$2,1) ON CONFLICT(telegram_id,building_key) DO UPDATE SET level=game_buildings.level+1",
        [target, key],
      );
      await client.query(
        "UPDATE game_players SET population=population+$2,infrastructure=infrastructure+$3 WHERE telegram_id=$1",
        [target, key === "housing" ? 1000 : 0, key === "highway" ? 2 : key === "railway" ? 3 : 0],
      );
      await audit(client, actorId, "web_building_constructed", target, {
        buildingKey: key,
        materials: item[3],
      });
    } else if (action === "military.unit.add") {
      const target = positiveId(input.targetId),
        type = String(input.force || "");
      if (!["army", "navy", "air", "defense"].includes(type))
        throw new Error("شاخه نیرو معتبر نیست.");
      const field = { army: "army", navy: "navy", air: "air_force", defense: "air_defense" }[type],
        costs = militaryUnitResourceCosts[type];
      await spendResources(client, target, costs, "تجهیز نیرو از پنل وب: " + field);
      await client.query(
        "UPDATE game_players SET " + field + "=" + field + "+1 WHERE telegram_id=$1",
        [target],
      );
      await audit(client, actorId, "web_military_unit_added", target, { force: field, costs });
    } else if (action === "military.produce") {
      const target = positiveId(input.targetId),
        key = String(input.weaponKey || "");
      const player = (
        await client.query(
          "SELECT country_id FROM game_players WHERE telegram_id=$1 AND approved=TRUE FOR UPDATE",
          [target],
        )
      ).rows[0];
      if (!player) throw new Error("بازیکن فعال پیدا نشد.");
      const weapon = (countryWeapons[player.country_id] || []).find((x) => x[0] === key);
      if (!weapon) throw new Error("این سلاح در فهرست تولید بومی کشور انتخاب‌شده نیست.");
      const costs = weaponResourceCosts(weapon);
      await spendResources(client, target, costs, "تولید " + weapon[1] + " از پنل وب");
      await client.query(
        "INSERT INTO game_weapon_stock(telegram_id,weapon_key,quantity,damaged) VALUES($1,$2,1,0) ON CONFLICT(telegram_id,weapon_key) DO UPDATE SET quantity=game_weapon_stock.quantity+1",
        [target, key],
      );
      await audit(client, actorId, "web_native_weapon_produced", target, { weaponKey: key, costs });
    } else if (action === "diplomacy.mission" || action === "diplomacy.embassy") {
      const player = positiveId(input.playerId),
        other = positiveId(input.otherId);
      if (player === other) throw new Error("کشور مقصد باید متفاوت باشد.");
      const both = (
        await client.query(
          "SELECT telegram_id FROM game_players WHERE telegram_id=ANY($1::bigint[]) AND approved=TRUE",
          [[player, other]],
        )
      ).rows;
      if (both.length !== 2) throw new Error("هر دو کشور باید بازیکن فعال داشته باشند.");
      if (action === "diplomacy.mission") {
        const costs = diplomacyResourceCosts.mission;
        await spendResources(client, player, costs, "اعزام هیئت دیپلماتیک از پنل وب");
        for (const [a, b] of [
          [player, other],
          [other, player],
        ])
          await client.query(
            "INSERT INTO game_relations(player_id,other_id,relation,trust) VALUES($1,$2,'neutral',5) ON CONFLICT(player_id,other_id) DO UPDATE SET trust=LEAST(100,game_relations.trust+5)",
            [a, b],
          );
        await client.query(
          "INSERT INTO game_diplomacy_log(player_id,other_id,event,details) VALUES($1,$2,'mission','هیئت دیپلماتیک از پنل وب اعزام شد')",
          [player, other],
        );
      } else {
        const costs = diplomacyResourceCosts.embassy;
        const embassy = (
          await client.query(
            "SELECT level FROM game_embassies WHERE player_id=$1 AND other_id=$2 FOR UPDATE",
            [player, other],
          )
        ).rows[0];
        const level = Number(embassy?.level || 0);
        if (level >= 3) throw new Error("سفارت به حداکثر سطح ۳ رسیده است.");
        await spendResources(client, player, costs, "ساخت یا ارتقای سفارت از پنل وب");
        await client.query(
          "INSERT INTO game_embassies(player_id,other_id,level) VALUES($1,$2,1) ON CONFLICT(player_id,other_id) DO UPDATE SET level=LEAST(3,game_embassies.level+1)",
          [player, other],
        );
        await client.query(
          "INSERT INTO game_relations(player_id,other_id,relation,trust) VALUES($1,$2,'neutral',8) ON CONFLICT(player_id,other_id) DO UPDATE SET trust=LEAST(100,game_relations.trust+8)",
          [player, other],
        );
        await client.query(
          "INSERT INTO game_diplomacy_log(player_id,other_id,event,details) VALUES($1,$2,'embassy',$3)",
          [player, other, "سفارت سطح " + (level + 1)],
        );
        result.level = level + 1;
      }
      await audit(
        client,
        actorId,
        action === "diplomacy.mission" ? "web_diplomatic_mission" : "web_embassy_upgraded",
        other,
        { playerId: player },
      );
    } else if (action === "strategic.exercise") {
      const target = positiveId(input.targetId);
      await client.query(
        "INSERT INTO game_maneuver_stats(owner_id) VALUES($1) ON CONFLICT(owner_id) DO NOTHING",
        [target],
      );
      const today = (
        await client.query(
          "SELECT readiness,maneuvers_today,last_maneuver_date FROM game_maneuver_stats WHERE owner_id=$1 FOR UPDATE",
          [target],
        )
      ).rows[0];
      const used =
        today?.last_maneuver_date &&
        new Date(today.last_maneuver_date).toISOString().slice(0, 10) ===
          new Date().toISOString().slice(0, 10)
          ? Number(today.maneuvers_today)
          : 0;
      if (used >= 1) throw new Error("سهمیه مانور امروز این کشور استفاده شده است.");
      const costs = strategicResourceCosts.exercise;
      await spendResources(client, target, costs, "اجرای مانور رزمی از پنل وب");
      await client.query(
        "UPDATE game_players SET morale=LEAST(100,morale+4),stability=LEAST(100,stability+2),legitimacy=LEAST(100,legitimacy+1) WHERE telegram_id=$1",
        [target],
      );
      await client.query(
        "UPDATE game_maneuver_stats SET readiness=LEAST(100,readiness+5),maneuvers_today=CASE WHEN last_maneuver_date=CURRENT_DATE THEN maneuvers_today+1 ELSE 1 END,last_maneuver_date=CURRENT_DATE WHERE owner_id=$1",
        [target],
      );
      const countryId = (
        await client.query("SELECT country_id FROM game_players WHERE telegram_id=$1", [target])
      ).rows[0]?.country_id;
      await client.query("INSERT INTO game_maneuver_history(owner_id,country_id) VALUES($1,$2)", [
        target,
        countryId,
      ]);
      await audit(client, actorId, "web_military_maneuver", target, { costs });
    } else if (action === "strategic.action") {
      const target = positiveId(input.targetId),
        type = String(input.type || "");
      const cfg = {
        intelligence: {
          costs: strategicResourceCosts.intelligence,
          updates: "technology=LEAST(100,technology+2)",
          description: "سازمان اطلاعات و امنیت ملی",
        },
        command: {
          costs: strategicResourceCosts.command,
          updates: "morale=LEAST(100,morale+3),legitimacy=LEAST(100,legitimacy+2)",
          description: "کادر فرماندهی و ستاد نظامی",
        },
        nuclear: {
          costs: strategicResourceCosts.nuclear,
          updates: "technology=LEAST(100,technology+3)",
          description: "برنامه راهبردی هسته‌ای",
        },
      }[type];
      if (!cfg) throw new Error("اقدام راهبردی معتبر نیست.");
      const current = (
        await client.query(
          "SELECT technology FROM game_players WHERE telegram_id=$1 AND approved=TRUE FOR UPDATE",
          [target],
        )
      ).rows[0];
      if (!current) throw new Error("بازیکن فعال پیدا نشد.");
      if (type === "nuclear" && Number(current.technology) < 20)
        throw new Error("برای برنامه هسته‌ای، فناوری کشور باید حداقل ۲۰ باشد.");
      await spendResources(client, target, cfg.costs, cfg.description + " از پنل وب");
      await client.query("UPDATE game_players SET " + cfg.updates + " WHERE telegram_id=$1", [
        target,
      ]);
      await audit(client, actorId, "web_strategic_action", target, { type, costs: cfg.costs });
    } else if (action === "strategic.naval.deploy") {
      const target = positiveId(input.targetId),
        zone = String(input.zone || "");
      if (
        !["دریای شمال", "دریای بالتیک", "مدیترانه", "اقیانوس اطلس", "اقیانوس آرام"].includes(zone)
      )
        throw new Error("منطقه دریایی معتبر نیست.");
      const active = Number(
        (
          await client.query(
            "SELECT COALESCE(SUM(units),0)::int AS n FROM game_naval_deployments WHERE owner_id=$1 AND status='active'",
            [target],
          )
        ).rows[0].n,
      );
      const player = (
        await client.query(
          "SELECT navy FROM game_players WHERE telegram_id=$1 AND approved=TRUE FOR UPDATE",
          [target],
        )
      ).rows[0];
      if (!player || Number(player.navy) - active < 1)
        throw new Error("ناوگان آزاد برای استقرار وجود ندارد.");
      await spendResources(
        client,
        target,
        strategicResourceCosts.navalPatrol,
        "گشت و استقرار ناوگان از پنل وب",
      );
      const deployment = (
        await client.query(
          "INSERT INTO game_naval_deployments(owner_id,zone,units) VALUES($1,$2,1) RETURNING id",
          [target, zone],
        )
      ).rows[0];
      await audit(client, actorId, "web_naval_deployment_created", target, {
        deploymentId: deployment.id,
        zone,
      });
      result.deploymentId = deployment.id;
    } else if (action === "strategic.base.create") {
      const target = positiveId(input.targetId),
        hostCountry = String(input.hostCountryId || "");
      if (!/^[a-z0-9_-]{2,40}$/.test(hostCountry)) throw new Error("شناسه کشور میزبان معتبر نیست.");
      const host = (
        await client.query(
          "SELECT telegram_id FROM game_players WHERE country_id=$1 AND approved=TRUE LIMIT 1",
          [hostCountry],
        )
      ).rows[0];
      if (!host) throw new Error("کشور میزبان بازیکن فعال ندارد.");
      const relation = (
        await client.query(
          "SELECT relation FROM game_relations WHERE player_id=$1 AND other_id=$2",
          [target, host.telegram_id],
        )
      ).rows[0]?.relation;
      const allied = relation === "alliance",
        costs = allied ? strategicResourceCosts.alliedBase : strategicResourceCosts.foreignBase;
      if (!allied && String(host.telegram_id) !== target)
        throw new Error(
          "برای پایگاه در کشور دیگر، ابتدا باید درخواست میزبانی از مسیر دیپلماسی تأیید شود.",
        );
      await spendResources(client, target, costs, "ساخت پایگاه راهبردی از پنل وب");
      const base = (
        await client.query(
          "INSERT INTO game_strategic_bases(owner_id,host_country_id,base_name) VALUES($1,$2,$3) RETURNING id",
          [target, hostCountry, allied ? "پایگاه مشترک" : "پایگاه عملیاتی"],
        )
      ).rows[0];
      await client.query(
        "INSERT INTO game_buildings(telegram_id,building_key,level) VALUES($1,'forward_base',1) ON CONFLICT(telegram_id,building_key) DO UPDATE SET level=game_buildings.level+1",
        [target],
      );
      await audit(client, actorId, "web_strategic_base_created", target, {
        baseId: base.id,
        hostCountry,
      });
      result.baseId = base.id;
    } else if (action === "market.trade") {
      const target = positiveId(input.targetId),
        kind = String(input.kind || ""),
        side = String(input.side || ""),
        symbol = String(input.symbol || "").toUpperCase();
      if (
        !["stock", "commodity"].includes(kind) ||
        !["buy", "sell"].includes(side) ||
        !/^[A-Z0-9_]{1,20}$/.test(symbol)
      )
        throw new Error("نوع معامله یا نماد معتبر نیست.");
      const qty = Math.round(finite(input.quantity, "تعداد", 1, 100000000));
      const table = kind === "stock" ? "game_stocks" : "game_commodities",
        holdings = kind === "stock" ? "game_stock_holdings" : "game_commodity_holdings",
        column = kind === "stock" ? "shares" : "units";
      const asset = (
        await client.query("SELECT price,name FROM " + table + " WHERE symbol=$1 FOR UPDATE", [
          symbol,
        ])
      ).rows[0];
      if (!asset) throw new Error("نماد بازار پیدا نشد.");
      const player = (
        await client.query(
          "SELECT treasury FROM game_players WHERE telegram_id=$1 AND approved=TRUE FOR UPDATE",
          [target],
        )
      ).rows[0];
      if (!player) throw new Error("بازیکن فعال پیدا نشد.");
      const total = Number(asset.price) * qty;
      if (side === "buy") {
        if (Number(player.treasury) < total) throw new Error("خزانه برای خرید کافی نیست.");
        await client.query("UPDATE game_players SET treasury=treasury-$2 WHERE telegram_id=$1", [
          target,
          total,
        ]);
        await client.query(
          "INSERT INTO " +
            holdings +
            "(telegram_id,symbol," +
            column +
            ") VALUES($1,$2,$3) ON CONFLICT(telegram_id,symbol) DO UPDATE SET " +
            column +
            "=" +
            holdings +
            "." +
            column +
            "+EXCLUDED." +
            column,
          [target, symbol, qty],
        );
      } else {
        const holding = (
          await client.query(
            "SELECT " +
              column +
              " FROM " +
              holdings +
              " WHERE telegram_id=$1 AND symbol=$2 FOR UPDATE",
            [target, symbol],
          )
        ).rows[0];
        if (!holding || Number(holding[column]) < qty)
          throw new Error("موجودی این دارایی برای فروش کافی نیست.");
        await client.query(
          "UPDATE " +
            holdings +
            " SET " +
            column +
            "=" +
            column +
            "-$3 WHERE telegram_id=$1 AND symbol=$2",
          [target, symbol, qty],
        );
        await client.query("UPDATE game_players SET treasury=treasury+$2 WHERE telegram_id=$1", [
          target,
          total,
        ]);
      }
      const balance = Number(
        (await client.query("SELECT treasury FROM game_players WHERE telegram_id=$1", [target]))
          .rows[0].treasury,
      );
      await client.query(
        "INSERT INTO game_ledger(telegram_id,description,amount,balance) VALUES($1,$2,$3,$4)",
        [
          target,
          (side === "buy" ? "خرید " : "فروش ") + asset.name,
          side === "buy" ? -total : total,
          balance,
        ],
      );
      await audit(client, actorId, "web_market_trade", target, {
        kind,
        side,
        symbol,
        quantity: qty,
        total,
      });
      result = { ok: true, total, balance };
    } else if (action === "market.order.create") {
      const seller = positiveId(input.targetId),
        kind = String(input.kind || ""),
        symbol = String(input.symbol || "").toUpperCase();
      if (!["stock", "commodity"].includes(kind) || !/^[A-Z0-9_]{1,20}$/.test(symbol))
        throw new Error("بازار یا نماد معتبر نیست.");
      const quantity = Math.round(finite(input.quantity, "تعداد", 1, 100000000)),
        unitPrice = Math.round(finite(input.unitPrice, "قیمت واحد", 1, 1e12));
      const holdings = kind === "stock" ? "game_stock_holdings" : "game_commodity_holdings",
        column = kind === "stock" ? "shares" : "units";
      const holding = (
        await client.query(
          "SELECT " +
            column +
            " FROM " +
            holdings +
            " WHERE telegram_id=$1 AND symbol=$2 FOR UPDATE",
          [seller, symbol],
        )
      ).rows[0];
      if (!holding || Number(holding[column]) < quantity)
        throw new Error("موجودی دارایی برای عرضه کافی نیست.");
      await client.query(
        "UPDATE " +
          holdings +
          " SET " +
          column +
          "=" +
          column +
          "-$3 WHERE telegram_id=$1 AND symbol=$2",
        [seller, symbol, quantity],
      );
      const order = (
        await client.query(
          "INSERT INTO game_exchange_orders(seller_id,asset_type,symbol,quantity,unit_price) VALUES($1,$2,$3,$4,$5) RETURNING id",
          [seller, kind, symbol, quantity, unitPrice],
        )
      ).rows[0];
      await audit(client, actorId, "web_exchange_order_created", seller, {
        orderId: order.id,
        kind,
        symbol,
        quantity,
        unitPrice,
      });
      result.orderId = order.id;
    } else if (action === "market.order.buy") {
      const buyerId = positiveId(input.targetId),
        orderId = finite(input.orderId, "شناسه سفارش", 1, Number.MAX_SAFE_INTEGER);
      const order = (
        await client.query(
          "SELECT * FROM game_exchange_orders WHERE id=$1 AND status='open' FOR UPDATE",
          [orderId],
        )
      ).rows[0];
      if (!order || String(order.seller_id) === buyerId)
        throw new Error("سفارش باز پیدا نشد یا خریدار نمی‌تواند سفارش خودش را بخرد.");
      const total = Number(order.quantity) * Number(order.unit_price);
      const buyer = (
        await client.query(
          "SELECT treasury FROM game_players WHERE telegram_id=$1 AND approved=TRUE FOR UPDATE",
          [buyerId],
        )
      ).rows[0];
      const seller = (
        await client.query("SELECT treasury FROM game_players WHERE telegram_id=$1 FOR UPDATE", [
          order.seller_id,
        ])
      ).rows[0];
      if (!buyer || !seller || Number(buyer.treasury) < total)
        throw new Error("خزانه خریدار برای اجرای سفارش کافی نیست.");
      await client.query("UPDATE game_players SET treasury=treasury-$2 WHERE telegram_id=$1", [
        buyerId,
        total,
      ]);
      await client.query("UPDATE game_players SET treasury=treasury+$2 WHERE telegram_id=$1", [
        order.seller_id,
        total,
      ]);
      const holdings =
          order.asset_type === "stock" ? "game_stock_holdings" : "game_commodity_holdings",
        column = order.asset_type === "stock" ? "shares" : "units";
      await client.query(
        "INSERT INTO " +
          holdings +
          "(telegram_id,symbol," +
          column +
          ") VALUES($1,$2,$3) ON CONFLICT(telegram_id,symbol) DO UPDATE SET " +
          column +
          "=" +
          holdings +
          "." +
          column +
          "+EXCLUDED." +
          column,
        [buyerId, order.symbol, order.quantity],
      );
      await client.query("UPDATE game_exchange_orders SET status='sold' WHERE id=$1", [orderId]);
      await client.query(
        "INSERT INTO game_ledger(telegram_id,description,amount,balance) VALUES($1,$2,$3,$4)",
        [buyerId, "خرید سفارش بازار " + order.symbol, -total, Number(buyer.treasury) - total],
      );
      await client.query(
        "INSERT INTO game_ledger(telegram_id,description,amount,balance) VALUES($1,$2,$3,$4)",
        [
          order.seller_id,
          "فروش سفارش بازار " + order.symbol,
          total,
          Number(seller.treasury) + total,
        ],
      );
      await audit(client, actorId, "web_exchange_order_bought", buyerId, {
        orderId,
        sellerId: order.seller_id,
        total,
      });
      result = { ok: true, total };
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
    } else if (action === "settings.maintenance") {
      const enabled =
        input.enabled === true ||
        input.enabled === "true" ||
        input.enabled === 1 ||
        input.enabled === "1";
      if (!maintenance || typeof maintenance !== "object")
        throw new Error("وضعیت نگهداری در دسترس نیست.");
      maintenance.on = enabled;
      await audit(client, actorId, "web_maintenance_mode_changed", null, { enabled });
    } else if (action === "chat.set_news") {
      const chatId = String(input.chatId || "");
      if (!/^-?\\d{5,20}$/.test(chatId)) throw new Error("شناسه کانال خبری معتبر نیست.");
      const target = (
        await client.query(
          "SELECT chat_id,title,chat_type,enabled FROM game_managed_chats WHERE chat_id=$1 FOR UPDATE",
          [chatId],
        )
      ).rows[0];
      if (!target || target.chat_type !== "channel" || !target.enabled)
        throw new Error("فقط یک کانال فعال و ثبت‌شده می‌تواند کانال خبری باشد.");
      await client.query(
        "UPDATE game_managed_chats SET is_news_channel=FALSE WHERE is_news_channel=TRUE",
      );
      await client.query(
        "UPDATE game_managed_chats SET is_news_channel=TRUE,updated_at=NOW() WHERE chat_id=$1",
        [chatId],
      );
      await audit(client, actorId, "web_news_channel_selected", null, {
        chatId,
        title: target.title,
      });
      result = { ...result, newsChannel: target.title };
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
          (field === "enabled"
            ? ",is_news_channel=CASE WHEN enabled=TRUE THEN FALSE ELSE is_news_channel END"
            : "") +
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
      if (!bot?.api) throw new Error("ارتباط ربات با تلگرام در دسترس نیست.");
      let chatInfo;
      try {
        chatInfo = await bot.api.getChat(chatId);
      } catch {
        throw new Error("ربات به این کانال یا گروه دسترسی ندارد؛ ابتدا ربات را اضافه و مدیر کنید.");
      }
      const actualTitle = String(chatInfo.title || chatInfo.username || title).slice(0, 150);
      const actualType =
        chatInfo.type === "channel"
          ? "channel"
          : chatInfo.type === "supergroup"
            ? "supergroup"
            : "group";
      await client.query(
        "INSERT INTO game_managed_chats(chat_id,title,chat_type,added_by) VALUES($1,$2,$3,$4) ON CONFLICT(chat_id) DO UPDATE SET title=EXCLUDED.title,chat_type=EXCLUDED.chat_type,enabled=TRUE,updated_at=NOW()",
        [chatId, actualTitle, actualType, actorId],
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
          "SELECT chat_id,title FROM game_managed_chats WHERE enabled=TRUE AND is_news_channel=TRUE AND chat_type='channel' ORDER BY title",
        )
      ).rows;
      if (!chats.length)
        throw new Error("ابتدا در تنظیمات ربات یک کانال فعال را به‌عنوان کانال خبری تعیین کنید.");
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
