import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { sendNtfy, sendBark, sendTelegram, sendLocalMobile, sendApns, sendFcm, listNotifierSchemas } from "../src/notifiers/index.js";
import { normalizeAndroidNotification } from "../src/connectors/events/android-notification.js";

const realFetch = globalThis.fetch;
let fetchCalls;

beforeEach(() => {
  fetchCalls = [];
  globalThis.fetch = async (url, init) => {
    fetchCalls.push({ url, init });
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  };
});

afterEach(() => { globalThis.fetch = realFetch; });

test("ntfy, bark, and telegram support thread grouping and in-place edits", async () => {
  await sendNtfy({ topic: "chat" }, { title: "Alert", message: "Line 1", groupKey: "conv-42" });
  assert.equal(fetchCalls[0].init.headers["X-Sequence-ID"], "conv-42");

  await sendBark({ deviceToken: "d1" }, { title: "Alert", message: "Line 1", groupKey: "conv-42" });
  assert.equal(new URL(fetchCalls[1].url).searchParams.get("group"), "conv-42");

  await sendTelegram({ botToken: "bt", chatId: "1" }, { title: "Updated", message: "Fixed", replaceMessageId: 55 });
  assert.ok(fetchCalls[2].url.endsWith("/editMessageText"));
  assert.equal(JSON.parse(fetchCalls[2].init.body).message_id, 55);
});

test("local-mobile, apns, and fcm channels register and format grouping/silent wakeups", async () => {
  const schemas = listNotifierSchemas();
  for (const id of ["local-mobile", "apns", "fcm"]) {
    assert.ok(schemas.some((s) => s.type === id), `Missing notifier schema: ${id}`);
  }

  let received = null;
  await sendLocalMobile({ bridge: { notify: async (n) => { received = n; return { id: n.id }; } } }, { title: "DB", message: "Down", groupKey: "g1", triagePriority: 3 });
  assert.equal(received.groupKey, "g1");
  assert.equal(received.interruptionLevel, "timeSensitive");
  assert.equal(received.replaceExisting, true);

  await sendApns({ deviceToken: "tok1", topic: "com.ex.app", jwt: "jwt1", silent: true }, { groupKey: "g1" });
  assert.equal(fetchCalls[0].init.headers["apns-push-type"], "background");
  assert.equal(fetchCalls[0].init.headers["apns-collapse-id"], "g1");
  assert.equal(JSON.parse(fetchCalls[0].init.body).aps["content-available"], 1);

  await sendFcm({ projectId: "proj", deviceToken: "ftok", accessToken: "at" }, { title: "Hi", message: "Urgent", groupKey: "g1" });
  const fcmBody = JSON.parse(fetchCalls[1].init.body).message;
  assert.equal(fcmBody.android.collapse_key, "g1");
  assert.equal(fcmBody.android.notification.tag, "g1");
  assert.equal(fcmBody.apns.payload.aps["thread-id"], "g1");

  await sendApns({ deviceToken: "tok2", topic: "com.ex.app", jwt: "jwt2", sandbox: "false", silent: "false" }, { title: "Prod", message: "Real" });
  assert.ok(fetchCalls[2].url.startsWith("https://api.push.apple.com/3/device/"));
  assert.equal(fetchCalls[2].init.headers["apns-push-type"], "alert");

  await sendFcm({ projectId: "proj", deviceToken: "ftok2", accessToken: "at", silent: "false" }, { title: "Prod", message: "Real" });
  assert.equal(JSON.parse(fetchCalls[3].init.body).message.android.priority, "HIGH");
  assert.ok(JSON.parse(fetchCalls[3].init.body).message.notification);
});

test("normalizeAndroidNotification maps Discord, WhatsApp, SMS MessagingStyle and filters ongoing alerts", () => {
  assert.equal(normalizeAndroidNotification({ packageName: "com.discord", isOngoing: true, text: "call" }), null);

  const wa = normalizeAndroidNotification({
    packageName: "com.whatsapp",
    conversationTitle: "Family",
    isGroupConversation: true,
    messages: [{ sender: "Mom", text: "call me" }, { sender: "Dad", text: "urgent @me" }],
    postTime: 1700000000000
  }, { myName: "@me" });
  assert.equal(wa.source.kind, "notification");
  assert.equal(wa.source.provider, "whatsapp_android");
  assert.equal(wa.signals.mentionsMe, true);
  assert.ok(wa.bodyText.includes("Dad: urgent @me"));

  const sms = normalizeAndroidNotification({ packageName: "com.google.android.apps.messaging", title: "+15551234", text: "Code 1234" });
  assert.equal(sms.source.provider, "sms_android");
});
