import { test } from "node:test";
import assert from "node:assert/strict";
import { createConversationBuffer, resolveBatchMode } from "../src/core/conversation-buffer.js";

test("conversationBuffer bypasses email and non-buffered event sources immediately", async () => {
  const bypassed = [];
  const buffer = createConversationBuffer({
    autoSchedule: false,
    onBypass: async (env) => { bypassed.push(env.source.kind); }
  });

  const emailRes = await buffer.ingest({ source: { kind: "email", provider: "cf" }, subject: "Hi", body: "Text" });
  const eventRes = await buffer.ingest({ source: { kind: "event", provider: "ops" }, subject: "Alert", body: "Down" });

  assert.equal(emailRes.action, "bypass");
  assert.equal(eventRes.action, "bypass");
  assert.deepEqual(bypassed, ["email", "event"]);
  assert.equal(resolveBatchMode({ source: { kind: "chat", provider: "tg" } }), "buffered");
  assert.equal(resolveBatchMode({ source: { kind: "email", provider: "cf" } }), "immediate");
  buffer.dispose();
});

test("conversationBuffer coalesces chat bursts with debounce, maxWaitMs, and maxBatchSize", async () => {
  let nowMs = 1000;
  const batches = [];
  const buffer = createConversationBuffer({
    autoSchedule: false,
    debounceMs: 5000,
    maxWaitMs: 9000,
    maxBatchSize: 4,
    now: () => nowMs,
    onFlush: async (batch) => { batches.push(batch); return "ok"; }
  });

  const r1 = await buffer.ingest({ source: { kind: "chat", provider: "tg" }, conversation: { id: "c1", type: "dm", name: "Alice" }, sender: "Alice", bodyText: "hey" });
  assert.equal(r1.action, "buffered");
  assert.equal(r1.nextFlushAt, 6000);

  nowMs = 4000;
  const r2 = await buffer.ingest({ source: { kind: "chat", provider: "tg" }, conversation: { id: "c1", type: "dm", name: "Alice" }, sender: "Alice", bodyText: "u awake?" });
  assert.equal(r2.pendingCount, 2);
  assert.equal(r2.nextFlushAt, 9000);

  nowMs = 8000;
  const r3 = await buffer.ingest({ source: { kind: "chat", provider: "tg" }, conversation: { id: "c1", type: "dm", name: "Alice" }, sender: "Alice", bodyText: "prod db is down" });
  assert.equal(r3.nextFlushAt, 10000);

  nowMs = 10000;
  await buffer.flushDue(nowMs);
  assert.equal(batches.length, 1);
  assert.equal(batches[0].messages.length, 3);
  assert.equal(batches[0].contextMessages.length, 0);

  await buffer.ingest({ source: { kind: "chat", provider: "tg" }, conversation: { id: "c2", type: "dm" }, bodyText: "1" });
  await buffer.ingest({ source: { kind: "chat", provider: "tg" }, conversation: { id: "c2", type: "dm" }, bodyText: "2" });
  await buffer.ingest({ source: { kind: "chat", provider: "tg" }, conversation: { id: "c2", type: "dm" }, bodyText: "3" });
  const r4 = await buffer.ingest({ source: { kind: "chat", provider: "tg" }, conversation: { id: "c2", type: "dm" }, bodyText: "4" });
  assert.equal(r4.action, "flushed");
  assert.equal(r4.reason, "max_batch_size");
  assert.equal(batches.length, 2);
  assert.equal(batches[1].messages.length, 4);
  buffer.dispose();
});

test("conversationBuffer flushes pending messages immediately on urgent fast-path", async () => {
  const batches = [];
  const settings = { rules: { alwaysUrgentSenders: ["id:vip-1"], urgentKeywords: ["outage"] } };
  const buffer = createConversationBuffer({
    autoSchedule: false,
    settings,
    onFlush: async (batch) => { batches.push(batch); }
  });

  await buffer.ingest({ source: { kind: "chat", provider: "tg" }, conversation: { id: "c1", type: "group" }, sender: { id: "u1", displayName: "Bob" }, bodyText: "hi" });
  const urgent = await buffer.ingest({ source: { kind: "chat", provider: "tg" }, conversation: { id: "c1", type: "group" }, sender: { id: "vip-1", displayName: "CEO" }, bodyText: "call now" });

  assert.equal(urgent.action, "flushed");
  assert.equal(urgent.reason, "urgent_fast_path");
  assert.equal(batches.length, 1);
  assert.equal(batches[0].messages.length, 2);
  buffer.dispose();
});

