import { timingSafeEqual } from "node:crypto";
import { waitUntil } from "@vercel/functions";
import { handleUpdate } from "../src/bot.js";
import { createTelegram } from "../src/telegram.js";
import type { TgUpdate } from "../src/types.js";

const token = process.env.BOT_TOKEN ?? "";
const secret = process.env.WEBHOOK_SECRET ?? "";
const allowedChatIds = (process.env.ALLOWED_CHAT_IDS ?? "")
  .split(",")
  .map((s) => Number(s.trim()))
  .filter((n) => Number.isFinite(n) && n !== 0);

const tg = createTelegram(token);

function sameSecret(got: string | null): boolean {
  if (!got || !secret) return false;
  const a = Buffer.from(got);
  const b = Buffer.from(secret);
  return a.length === b.length && timingSafeEqual(a, b);
}

export async function POST(request: Request): Promise<Response> {
  if (!token || !secret) {
    console.error("BOT_TOKEN and WEBHOOK_SECRET must be set in the Vercel project's environment variables");
    return new Response("not configured", { status: 500 });
  }
  // Telegram sends the secret given in setWebhook; anything else is not from Telegram.
  if (!sameSecret(request.headers.get("x-telegram-bot-api-secret-token"))) {
    return new Response("forbidden", { status: 403 });
  }

  let update: TgUpdate;
  try {
    update = await request.json();
  } catch {
    return new Response("bad request", { status: 400 });
  }

  // Answer Telegram at once and do the work after: a slow answer makes Telegram resend the
  // update, which would post the same tweet twice.
  waitUntil(
    handleUpdate(update, { tg, allowedChatIds }).catch((err) => console.error("handleUpdate failed", err)),
  );
  return new Response("ok");
}

export function GET(): Response {
  return new Response("x-content-parser-bot is running");
}
