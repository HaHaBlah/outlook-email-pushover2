function parseBool(value) {
  return value === true || String(value ?? "").trim().toLowerCase() === "true";
}

export async function sendApns(target, payload = {}) {
  const deviceToken = String(target?.deviceToken || "").trim();
  const topic = String(target?.topic || "").trim();
  if (!deviceToken) throw new Error("apns: deviceToken is required");
  if (!topic) throw new Error("apns: topic is required");
  const jwt = typeof target?.getJwt === "function" ? await target.getJwt() : String(target?.jwt || "").trim();
  if (!jwt) throw new Error("apns: jwt or getJwt is required");

  const host = parseBool(target.sandbox) ? "https://api.sandbox.push.apple.com" : "https://api.push.apple.com";
  const groupKey = payload.groupKey || payload.conversationId || "";
  const silent = parseBool(target.silent) || parseBool(payload.silentWakeup);
  const aps = silent
    ? { "content-available": 1 }
    : {
      alert: {
        title: payload.title || "Message Alert",
        body: payload.message || payload.body || ""
      },
      sound: target.sound || payload.sound || "default",
      "interruption-level": target.interruptionLevel || (Number(payload.triagePriority ?? payload.priority ?? 1) >= 3 ? "time-sensitive" : "active"),
      ...(groupKey ? { "thread-id": groupKey } : {})
    };

  const headers = {
    Authorization: `Bearer ${jwt}`,
    "Content-Type": "application/json",
    "apns-topic": topic,
    "apns-push-type": silent ? "background" : "alert",
    "apns-priority": silent ? "5" : "10"
  };
  if (groupKey) headers["apns-collapse-id"] = String(groupKey).slice(0, 64);

  const res = await fetch(`${host}/3/device/${encodeURIComponent(deviceToken)}`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      aps,
      triage: {
        conversationId: payload.conversationId || null,
        categoryId: payload.categoryId || null,
        sourceKind: payload.sourceKind || "email"
      }
    })
  });
  if (!res.ok) throw new Error(`APNs error (${res.status}): ${await res.text()}`);
}