test("conversationBuffer drops structural noise without resetting debounce timer and allows trigger exceptions", async () => {
  let nowMs = 1000;
  const batches = [];
  const settings = { rules: { alwaysUrgentSenders: ["handle:@boss"], ignoreConversations: ["id:muted-chat"] } };
  const buffer = createConversationBuffer({
    autoSchedule: false,
    debounceMs: 5000,
    ignoreUnmentionedGroupMessages: true,
    allowMentionsInMuted: true,
    burstThreshold: 3,
    burstWindowMs: 10000,
    settings,
    now: () => nowMs,
    onFlush: async (batch) => { batches.push(batch); }
  });

  const sys = await buffer.ingest({ source: { kind: "chat", provider: "tg" }, conversation: { id: "g1", type: "group" }, bodyText: "joined", signals: { isSystemEvent: true } });
  const empty = await buffer.ingest({ source: { kind: "chat", provider: "tg" }, conversation: { id: "g1", type: "group" }, bodyText: "   " });
  assert.equal(sys.action, "dropped");
  assert.equal(sys.reason, "system_event");
  assert.equal(empty.action, "dropped");
  assert.equal(empty.reason, "empty_message");

  const mentioned = await buffer.ingest({ source: { kind: "chat", provider: "tg" }, conversation: { id: "g1", type: "group" }, bodyText: "hey @me", signals: { mentionsMe: true } });
  assert.equal(mentioned.action, "buffered");
  assert.equal(mentioned.nextFlushAt, 6000);

  nowMs = 3000;
  const unmentioned = await buffer.ingest({ source: { kind: "chat", provider: "tg" }, conversation: { id: "g1", type: "group" }, bodyText: "chatter" });
  assert.equal(unmentioned.action, "dropped");
  assert.equal(unmentioned.reason, "unmentioned_group");
  assert.equal(buffer.getState(mentioned.key).nextFlushAt, 6000);

  const burst = await buffer.ingest({ source: { kind: "chat", provider: "tg" }, conversation: { id: "g1", type: "group" }, bodyText: "something happened" });
  assert.equal(burst.action, "buffered");

  const mutedDrop = await buffer.ingest({ source: { kind: "chat", provider: "tg" }, conversation: { id: "muted-chat", type: "group" }, bodyText: "spam" });
  assert.equal(mutedDrop.action, "dropped");
  assert.equal(mutedDrop.reason, "muted_conversation");

  const mutedMention = await buffer.ingest({ source: { kind: "chat", provider: "tg" }, conversation: { id: "muted-chat", type: "group" }, bodyText: "urgent @me", signals: { mentionsMe: true } });
  assert.equal(mutedMention.action, "buffered");

  const vipInGroup = await buffer.ingest({ source: { kind: "chat", provider: "tg" }, conversation: { id: "g2", type: "group" }, sender: { handle: "@boss" }, bodyText: "status?" });
  assert.equal(vipInGroup.action, "flushed");
  buffer.dispose();
});

