const CATEGORY_META = {
  activity: [
    "🎭 فعالیت و نقش‌آفرینی",
    "تعداد اقدامات ثبت‌شده، رویدادهای دیپلماتیک، مانورها، نبردها و معاملات",
  ],
  governance: ["🏛 ثبات و حکمرانی", "میانگین وضعیت ثبات و مشروعیت کشور"],
  diplomacy: [
    "🤝 دیپلماسی و تجارت",
    "رویدادهای دیپلماتیک، قراردادهای تکمیل‌شده، معاملات و ارتقای سفارت",
  ],
  development: [
    "🎯 توسعه و اهداف راهبردی",
    "رشد فناوری، زیرساخت، صنعت، کشاورزی، آموزش، سلامت و ساختمان‌ها در همین فصل",
  ],
  defense: ["🛡 قدرت و آمادگی دفاعی", "افزایش نیروها و تجهیزات و آمادگی مانور"],
  economy: ["💰 اقتصاد و توسعه", "تغییر خزانه و فعالیت اقتصادی ثبت‌شده در دوره فصل"],
  operations: ["⚔️ عملکرد عملیاتی", "نبردها و مانورهای ثبت‌شده در همین فصل"],
  total: ["🏆 امتیاز نهایی فصل", "میانگین وزنی هفت شاخص فصل"],
};

const safe = (value) =>
  String(value ?? "—").replace(
    /[&<>"]/g,
    (ch) =>
      ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
      })[ch],
  );
const number = (value) => Number(value || 0);
const dateFa = (value) =>
  value
    ? new Intl.DateTimeFormat("fa-IR", {
        dateStyle: "medium",
        timeStyle: "short",
        timeZone: "Asia/Tehran",
      }).format(new Date(value))
    : "—";

function percentileScores(players, key) {
  const values = players.map((player) => number(player.raw[key]));
  return players.map((player, index) => {
    const value = values[index];
    const greater = values.filter((other) => other > value).length;
    const equal = values.filter((other) => other === value).length;
    const averageRank = greater + (equal + 1) / 2;
    const score =
      players.length <= 1 ? 100 : (100 * (players.length - averageRank)) / (players.length - 1);
    return Math.max(0, Math.min(100, score));
  });
}

export async function ensureSeasonPlayers(db, seasonId) {
  const sql =
    "INSERT INTO game_season_players(season_id,telegram_id,player_name,username,country_id,joined_at,baseline) " +
    "SELECT $1,p.telegram_id,p.display_name,p.username,p.country_id,NOW(), " +
    "jsonb_build_object('treasury',COALESCE(p.treasury,0),'stability',COALESCE(p.stability,0)," +
    "'legitimacy',COALESCE(p.legitimacy,0),'industry',COALESCE(p.industry,0),'agriculture',COALESCE(p.agriculture,0)," +
    "'technology',COALESCE(p.technology,0),'infrastructure',COALESCE(p.infrastructure,0),'education',COALESCE(p.education,0)," +
    "'health',COALESCE(p.health,0),'army',COALESCE(p.army,0),'navy',COALESCE(p.navy,0)," +
    "'air_force',COALESCE(p.air_force,0),'air_defense',COALESCE(p.air_defense,0)," +
    "'building_levels',COALESCE((SELECT SUM(b.level) FROM game_buildings b WHERE b.telegram_id=p.telegram_id),0)," +
    "'weapon_units',COALESCE((SELECT SUM(w.quantity) FROM game_weapon_stock w WHERE w.telegram_id=p.telegram_id),0)," +
    "'embassy_levels',COALESCE((SELECT SUM(e.level) FROM game_embassies e WHERE e.player_id=p.telegram_id),0)) " +
    "FROM game_players p WHERE p.approved=TRUE AND p.country_id IS NOT NULL AND COALESCE(p.country_removed,FALSE)=FALSE " +
    "ON CONFLICT(season_id,telegram_id) DO NOTHING";
  await db.query(sql, [seasonId]);
}

