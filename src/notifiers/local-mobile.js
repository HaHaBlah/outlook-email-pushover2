export async function sendLocalMobile(target, payload = {}) {
  const bridge = target?.bridge || globalThis.__TRIAGE_MOBILE_BRIDGE__;
  const groupKey = payload.groupKey || payload.conversationId || target?.groupKey || "";
  const notification = {
    id: payload.collapseId || groupKey || `triage-${Date.now()}`,
    title: payload.title || "Message Alert",
    subtitle: payload.subtitle || payload.sender || "",
    body: payload.message || payload.body || "",
    sound: target?.sound || payload.sound || "default",
    priority: Number(target?.priority ?? payload.triagePriority ?? payload.priority ?? 1),
    groupKey,
    threadId: groupKey,
    collapseId: groupKey || undefined,
    channelId: target?.channelId || "triage-alerts",
    interruptionLevel: target?.interruptionLevel || (Number(payload.triagePriority ?? payload.priority ?? 1) >= 3 ? "timeSensitive" : "active"),
    replaceExisting: Boolean(groupKey),
    categoryId: payload.categoryId || null,
    data: {
      conversationId: payload.conversationId || null,
      sourceKind: payload.sourceKind || "email",
      accountType: payload.accountType || "OTHER"
    }
  };

  if (bridge && typeof bridge.notify === "function") {
    return bridge.notify(notification);
  }
  if (target?.callbackUrl) {
    const res = await fetch(target.callbackUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(target.token ? { Authorization: `Bearer ${target.token}` } : {}) },
      body: JSON.stringify(notification)
    });
    if (!res.ok) throw new Error(`local-mobile callback error (${res.status}): ${await res.text()}`);
    return { delivered: true, mode: "callback" };
  }
  throw new Error("local-mobile: bridge or callbackUrl is required");
}
