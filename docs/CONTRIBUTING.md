# Contributing to `outlook-email-pushover`

Thank you for helping improve `outlook-email-pushover`! Please follow these GitHub workflow, code quality, testing, and documentation guidelines when contributing.

---

## 1. GitHub Workflow & Pull Requests

1. **Fork & branch from `main`:**
   - Fork the repository on GitHub and clone your fork locally.
   - Create a focused branch off `main` (for example, `feat/signal-notifier`, `fix/mime-charset-decode`, or `docs/update-api-ref`).
2. **Keep changes scoped:**
   - Keep each Pull Request focused on a single feature, bug fix, or documentation improvement.
   - Do not mix unrelated refactors or formatting churn into feature/fix PRs.
3. **Commit messages:**
   - Use clear, imperative commit summaries (e.g., `Add Mattermost webhook notifier`, `Fix quiet-hours overnight wraparound`, `Update API reference for token rotation`).
4. **Pull Request requirements & Risk Tiers:**
   - Fill out [`.github/PULL_REQUEST_TEMPLATE.md`](../.github/PULL_REQUEST_TEMPLATE.md) describing **what** changed, **why** it is needed, its **risk tier** from [`REVIEW.md`](../REVIEW.md) (`Tier 0`, `Tier 1`, or `Tier 2`), and concrete **verification evidence**.
   - Tier 2 changes (auth, ingest, config/store, bindings, dependencies, CI, or governance) require maintainer approval (see [`.github/CODEOWNERS`](../.github/CODEOWNERS)) and an explicit rollback plan.
   - Ensure `npm run check` passes locally with zero errors before opening or updating a PR. All PRs and pushes run [`.github/workflows/ci.yml`](../.github/workflows/ci.yml) on Node.js 22.
5. **Review etiquette:**
   - Follow [`docs/CODE_REVIEW.md`](./CODE_REVIEW.md) and use [Conventional Comments](https://conventionalcomments.org/) (`issue (blocking):`, `suggestion (non-blocking):`, `nitpick (non-blocking):`, `question:`, `praise:`) so blocking vs. non-blocking feedback is unambiguous.
   - Keep discussions constructive, explain *why*, and respond to feedback with focused follow-up commits or clear explanations.

---

## 2. AI-Assisted Contributions

- Contributors using AI coding tools must follow [`AGENTS.md`](../AGENTS.md) and [`REVIEW.md`](../REVIEW.md).
- **Creator ≠ reviewer:** Before opening a PR, run `npm run check` and execute an independent clean-context review pass (separate session or read-only reviewer) against [`REVIEW.md`](../REVIEW.md) rather than relying solely on the authoring session.
- **Verify every line:** You are responsible for understanding, testing, and verifying every line in your PR; do not submit unverified AI-generated changes.

---

## 3. Local Development Setup

```bash
npm install
npm run check
```

Useful scripts from [`package.json`](../package.json):
- `npm run check` — runs ESLint (`npm run lint`), TypeScript declaration checks (`npm run typecheck`), and unit tests (`npm test`). **Run this after every change.**
- `npm run dev` — starts the local Wrangler development server at `http://localhost:8787`.
- `npm test` — runs `node --test` across `test/*.test.js`.
- `npm run lint` — runs ESLint (`eslint .`).
- `npm run typecheck` — runs `wrangler types && tsc --noEmit`.

---

## 4. Coding Standards & Hard Rules

### Style & ESLint ([`eslint.config.js`](../eslint.config.js))
- **Module format:** Native ES Modules (`"type": "module"`).
- **Comments:**
  - **No comments** (`local/no-comments: error`) — all `//` and `/* ... */` comments are disallowed in JS source and test files to keep code concise and improve AI performance. Write self-explanatory identifiers and small functions instead.
- **Unused variables:** Prefix intentionally unused parameters or bindings with `_` (`argsIgnorePattern: "^_"`).
- **File size guideline:** Keep modules focused on a single responsibility (~150–250 lines). ESLint emits a `max-lines` warning above 250 non-blank lines. Do not awkwardly split cohesive templates or test suites solely to satisfy the line count, but split distinct domain concerns cleanly.

### Architecture & Domain Boundaries
- **Keep core platform-agnostic:** Files under `src/core/`, `src/providers/`, `src/notifiers/`, `src/routes/`, and `src/app.js` must avoid Cloudflare-only globals so both `src/worker.js` and `src/server.js` continue to work identically.
- **Domain layout:**
  - Core logic → `src/core/`
  - AI providers → `src/providers/`
  - Push channels → `src/notifiers/`
  - HTTP route handlers → `src/routes/`
  - Settings UI assets → `src/ui/`
- **Minimal UI while backend is in progress:** UI work is intentionally deferred while the backend is still incomplete and undergoing testing. Keep `/settings` as a minimal single-page interface (no top nav bar or UI bloat) solely to enable backend testing until dedicated UI work begins.

---

## 5. Testing Rules

- Add or update unit tests in the matching domain file under `test/` (`parse-email.test.js`, `rules.test.js`, `settings.test.js`, `triage.test.js`, `providers.test.js`, `notifiers.test.js`, `routes.test.js`, `worker.test.js`).
- **Mock all external I/O:** Tests must run offline using synthetic emails, `createMemoryStore()`, and mocked `fetch` or `env.AI` bindings only. Never make live network calls in tests.
- Do not relax or skip assertions to make failing checks pass.

---

## 6. Documentation Requirements

- Update [`docs/ARCHITECTURE.md`](./ARCHITECTURE.md) whenever you add, move, or modify modules, bindings, routes, providers, notifiers, storage behavior, or triage pipeline logic.
- Update [`docs/API.md`](./API.md) when HTTP endpoints, auth behavior, or request/response schemas change.
- Update [`README.md`](../README.md) and/or [`docs/DEPLOYMENT.md`](./DEPLOYMENT.md) if setup, environment variables, observability, rollback, or deployment behavior changes.
- Update [`docs/CODE_REVIEW.md`](./CODE_REVIEW.md), [`REVIEW.md`](../REVIEW.md), or [`docs/CONTRIBUTING.md`](./CONTRIBUTING.md) when CI, lint rules, risk tiers, or review invariants change.
- Update [`docs/PLAN.md`](./PLAN.md) checkboxes as phase tasks are completed.

---

## 7. Security & Secrets Hygiene

- **Never commit secrets or local config:** `.dev.vars` and `.env*` files are ignored/protected—never commit real `ADMIN_TOKEN`, `INGEST_TOKEN`, Pushover keys, Telegram bot tokens, or AI provider API keys.
- **Issues & bug reports:** Sanitize logs and sample payloads before posting. Use synthetic addresses and dummy tokens (`example.com`, `test-token`) when opening issues or PRs.
- **Vulnerability reports:** Follow [`.github/SECURITY.md`](../.github/SECURITY.md) and report vulnerabilities via [GitHub Private Vulnerability Reporting](https://github.com/HaHaBlah/Email-Push-Notifications/security/advisories/new)—never open public issues for security flaws.