export async function calculateSeasonScores(db, season) {
  await ensureSeasonPlayers(db, season.id);
  const sql =
    "SELECT sp.telegram_id,sp.player_name,sp.username,sp.country_id,sp.baseline,sp.joined_at, " +
    "p.treasury,p.stability,p.legitimacy,p.industry,p.agriculture,p.technology,p.infrastructure,p.education,p.health, " +
    "p.army,p.navy,p.air_force,p.air_defense, " +
    "COALESCE((SELECT SUM(b.level) FROM game_buildings b WHERE b.telegram_id=p.telegram_id),0) AS building_levels, " +
    "COALESCE((SELECT SUM(w.quantity) FROM game_weapon_stock w WHERE w.telegram_id=p.telegram_id),0) AS weapon_units, " +
    "COALESCE((SELECT SUM(e.level) FROM game_embassies e WHERE e.player_id=p.telegram_id),0) AS embassy_levels, " +
    "COALESCE((SELECT ms.readiness FROM game_maneuver_stats ms WHERE ms.owner_id=p.telegram_id),0) AS readiness, " +
    "(SELECT COUNT(*) FROM game_ledger l WHERE l.telegram_id=p.telegram_id AND l.created_at>=GREATEST($2::timestamptz,sp.joined_at)) AS ledger_count, " +
    "(SELECT COUNT(*) FROM game_diplomacy_log d WHERE d.player_id=p.telegram_id AND d.created_at>=GREATEST($2::timestamptz,sp.joined_at)) AS diplomacy_count, " +
    "(SELECT COUNT(*) FROM game_trade_contracts c WHERE (c.proposer_id=p.telegram_id OR c.recipient_id=p.telegram_id) AND c.status='completed' AND c.created_at>=GREATEST($2::timestamptz,sp.joined_at)) AS contracts_count, " +
    "(SELECT COUNT(*) FROM game_trade t WHERE (t.seller_id=p.telegram_id OR t.buyer_id=p.telegram_id) AND t.status='sold' AND t.created_at>=GREATEST($2::timestamptz,sp.joined_at)) AS trade_count, " +
    "(SELECT COUNT(*) FROM game_battles b WHERE (b.attacker_id=p.telegram_id OR b.defender_id=p.telegram_id) AND b.created_at>=GREATEST($2::timestamptz,sp.joined_at)) AS battle_count, " +
    "(SELECT COUNT(*) FROM game_maneuver_history m WHERE m.owner_id=p.telegram_id AND m.created_at>=GREATEST($2::timestamptz,sp.joined_at)) AS maneuver_count " +
    "FROM game_season_players sp JOIN game_players p ON p.telegram_id=sp.telegram_id WHERE sp.season_id=$1 ORDER BY sp.player_name";
  const result = await db.query(sql, [season.id, season.starts_at]);
  const players = result.rows.map((row) => {
    const base = row.baseline || {};
    const delta = (field) => number(row[field]) - number(base[field]);
    const buildingDelta = number(row.building_levels) - number(base.building_levels);
    const weaponDelta = number(row.weapon_units) - number(base.weapon_units);
    const embassyDelta = number(row.embassy_levels) - number(base.embassy_levels);
    const ledger = number(row.ledger_count),
      diplomacy = number(row.diplomacy_count);
    const contracts = number(row.contracts_count),
      trades = number(row.trade_count);
    const battles = number(row.battle_count),
      maneuvers = number(row.maneuver_count);
    const forceDelta = ["army", "navy", "air_force", "air_defense"].reduce(
      (sum, field) => sum + Math.max(0, delta(field)),
      0,
    );
    const developmentDelta = [
      "industry",
      "agriculture",
      "technology",
      "infrastructure",
      "education",
      "health",
    ].reduce((sum, field) => sum + Math.max(0, delta(field)), 0);
    return {
      ...row,
      raw: {
        activity: ledger + diplomacy * 2 + contracts * 2 + trades + battles * 3 + maneuvers * 2,
        governance: number(row.stability) + number(row.legitimacy),
        diplomacy: diplomacy + contracts * 4 + trades * 2 + Math.max(0, embassyDelta) * 2,
        development: developmentDelta + Math.max(0, buildingDelta) * 2,
        defense: forceDelta + Math.max(0, weaponDelta) * 2 + number(row.readiness) / 2,
        economy: delta("treasury") / 1000000 + contracts + trades,
        operations: battles * 3 + maneuvers * 2,
      },
    };
  });
  const keys = [
    "activity",
    "governance",
    "diplomacy",
    "development",
    "defense",
    "economy",
    "operations",
  ];
  for (const key of keys) {
    const scores = percentileScores(players, key);
    players.forEach((player, index) => {
      player.scores = player.scores || {};
      player.scores[key] = Number(scores[index].toFixed(1));
    });
  }
  players.forEach((player) => {
    player.total_score = Number(
      (keys.reduce((sum, key) => sum + number(player.scores[key]), 0) / keys.length).toFixed(1),
    );
    player.scores.total = player.total_score;
  });
  players.sort(
    (a, b) => b.total_score - a.total_score || a.player_name.localeCompare(b.player_name, "fa"),
  );
  let previousScore = null,
    previousRank = 0;
  players.forEach((player, index) => {
    if (previousScore === player.total_score) player.rank = previousRank;
    else {
      player.rank = index + 1;
      previousRank = player.rank;
      previousScore = player.total_score;
    }
  });
  return players;
}

