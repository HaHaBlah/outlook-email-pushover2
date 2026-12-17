# Automated & Clean-Context Code Review Guidelines

Code review policy for `outlook-email-pushover`, aligned with [Solving code review at Anthropic](https://claude.dev/blog/solving-code-review-at-anthropic/) and [`docs/CODE_REVIEW.md`](docs/CODE_REVIEW.md).

## 1. Core Principle
- **Reframe review around risk:** Ask *"What could go wrong with this change, and which check—automated or human—is best suited to catch it?"*
- **Creator ≠ reviewer:** Never rely solely on the authoring session to review its own diff. Run an independent clean-context session or read-only review agent against this file before merging.

## 2. Risk Tiers (Path-Based Triggers)
If a change spans multiple tiers, the highest tier governs the entire review.

| Tier | Paths | Requirement |
|------|-------|-------------|
| **Tier 0 (Low)** | `README.md`, `docs/**` (excluding `AGENTS.md`, `REVIEW.md`), `.github/ISSUE_TEMPLATE/**`, `.github/PULL_REQUEST_TEMPLATE.md`, test-only additions under `test/` | Green `npm run check` + clean-context check for factual/link accuracy |
| **Tier 1 (Medium)** | `src/app.js`, `src/worker.js`, `src/server.js`, `src/core/parse-email.js`, `src/core/rules.js`, `src/core/triage.js`, `src/providers/**`, `src/notifiers/**`, `src/routes/diagnostics.js`, `src/routes/settings.js`, `src/ui/**` | Green `npm run check` + independent review against invariants + 1 human reviewer (maintainer or informed author with evidence packet) |
| **Tier 2 (High)** | `src/routes/auth.js`, `src/routes/inbound.js`, `src/core/config.js`, `src/core/settings.js`, `src/core/store.js`, `wrangler.jsonc`, `package.json`, `package-lock.json`, `eslint.config.js`, `tsconfig.json`, `.github/workflows/**`, `.github/CODEOWNERS`, `.github/SECURITY.md`, `AGENTS.md`, `REVIEW.md` | Green `npm run check` + independent review + **mandatory human maintainer approval** (`@HaHaBlah`) + **explicit rollback plan** |

## 3. Always Check (High-Signal Invariants)
- **Auth & Secret Boundaries:**
  - Every `/settings*` and `/test/*` route calls `verifyToken(request, env, "ADMIN_TOKEN", "X-Admin-Token")`.
  - `/inbound/email` calls `verifyToken(request, env, "INGEST_TOKEN", "X-Ingest-Token")`.
  - Secrets (`ADMIN_TOKEN`, `INGEST_TOKEN`, `aiApiKey`, provider keys, notifier tokens/webhooks) are never exposed in unauthenticated responses, error details, logs, or committed files.
- **Runtime Portability:**
  - `src/core/`, `src/providers/`, `src/notifiers/`, `src/routes/`, and `src/app.js` must avoid Cloudflare-only globals so `src/server.js` (Node.js) stays behaviorally identical to `src/worker.js`.
- **Pipeline Invariants:**
  - `evaluatePreRules()` precedence stays strictly `neverUrgentSenders` > `ignoreKeywords` > `alwaysUrgentSenders` > `urgentKeywords`.
  - `shouldSuppressForQuietHours()` suppresses AI-classified urgent emails during quiet hours and only bypasses suppression for rule-matched urgent emails when `allowPriorityRules !== false`.
  - `runTriage()` validates `TRIAGE_SCHEMA` fields and `VALID_ACCOUNT_TYPES`, tries configured fallback models sequentially, and throws an aggregated error only if all models fail.
  - `dispatchNotifications()` uses `Promise.allSettled()` so one failing target never blocks others.
  - Unhandled errors in `worker.email()` and `POST /inbound/email` invoke `notifyFailure()` wrapped in a secondary `try/catch` so alerting failures do not mask the root error.
- **Test & UI Constraints:**
  - Tests must run 100% offline using synthetic emails, `createMemoryStore()`, and mocked `fetch` / `env.AI` bindings only.
  - Keep `/settings` UI (`src/ui/`) minimal (no top navigation bar or UI bloat while backend work is active).
- **Doc Sync:**
  - Changes to modules, routes, env vars, bindings, providers, notifiers, or pipeline stages must update `docs/ARCHITECTURE.md` (and `docs/API.md`, `docs/DEPLOYMENT.md`, or `README.md` as applicable) in the same PR.

## 4. Skip (Handled Deterministically by CI)
- Do **not** comment on formatting, whitespace, unused `_`-prefixed parameters, or TypeScript (`.d.ts` / `checkJs`) types — these are enforced deterministically by `npm run check` (`eslint .` and `tsc --noEmit`).
- Do **not** review generated `worker-configuration.d.ts` unless bindings or vars in `wrangler.jsonc` changed.
- **CRITICAL:** Never suggest adding inline or JSDoc comments in `.js` files — `eslint.config.js` enforces `local/no-comments: error`.

## 5. False-Positive Verification & Output Contract
- **Verify before posting:** Cross-check every potential finding against the actual referenced file and symbol. Drop speculative or unverified claims.
- **Conventional Comments + Severity:** Label every comment clearly:
  - `issue (blocking):` Blocker or Important bug, security flaw, broken invariant, or missing test/doc sync.
  - `suggestion (non-blocking):` Concrete improvement with code or rationale.
  - `nitpick (non-blocking):` Minor preference — **hard cap of 3 nits per review**.
  - `question:` Genuine ambiguity needing clarification before judging.
- **Precision:** Tie every finding to an exact `path:line` and explain concrete impact and fix. If no blocking issues exist, give a brief summary confirming what was checked.

## 6. Learned Rules (Incident Feedback Loop)
When a bug escapes review or breaks production, add a regression test in `test/` and, if it represents a recurring class of mistake, append a 1-line check here:
- `env.ADMIN_TOKEN` and `env.INGEST_TOKEN` take precedence over KV-stored tokens in `getOrInitToken()` (`src/core/config.js`), so `/settings/rotate-token` does not override env-pinned secrets.
- Cloudflare `cloudflare/auto` requires `response_format: { type: "json_object" }` rather than `json_schema`, and Workers AI models may return output in either `aiData.response` or `aiData.choices[0].message.content` (`src/providers/cloudflare.js`).
