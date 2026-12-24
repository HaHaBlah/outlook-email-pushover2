import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import {
  sendNtfy,
  sendPushover,
  sendTelegram,
  sendBark,
  sendGotify,
  sendPushbullet,
  sendDiscord,
  sendSlack,
  sendWebhook
} from "../src/notifiers/index.js";
import { utf8ByteLength } from "../src/core/notification-format.js";

const realFetch = globalThis.fetch;
let fetchCalls;

beforeEach(() => {
  fetchCalls = [];
  globalThis.fetch = async (url, init) => {
    fetchCalls.push({ url, init });
    const data = url.includes("telegram.org") ? { ok: true } : { status: 1, ok: true };
    return new Response(JSON.stringify(data), { status: 200 });
  };
});

afterEach(() => {
  globalThis.fetch = realFetch;
});

const baseFullPayload = {
  sender: "Alice <alice@ex.com>",
  to: "bob@ex.com",
  subject: "Prod Alert",
  body: "Database CPU hit 99%. Please investigate immediately.",
  reason: "Needs action",
  accountType: "WORK",
  date: "2026-01-01T12:00:00Z",
  priority: 1,
  summarized: false,
  includeReason: true,
  includeAccountType: true
};

test("sendBark uses native subtitle and switches to POST form body when payload is long", async () => {
  await sendBark({ deviceToken: "dev1" }, baseFullPayload);
  const shortUrl = new URL(fetchCalls[0].url);
  assert.equal(shortUrl.searchParams.get("title"), "Prod Alert");
  assert.equal(shortUrl.searchParams.get("subtitle"), "From: Alice <alice@ex.com> | To: bob@ex.com");
  assert.ok(shortUrl.searchParams.get("body").includes("Database CPU hit 99%"));

  const longSender = `Long Name <${"a".repeat(190)}@ex.com>`;
  await sendBark({ deviceToken: "dev1" }, { ...baseFullPayload, sender: longSender, body: "B".repeat(1200) });
  assert.equal(fetchCalls[1].url, "https://api.bark.cc/dev1");
  assert.equal(fetchCalls[1].init.headers["Content-Type"], "application/x-www-form-urlencoded");
  const form = new URLSearchParams(fetchCalls[1].init.body);
  assert.equal(form.get("subtitle").length, 180);
  assert.ok(form.get("body").includes(`From: ${longSender}`));
  assert.ok(form.get("body").includes("To: bob@ex.com"));
});

test("sendDiscord uses author, fields, bounded description, and footer", async () => {
  await sendDiscord({ webhookUrl: "https://discord.com/api/webhooks/1/a" }, { ...baseFullPayload, body: "D".repeat(5000) });
  const sent = JSON.parse(fetchCalls[0].init.body);
  const embed = sent.embeds[0];
  assert.equal(embed.author.name, "From: Alice <alice@ex.com>");
  assert.equal(embed.title, "Prod Alert");
  assert.deepEqual(embed.fields, [
    { name: "From", value: "Alice <alice@ex.com>", inline: true },
    { name: "To", value: "bob@ex.com", inline: true }
  ]);
  assert.ok(embed.description.length <= 3800);
  assert.ok(embed.description.includes("Reason: Needs action"));
  assert.equal(embed.footer.text, "Category: WORK");
});

test("sendTelegram escapes HTML and stays within 4096 chars without split entities", async () => {
  const trickyBody = ("1 < 2 & 3 > 0\n").repeat(350);
  await sendTelegram({ botToken: "bot:1", chatId: "99" }, { ...baseFullPayload, body: trickyBody });
  const sent = JSON.parse(fetchCalls[0].init.body);
  assert.equal(sent.parse_mode, "HTML");
  assert.ok(sent.text.length <= 4096);
  assert.ok(sent.text.startsWith("<b>Prod Alert</b>\n<b>From:</b> Alice &lt;alice@ex.com&gt;\n<b>To:</b> bob@ex.com"));
  assert.ok(sent.text.includes("<i>Reason: Needs action</i>"));
  assert.equal(/&(?:[a-z]{1,3})?$/.test(sent.text), false);
});

test("sendSlack formats mrkdwn header and escapes angle brackets", async () => {
  await sendSlack({ webhookUrl: "https://hooks.slack.com/services/1/2" }, { ...baseFullPayload, body: "Value < 5 & > 1" });
  const sent = JSON.parse(fetchCalls[0].init.body);
  assert.ok(sent.text.startsWith("*Prod Alert*\n*From:* Alice &lt;alice@ex.com&gt;\n*To:* bob@ex.com"));
  assert.ok(sent.text.includes("Value &lt; 5 &amp; &gt; 1"));
});

test("sendPushover keeps title <= 250 and message <= 1024 with intact header/footer", async () => {
  await sendPushover({ token: "t", user: "u" }, { ...baseFullPayload, body: "P".repeat(3000) });
  const sent = JSON.parse(fetchCalls[0].init.body);
  assert.equal(sent.title, "Alice — Prod Alert");
  assert.ok(sent.title.length <= 250);
  assert.ok(sent.message.length <= 1024);
  assert.ok(sent.message.startsWith("From: Alice <alice@ex.com>\nTo: bob@ex.com\n\n"));
  assert.ok(sent.message.endsWith("\n\nReason: Needs action\nType: WORK"));
});

test("sendNtfy includes sender/subject Title header and caps UTF-8 bytes <= 4000", async () => {
  const multiByteBody = ("🚨你好").repeat(1000);
  await sendNtfy({ topic: "alerts" }, { ...baseFullPayload, body: multiByteBody });
  assert.ok(fetchCalls[0].init.headers.Title.startsWith("=?UTF-8?B?"));
  const decoded = Buffer.from(fetchCalls[0].init.headers.Title.slice(10, -2), "base64").toString("utf8");
  assert.equal(decoded, "Alice — Prod Alert");
  assert.ok(utf8ByteLength(fetchCalls[0].init.body) <= 4000);
  assert.ok(fetchCalls[0].init.body.startsWith("From: Alice <alice@ex.com>\nTo: bob@ex.com\n\n"));
});

test("sendGotify, sendPushbullet, and sendWebhook format full message details", async () => {
  await sendGotify({ server: "https://gotify.ex.com", appToken: "g1" }, baseFullPayload);
  const gotifyBody = JSON.parse(fetchCalls[0].init.body);
  assert.equal(gotifyBody.title, "Alice — Prod Alert");
  assert.ok(gotifyBody.message.startsWith("From: Alice <alice@ex.com>\nTo: bob@ex.com"));
  assert.ok(gotifyBody.message.includes("Database CPU hit 99%"));

  await sendPushbullet({ accessToken: "pb1" }, baseFullPayload);
  const pbBody = JSON.parse(fetchCalls[1].init.body);
  assert.equal(pbBody.title, "Alice — Prod Alert");
  assert.ok(pbBody.body.startsWith("From: Alice <alice@ex.com>\nTo: bob@ex.com"));

  await sendWebhook({ url: "https://hook.ex.com/in" }, baseFullPayload);
  const hookBody = JSON.parse(fetchCalls[2].init.body);
  assert.equal(hookBody.title, "Alice — Prod Alert");
  assert.equal(hookBody.to, "bob@ex.com");
  assert.equal(hookBody.body, baseFullPayload.body);
  assert.equal(hookBody.date, baseFullPayload.date);
  assert.equal(hookBody.summarized, false);
  assert.ok(hookBody.message.startsWith("From: Alice <alice@ex.com>\nTo: bob@ex.com"));
});
