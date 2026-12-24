import { test } from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_PROMPT_PROFILE,
  normalizePromptProfile,
  projectProfileForDecisionModel,
  renderLegacyPrompt,
  composePrompt
} from "../src/core/prompt-profile.js";
import { normalizeEnvelope } from "../src/core/envelope.js";

test("normalizePromptProfile and projectProfileForDecisionModel clamp priorities and separate exclusions", () => {
  const normalized = normalizePromptProfile({
    id: "ops",
    name: "Ops Profile",
    categories: [
      { id: "sev1", label: "SEV1", priority: 9, notify: "always", quietHoursOverride: true, promptGuidance: "Outage" },
      { id: "noise", label: "Noise", priority: -2, promptGuidance: "Digest" },
      { id: "disabled_cat", label: "Off", priority: 2, enabled: false, promptGuidance: "Ignore" }
    ]
  });

  assert.equal(normalized.categories[0].priority, 3);
  assert.equal(normalized.categories[1].priority, 0);
  assert.equal(normalized.categories[1].notify, "never");

  const projected = projectProfileForDecisionModel(normalized);
  assert.deepEqual(projected.labels, ["sev1", "noise"]);
  assert.deepEqual(projected.exclusions, ["noise"]);
  assert.equal(projected.priorities.sev1, 3);
  assert.equal(projected.priorities.noise, 0);
});

test("composePrompt orders categories by priority and compiles exclusions", () => {
  const email = normalizeEnvelope({
    source: { kind: "email", provider: "cf" },
    from: "alice@ex.com",
    to: "me@ex.com",
    subject: "Security alert",
    bodyText: "New login detected",
    attachmentsMeta: [{ name: "log.txt", mimeType: "text/plain" }]
  });

  const prompt = composePrompt(DEFAULT_PROMPT_PROFILE, email, { sensitivity: "high", summarize: false });
  const secIdx = prompt.indexOf("critical_security");
  const workIdx = prompt.indexOf("work_blocker");
  const exclIdx = prompt.indexOf("EXCLUSIONS");
  assert.ok(secIdx > 0 && workIdx > secIdx && exclIdx > workIdx);
  assert.ok(prompt.includes("INCOMING EMAIL:"));
  assert.ok(prompt.includes("log.txt (text/plain)"));
  assert.ok(prompt.includes("SENSITIVITY: High"));
  assert.ok(prompt.includes("SUMMARIZATION: Disabled"));
  const outputSpec = prompt.slice(prompt.indexOf("OUTPUT SPECIFICATION:"));
  assert.ok(!outputSpec.includes("\"summary\""));
});

test("composePrompt renders chat transcripts with recent context separated from new messages", () => {
  const batch = {
    kind: "batch",
    source: { kind: "chat", provider: "telegram" },
    conversation: { id: "grp-1", type: "group", name: "Engineering" },
    contextMessages: [
      normalizeEnvelope({
        source: { kind: "chat", provider: "telegram" },
        sender: { displayName: "Alice", handle: "@alice" },
        bodyText: "prod db is down",
        date: "2026-01-01T10:00:00Z"
      })
    ],
    messages: [
      normalizeEnvelope({
        source: { kind: "chat", provider: "telegram" },
        sender: { displayName: "Bob", handle: "@bob" },
        bodyText: "false alarm, recovered",
        date: "2026-01-01T10:01:00Z",
        quotedMessage: { sender: "Alice", text: "prod db is down" },
        attachmentsMeta: [{ name: "note.ogg", mimeType: "audio/ogg", durationSec: 5 }],
        signals: { mentionsMe: true }
      })
    ]
  };

  const prompt = composePrompt(DEFAULT_PROMPT_PROFILE, batch, { summarize: true });
  assert.ok(prompt.includes("INCOMING CHAT:"));
  assert.ok(prompt.includes("RECENT CONTEXT (already triaged):"));
  assert.ok(prompt.includes("NEW MESSAGES TO EVALUATE:"));
  assert.ok(prompt.includes("mentions_me"));
  assert.ok(prompt.includes('replying to Alice: "prod db is down"'));
  assert.ok(prompt.includes("note.ogg (audio/ogg, 5s)"));
  assert.ok(prompt.includes("\"summary\""));
});

test("composePrompt renders event/notification blocks and renderLegacyPrompt preserves v1 tokens", () => {
  const event = normalizeEnvelope({
    source: { kind: "event", provider: "github" },
    subject: "Build red",
    bodyText: "main failed",
    labels: ["ci"]
  });
  const evPrompt = composePrompt(DEFAULT_PROMPT_PROFILE, event);
  assert.ok(evPrompt.includes("INCOMING EVENT:"));
  assert.ok(evPrompt.includes("LABELS: ci"));

  const legacy = renderLegacyPrompt("Eval {{sender}} | {{subject}} | {{body}}", { from: "a@b.com", subject: "Sub", body: "Text" }, { sensitivity: "low" });
  assert.ok(legacy.startsWith("Eval a@b.com | Sub | Text"));
  assert.ok(legacy.includes("SENSITIVITY: Low"));
});
