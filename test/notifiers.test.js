import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { sendNtfy, sendPushover, sendTelegram, fetchTelegramChats, sendBark, sendGotify, sendPushbullet, sendDiscord, sendSlack, sendWebhook, sendToTarget } from "../src/notifiers/index.js";

const realFetch = globalThis.fetch;
let fetchCalls;

beforeEach(() => {
  fetchCalls = [];
  globalThis.fetch = async (url, init) => {
    fetchCalls.push({ url, init });
    let responseData = { status: 1 };
    if (url.includes("telegram.org/bot") && url.includes("getUpdates")) {
      responseData = { ok: true, result: [{ message: { chat: { id: 999, type: "private", first_name: "Alice" } } }] };
    } else if (url.includes("telegram.org")) {
      responseData = { ok: true };
    }
    return new Response(JSON.stringify(responseData), { status: 200 });
  };
});
afterEach(() => { globalThis.fetch = realFetch; });

test("sendPushover accepts token/user and appToken/userKey aliases", async () => {
  await sendPushover({ token: "app123", user: "user456" }, { title: "Test", message: "Body", sound: "siren", priority: 1 });
  const body1 = JSON.parse(fetchCalls[0].init.body);
  assert.equal(body1.token, "app123");
  assert.equal(body1.user, "user456");

  await sendPushover({ appToken: "app2", userKey: "usr2", priority: 2 }, { title: "Emerg", message: "Now" });
  const body2 = JSON.parse(fetchCalls[1].init.body);
  assert.equal(body2.token, "app2");
  assert.equal(body2.priority, 2);
  assert.equal(body2.retry, 60);
  assert.equal(body2.expire, 3600);
});

test("sendPushover clamps priority, bounds summarized fields, and returns request id", async () => {
  globalThis.fetch = async (url, init) => {
    fetchCalls.push({ url, init });
    return new Response(JSON.stringify({ status: 1, request: "req-123" }), { status: 200 });
  };

  const highRes = await sendPushover({ token: "t", user: "u", priority: 3 }, { title: "T".repeat(300), message: "M".repeat(1200) });
  const highBody = JSON.parse(fetchCalls[0].init.body);
  assert.equal(highBody.priority, 2);
  assert.equal(highBody.retry, 60);
  assert.equal(highBody.expire, 3600);
  assert.ok(highBody.title.length <= 250);
  assert.ok(highBody.message.length <= 1024);
  assert.deepEqual(highRes, { request: "req-123" });

  await sendPushover({ token: "t", user: "u", priority: -5 }, { title: "Fallback title", message: "" });
  const lowBody = JSON.parse(fetchCalls[1].init.body);
  assert.equal(lowBody.priority, -2);
  assert.equal(lowBody.message, "Fallback title");
});

test("sendNtfy uses custom server, maps priority, and encodes non-ASCII titles safely", async () => {
  await sendNtfy({ server: "https://ntfy.example.com", topic: "mytopic", token: "secret" }, { title: "Alert 🚨", message: "Msg", priority: 1 });
  assert.ok(fetchCalls[0].url.includes("ntfy.example.com/mytopic"));
  assert.equal(fetchCalls[0].init.headers.Priority, "high");
  assert.ok(fetchCalls[0].init.headers.Title.startsWith("=?UTF-8?B?"));
  assert.ok(fetchCalls[0].init.headers.Authorization.includes("Bearer secret"));
});

test("sendNtfy uses default server when not specified", async () => {
  await sendNtfy({ topic: "default" }, { title: "Alert", message: "Msg" });
  assert.ok(fetchCalls[0].url.includes("ntfy.sh/default"));
});

test("sendNtfy sanitizes X-Sequence-ID to valid ntfy syntax deterministically", async () => {
  const validRe = /^[A-Za-z0-9_-]{1,64}$/;
  const cases = [
    "<html-only-canary-1@example.com>",
    'Urgent <script>&"emoji 🚨" approval required',
    "紧急审批",
    "a".repeat(80),
    "a:b",
    "a b"
  ];
  await sendNtfy({ topic: "t" }, { title: "Ok", message: "Msg", groupKey: "conv-42" });
  assert.equal(fetchCalls[0].init.headers["X-Sequence-ID"], "conv-42");

  const ids = [];
  for (const groupKey of cases) {
    await sendNtfy({ topic: "t" }, { title: "Ok", message: "Msg", groupKey });
    const id = fetchCalls[fetchCalls.length - 1].init.headers["X-Sequence-ID"];
    assert.match(id, validRe);
    ids.push(id);
  }
  await sendNtfy({ topic: "t" }, { title: "Ok", message: "Msg", groupKey: cases[0] });
  assert.equal(fetchCalls[fetchCalls.length - 1].init.headers["X-Sequence-ID"], ids[0]);
  assert.notEqual(ids[4], ids[5]);

  await sendNtfy({ topic: "t" }, { title: "Ok", message: "Msg", groupKey: "   " });
  assert.equal(fetchCalls[fetchCalls.length - 1].init.headers["X-Sequence-ID"], undefined);
});

