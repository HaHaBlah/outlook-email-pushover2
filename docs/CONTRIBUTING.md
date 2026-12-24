# Contributing to `outlook-email-pushover`

## Pull Request Workflow

1. Fork the repo and create a single-purpose branch off `main` (e.g., `feat/signal-notifier`, `fix/mime-decode`).
2. Write clear, imperative commit summaries and keep unrelated refactors out of feature/fix PRs.
3. Run `npm run check` locally until **green** (CI runs the same gate on Node 22 via [`.github/workflows/ci.yml`](../.github/workflows/ci.yml)).
4. Fill out [`.github/PULL_REQUEST_TEMPLATE.md`](../.github/PULL_REQUEST_TEMPLATE.md) with the change summary, **risk tier** from [`REVIEW.md#risk-tiers`](../REVIEW.md#risk-tiers), **evidence packet**, and (for Tier 2 paths) a rollback plan.
5. Follow [`docs/CODE_REVIEW.md`](./CODE_REVIEW.md) and use [Conventional Comments](https://conventionalcomments.org/) during review.

## AI-Assisted Contributions

- Follow [`AGENTS.md`](../AGENTS.md) and [`REVIEW.md`](../REVIEW.md).
- Run a **clean-context review** (separate session or read-only agent) before opening a PR, and verify every line you submit.

## Local Setup & Standards

```bash
npm install
npm run check
```

See [`package.json`](../package.json) for all scripts, [`eslint.config.js`](../eslint.config.js) for lint rules (ESM, `local/no-comments`, `_`-prefixed unused bindings, ~150–250 line module focus), and [`AGENTS.md`](../AGENTS.md) / [`REVIEW.md#invariants`](../REVIEW.md#invariants) for:
- **Portable core:** Standard Web/JS APIs only under `src/core/`, `src/providers/`, `src/notifiers/`, `src/routes/`, and `src/app.js` so `src/worker.js` and `src/server.js` behave identically.
- **Offline tests:** Add unit tests in the matching `test/*.test.js` suite using **synthetic** emails, `createMemoryStore()`, and mocked `fetch` / `env.AI` only.
- **Self-deploy scope** (see [`AGENTS.md`](../AGENTS.md)) and **doc sync** triggers.

## Security & Secrets

- Store local secrets in `.dev.vars` (gitignored) and production secrets via `npx wrangler secret put`; use **synthetic** domains and dummy tokens (`example.com`, `test-token`) in issues, PRs, and tests.
- Report vulnerabilities privately via [`.github/SECURITY.md`](../.github/SECURITY.md).
