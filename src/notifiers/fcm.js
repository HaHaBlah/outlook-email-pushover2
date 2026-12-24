function parseBool(value) {
  return value === true || String(value ?? "").trim().toLowerCase() === "true";
}

export async function sendFcm(target, payload = {}) {
  const projectId = String(target?.projectId || "").trim();
  const deviceToken = String(target?.deviceToken || "").trim();
  if (!projectId) throw new Error("fcm: projectId is required");
  if (!deviceToken) throw new Error("fcm: deviceToken is required");
  const accessToken = typeof target?.getAccessToken === "function"
    ? await target.getAccessToken()
    : String(target?.accessToken || "").trim();
  if (!accessToken) throw new Error("fcm: accessToken or getAccessToken is required");

  const groupKey = payload.groupKey || payload.conversationId || "";
  const silent = parseBool(target.silent) || parseBool(payload.silentWakeup);
  const message = {
    token: deviceToken,
    data: {
      conversationId: String(payload.conversationId || ""),
      categoryId: String(payload.categoryId || ""),
      sourceKind: String(payload.sourceKind || "email"),
      priority: String(payload.triagePriority ?? payload.priority ?? 1)
    },
    android: {
      priority: silent ? "NORMAL" : "HIGH",
      ...(groupKey ? { collapse_key: String(groupKey).slice(0, 64) } : {}),
      ...(silent ? {} : { notification: { tag: groupKey || undefined, channel_id: target.channelId || "triage-alerts" } })
    },
    apns: {
      headers: groupKey ? { "apns-collapse-id": String(groupKey).slice(0, 64) } : {},
      payload: { aps: silent ? { "content-available": 1 } : { ...(groupKey ? { "thread-id": groupKey } : {}) } }
    }
  };
  if (!silent) {
    message.notification = { title: payload.title || "Message Alert", body: payload.message || payload.body || "" };
  }

  const res = await fetch(`https://fcm.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/messages:send`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({ message })
  });
  if (!res.ok) throw new Error(`FCM error (${res.status}): ${await res.text()}`);
}
