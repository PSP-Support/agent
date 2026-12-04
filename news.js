export const escapeNewsHtml = (value) =>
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

export function formatImperialNews({ heading, body }) {
  return (
    "<b>♛ شاه شاهان ♛</b>\n" +
    "<i>GAZETTE IMPÉRIALE · 1914</i>\n" +
    "━━━━━━━━━━━━━━━━━━\n\n" +
    "<b>📜 " +
    escapeNewsHtml(heading) +
    "</b>\n" +
    "━━━━━━━━━━━━━━━━━━\n\n" +
    body +
    "\n\n━━━━━━━━━━━━━━━━━━\n" +
    "<b>🏛️ دیوان سلطنتی شاه شاهان</b>\n" +
    "<i>🌐 سازمان بین‌الملل · بخش اخبار رسمی</i>\n" +
    "<i>KING OF KINGS · OFFICIAL IMPERIAL NEWS</i>"
  );
}

export async function publishNewsEvent(bot, pool, { heading, body }) {
  let target;
  try {
    target = (
      await pool.query(
        "SELECT chat_id,title FROM game_managed_chats WHERE enabled=TRUE AND is_news_channel=TRUE AND chat_type='channel' LIMIT 1",
      )
    ).rows[0];
  } catch (error) {
    console.warn("News channel lookup failed:", error?.message || error);
    return false;
  }
  if (!target) {
    console.warn("News event not published: no active news channel is configured.");
    return false;
  }
  const message = formatImperialNews({ heading, body });
  try {
    await bot.api.sendMessage(target.chat_id, message, {
      parse_mode: "HTML",
      link_preview_options: { is_disabled: true },
    });
    return true;
  } catch (error) {
    console.warn("News event publication failed:", target.chat_id, error?.message || error);
    return false;
  }
}
