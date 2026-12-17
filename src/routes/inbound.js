import { parseEmail } from "../core/parse-email.js";
import { runTriage } from "../core/triage.js";
import { dispatchNotifications, getSettings } from "../core/settings.js";
import { verifyToken, jsonResponse } from "./auth.js";

export async function notifyFailure(env, sender, subject, err) {
  const settings = await getSettings(env);
  if (settings.notifyOnError === false) return;

  await dispatchNotifications(env, {
    title: "Email Triage Failed",
    message: `Failed to triage email from ${sender} ("${String(subject || "").slice(0, 40)}").\nError: ${String(err?.message || err).slice(0, 150)}`,
    sound: "falling",
    priority: 0
  });
}

export async function handleInboundRoute(request, env) {
  const ingestToken = await verifyToken(request, env, "INGEST_TOKEN", "X-Ingest-Token");
  if (!ingestToken) {
    return new Response("Unauthorized", { status: 401 });
  }
  if (request.method !== "POST") {
    return new Response("Method not allowed", { status: 405 });
  }

  const settings = await getSettings(env);
  const rawBody = await request.text();
  const parsed = await parseEmail(rawBody, { maxBodyLength: settings.maxBodyLength });
  const sender = parsed.from || "Unknown Sender";
  const subject = parsed.subject || "(No Subject)";
  const bodyText = parsed.body || "";

  try {
    const result = await runTriage(sender, subject, bodyText, env, {
      settings,
      to: parsed.to,
      date: parsed.date,
      dispatchNotifications
    });
    return jsonResponse({ status: "processed", triage: result });
  } catch (err) {
    console.error("Inbound Processing Error:", err);
    try {
      await notifyFailure(env, sender, subject, err);
    } catch (pushErr) {
      console.error("Failed to send failure alert:", pushErr);
    }
    return jsonResponse({ error: "Email processing failed", details: err.message }, 500);
  }
}
