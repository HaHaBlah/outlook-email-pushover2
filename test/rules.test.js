import { test } from "node:test";
import assert from "node:assert/strict";
import { matchesSenderPattern, matchesConversationPattern, matchesKeyword, isWithinQuietHours, evaluatePreRules, shouldSuppressForQuietHours } from "../src/core/rules.js";

test("matchesSenderPattern matches exact, domain, and wildcard patterns", () => {
  assert.equal(matchesSenderPattern("Boss <boss@company.com>", "boss@company.com"), "boss@company.com");
  assert.equal(matchesSenderPattern("alert@bank.com", "@bank.com"), "@bank.com");
  assert.equal(matchesSenderPattern("news@sub.promo.io", "promo.io"), "promo.io");
  assert.equal(matchesSenderPattern("noreply-123@shop.com", "noreply*@shop.com"), "noreply*@shop.com");
  assert.equal(matchesSenderPattern("friend@gmail.com", "boss@company.com"), null);
});

test("matchesSenderPattern matches typed sender identities and prefixes", () => {
  const sender = { id: "tg-42", handle: "@alice_ops", displayName: "Alice Ops", address: "alice@company.com" };
  assert.equal(matchesSenderPattern(sender, "id:tg-42"), "id:tg-42");
  assert.equal(matchesSenderPattern(sender, "handle:alice_ops"), "handle:alice_ops");
  assert.equal(matchesSenderPattern(sender, "handle:@alice_*"), "handle:@alice_*");
  assert.equal(matchesSenderPattern(sender, "name:Alice*"), "name:Alice*");
  assert.equal(matchesSenderPattern(sender, "email:@company.com"), "email:@company.com");
  assert.equal(matchesSenderPattern(sender, "tg-42"), "tg-42");
  assert.equal(matchesSenderPattern(sender, "@alice_ops"), "@alice_ops");
  assert.equal(matchesSenderPattern(sender, "id:other"), null);
  assert.equal(matchesSenderPattern(sender, "name:"), null);
  assert.equal(matchesSenderPattern(sender, "email:"), null);
  assert.equal(matchesSenderPattern({ displayName: "Ops Team", address: "" }, "email:ops"), null);
  assert.equal(matchesSenderPattern("Notifications <alice@example.com>", "email:notifications"), null);
  assert.equal(matchesSenderPattern("Notifications <alice@example.com>", "email:example.com"), "email:example.com");
});

test("matchesConversationPattern supports id, type, name, and wildcards", () => {
  const conv = { id: "room-99", type: "group", name: "On-Call Alerts" };
  assert.equal(matchesConversationPattern(conv, "id:room-99"), "id:room-99");
  assert.equal(matchesConversationPattern(conv, "type:group"), "type:group");
  assert.equal(matchesConversationPattern(conv, "name:On-Call*"), "name:On-Call*");
  assert.equal(matchesConversationPattern(conv, "room-99"), "room-99");
  assert.equal(matchesConversationPattern(conv, "type:dm"), null);
  assert.equal(matchesConversationPattern(conv, "name:"), null);
});

