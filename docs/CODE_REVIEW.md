# Code Review Guide

Human pull-request review handbook for `outlook-email-pushover`, pairing risk-tiered verification with fast feedback and cheap rollbacks. Automated review rules and invariants live in [`REVIEW.md`](../REVIEW.md).

---

## Foundations

1. **[Solving code review at Anthropic](https://claude.dev/blog/solving-code-review-at-anthropic/):**
   - Ask *"What could go wrong with this change, and which check—automated or human—best catches it?"*
   - **Creator ≠ reviewer:** Always run a **clean-context review** (separate session or read-only agent) rather than letting the authoring context validate its own diff.
   - **Shift review left:** Run deterministic gates and automated review first so human reviewers focus on architecture, security boundaries, and subtle behavior.
   - **Fast rollbacks over gatekeeping:** Keep recovery cheap (`wrangler rollback`, `git revert`) and feed escaped bugs back into `test/` and [`REVIEW.md#learned-rules`](../REVIEW.md#learned-rules).
2. **[Google Engineering Practices (`eng-practices`)](https://google.github.io/eng-practices/review/):**
   - Approve PRs once they improve overall repository code health.
   - Scope each PR to one logical change; critique code, explain *why*, and review promptly.
3. **[Conventional Comments](https://conventionalcomments.org/):**
   - Label comments (`issue`, `suggestion`, `nitpick`, `question`, `praise`) with blocking status so required fixes are unambiguous.

---

## Three-Layer Verification Pipeline

```mermaid
flowchart LR
    PR["Author Change"] --> L1["Layer 1: Deterministic Gates<br/>npm run check (lint, typecheck, test)"]
    L1 --> L2["Layer 2: Clean-Context AI Review<br/>Read-only pass against REVIEW.md"]
    L2 --> L3["Layer 3: Human Review<br/>Risk tier, architecture & evidence packet"]
    L3 --> MERGE["Merge to main"]
```

- **Layer 1 — Deterministic Gates (`npm run check`):** Enforced locally and on every push/PR by [`.github/workflows/ci.yml`](../.github/workflows/ci.yml) (`npm run lint`, `npm run typecheck`, `npm test`).
- **Layer 2 — Clean-Context Review ([`REVIEW.md`](../REVIEW.md)):** Independent read-only pass verifying auth/secret boundaries, **portable core**, pipeline invariants, and doc sync in [`REVIEW.md#invariants`](../REVIEW.md#invariants).
- **Layer 3 — Human Review:** Maintainers inspect the author's **evidence packet**, verify **risk tier**, and judge design/schema trade-offs.

---

## Risk Tiers

Path-based triggers, required approvals, and rollback requirements are defined in [`REVIEW.md#risk-tiers`](../REVIEW.md#risk-tiers) and enforced by [`.github/CODEOWNERS`](../.github/CODEOWNERS). When a PR touches multiple tiers, the highest tier governs the entire PR (Tier 2 requires `@HaHaBlah` approval and an explicit rollback plan).

---

## Evidence Packets

Attach concrete verification output in [`.github/PULL_REQUEST_TEMPLATE.md`](../.github/PULL_REQUEST_TEMPLATE.md) so reviewers verify claims immediately:

```markdown
## Summary
Handle RFC 5322 display names with quoted commas in `matchesSenderPattern()`.

## Change Type & Risk Tier
- [x] Bug fix (non-breaking)
- [x] Tier 1 (Medium) — `src/core/rules.js`, `test/rules.test.js`, `docs/ARCHITECTURE.md`

## Evidence Packet
- `npm run check`: passed (eslint: 0 errors, tsc: 0 errors, node --test: 54/54 passed).
- Added offline test `"matchesSenderPattern extracts address when display name contains commas"` in `test/rules.test.js` using synthetic inputs.
- Clean-context review pass against `REVIEW.md`: zero blocking issues; `evaluatePreRules` precedence verified unchanged.
```

---

## Conventional Comments

Use `<label> (blocking | non-blocking): <explanation>` (`suggestion` and `nitpick` are non-blocking; cap `nitpick` at `<= 3` per review):

| Label | When to Use | Repository Example |
|-------|-------------|--------------------|
| `issue (blocking):` | Bug, security flaw, broken invariant, missing test, or doc drift | `issue (blocking): This new /test/rules route in src/routes/diagnostics.js runs before verifyToken(request, env, "ADMIN_TOKEN", "X-Admin-Token"), leaving it unauthenticated.` |
| `issue (blocking):` | Broken isolation or concurrency contract | `issue (blocking): Calling Promise.all() instead of Promise.allSettled() in dispatchNotifications() lets one failing Discord webhook abort Pushover and ntfy.` |
| `suggestion (non-blocking):` | Concrete improvement not required for correctness | `suggestion (non-blocking): Reuse normalizeRuleList() from src/core/rules.js instead of duplicating comma/newline splitting here.` |
| `nitpick (non-blocking):` | Minor naming or clarity preference | `nitpick (non-blocking): Rename res2 to fallbackResponse in src/providers/openai.js for clarity.` |
| `question:` | Genuine ambiguity needing clarification | `question: Should this provider fall back to env.AI_MODELS when settings.aiModels is empty, or only use defaultModels?` |
| `praise:` | Highlight clean design or thorough tests | `praise: Great boundary tests in test/parse-email.test.js covering Q-encoded subjects and HTML entity decoding.` |

> **Style note:** Suggest clearer identifiers or smaller functions rather than JS comments; [`eslint.config.js`](../eslint.config.js) enforces `local/no-comments: error`.

---

## Author & Reviewer Checklists

### Author Pre-PR Checklist
- Scope the PR to one logical change targeting `main`.
- Confirm `npm run check` is **green** with **offline** **synthetic** tests only.
- Run an independent **clean-context review** against [`REVIEW.md`](../REVIEW.md).
- Sync [`docs/ARCHITECTURE.md`](./ARCHITECTURE.md) and any triggered docs (`docs/API.md`, `docs/DEPLOYMENT.md`, `README.md`, `docs/PLAN.md`) in the same PR.
- Complete [`.github/PULL_REQUEST_TEMPLATE.md`](../.github/PULL_REQUEST_TEMPLATE.md) with **risk tier**, **evidence packet**, and (for Tier 2) an explicit rollback plan, using sanitized dummy values only.

### Reviewer Checklist
- Confirm the **risk tier** matches [`REVIEW.md#risk-tiers`](../REVIEW.md#risk-tiers) (Tier 2 changes require `@HaHaBlah`).
- Verify the **evidence packet** backs every claim (`npm run check` + targeted tests).
- Check [`REVIEW.md#invariants`](../REVIEW.md#invariants) (auth boundaries, **portable core**, rule precedence, quiet hours, fallback loop, `Promise.allSettled`, **self-deploy scope**).
- Format feedback with Conventional Comments (`path:line`, `<= 3` nits) and approve promptly once overall code health improves with zero blocking issues.

---

## Rollback & Incident-to-Rule Loop

When a defect reaches production:
1. **Mitigate immediately:** Follow [`docs/DEPLOYMENT.md#rollback--recovery`](./DEPLOYMENT.md#rollback--recovery) (`npx wrangler rollback` or `git revert <sha>`).
2. **Close the missed layer:** Add an **offline** regression test in `test/*.test.js` that fails before the fix and passes after.
3. **Prevent recurrence:** Add a 1-line check to [`REVIEW.md#learned-rules`](../REVIEW.md#learned-rules) (or a deterministic lint/type rule when automatable).
