// Tells Telegram where to send updates. Run once after the first deploy:
//   node --env-file=.env scripts/set-webhook.mjs
// Needs BOT_TOKEN, WEBHOOK_SECRET and WEBHOOK_URL (see .env.example).

const { BOT_TOKEN, WEBHOOK_SECRET, WEBHOOK_URL } = process.env;
if (!BOT_TOKEN || !WEBHOOK_SECRET || !WEBHOOK_URL) {
  console.error("Set BOT_TOKEN, WEBHOOK_SECRET and WEBHOOK_URL in .env");
  process.exit(1);
}

const api = (method, params) =>
  fetch(`https://api.telegram.org/bot${BOT_TOKEN}/${method}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(params ?? {}),
  }).then((r) => r.json());

const set = await api("setWebhook", {
  url: WEBHOOK_URL,
  secret_token: WEBHOOK_SECRET,
  allowed_updates: ["message", "channel_post"],
  drop_pending_updates: true,
});
console.log("setWebhook:", set);

const me = await api("getMe");
console.log("bot:", me.result?.username, "| reads all group messages:", me.result?.can_read_all_group_messages);
if (me.result && !me.result.can_read_all_group_messages) {
  console.log(
    "ℹ Privacy mode is on. That's fine if the bot is a group admin (admins see all messages).\n" +
      "  Otherwise: @BotFather → /setprivacy → Disable, then re-add the bot to the group.",
  );
}

console.log("webhook info:", (await api("getWebhookInfo")).result);
