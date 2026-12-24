# Project: outlook-email-pushover

AI email triage on Cloudflare Workers (`src/worker.js`) and standalone Node.js (`src/server.js`) sharing `src/app.js`.

## Verify
Run `npm run check` (ESLint, `wrangler types && tsc --noEmit`, offline `node --test`) after every change; it must exit `0`. See `package.json` for all scripts.

## Docs (read & sync on trigger)
- Before editing modules, pipeline stages, bindings, storage, providers, notifiers, or routes — read and sync `docs/ARCHITECTURE.md` in the same commit.
- When designing or implementing planned Phases 5–8 (multi-source envelopes, chat buffering, categorized prompts, multi-hoster/mobile/SaaS ports) — read `docs/TARGET_ARCHITECTURE.md`.
- When executing a phase or checking roadmap scope — read `docs/PLAN.md` and check off completed tasks in the same commit.
- When running **live** user E2E checks, closing a stage **sign-off**, or updating manual test probes — read and sync `docs/E2E_TESTING.md`.
- For every **clean-context review**, **risk tier** check, or regression-rule update — read `REVIEW.md`.
- When HTTP routes, auth tokens/headers, or request/response schemas change — read and sync `docs/API.md`.
- When setup, env vars, bindings, observability, or rollback change — read and sync `docs/DEPLOYMENT.md` and `README.md`.
- For **evidence packet** formatting, PR templates, CI, lint rules, or human review process — read and sync `docs/CODE_REVIEW.md` and `docs/CONTRIBUTING.md`.
- **Placement:** Keep `README.md`, `AGENTS.md`, and `REVIEW.md` at repo root; GitHub community/CI files under `.github/`; all other project docs under `docs/`.

## Hard guardrails
- **Zero JS comments:** Write self-explanatory JS with zero comments (`local/no-comments` fails CI; line-1 shebang in `scripts/` excepted).
- **Portable core:** Keep `src/core/`, `src/providers/`, `src/notifiers/`, `src/routes/`, and `src/app.js` on standard Web/JS APIs so `src/server.js` and `src/worker.js` behave identically.
- **Offline tests:** Test exclusively with **synthetic** emails, `createMemoryStore()`, and mocked `fetch` / `env.AI` in the matching domain suite under `test/`.
- **Self-deploy scope:** Assuming self-deploy, allow any feature, channel, connector, or UI/PWA capability whose developer cost stays flat as users grow (including Web Push/PWA, richer `/settings` UI, email-sending notifiers, and opt-in bridge/user-account adapters with documented user-side trade-offs). Limit exclusions to options that incur per-user developer cost.
- **Modular boundaries:** Keep modules focused on one domain responsibility (~150–250 lines guideline; keep cohesive HTML templates and test suites intact).

## Workflow
### Per change
1. Implement the change and **offline** tests in the matching `test/*.test.js` file. *Done when `npm run check` is **green**.*
2. Update every doc whose trigger fired, verifying every path, symbol, and behavior against `src/`. *Done when every triggered doc matches `src/` and the diff.*
3. Run a **clean-context review** (separate session or read-only review subagent) against `REVIEW.md` and resolve every `issue (blocking)`. *Done when the reviewer reports zero blocking issues and confirms the **risk tier** (Tier 2 also carries an explicit rollback plan and flags `@HaHaBlah`).*
4. Deliver an **evidence packet** citing exact `npm run check` counts, tests added/updated, **risk tier**, and docs synced. *Done when every claim in the handoff cites verified output from this session.*

### Phase execution
When executing a phase from `docs/PLAN.md`, complete every task in the active phase in one session (pausing only for missing requirements or denied permissions), check off completed `docs/PLAN.md` tasks, promote the active phase's acceptance contract in `docs/E2E_TESTING.md` into verified executable probes, complete Steps 1–4 above, and commit (`git add -A && git commit -m "<phase summary>"`).

### Regression fixes
Add an **offline** regression test in `test/` that fails before the fix and passes after; for any recurring failure class, append a 1-line check to **Learned Rules** in `REVIEW.md`.
