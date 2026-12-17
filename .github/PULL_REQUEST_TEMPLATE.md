## Summary
<!-- Describe what changed, why it is needed, and link any related issue (e.g. Closes #123). -->

Closes #

## Change Type & Risk Tier
Select all change types that apply and the highest matching risk tier from [`REVIEW.md`](https://github.com/HaHaBlah/Email-Push-Notifications/blob/main/REVIEW.md):

- [ ] Bug fix (non-breaking)
- [ ] Feature (non-breaking)
- [ ] Breaking change (API, schema, bindings, or config)
- [ ] Documentation / governance only

**Risk tier (highest modified path wins):**
- [ ] **Tier 0 (Low):** `README.md`, `docs/**` (excluding `AGENTS.md` / `REVIEW.md`), `.github/ISSUE_TEMPLATE/**`, `.github/PULL_REQUEST_TEMPLATE.md`, or test-only additions under `test/`
- [ ] **Tier 1 (Medium):** `src/app.js`, `src/worker.js`, `src/server.js`, `src/core/parse-email.js`, `src/core/rules.js`, `src/core/triage.js`, `src/providers/**`, `src/notifiers/**`, `src/routes/diagnostics.js`, `src/routes/settings.js`, `src/ui/**`
- [ ] **Tier 2 (High — requires maintainer approval & rollback plan):** `src/routes/auth.js`, `src/routes/inbound.js`, `src/core/config.js`, `src/core/settings.js`, `src/core/store.js`, `wrangler.jsonc`, `package*.json`, `eslint.config.js`, `tsconfig.json`, `.github/workflows/**`, `.github/CODEOWNERS`, `.github/SECURITY.md`, `AGENTS.md`, `REVIEW.md`

## Verification Evidence
Provide concrete verification output (sanitized — never paste real tokens or private emails):
- `npm run check` result (lint, typecheck, `node --test` counts):
- Unit tests added/updated under `test/`:
- Optional pipeline check (`/test/ai`, `/test/inbound`, or local Node smoke test):

## Rollback Plan
<!-- Required for Tier 2 changes and recommended for Tier 1 behavior changes. -->
- Worker / code rollback (e.g., `npx wrangler rollback` or `git revert <sha>`):
- Settings / KV or schema compatibility impact:

## Checklist
- [ ] `npm run check` passes locally with zero errors (`lint`, `typecheck`, `test`)
- [ ] No comments in `.js` files (`local/no-comments`) and unused parameters prefixed with `_`
- [ ] All tests are offline using synthetic emails, `createMemoryStore()`, and mocked `fetch` / `env.AI`
- [ ] Independent clean-context review pass completed against [`REVIEW.md`](https://github.com/HaHaBlah/Email-Push-Notifications/blob/main/REVIEW.md) (creator ≠ reviewer)
- [ ] [`docs/ARCHITECTURE.md`](https://github.com/HaHaBlah/Email-Push-Notifications/blob/main/docs/ARCHITECTURE.md) and affected docs (`docs/API.md`, `docs/DEPLOYMENT.md`, `README.md`) updated
- [ ] No secrets, API keys, `.dev.vars`, or real personal email addresses committed
