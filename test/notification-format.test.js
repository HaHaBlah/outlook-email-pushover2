import { test } from "node:test";
import assert from "node:assert/strict";
import {
  truncateText,
  truncateUtf8Bytes,
  utf8ByteLength,
  escapeMarkup,
  escapeMarkupBounded,
  formatShortSender,
  buildEmailTitle,
  buildMetadataLines,
  buildFooterLines,
  composeBoundedMessage
} from "../src/core/notification-format.js";

test("truncateText handles limits and preserves surrogate pairs", () => {
  assert.equal(truncateText("hello", 10), "hello");
  assert.equal(truncateText("hello world", 5), "hell…");
  assert.equal(truncateText("hello", 1), "…");
  assert.equal(truncateText("hello", 0), "");
  assert.equal(truncateText("a😀b", 3), "a…");
  assert.equal(truncateText("😀😀", 2), "…");
});

test("truncateUtf8Bytes bounds multi-byte UTF-8 without splitting code points", () => {
  const emojiText = "🚨".repeat(10);
  const bounded = truncateUtf8Bytes(emojiText, 12);
  assert.ok(utf8ByteLength(bounded) <= 12);
  assert.ok(bounded.endsWith("…"));
  assert.equal(bounded, "🚨🚨…");

  const cjk = "你好世界测试";
  const cjkBounded = truncateUtf8Bytes(cjk, 10);
  assert.ok(utf8ByteLength(cjkBounded) <= 10);
  assert.equal(cjkBounded, "你好…");

  assert.equal(truncateUtf8Bytes("abc", 3), "abc");
  assert.equal(truncateUtf8Bytes("abcd", 3), "…");
  assert.equal(truncateUtf8Bytes("abcde", 4), "a…");
  assert.equal(truncateUtf8Bytes("abcd", 2), "");
});

test("escapeMarkupBounded escapes markup and avoids splitting entities", () => {
  assert.equal(escapeMarkup("a & b <c>"), "a &amp; b &lt;c&gt;");
  assert.equal(escapeMarkupBounded("a<b", 5), "a…");
  assert.equal(escapeMarkupBounded("a<bc", 6), "a&lt;…");
  assert.equal(escapeMarkupBounded("a<b", 6), "a&lt;b");
  assert.equal(escapeMarkupBounded("a😀b", 3), "a…");
});

test("formatShortSender extracts display name or address and drops unknown", () => {
  assert.equal(formatShortSender(""), "");
  assert.equal(formatShortSender("Unknown Sender"), "");
  assert.equal(formatShortSender("unknown sender"), "");
  assert.equal(formatShortSender('  "Alice Smith" <alice@ex.com> '), "Alice Smith");
  assert.equal(formatShortSender("<alice@ex.com>"), "alice@ex.com");
  assert.equal(formatShortSender("bob@ex.com"), "bob@ex.com");
});

test("buildEmailTitle combines short sender and subject within limit", () => {
  assert.equal(buildEmailTitle({ sender: "Alice <a@ex.com>", subject: "Contract" }), "Alice — Contract");
  assert.equal(buildEmailTitle({ sender: "Unknown Sender", subject: "Server Down" }), "Server Down");
  assert.equal(buildEmailTitle({ sender: "", title: "Fallback" }), "Fallback");
  assert.equal(buildEmailTitle({ sender: "Alice <a@ex.com>", subject: "A very long subject line" }, 15).length, 15);
});

test("buildMetadataLines and buildFooterLines obey flags", () => {
  assert.deepEqual(buildMetadataLines({ sender: "a@b.com", to: "c@d.com" }), ["From: a@b.com", "To: c@d.com"]);
  assert.deepEqual(buildMetadataLines({ sender: "a@b.com" }), ["From: a@b.com"]);
  assert.deepEqual(buildFooterLines({ reason: "Urgent", accountType: "WORK" }), ["Reason: Urgent", "Type: WORK"]);
  assert.deepEqual(buildFooterLines({ reason: "Urgent", accountType: "WORK", includeReason: false, includeAccountType: false }), []);
});

test("composeBoundedMessage keeps header and footer intact while truncating middle body", () => {
  const header = "From: alice@ex.com\nTo: bob@ex.com";
  const footer = "Reason: Urgent\nType: WORK";
  const msg = composeBoundedMessage({ header, body: "X".repeat(500), footer, maxLength: 120 });
  assert.ok(msg.length <= 120);
  assert.ok(msg.startsWith(header + "\n\n"));
  assert.ok(msg.endsWith("\n\n" + footer));
  assert.ok(msg.includes("…"));

  const emptyBodyMsg = composeBoundedMessage({ header, body: "   ", footer });
  assert.ok(emptyBodyMsg.includes("(No message body)"));

  const tightMsg = composeBoundedMessage({ header: "H".repeat(60), body: "Body", footer: "F".repeat(60), maxLength: 50 });
  assert.ok(tightMsg.length <= 50);
  assert.ok(tightMsg.startsWith("H"));
});
