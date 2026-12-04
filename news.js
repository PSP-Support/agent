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
  const message =
    "<b>♛ شاه شاهان</b>\n" +
    "━━━━━━━━━━━━━━━━━━\n" +
    "<b>" +
    escapeNewsHtml(heading) +
    "</b>\n\n" +
    body +
    "\n\n━━━━━━━━━━━━━━━━━━\n" +
    "<i>دیوان عالی سازمان بین‌الملل · سال ۱۹۱۴</i>";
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
