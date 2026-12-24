import { parseEmail } from "../core/parse-email.js";
import { runTriage, triageEnvelope } from "../core/triage.js";
import { dispatchNotifications, getSettings } from "../core/settings.js";
import { resolveStore } from "../core/store.js";
import { createStoreBackedDedupeStore } from "../core/sync-stores.js";
import { normalizeInboundMessagePayload } from "../core/inbound-message.js";
import { resolveBatchMode } from "../core/conversation-buffer.js";
import { createDurableObjectBufferClient } from "../runtimes/cloudflare-do-buffer.js";
import { authorizeRequest, jsonResponse } from "./auth.js";

const DEFAULT_MAX_INBOUND_BYTES = 524288;

export function resolveDedupeStore(env) {
  if (env?.DEDUPE_STORE) return env.DEDUPE_STORE;
  const store = resolveStore(env);
  return store ? createStoreBackedDedupeStore(store) : undefined;
}

export async function notifyFailure(env, sender, subject, err, tenant) {
  const settings = await getSettings(env, tenant);
  if (settings.notifyOnError === false) return;

  await dispatchNotifications(env, {
    title: "Email Triage Failed",
    message: `Failed to triage email from ${sender} ("${String(subject || "").slice(0, 40)}").\nError: ${String(err?.message || err).slice(0, 150)}`,
    sound: "falling",
    priority: 0
  }, { tenant });
}

function getByteLength(text) {
  return new TextEncoder().encode(text).byteLength;
}

export async function handleInboundRoute(request, env) {
  const auth = await authorizeRequest(request, env, {
    scope: "ingest",
    key: "INGEST_TOKEN",
    headerName: "X-Ingest-Token",
    route: "/inbound/email"
  });
  if (!auth.ok) {
    return new Response(auth.error, { status: auth.status });
  }
  if (request.method !== "POST") {
    return new Response("Method not allowed", { status: 405 });
  }

  const tenant = auth.tenant;
  const settings = await getSettings(env, tenant);
  const rawBody = await request.text();
  const parsed = await parseEmail(rawBody, { maxBodyLength: settings.maxBodyLength });
  const sender = parsed.from || "Unknown Sender";
  const subject = parsed.subject || "(No Subject)";
  const bodyText = parsed.body || "";

  try {
    const result = await runTriage(sender, subject, bodyText, env, {
      settings,
      tenant,
      to: parsed.to,
      date: parsed.date,
      messageId: parsed.messageId,
      dedupeStore: resolveDedupeStore(env),
      dispatchNotifications
    });
    return jsonResponse({ status: "processed", triage: result });
  } catch (err) {
    console.error("Inbound Processing Error:", err);
    try {
      await notifyFailure(env, sender, subject, err, tenant);
    } catch (pushErr) {
      console.error("Failed to send failure alert:", pushErr);
    }
    return jsonResponse({ error: "Email processing failed", details: err.message }, 500);
  }
}

export async function handleInboundMessageRoute(request, env) {
  const auth = await authorizeRequest(request, env, {
    scope: "ingest",
    key: "INGEST_TOKEN",
    headerName: "X-Ingest-Token",
    route: "/inbound/message"
  });
  if (!auth.ok) {
    return new Response(auth.error, { status: auth.status });
  }
  if (request.method !== "POST") {
    return new Response("Method not allowed", { status: 405 });
  }

  const maxBytes = Number(env?.MAX_INBOUND_BYTES) > 0 ? Number(env.MAX_INBOUND_BYTES) : DEFAULT_MAX_INBOUND_BYTES;
  const rawBody = await request.text();
  if (getByteLength(rawBody) > maxBytes) {
    return jsonResponse({ error: `Payload exceeds maximum size of ${maxBytes} bytes` }, 413);
  }

  let payload;
  try {
    payload = rawBody ? JSON.parse(rawBody) : null;
  } catch {
    return jsonResponse({ error: "Invalid JSON payload" }, 400);
  }

  const tenant = auth.isCapabilityToken
    ? (payload?.tenant ?? payload?.envelope?.tenant ?? auth.tenant)
    : auth.tenant;
  const settings = await getSettings(env, tenant);
  let envelope;
  try {
    envelope = normalizeInboundMessagePayload(payload, { maxBodyLength: settings.maxBodyLength });
  } catch (err) {
    return jsonResponse({ error: err.message }, err.statusCode || 400);
  }

  const senderLabel = envelope.sender?.displayName || envelope.sender?.address || envelope.sender?.handle || envelope.source?.provider || "Unknown Sender";
  const subjectLabel = envelope.subject || envelope.conversation?.name || envelope.source?.kind || "Message";
  const batchMode = resolveBatchMode(envelope, env?.BUFFER_CONFIG || undefined);

  try {
    if (batchMode === "buffered" && env?.CONVERSATION_BUFFER_DO) {
      const client = createDurableObjectBufferClient(env.CONVERSATION_BUFFER_DO);
      const outcome = await client.ingest(envelope, { settings, tenant });
      return jsonResponse({ status: outcome.action === "bypass" ? "processed" : outcome.action, ...outcome });
    }
    if (batchMode === "buffered" && env?.CONVERSATION_BUFFER) {
      const outcome = await env.CONVERSATION_BUFFER.ingest(envelope, { settings, tenant });
      return jsonResponse({ status: outcome.action === "bypass" ? "processed" : outcome.action, ...outcome });
    }
    const result = await triageEnvelope(envelope, env, {
      settings,
      tenant,
      dedupeStore: resolveDedupeStore(env),
      dispatchNotifications
    });
    return jsonResponse({ status: "processed", triage: result });
  } catch (err) {
    console.error("Inbound Message Processing Error:", err);
    if (!err?.alerted) {
      try {
        await notifyFailure(env, senderLabel, subjectLabel, err, tenant);
      } catch (pushErr) {
        console.error("Failed to send failure alert:", pushErr);
      }
    }
    return jsonResponse({ error: "Message processing failed", details: err.message }, 500);
  }
}
