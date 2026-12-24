import { normalizeEnvelope } from "../../core/envelope.js";

export function normalizeOpsWebhook(payload, options = {}) {
  const provider = String(options.provider || payload?.provider || "ops").toLowerCase();
  let subject;
  let bodyText;
  let sender;
  let messageId;
  const labels = [];

  if (payload?.data?.issue || payload?.event?.title) {
    const issue = payload.data?.issue || payload.event;
    subject = issue.title || issue.culprit || "Sentry Alert";
    bodyText = issue.metadata?.value || issue.message || payload.action || subject;
    sender = "sentry";
    messageId = String(issue.id || payload.event_id || "");
    labels.push("sentry");
  } else if (Array.isArray(payload?.alerts)) {
    const first = payload.alerts[0] || {};
    subject = payload.title || first.labels?.alertname || "Alertmanager Event";
    bodyText = first.annotations?.summary || first.annotations?.description || JSON.stringify(first.labels || {});
    sender = "grafana";
    messageId = String(first.fingerprint || payload.groupKey || "");
    labels.push(String(payload.status || "firing"));
  } else if (payload?.repository?.full_name) {
    subject = payload.pull_request?.title || payload.issue?.title || `${payload.repository.full_name}: ${payload.action || "event"}`;
    bodyText = payload.comment?.body || payload.pull_request?.body || payload.issue?.body || payload.head_commit?.message || subject;
    sender = payload.sender?.login || "github";
    messageId = String(payload.comment?.id || payload.pull_request?.id || payload.issue?.id || payload.after || "");
    labels.push(String(payload.repository.full_name));
  } else {
    subject = String(payload?.title || payload?.subject || payload?.eventType || "Ops Event");
    bodyText = String(payload?.message || payload?.body || payload?.text || payload?.description || subject);
    sender = String(payload?.sender || payload?.source || provider);
    messageId = String(payload?.id || payload?.messageId || "");
  }

  return normalizeEnvelope({
    messageId,
    source: { kind: "event", provider },
    accountId: options.accountId || "default",
    conversation: { id: String(options.conversationId || labels[0] || provider), type: "broadcast", name: subject },
    sender,
    subject,
    bodyText,
    labels,
    batchMode: "immediate"
  }, { maxBodyLength: options.maxBodyLength });
}

export function createOpsWebhookConnector(options = {}) {
  return {
    id: options.provider || "ops_webhook",
    kind: "event",
    async handleWebhook(request) {
      const payload = await request.json().catch(() => null);
      if (!payload || typeof payload !== "object") {
        return { response: new Response("Bad Request", { status: 400 }), envelope: null };
      }
      const envelope = normalizeOpsWebhook(payload, options);
      return { response: new Response(JSON.stringify({ ok: true }), { status: 200, headers: { "Content-Type": "application/json" } }), envelope };
    }
  };
}
