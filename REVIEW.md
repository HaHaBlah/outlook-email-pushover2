# Code Review Policy

Clean-context code review policy for `outlook-email-pushover`. For human PR workflow, **evidence packet** examples, and rollback steps, see [`docs/CODE_REVIEW.md`](docs/CODE_REVIEW.md).

## Review Procedure
Run every review in a **clean context** (separate session or read-only agent) framed around risk: *what could go wrong, and which check catches it?*

1. Classify the diff's highest **risk tier** from [`#risk-tiers`](#risk-tiers).
2. Check every applicable item in [`#invariants`](#invariants) and [`#learned-rules`](#learned-rules) against the diff, and confirm doc sync when routes, modules, bindings, providers, notifiers, or pipeline stages changed.
3. Verify every candidate finding directly against the exact file and symbol in `src/` or `docs/`, then format output per [`#output-contract`](#output-contract).

*Done when every modified file has been tiered, every applicable invariant and learned rule has been checked, and every reported finding is verified against code (or the diff is confirmed clean with the verified tier and checked invariants listed).*

## Risk Tiers
When a change spans multiple tiers, the highest touched tier governs the entire review.

| Tier | Paths | Requirement |
|------|-------|-------------|
| **Tier 0 (Low)** | `README.md`, `docs/**`, `.github/ISSUE_TEMPLATE/**`, `.github/PULL_REQUEST_TEMPLATE.md`, test-only additions under `test/` | **Green** `npm run check` + clean-context factual/link check |
| **Tier 1 (Medium)** | Non-Tier-2 `src/**` (`src/app.js`, `src/worker.js`, `src/server.js`, `src/core/parse-email.js`, `src/core/rules.js`, `src/core/triage.js`, `src/core/notification-format.js`, `src/providers/**`, `src/notifiers/**`, `src/routes/diagnostics.js`, `src/routes/settings.js`, `src/ui/**`) and `scripts/**` | **Green** `npm run check` + **clean-context review** + **evidence packet** + 1 human reviewer |
| **Tier 2 (High)** | `src/routes/auth.js`, `src/routes/inbound.js`, `src/core/config.js`, `src/core/settings.js`, `src/core/store.js`, `wrangler.jsonc`, `package.json`, `package-lock.json`, `eslint.config.js`, `tsconfig.json`, `.github/workflows/**`, `.github/CODEOWNERS`, `.github/SECURITY.md`, `AGENTS.md`, `REVIEW.md` | **Green** `npm run check` + **clean-context review** + **evidence packet** + mandatory `@HaHaBlah` approval + explicit rollback plan |

## Invariants
- **Auth & secret boundaries:**
  - Every `/settings*` and `/test/*` route calls `authorizeRequest()` (defaulting to `verifyToken(request, env, "ADMIN_TOKEN", "X-Admin-Token")`, returning `401`/`403` when `env.AUTH_PROVIDER` is configured).
  - `/inbound/email` and `/inbound/message` call `authorizeRequest()` (defaulting to `verifyToken(request, env, "INGEST_TOKEN", "X-Ingest-Token")`); under `env.AUTH_PROVIDER`, `POST /inbound/message` enforces `auth.tenant` and ignores untrusted `payload.tenant` hints.
  - `orgLockedPolicies` in `src/core/org-policy.js` cannot be weakened by `userOverrides` (union locked rule lists, preserve locked `quietHours`, prevent disabling/downgrading locked `PromptProfile` categories).
  - Secrets (`ADMIN_TOKEN`, `INGEST_TOKEN`, `aiApiKey`, provider keys, notifier tokens/webhooks, `SecretVault` entries, OAuth refresh tokens, Telegram MTProto sessions) stay gated behind auth and absent from unauthenticated responses, error details, logs, and committed files. `SecretVault` entries are encrypted at rest and recursively stripped by `sanitizeSettingsForExport()` (alongside `POST /settings` and `/settings/import` writes), while `/settings` backup fields (`aiApiKey`, `notificationTargets`) remain gated behind `ADMIN_TOKEN`.
  - Webhook connectors (`slack`, `whatsapp_cloud`, `telegram_bot`, `ms_graph`, `teams`, `matrix` appservice) fail closed with `401` when secrets are missing/invalid (unless `allowUnsigned: true`), and `telegram_mtproto` / `imap` remain strictly read-only.
- **Portable core:** `src/core/`, `src/providers/`, `src/notifiers/`, `src/routes/`, and `src/app.js` use standard Web/JS APIs only so `src/server.js` (Node.js) and `src/worker.js` (Workers) behave identically.
- **Pipeline invariants:**
  - `evaluatePreRules()` precedence stays strictly `neverUrgentSenders` > `ignoreConversations` > `ignoreKeywords` > `alwaysUrgentSenders` > `alwaysUrgentConversations` > `urgentKeywords`.
  - `shouldSuppressForQuietHours()` suppresses AI-classified urgent alerts in `[start, end)` and bypasses suppression for rule-matched urgent alerts when `allowPriorityRules !== false` or when `quietHoursOverride === true`.
  - `triageEnvelope()` / `runTriage()` validate `getTriageSchema(settings.summarize !== false, { categorized })` fields and `VALID_ACCOUNT_TYPES`, try configured fallback models sequentially, and throw an aggregated error only if all models fail.
  - `dispatchNotifications()` uses `Promise.allSettled()` so one failing target stays isolated from other targets.
  - Unhandled errors in `worker.email()` and `POST /inbound/email` call `notifyFailure()` inside a secondary `try/catch` so alerting errors preserve the root error.
- **Offline tests:** Tests run 100% **offline** (**synthetic** emails, `createMemoryStore()`, mocked `fetch` / `env.AI`).
- **Self-deploy scope:** Allow self-deploy features whose developer cost stays flat as users grow (see `AGENTS.md`). Flag only changes that add per-user developer cost or remove documented user-side risk warnings.
- **Doc sync:** Changes to modules, routes, env vars, bindings, providers, notifiers, or pipeline stages update `docs/ARCHITECTURE.md` (and `docs/API.md`, `docs/DEPLOYMENT.md`, `README.md`, `docs/PLAN.md` where triggered) in the same commit/PR.

## CI-Owned Checks
- Leave formatting, whitespace, `_`-prefixed unused variables, and `.d.ts`/`checkJs` types to `npm run check` (`eslint .`, `tsc --noEmit`).
- Inspect generated `worker-configuration.d.ts` only when `wrangler.jsonc` bindings or vars change.
- Suggest clearer names or smaller functions instead of JS comments (`eslint.config.js` rejects all JS comments via `local/no-comments: error`).

## Output Contract
- Report only findings verified against the referenced file and symbol, tied to exact `path:line` with concrete impact and fix.
- Label every comment with Conventional Comments:
  - `issue (blocking):` Bug, security flaw, broken invariant, or missing test/doc sync.
  - `suggestion (non-blocking):` Concrete improvement with rationale.
  - `nitpick (non-blocking):` Minor preference (**cap at 3 per review**).
  - `question:` Genuine ambiguity needing clarification.
- When zero blocking issues remain, summarize the **risk tier** and checked invariants.

## Learned Rules
Append a 1-line check whenever an escaped bug reveals a recurring failure class (alongside an **offline** regression test in `test/`):
- `env.ADMIN_TOKEN` and `env.INGEST_TOKEN` take precedence over store-persisted tokens in `getOrInitToken()` (`src/core/config.js`), so `/settings/rotate-token` does not override env-pinned secrets.
- `cloudflare/auto` requires `response_format: { type: "json_object" }` instead of `json_schema`, and Workers AI models may return output in either `aiData.response` or `aiData.choices[0].message.content` (`src/providers/cloudflare.js`).
- ntfy `X-Sequence-ID` only accepts `^[A-Za-z0-9_-]{1,64}$` (`40049` otherwise); sanitize arbitrary `groupKey`/`conversationId` values deterministically (`src/notifiers/ntfy.js`).
- Never reuse interactive DOM selector classes (like `.notification-target`) purely for styling unrelated widgets (`.profile-category`); scope container queries (`el('targetsContainer').querySelectorAll(...)`) and guard optional `_meta` fields in `populateSettings()` (`src/ui/`).