test("evaluatePreRules handles conversation rules and EnvelopeBatch precedence", () => {
  const settings = {
    rules: {
      neverUrgentSenders: ["id:bot-1"],
      ignoreConversations: ["name:Random"],
      alwaysUrgentSenders: ["id:vip-9"],
      alwaysUrgentConversations: ["id:inc-1"]
    }
  };

  const mixedBatch = {
    kind: "batch",
    conversation: { id: "chat-1", type: "group", name: "Team" },
    messages: [
      { sender: { id: "bot-1" }, bodyText: "ping" },
      { sender: { id: "vip-9" }, bodyText: "server down" }
    ]
  };
  const vipRes = evaluatePreRules(mixedBatch, settings);
  assert.equal(vipRes.is_urgent, true);
  assert.equal(vipRes._ruleMatch.rule, "alwaysUrgentSenders");

  const allIgnoredBatch = {
    kind: "batch",
    conversation: { id: "chat-1", type: "group", name: "Team" },
    messages: [{ sender: { id: "bot-1" }, bodyText: "ping" }]
  };
  assert.equal(evaluatePreRules(allIgnoredBatch, settings).is_urgent, false);

  const ignoredConv = evaluatePreRules({
    source: { kind: "chat", provider: "tg" },
    conversation: { id: "c9", type: "group", name: "Random" },
    sender: { id: "vip-9" },
    bodyText: "hi"
  }, settings);
  assert.equal(ignoredConv.is_urgent, false);
  assert.equal(ignoredConv._ruleMatch.rule, "ignoreConversations");

  const alwaysConv = evaluatePreRules({
    source: { kind: "chat", provider: "tg" },
    conversation: { id: "inc-1", type: "group", name: "Incidents" },
    sender: { id: "dev-2" },
    bodyText: "investigating"
  }, settings);
  assert.equal(alwaysConv.is_urgent, true);
  assert.equal(alwaysConv._ruleMatch.rule, "alwaysUrgentConversations");
});

test("matchesKeyword matches literal and regex patterns", () => {
  assert.equal(matchesKeyword("Production OUTAGE alert", "outage"), "outage");
  assert.equal(matchesKeyword("Your code is 482910", "/\\b\\d{6}\\b/"), "/\\b\\d{6}\\b/");
  assert.equal(matchesKeyword("Weekly newsletter", "outage"), null);
});

test("isWithinQuietHours handles overnight and same-day ranges", () => {
  const quietOvernight = { enabled: true, start: "22:00", end: "07:00", timezoneOffsetMinutes: 0 };
  assert.equal(isWithinQuietHours(quietOvernight, new Date("2026-01-01T23:30:00Z")), true);
  assert.equal(isWithinQuietHours(quietOvernight, new Date("2026-01-01T06:59:00Z")), true);
  assert.equal(isWithinQuietHours(quietOvernight, new Date("2026-01-01T12:00:00Z")), false);

  const quietDay = { enabled: true, start: "12:00", end: "14:00", timezoneOffsetMinutes: 60 };
  assert.equal(isWithinQuietHours(quietDay, new Date("2026-01-01T11:30:00Z")), true);
  assert.equal(isWithinQuietHours(quietDay, new Date("2026-01-01T14:00:00Z")), false);
});

test("evaluatePreRules respects neverUrgent before alwaysUrgent", () => {
  const settings = {
    rules: {
      neverUrgentSenders: ["noreply@*"],
      alwaysUrgentSenders: ["@company.com"],
      urgentKeywords: ["CRITICAL"],
      ignoreKeywords: ["unsubscribe"]
    }
  };

  const ignored = evaluatePreRules({ sender: "noreply@company.com", subject: "CRITICAL", body: "hi" }, settings);
  assert.equal(ignored.is_urgent, false);
  assert.equal(ignored._ruleMatch.rule, "neverUrgentSenders");

  const priority = evaluatePreRules({ sender: "ceo@company.com", subject: "Hello", body: "Call me" }, settings);
  assert.equal(priority.is_urgent, true);
  assert.equal(priority._ruleMatch.rule, "alwaysUrgentSenders");
});

test("shouldSuppressForQuietHours suppresses AI alerts but allows priority rules when configured", () => {
  const settings = {
    rules: {
      quietHours: { enabled: true, start: "22:00", end: "07:00", timezoneOffsetMinutes: 0, allowPriorityRules: true }
    }
  };
  const night = new Date("2026-01-01T23:00:00Z");

  assert.equal(shouldSuppressForQuietHours({ is_urgent: true, _meta: { source: "ai" } }, settings, night), true);
  assert.equal(shouldSuppressForQuietHours({ is_urgent: true, _meta: { source: "rule" } }, settings, night), false);
  assert.equal(shouldSuppressForQuietHours({ is_urgent: true, _meta: { source: "ai", quietHoursOverride: true } }, settings, night), false);
});
