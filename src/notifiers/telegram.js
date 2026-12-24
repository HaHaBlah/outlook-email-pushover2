import { buildFooterLines, buildMetadataLines, composeBoundedMessage, escapeMarkup, escapeMarkupBounded } from "../core/notification-format.js";

function formatFullTelegramHtml(payload) {
  const subject = payload.subject || payload.title || "Email Alert";
  const sender = String(payload.sender || "").trim();
  const to = String(payload.to || "").trim();
  const headerLines = [`<b>${escapeMarkup(subject)}</b>`];
  if (sender) headerLines.push(`<b>From:</b> ${escapeMarkup(sender)}`);
  if (to) headerLines.push(`<b>To:</b> ${escapeMarkup(to)}`);
  const headerHtml = headerLines.join("\n");

  const footerLines = buildFooterLines(payload);
  const footerHtml = footerLines.map((line) => `<i>${escapeMarkup(line)}</i>`).join("\n");

  const rawBody = String(payload.body ?? payload.message ?? "").trim() || "(No message body)";
  const overhead = headerHtml.length + (footerHtml ? footerHtml.length + 4 : 2);
  const remaining = 4096 - overhead;

  if (remaining >= 1) {
    const escapedBody = escapeMarkupBounded(rawBody, remaining);
    return [headerHtml, escapedBody, footerHtml].filter(Boolean).join("\n\n");
  }

  const plainFallback = composeBoundedMessage({
    header: [subject, ...buildMetadataLines(payload)].join("\n"),
    body: rawBody,
    footer: footerLines.join("\n"),
    maxLength: 4096
  });
  return escapeMarkupBounded(plainFallback, 4096);
}

export async function sendTelegram(target, payloadInput) {
  if (!target.botToken) throw new Error("telegram: botToken is required");
  if (!target.chatId) throw new Error("telegram: chatId is required");
  if (target.notification_disabled === true || target.disableNotification === true) return;

  const { title, message, summarized } = payloadInput;
  const text = summarized === false
    ? formatFullTelegramHtml(payloadInput)
    : `${title ? `<b>${escapeMarkup(title)}</b>\n` : ""}${escapeMarkup(message)}`;

  const isEdit = payloadInput.replaceMessageId !== undefined && payloadInput.replaceMessageId !== null && payloadInput.replaceMessageId !== "";
  const method = isEdit ? "editMessageText" : "sendMessage";
  const url = `https://api.telegram.org/bot${target.botToken}/${method}`;
  const payload = {
    chat_id: target.chatId,
    text,
    parse_mode: "HTML"
  };
  if (isEdit) {
    payload.message_id = Number(payloadInput.replaceMessageId) || payloadInput.replaceMessageId;
  } else if (target.threadId) {
    payload.message_thread_id = Number(target.threadId) || target.threadId;
  }
  if (!isEdit && target.silent === true) {
    payload.disable_notification = true;
  }

  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload)
  });
  const data = await res.json();
  if (!res.ok || data.ok !== true) {
    throw new Error(`Telegram error: ${JSON.stringify(data)}`);
  }
}

export async function fetchTelegramChats(botToken) {
  if (!botToken) throw new Error("telegram: botToken is required");
  const res = await fetch(`https://api.telegram.org/bot${botToken}/getUpdates`);
  const data = await res.json();
  if (!res.ok || data.ok !== true) {
    throw new Error(`Telegram getUpdates error: ${JSON.stringify(data)}`);
  }

  const chats = new Map();
  for (const update of data.result || []) {
    const msg = update.message || update.edited_message || update.channel_post;
    if (msg?.chat?.id !== undefined) {
      chats.set(String(msg.chat.id), {
        chatId: String(msg.chat.id),
        type: msg.chat.type,
        title: msg.chat.title || [msg.chat.first_name, msg.chat.last_name].filter(Boolean).join(" ") || msg.chat.username || String(msg.chat.id),
        username: msg.chat.username || ""
      });
    }
  }
  return Array.from(chats.values());
}
