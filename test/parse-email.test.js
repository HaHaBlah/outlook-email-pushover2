import { test } from "node:test";
import assert from "node:assert/strict";
import { parseEmail, parseEmailSimple, decodeMimeHeader, stripHtml } from "../src/core/parse-email.js";

test("parseEmail extracts from simple MIME", async () => {
  const raw = "From: sender@test.com\r\nTo: me@test.com\r\nSubject: Test Subject\r\n\r\nHello world";
  const parsed = await parseEmail(raw);
  assert.equal(parsed.from, "sender@test.com");
  assert.equal(parsed.to, "me@test.com");
  assert.equal(parsed.subject, "Test Subject");
  assert.equal(parsed.body, "Hello world");
});

test("parseEmail strips HTML tags, styles, scripts, and decodes entities", async () => {
  const htmlRaw = "Content-Type: text/html\r\n\r\n<html><head><style>body{color:red}</style><script>alert(1)</script></head><body><h1>Hi &amp; Welcome</h1><p>Body &lt;ok&gt;</p></body></html>";
  const parsed = await parseEmail(htmlRaw);
  assert.equal(parsed.body, "Hi & Welcome Body <ok>");
});

test("parseEmail handles non-ASCII subject (Q and B encoded words)", async () => {
  const rawQ = "From: sender@ex.com\r\nSubject: =?utf-8?q?Hello_World_=e2=9c=93_Cap?=\r\n\r\nBody";
  const parsedQ = await parseEmail(rawQ);
  assert.equal(parsedQ.subject, "Hello World ✓ Cap");

  const b64 = Buffer.from("Urgent ✓ Alert", "utf8").toString("base64");
  assert.equal(decodeMimeHeader(`=?UTF-8?B?${b64}?=`), "Urgent ✓ Alert");
});

test("parseEmail handles quoted-printable transfer encoding", async () => {
  const raw = "Content-Type: text/plain\r\nContent-Transfer-Encoding: quoted-printable\r\n\r\nHello=20world!";
  const parsed = await parseEmail(raw);
  assert.ok(parsed.body.includes("Hello world!"));
});

test("parseEmail handles CloudMailin JSON webhook payload including HTML fallback", async () => {
  const raw = JSON.stringify({ email: { from: "sender@cloudmailin.net", subject: "CloudMailin Test", html: "<p>Test <b>body</b></p>" } });
  const parsed = await parseEmail(raw);
  assert.equal(parsed.from, "sender@cloudmailin.net");
  assert.equal(parsed.subject, "CloudMailin Test");
  assert.equal(parsed.body, "Test body");
});

test("parseEmail handles Resend Inbound JSON webhook payload", async () => {
  const raw = JSON.stringify({ sender: "sender@resend.app", subject: "Resend Test", text: "Resend body" });
  const parsed = await parseEmail(raw);
  assert.equal(parsed.from, "sender@resend.app");
  assert.equal(parsed.subject, "Resend Test");
  assert.equal(parsed.body, "Resend body");
});

test("stripHtml and maxBodyLength respect custom body limits", async () => {
  assert.equal(stripHtml("<p>One&nbsp;Two</p>"), "One Two");
  const parsed = await parseEmail("From: a@b.com\r\nSubject: S\r\n\r\n0123456789", { maxBodyLength: 5 });
  assert.equal(parsed.body, "01234");
});

test("parseEmailSimple extracts To header with MIME decoding", () => {
  const b64 = Buffer.from("Recipient", "utf8").toString("base64");
  const parsed = parseEmailSimple(`From: Alice <a@b.com>\r\nTo: =?UTF-8?B?${b64}?= <c@d.com>\r\nSubject: Hi\r\n\r\nBody`);
  assert.equal(parsed.to, "Recipient <c@d.com>");
});
