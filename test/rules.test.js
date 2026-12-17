import { test } from "node:test";
import assert from "node:assert/strict";
import { matchesSenderPattern, matchesKeyword, isWithinQuietHours, evaluatePreRules, shouldSuppressForQuietHours } from "../src/core/rules.js";

test("matchesSenderPattern matches exact, domain, and wildcard patterns", () => {
  assert.equal(matchesSenderPattern("Boss <boss@company.com>", "boss@company.com"), "boss@company.com");
  assert.equal(matchesSenderPattern("alert@bank.com", "@bank.com"), "@bank.com");
  assert.equal(matchesSenderPattern("news@sub.promo.io", "promo.io"), "promo.io");
  assert.equal(matchesSenderPattern("noreply-123@shop.com", "noreply*@shop.com"), "noreply*@shop.com");
  assert.equal(matchesSenderPattern("friend@gmail.com", "boss@company.com"), null);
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
});