function categoryKeyboard(seasonId, K) {
  return K([
    [{ text: "🏆 رتبه نهایی فصل", callback_data: "season:rank:total:" + seasonId }],
    [{ text: "🎭 فعالیت و رول‌پلی", callback_data: "season:rank:activity:" + seasonId }],
    [{ text: "🏛 ثبات و حکمرانی", callback_data: "season:rank:governance:" + seasonId }],
    [{ text: "🤝 دیپلماسی و تجارت", callback_data: "season:rank:diplomacy:" + seasonId }],
    [{ text: "🎯 توسعه و اهداف", callback_data: "season:rank:development:" + seasonId }],
    [{ text: "🛡 قدرت دفاعی", callback_data: "season:rank:defense:" + seasonId }],
    [{ text: "💰 اقتصاد و توسعه", callback_data: "season:rank:economy:" + seasonId }],
    [{ text: "⚔️ عملکرد عملیاتی", callback_data: "season:rank:operations:" + seasonId }],
    [{ text: "↩️ مدیریت فصل‌ها", callback_data: "season:home" }],
  ]);
}

export function registerSeasonHandlers({
  bot,
  pool,
  internationalAllowed,
  edit,
  K,
  country,
  gameChannelId = null,
}) {
  const showHome = async (ctx) => {
    const active = (
      await pool.query("SELECT * FROM game_seasons WHERE status='active' ORDER BY id DESC LIMIT 1")
    ).rows[0];
    const archiveCount = Number(
      (await pool.query("SELECT COUNT(*)::int AS n FROM game_seasons WHERE status='finished'"))
        .rows[0]?.n || 0,
    );
    const rows = [];
    if (active) {
      rows.push([
        { text: "📊 مشاهده رتبه‌بندی زنده", callback_data: "season:rankings:" + active.id },
      ]);
      rows.push([
        { text: "🏁 پایان فصل و ثبت نتایج", callback_data: "season:finish:" + active.id },
      ]);
    } else rows.push([{ text: "🆕 آغاز فصل جدید", callback_data: "season:start" }]);
    rows.push([
      { text: "🏅 آرشیو افتخارات و فصل‌ها · " + archiveCount, callback_data: "season:archive" },
    ]);
    rows.push([{ text: "↩️ سازمان بین‌الملل", callback_data: "intlhome" }]);
    const message = active
      ? "<b>🏆 مدیریت فصل‌ها</b>\n\n🟢 فصل فعال: <b>" +
        safe(active.name) +
        "</b>\n🗓 آغاز: " +
        dateFa(active.starts_at) +
        "\n\nامتیازها در طول فصل از روی فعالیت‌ها و تغییرات واقعی بازی محاسبه می‌شوند.\nبا پایان فصل فقط امتیازها و رتبه‌ها ثبت می‌شوند؛ خزانه، ارتش، ساختمان‌ها، منابع و کشور بازیکنان دست‌نخورده می‌ماند."
      : "<b>🏆 مدیریت فصل‌ها</b>\n\nاکنون فصل فعالی وجود ندارد.\nبا آغاز فصل، از وضعیت فعلی کشورها یک خط پایه ثبت می‌شود. در پایان فصل فقط امتیازها آرشیو می‌شوند و هیچ دارایی یا کشوری بازنشانی نخواهد شد.";
    await edit(ctx, message, K(rows));
  };

  bot.callbackQuery(/^season:home$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    if (!(await internationalAllowed(ctx))) return;
    await showHome(ctx);
  });

  bot.callbackQuery(/^season:start$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    if (!(await internationalAllowed(ctx))) return;
    const active = (await pool.query("SELECT id FROM game_seasons WHERE status='active' LIMIT 1"))
      .rows[0];
    if (active)
      return edit(
        ctx,
        "یک فصل هنوز فعال است؛ ابتدا آن را به پایان برسانید.",
        K([[{ text: "↩️ بازگشت", callback_data: "season:home" }]]),
      );
    const count =
      Number((await pool.query("SELECT COUNT(*)::int AS n FROM game_seasons")).rows[0]?.n || 0) + 1;
    await edit(
      ctx,
      "<b>🆕 آغاز فصل " +
        count +
        "</b>\n\nبا تأیید، وضعیت فعلی کشورها به‌عنوان خط پایه ثبت می‌شود. هیچ دارایی یا پیشرفتی تغییر نمی‌کند.\n\nآیا فصل جدید آغاز شود؟",
      K([
        [{ text: "✅ آغاز فصل " + count, callback_data: "season:start:confirm" }],
        [{ text: "↩️ انصراف", callback_data: "season:home" }],
      ]),
    );
  });

  bot.callbackQuery(/^season:start:confirm$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    if (!(await internationalAllowed(ctx))) return;
    const client = await pool.connect();
    let season;
    try {
      await client.query("BEGIN");
      const active = (
        await client.query("SELECT id FROM game_seasons WHERE status='active' LIMIT 1")
      ).rows[0];
      if (active) throw new Error("یک فصل هم‌اکنون فعال است.");
      const count =
        Number(
          (await client.query("SELECT COUNT(*)::int AS n FROM game_seasons")).rows[0]?.n || 0,
        ) + 1;
      season = (
        await client.query(
          "INSERT INTO game_seasons(name,status,created_by) VALUES($1,'active',$2) RETURNING *",
          ["فصل " + count, ctx.from.id],
        )
      ).rows[0];
      await ensureSeasonPlayers(client, season.id);
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      return edit(
        ctx,
        "❌ آغاز فصل انجام نشد: " + safe(error.message),
        K([[{ text: "↩️ بازگشت", callback_data: "season:home" }]]),
      );
    } finally {
      client.release();
    }
    if (gameChannelId) {
      try {
        await bot.api.sendMessage(
          gameChannelId,
          "🏆 فصل جدید شاه شاهان آغاز شد: " +
            season.name +
            "\nاز امروز رقابت برای افتخارات فصل شروع شده است.",
        );
      } catch (error) {
        console.warn("Season start announcement failed:", error.message);
      }
    }
    const count = (
      await pool.query("SELECT COUNT(*)::int AS n FROM game_season_players WHERE season_id=$1", [
        season.id,
      ])
    ).rows[0].n;
    await edit(
      ctx,
      "✅ <b>" +
        safe(season.name) +
        " آغاز شد.</b>\n\nبرای " +
        count +
        " بازیکن خط پایه ثبت شد.\nتمام کشورها، خزانه‌ها، نیروها و دارایی‌ها بدون تغییر باقی ماندند.",
      K([
        [{ text: "📊 رتبه‌بندی فصل", callback_data: "season:rankings:" + season.id }],
        [{ text: "↩️ مدیریت فصل‌ها", callback_data: "season:home" }],
      ]),
    );
  });

  bot.callbackQuery(/^season:finish:(\d+)$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    if (!(await internationalAllowed(ctx))) return;
    const season = (
      await pool.query("SELECT * FROM game_seasons WHERE id=$1 AND status='active'", [ctx.match[1]])
    ).rows[0];
    if (!season)
      return edit(
        ctx,
        "فصل فعال پیدا نشد.",
        K([[{ text: "↩️ بازگشت", callback_data: "season:home" }]]),
      );
    await edit(
      ctx,
      "<b>🏁 پایان " +
        safe(season.name) +
        "</b>\n\nبا تأیید، جدول‌های نهایی محاسبه و برای همیشه در آرشیو ثبت می‌شوند. پس از پایان، امتیازها دیگر تغییر نمی‌کنند.\n\nکشورها، خزانه، ارتش، ساختمان‌ها و منابع بازیکنان بازنشانی نمی‌شوند.\n\nآیا فصل بسته شود؟",
      K([
        [{ text: "🏁 بله، ثبت نتایج نهایی", callback_data: "season:finish:confirm:" + season.id }],
        [{ text: "↩️ بازگشت", callback_data: "season:home" }],
      ]),
    );
  });

  bot.callbackQuery(/^season:finish:confirm:(\d+)$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    if (!(await internationalAllowed(ctx))) return;
    const client = await pool.connect();
    let season,
      players = [];
    try {
      await client.query("BEGIN");
      season = (
        await client.query(
          "SELECT * FROM game_seasons WHERE id=$1 AND status='active' FOR UPDATE",
          [ctx.match[1]],
        )
      ).rows[0];
      if (!season) throw new Error("فصل فعال پیدا نشد.");
      players = await calculateSeasonScores(client, season);
      for (const player of players) {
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
      }
      await client.query(
        "UPDATE game_seasons SET status='finished',ends_at=NOW(),finished_at=NOW() WHERE id=$1",
        [season.id],
      );
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      return edit(
        ctx,
        "❌ ثبت نتایج نهایی ناموفق بود: " + safe(error.message),
        K([[{ text: "↩️ مدیریت فصل‌ها", callback_data: "season:home" }]]),
      );
    } finally {
      client.release();
    }
    const top =
      players
        .slice(0, 10)
        .map((player, index) => {
          const medal =
            index === 0 ? "🥇" : index === 1 ? "🥈" : index === 2 ? "🥉" : String(index + 1) + ".";
          return (
            medal +
            " " +
            safe(player.player_name) +
            " — " +
            player.total_score.toFixed(1) +
            " از ۱۰۰"
          );
        })
        .join("\n") || "بازیکنی در این فصل ثبت نشده است.";
    const awardKeys = [
      "activity",
      "governance",
      "diplomacy",
      "development",
      "defense",
      "economy",
      "operations",
    ];
    const categoryWinners = awardKeys
      .map((key) => {
        const winner = players
          .slice()
          .sort((a, b) => number(b.scores[key]) - number(a.scores[key]))[0];
        return winner
          ? CATEGORY_META[key][0] +
              ": " +
              safe(winner.player_name) +
              " · " +
              number(winner.scores[key]).toFixed(1)
          : null;
      })
      .filter(Boolean)
      .join("\n");
    const resultText =
      "🏆 نتایج نهایی " +
      season.name +
      " در شاه شاهان\n\n🏅 ده نفر برتر فصل\n" +
      top +
      (categoryWinners ? "\n\n🎖 قهرمانان شاخص‌ها\n" + categoryWinners : "") +
      "\n\nافتخارات این فصل در آرشیو بازی ثبت شد. دارایی‌ها و کشورها حفظ شدند؛ فصل بعدی به‌زودی آغاز می‌شود.";
    if (gameChannelId) {
      try {
        await bot.api.sendMessage(gameChannelId, resultText);
      } catch (error) {
        console.warn("Season result announcement failed:", error.message);
      }
    }
    await edit(
      ctx,
      "<b>🏆 نتایج " +
        safe(season.name) +
        " ثبت شد.</b>\n\n" +
        top +
        (categoryWinners ? "\n\n🎖 قهرمانان شاخص‌ها\n" + categoryWinners : "") +
        "\n\nامتیازها قفل شدند و در آرشیو باقی می‌مانند. دارایی‌ها و کشورها بدون تغییر حفظ شدند.",
      K([
        [{ text: "📊 مشاهده رتبه‌بندی نهایی", callback_data: "season:rankings:" + season.id }],
        [{ text: "🏅 آرشیو فصل‌ها", callback_data: "season:archive" }],
        [{ text: "↩️ مدیریت فصل‌ها", callback_data: "season:home" }],
      ]),
    );
  });

  bot.callbackQuery(/^season:rankings:(\d+)$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    if (!(await internationalAllowed(ctx))) return;
    const season = (await pool.query("SELECT * FROM game_seasons WHERE id=$1", [ctx.match[1]]))
      .rows[0];
    if (!season)
      return edit(ctx, "فصل پیدا نشد.", K([[{ text: "↩️ بازگشت", callback_data: "season:home" }]]));
    await edit(
      ctx,
      "<b>📊 جدول‌های رقابتی — " +
        safe(season.name) +
        "</b>\n\nهر شاخص جدول مستقل دارد و امتیازها از صفر تا ۱۰۰ نمایش داده می‌شوند.\nشاخص نهایی از میانگین هفت شاخص ساخته می‌شود.",
      categoryKeyboard(season.id, K),
    );
  });

  bot.callbackQuery(
    /^season:rank:(activity|governance|diplomacy|development|defense|economy|operations|total):(\d+)$/,
    async (ctx) => {
      await ctx.answerCallbackQuery();
      if (!(await internationalAllowed(ctx))) return;
      const key = ctx.match[1];
      const season = (await pool.query("SELECT * FROM game_seasons WHERE id=$1", [ctx.match[2]]))
        .rows[0];
      if (!season)
        return edit(
          ctx,
          "فصل پیدا نشد.",
          K([[{ text: "↩️ بازگشت", callback_data: "season:home" }]]),
        );
      let players;
      if (season.status === "active") players = await calculateSeasonScores(pool, season);
      else {
        const rows = await pool.query(
          "SELECT * FROM game_season_players WHERE season_id=$1 AND snapshot_at IS NOT NULL ORDER BY rank NULLS LAST,player_name",
          [season.id],
        );
        players = rows.rows.map((row) => ({
          ...row,
          scores: row.scores || {},
          total_score: number(row.total_score),
          rank: row.rank,
        }));
      }
      const meta = CATEGORY_META[key];
      const ordered = players
        .slice()
        .sort(
          (a, b) =>
            number(b.scores[key]) - number(a.scores[key]) || number(a.rank) - number(b.rank),
        );
      const top = ordered.slice(0, 10);
      const body = top.length
        ? top.map((player, index) => {
            const countryName =
              country?.(player.country_id)?.[1] || player.country_id || "بدون کشور";
            const medal =
              index === 0
                ? "🥇"
                : index === 1
                  ? "🥈"
                  : index === 2
                    ? "🥉"
                    : String(index + 1) + ".";
            return [
              {
                text:
                  medal +
                  " " +
                  player.player_name +
                  " · " +
                  countryName +
                  " · " +
                  number(player.scores[key]).toFixed(1),
                callback_data: "season:player:" + season.id + ":" + player.telegram_id,
              },
            ];
          })
        : [[{ text: "هنوز بازیکنی برای رتبه‌بندی ثبت نشده است", callback_data: "noop" }]];
      const description =
        "<b>" +
        meta[0] +
        " — " +
        safe(season.name) +
        "</b>\n\n" +
        safe(meta[1]) +
        "\n\nامتیازها نسبی‌اند: رتبه هر بازیکن بر اساس عملکرد ثبت‌شده در همین فصل و مقایسه با سایر بازیکنان محاسبه می‌شود.";
      if (top.length)
        body.push([{ text: "↩️ سایر شاخص‌ها", callback_data: "season:rankings:" + season.id }]);
      body.push([{ text: "↩️ مدیریت فصل‌ها", callback_data: "season:home" }]);
      await edit(ctx, description, K(body));
    },
  );

  bot.callbackQuery(/^season:player:(\d+):(\d+)$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    if (!(await internationalAllowed(ctx))) return;
    const row = (
      await pool.query("SELECT * FROM game_season_players WHERE season_id=$1 AND telegram_id=$2", [
        ctx.match[1],
        ctx.match[2],
      ])
    ).rows[0];
    if (!row)
      return edit(
        ctx,
        "اطلاعات این بازیکن در فصل پیدا نشد.",
        K([[{ text: "↩️ بازگشت", callback_data: "season:home" }]]),
      );
    const season = (await pool.query("SELECT name FROM game_seasons WHERE id=$1", [row.season_id]))
      .rows[0];
    const scores = row.scores || {};
    const scoreText = Object.entries(CATEGORY_META)
      .map(
        ([key, meta]) =>
          meta[0] + ": " + (scores[key] == null ? "در حال محاسبه" : number(scores[key]).toFixed(1)),
      )
      .join("\n");
    await edit(
      ctx,
      "<b>👤 کارنامه بازیکن — " +
        safe(row.player_name) +
        "</b>\n\n🏆 " +
        safe(season?.name) +
        "\n🌍 کشور: " +
        safe(country?.(row.country_id)?.[1] || row.country_id) +
        "\n🆔 شناسه تلگرام: <code>" +
        safe(row.telegram_id) +
        "</code>\n🔗 نام کاربری: " +
        safe(row.username ? "@" + row.username : "ثبت نشده") +
        "\n🥇 رتبه نهایی: " +
        (row.rank || "در حال محاسبه") +
        "\n\n" +
        scoreText,
      K([[{ text: "↩️ بازگشت به رتبه‌بندی", callback_data: "season:rankings:" + row.season_id }]]),
    );
  });

  bot.callbackQuery(/^season:archive$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    if (!(await internationalAllowed(ctx))) return;
    const rows = (
      await pool.query(
        "SELECT id,name,starts_at,finished_at FROM game_seasons WHERE status='finished' ORDER BY id DESC LIMIT 20",
      )
    ).rows;
    const keyboard = rows.map((row) => [
      {
        text: "🏆 " + row.name + " · " + dateFa(row.finished_at),
        callback_data: "season:rankings:" + row.id,
      },
    ]);
    if (!keyboard.length)
      keyboard.push([{ text: "هنوز فصلی به پایان نرسیده است", callback_data: "noop" }]);
    keyboard.push([{ text: "↩️ مدیریت فصل‌ها", callback_data: "season:home" }]);
    await edit(
      ctx,
      "<b>🏅 آرشیو افتخارات</b>\n\nفصل‌های پایان‌یافته و رتبه‌بندی‌های قطعی بازیکنان:",
      K(keyboard),
    );
  });
}
