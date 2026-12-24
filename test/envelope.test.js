import { test } from "node:test";
import assert from "node:assert/strict";
import {
  VALID_SOURCE_KINDS,
  VALID_CONVERSATION_TYPES,
  parseFiniteNumber,
  parseSenderIdentity,
  formatEnvelopeSender,
  isEnvelopeBatch,
  isMessageEnvelope,
  normalizeEnvelope,
  emailToEnvelope
} from "../src/core/envelope.js";
import {
  DEFAULT_TENANT_CONTEXT,
  resolveTenantContext,
  isDefaultTenant,
  tenantScopeKey,
  normalizeHooks,
  runLifecycleHook
} from "../src/core/context.js";

test("parseSenderIdentity and formatEnvelopeSender handle strings and typed objects", () => {
  assert.deepEqual(parseSenderIdentity("Alice <alice@ex.com>"), {
    id: "",
    handle: "",
    displayName: "Alice",
    address: "alice@ex.com"
  });
  assert.equal(formatEnvelopeSender(parseSenderIdentity('"Alice" <alice@ex.com>')), '"Alice" <alice@ex.com>');
  assert.deepEqual(parseSenderIdentity("bob@ex.com"), {
    id: "",
    handle: "",
    displayName: "",
    address: "bob@ex.com"
  });
  assert.deepEqual(parseSenderIdentity("@alice"), {
    id: "",
    handle: "@alice",
    displayName: "",
    address: ""
  });
  assert.equal(formatEnvelopeSender({ id: "u42", handle: "@alice", displayName: "Alice", address: "" }), "Alice (@alice)");
  assert.equal(formatEnvelopeSender({ id: "u42" }), "u42");
  assert.equal(formatEnvelopeSender(""), "Unknown Sender");
  assert.equal(formatEnvelopeSender(null), "Unknown Sender");
});

test("normalizeEnvelope normalizes email, chat, event, and notification sources safely", () => {
  assert.ok(VALID_SOURCE_KINDS.has("chat"));
  assert.ok(VALID_CONVERSATION_TYPES.has("group"));

  const chat = normalizeEnvelope({
    source: { kind: "chat", provider: "telegram" },
    conversation: { id: "tg-100", type: "group", name: "Ops Room" },
    sender: { id: "55", handle: "@dev", displayName: "Dev" },
    bodyHtml: "<p>Prod <b>down</b></p>",
    quotedMessage: { from: "Alice", text: "Is api healthy?", id: "m1" },
    attachmentsMeta: [{ name: "voice.ogg", mimeType: "audio/ogg", durationSec: 12, data: "SECRET_BIN", buffer: [1, 2] }],
    signals: { mentionsMe: true, isReplyToMe: true, attachmentTypes: ["audio"] }
  }, { maxBodyLength: 100 });

  assert.equal(isMessageEnvelope(chat), true);
  assert.equal(isEnvelopeBatch(chat), false);
  assert.equal(chat.bodyText, "Prod down");
  assert.equal(chat.quotedMessage.sender, "Alice");
  assert.equal(chat.quotedMessage.messageId, "m1");
  assert.deepEqual(chat.attachmentsMeta, [{ name: "voice.ogg", mimeType: "audio/ogg", durationSec: 12 }]);
  assert.equal(chat.signals.mentionsMe, true);
  assert.equal(chat.signals.isDirectMessage, false);

  const event = normalizeEnvelope({
    source: { kind: "event", provider: "github" },
    subject: "CI failed",
    body: "0123456789",
    labels: ["ci", " ", "critical"]
  }, { maxBodyLength: 5 });
  assert.equal(event.source.kind, "event");
  assert.equal(event.conversation.type, "broadcast");
  assert.equal(event.bodyText, "01234");
  assert.deepEqual(event.labels, ["ci", "critical"]);

  const notification = normalizeEnvelope({
    source: { kind: "notification", provider: "android" },
    subject: "WhatsApp",
    bodyText: "Call me back"
  });
  assert.equal(notification.source.kind, "notification");
  assert.equal(notification.bodyText, "Call me back");
});

