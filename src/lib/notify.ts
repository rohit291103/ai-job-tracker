/**
 * Outbound notification (ARCHITECTURE.md ADR-007).
 *
 * Telegram because for one user it is the cheapest push that exists: a bot
 * token, a chat id, one HTTPS POST. No app-store presence, no web-push keys, no
 * service worker, no email deliverability to manage.
 *
 * Silent no-op when unconfigured, so nothing else has to branch on whether
 * notifications are set up.
 */

export type SendResult = { sent: boolean; reason?: string };

const TELEGRAM_API = "https://api.telegram.org";

export function notificationsConfigured(): boolean {
  return Boolean(process.env.TELEGRAM_BOT_TOKEN && process.env.TELEGRAM_CHAT_ID);
}

export async function sendTelegram(text: string): Promise<SendResult> {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  const chatId = process.env.TELEGRAM_CHAT_ID;
  if (!token || !chatId) return { sent: false, reason: "notifications not configured" };

  let response: Response;
  try {
    response = await fetch(`${TELEGRAM_API}/bot${token}/sendMessage`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        chat_id: chatId,
        text,
        disable_web_page_preview: true,
      }),
    });
  } catch (err) {
    return { sent: false, reason: err instanceof Error ? err.message : "network error" };
  }

  if (!response.ok) {
    // Telegram echoes the request in its errors, so the body is not safe to
    // surface or log: it can contain the bot token from the URL.
    return { sent: false, reason: `telegram returned ${response.status}` };
  }
  return { sent: true };
}
