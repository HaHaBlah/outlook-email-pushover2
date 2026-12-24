## Summary
<!-- Describe what changed, why it is needed, and link any related issue (e.g. Closes #123). -->

Closes #

## Change Type & Risk Tier
Select all change types and the highest touched **risk tier** from [`REVIEW.md#risk-tiers`](https://github.com/HaHaBlah/Email-Push-Notifications/blob/main/REVIEW.md#risk-tiers) (highest modified path governs the PR):

- [ ] Bug fix (non-breaking)
- [ ] Feature (non-breaking)
- [ ] Breaking change (API, schema, bindings, or config)
- [ ] Documentation / governance only

- [ ] **Tier 0 (Low):** Docs, templates, or test-only additions
- [ ] **Tier 1 (Medium):** Non-Tier-2 `src/**` or `scripts/**`
- [ ] **Tier 2 (High — requires `@HaHaBlah` approval & rollback plan):** Auth, ingest, config/settings/store, bindings, build/lint/TS config, CI, or governance (`AGENTS.md`, `REVIEW.md`, `.github/CODEOWNERS`, `.github/SECURITY.md`, `.github/workflows/**`)

## Evidence Packet
Provide sanitized verification output (synthetic values only — keep real tokens and personal emails out):
- `npm run check` result (lint, typecheck, `node --test` counts):
- Offline unit tests added/updated under `test/`:
- Optional pipeline check (`/test/ai`, `/test/inbound`, or local Node smoke test):

## Rollback Plan
<!-- Required for Tier 2 changes and recommended for Tier 1 behavior changes. -->
- Worker / code rollback (e.g., `npx wrangler rollback` or `git revert <sha>`):
- Settings / KV or schema compatibility impact:

## Checklist
- [ ] `npm run check` is **green** (`lint`, `typecheck`, `test`)
- [ ] Zero JS comments (`local/no-comments`) and unused bindings prefixed with `_`
- [ ] Tests run 100% **offline** using **synthetic** emails, `createMemoryStore()`, and mocked `fetch` / `env.AI`
- [ ] Independent **clean-context review** completed against [`REVIEW.md`](https://github.com/HaHaBlah/Email-Push-Notifications/blob/main/REVIEW.md)
- [ ] [`docs/ARCHITECTURE.md`](https://github.com/HaHaBlah/Email-Push-Notifications/blob/main/docs/ARCHITECTURE.md) and triggered docs (`docs/API.md`, `docs/DEPLOYMENT.md`, `README.md`, `docs/PLAN.md`) updated
- [ ] Fits **self-deploy scope** (flat developer cost as users grow; user-side risk warnings documented if opt-in)
- [ ] Zero real secrets, `.dev.vars`, or personal PII included
