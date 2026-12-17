function escapeHtml(text) {
  return String(text || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

export async function sendTelegram(target, { title, message }) {
  if (!target.botToken) throw new Error("telegram: botToken is required");
  if (!target.chatId) throw new Error("telegram: chatId is required");
  if (target.notification_disabled === true || target.disableNotification === true) return;

  const url = `https://api.telegram.org/bot${target.botToken}/sendMessage`;
  const formattedTitle = title ? `<b>${escapeHtml(title)}</b>\n` : "";
  const payload = {
    chat_id: target.chatId,
    text: `${formattedTitle}${escapeHtml(message)}`,
    parse_mode: "HTML"
  };
  if (target.threadId) {
    payload.message_thread_id = Number(target.threadId) || target.threadId;
  }
  if (target.silent === true) {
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
