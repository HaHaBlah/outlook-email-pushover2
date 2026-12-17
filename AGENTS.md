# Project: outlook-email-pushover

AI email triage on Cloudflare Workers. Inbound email is parsed, evaluated against user rules by an LLM or decision model, and urgent mail triggers mobile push notifications.

## Current state
- Entry points: `src/worker.js` (`fetch` + `email` handlers) and `src/server.js` (Node.js adapter). Shared router: `src/app.js`. Config: `wrangler.jsonc`.
- Read `docs/ARCHITECTURE.md` for the current technical architecture and `docs/PLAN.md` for requirements and phase tasks.

## Commands
- `npm install`
- `npm run check` (run after every change; all tests must pass before moving on)
- `npm run dev` (serves http://localhost:8787)

## Documentation rules
- **Always keep `docs/ARCHITECTURE.md` continually updated:** Whenever you add, move, rename, or modify modules, entry points, bindings, storage adapters, routes, AI providers, notification channels, or triage pipeline behavior, update `docs/ARCHITECTURE.md` in the same task/commit so it remains an accurate technical reference.
- **Keep supporting docs in sync:**
  - Update `docs/API.md` when HTTP endpoints, auth tokens/headers, or request/response schemas change.
  - Update `docs/DEPLOYMENT.md` and `README.md` when setup, environment variables, bindings, observability, rollback, or deployment behavior change.
  - Update `docs/CONTRIBUTING.md`, `docs/CODE_REVIEW.md`, or `REVIEW.md` when CI, lint rules, risk tiers, review invariants, or contribution workflows change.
  - Update `docs/PLAN.md` checkboxes as phase tasks are completed.
- **Doc placement:** Keep `README.md`, `AGENTS.md`, and `REVIEW.md` at the repository root; place GitHub community health, templates, and CI workflows (`CODEOWNERS`, `SECURITY.md`, `PULL_REQUEST_TEMPLATE.md`, `ISSUE_TEMPLATE/`, `workflows/`) under `.github/`; place all other project documentation inside `docs/`. Do not invent undocumented behavior in docs—verify against the code.

## Review & verification workflow
- **Independent review pass (creator ≠ reviewer):** Never rely solely on the authoring session to review its own diff. Before committing or declaring work ready for review, run an independent clean-context review (separate session or read-only review subagent) against `REVIEW.md` and `docs/CODE_REVIEW.md`.
- **Risk tiers:** Classify changes using the Tier 0 / Tier 1 / Tier 2 matrix in `REVIEW.md`. Tier 2 changes (auth, ingest, config/store, bindings, dependencies, CI, governance) require explicit maintainer review (`@HaHaBlah`) and a rollback plan.
- **Evidence-based handoff:** Ground every final summary and PR description in verified command output (`npm run check` counts/results), tests added or updated in `test/`, and docs kept in sync.
- **Incident-to-rule loop:** When fixing an escaped bug or regression, add an offline regression test in `test/` and, if it represents a recurring failure class, add a concise check to the Learned Rules section of `REVIEW.md`.

## Autonomous execution workflow
- Work through an entire Phase from `docs/PLAN.md` in a single session without stopping between tasks unless blocked by a missing requirement or denied permission.
- For each task in the active phase: write/update tests, implement the code, update affected docs (`docs/ARCHITECTURE.md`, etc.), run `npm run check`, and fix any failures immediately.
- Once all tasks in the phase pass `npm run check`, run an independent clean-context review pass against `REVIEW.md`, update `docs/PLAN.md` checkboxes and affected docs (`README.md` / `docs/`), create a local git commit (`git add -A && git commit -m "<phase summary>"`), and present a concise, evidence-backed summary of changes and test results.

## Hard rules
- Keep the web UI minimal while the backend is still incomplete and undergoing testing: UI work is intentionally deferred for now, so keep `/settings` as a minimal single-page test harness (no top nav bar or UI polish/bloat) solely to enable backend testing.
- Test with synthetic emails and mocked `fetch`/AI bindings only.
- Follow `eslint.config.js` rules: **no comments anywhere in JS files** (`local/no-comments`, to maximize AI performance/context signal) and `no-unused-vars` with `_` prefix.
- Keep files modular and focused on a single responsibility (aim for ~150–250 lines as a guideline, not a hard cap—do not awkwardly split cohesive files like HTML templates or test suites just to hit a line count). Split source code by domain (`src/core/`, `src/notifiers/`, `src/providers/`, `src/ui/`, `src/routes/`) and split unit tests by module (`test/parse-email.test.js`, `test/triage.test.js`, `test/notifiers.test.js`, `test/providers.test.js`, `test/worker.test.js`, etc.) so diffs and token usage stay small.