test("emailToEnvelope wraps parsed email fields and preserves defaults", () => {
  const env = emailToEnvelope({
    from: "Alice <alice@ex.com>",
    to: "me@ex.com",
    subject: "",
    body: "Hello",
    messageId: "m-123"
  }, { provider: "cloudflare" });

  assert.equal(env.source.kind, "email");
  assert.equal(env.source.provider, "cloudflare");
  assert.equal(env.subject, "(No Subject)");
  assert.equal(env.conversation.type, "email");
  assert.equal(env.id, "m-123");
  assert.equal(env.bodyText, "Hello");
  assert.equal(isEnvelopeBatch({ kind: "batch", messages: [] }), true);
});

test("TenantContext helpers and lifecycle hook runner handle defaults and isolate onError failures", async () => {
  assert.deepEqual(resolveTenantContext(), DEFAULT_TENANT_CONTEXT);
  assert.equal(isDefaultTenant(resolveTenantContext()), true);
  assert.equal(isDefaultTenant("acme"), false);
  assert.deepEqual(resolveTenantContext(" acme "), { orgId: "acme", userId: "default", accountId: "default" });
  assert.equal(tenantScopeKey({ orgId: "acme", userId: "u1" }, "settings"), "acme:u1:settings");

  const calls = [];
  const hooks = normalizeHooks([
    null,
    {
      beforeRules: (_ctx, input) => {
        calls.push("h1");
        return input;
      },
      onError: () => {
        calls.push("err1");
        throw new Error("hook exploded");
      }
    },
    {
      onError: () => {
        calls.push("err2");
      }
    }
  ]);

  assert.equal(hooks.length, 2);
  const out = await runLifecycleHook(hooks, "beforeRules", [{}, { ok: true }]);
  assert.deepEqual(out, { ok: true });
  await runLifecycleHook(hooks, "onError", [{}, {}, new Error("root")]);
  assert.deepEqual(calls, ["h1", "err1", "err2"]);
});

test("parseFiniteNumber rejects empty, null, and boolean values while hooks chain transforms", async () => {
  assert.equal(parseFiniteNumber(null), null);
  assert.equal(parseFiniteNumber(undefined), null);
  assert.equal(parseFiniteNumber(""), null);
  assert.equal(parseFiniteNumber("  "), null);
  assert.equal(parseFiniteNumber(false), null);
  assert.equal(parseFiniteNumber(true), null);
  assert.equal(parseFiniteNumber(0), 0);
  assert.equal(parseFiniteNumber("12.5"), 12.5);

  const env = normalizeEnvelope({
    source: { kind: "chat", provider: "tg" },
    bodyText: "voice",
    attachmentsMeta: [{ name: "a.ogg", mimeType: "audio/ogg", durationSec: null, sizeBytes: "" }]
  });
  assert.deepEqual(env.attachmentsMeta, [{ name: "a.ogg", mimeType: "audio/ogg" }]);

  const chained = await runLifecycleHook([
    { beforeRules: (_ctx, input) => ({ ...input, bodyText: input.bodyText + ":r1" }) },
    { beforeRules: (_ctx, input) => ({ ...input, bodyText: input.bodyText + ":r2" }) }
  ], "beforeRules", [{}, { bodyText: "start" }]);
  assert.equal(chained.bodyText, "start:r1:r2");

  const chainedPrompt = await runLifecycleHook([
    { beforeModel: (_ctx, _input, prompt) => prompt + "|m1" },
    { beforeModel: (_ctx, _input, prompt) => ({ prompt: prompt + "|m2" }) }
  ], "beforeModel", [{}, {}, "base"]);
  assert.equal(chainedPrompt.prompt, "base|m1|m2");
});