test("conversationBuffer tracks sliding context TTL, alert cooldown, and escalation", async () => {
  let nowMs = 1000;
  const batches = [];
  const buffer = createConversationBuffer({
    autoSchedule: false,
    maxContextMessages: 2,
    contextTtlMs: 10000,
    alertCooldownMs: 60000,
    now: () => nowMs,
    onFlush: async (batch) => { batches.push(batch); }
  });

  const m1 = await buffer.ingest({ source: { kind: "chat", provider: "tg" }, conversation: { id: "c1", type: "dm" }, bodyText: "first" });
  await buffer.flush(m1.key);
  buffer.recordAlert(m1.key, 2, nowMs);

  assert.equal(buffer.shouldSuppressAlert(m1.key, 2, 10000).suppressed, true);
  const esc = buffer.shouldSuppressAlert(m1.key, 3, 10000);
  assert.equal(esc.suppressed, false);
  assert.equal(esc.escalated, true);
  assert.equal(buffer.shouldSuppressAlert(m1.key, 2, 70000).suppressed, false);

  nowMs = 5000;
  await buffer.ingest({ source: { kind: "chat", provider: "tg" }, conversation: { id: "c1", type: "dm" }, bodyText: "second" });
  await buffer.ingest({ source: { kind: "chat", provider: "tg" }, conversation: { id: "c1", type: "dm" }, bodyText: "third" });
  await buffer.flush(m1.key);
  assert.equal(batches[1].contextMessages.length, 1);
  assert.equal(batches[1].contextMessages[0].bodyText, "first");

  nowMs = 20000;
  await buffer.ingest({ source: { kind: "chat", provider: "tg" }, conversation: { id: "c1", type: "dm" }, bodyText: "fourth" });
  await buffer.flush(m1.key);
  assert.equal(batches[2].contextMessages.length, 0);
  buffer.dispose();
});

test("conversationBuffer auto-schedule invokes cancel cleanly on dispose", async () => {
  const scheduled = [];
  const canceled = [];
  const buffer = createConversationBuffer({
    debounceMs: 5000,
    schedule: (_fn, ms) => {
      const id = scheduled.length + 1;
      scheduled.push({ id, ms });
      return id;
    },
    cancel: (id) => { canceled.push(id); }
  });

  await buffer.ingest({ source: { kind: "chat", provider: "tg" }, conversation: { id: "c1", type: "dm" }, bodyText: "a" });
  await buffer.ingest({ source: { kind: "chat", provider: "tg" }, conversation: { id: "c1", type: "dm" }, bodyText: "b" });
  buffer.dispose();
  assert.equal(scheduled.length, 2);
  assert.deepEqual(canceled, [1, 2]);
});

test("conversationBuffer honors alwaysUrgentConversations, avoids state leaks on dropped chats, and recovers on flush error", async () => {
  const settings = {
    rules: {
      alwaysUrgentConversations: ["id:inc-room"],
      ignoreConversations: ["id:muted-room"]
    }
  };
  let timerFn = null;
  const flushErrors = [];
  let shouldFail = true;
  const buffer = createConversationBuffer({
    ignoreUnmentionedGroupMessages: true,
    settings,
    schedule: (fn) => { timerFn = fn; return 1; },
    cancel: () => {},
    onFlushError: (err) => { flushErrors.push(err.message); },
    onFlush: async () => {
      if (shouldFail) throw new Error("transient outage");
      return "ok";
    }
  });

  const mutedDrop = await buffer.ingest({ source: { kind: "chat", provider: "tg" }, conversation: { id: "muted-room", type: "group" }, bodyText: "noise" });
  assert.equal(mutedDrop.action, "dropped");
  assert.equal(buffer.getState(mutedDrop.key), null);

  const urgentConv = await buffer.ingest({ source: { kind: "chat", provider: "tg" }, conversation: { id: "inc-room", type: "group" }, bodyText: "status update" }).catch((err) => ({ err }));
  assert.equal(urgentConv.err.message, "transient outage");
  assert.equal(buffer.getState("default:default:conv:default:inc-room").pending.length, 1);

  const buffered = await buffer.ingest({ source: { kind: "chat", provider: "tg" }, conversation: { id: "dm-1", type: "dm" }, bodyText: "hello" });
  assert.equal(buffered.action, "buffered");
  timerFn();
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(flushErrors[0], "transient outage");
  assert.equal(buffer.getState(buffered.key).pending.length, 1);

  shouldFail = false;
  const flushed = await buffer.flushAll("retry");
  assert.equal(flushed.length, 2);
  buffer.dispose();
});