test("sendTelegram escapes HTML and fetchTelegramChats detects chat IDs", async () => {
  await sendTelegram({ botToken: "bot123:token", chatId: "456" }, { title: "Alert <urgent>", message: "A & B <test>" });
  const body = JSON.parse(fetchCalls[0].init.body);
  assert.equal(body.chat_id, "456");
  assert.equal(body.parse_mode, "HTML");
  assert.ok(body.text.includes("&lt;urgent&gt;"));
  assert.ok(body.text.includes("A &amp; B"));

  const chats = await fetchTelegramChats("bot123:token");
  assert.equal(chats.length, 1);
  assert.equal(chats[0].chatId, "999");
});

test("sendTelegram skips if notification_disabled", async () => {
  await sendTelegram({ botToken: "bot123:token", chatId: "456", notification_disabled: true }, { title: "Title", message: "Body" });
  assert.equal(fetchCalls.length, 0);
});

test("sendBark builds valid default and custom URLs without double encoding", async () => {
  await sendBark({ deviceToken: "dev1" }, { title: "Hello World", message: "Test msg", priority: 1 });
  assert.ok(fetchCalls[0].url.startsWith("https://api.bark.cc/dev1?"));
  const urlObj = new URL(fetchCalls[0].url);
  assert.equal(urlObj.searchParams.get("title"), "Hello World");
  assert.equal(urlObj.searchParams.get("body"), "Test msg");

  await sendBark({ server: "https://bark.example.com", deviceToken: "device789", sound: "rising", level: "timeSensitive" }, { title: "Alert", message: "Msg" });
  assert.ok(fetchCalls[1].url.startsWith("https://bark.example.com/device789?"));
  assert.ok(fetchCalls[1].url.includes("level=timeSensitive"));
});

test("sendBark throws without deviceToken", async () => {
  await assert.rejects(async () => await sendBark({ server: "https://bark.example.com" }, { title: "Alert", message: "Msg" }), /deviceToken is required/);
});

test("sendGotify, sendPushbullet, sendDiscord, sendSlack, and sendWebhook dispatch correctly", async () => {
  await sendGotify({ server: "https://gotify.example.com", appToken: "t1" }, { title: "A", message: "M", priority: 10 });
  assert.ok(fetchCalls[0].url.includes("gotify.example.com/message"));

  await sendPushbullet({ accessToken: "b1" }, { title: "A", message: "M", priority: 2 });
  assert.equal(fetchCalls[1].init.headers["Access-Token"], "b1");

  await sendDiscord({ webhookUrl: "https://discord.com/api/webhooks/123/abc" }, { title: "A", message: "M", priority: 1, accountType: "WORK" });
  assert.equal(JSON.parse(fetchCalls[2].init.body).embeds[0].footer.text, "Category: WORK");

  await sendSlack({ webhookUrl: "https://hooks.slack.com/services/T123/B456" }, { title: "Alert", message: "Msg body" });
  assert.equal(JSON.parse(fetchCalls[3].init.body).text, "*Alert*\nMsg body");

  await sendWebhook({ url: "https://example.com/webhook", headers: { "X-Custom": "value" } }, { title: "Alert", message: "Msg", priority: 1 });
  assert.equal(fetchCalls[4].init.headers["X-Custom"], "value");

  await sendToTarget({ type: "ntfy", topic: "unified" }, { title: "Uni", message: "Msg" });
  assert.ok(fetchCalls[5].url.includes("ntfy.sh/unified"));
});

test("sendGotify and sendWebhook throw on missing required config", async () => {
  await assert.rejects(async () => await sendGotify({ appToken: "t" }, { title: "A", message: "M" }), /server is required/);
  await assert.rejects(async () => await sendWebhook({}, { title: "A", message: "M" }), /url is required/);
});
