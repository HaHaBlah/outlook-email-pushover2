# Code Review Guide

This handbook defines how human contributors and AI agents review changes in `outlook-email-pushover`. It pairs risk-tiered verification with fast feedback and easy rollbacks.

---

## 1. Philosophy & Foundations

Our review practices draw directly from three established industry standards:

1. **[Solving code review at Anthropic](https://claude.dev/blog/solving-code-review-at-anthropic/):**
   - Reframe review from *"Did a human read every line?"* to *"What could go wrong with this change, and which check—automated or human—is best suited to catch it?"*
   - **Creator ≠ reviewer:** Never rely on the same agent session that wrote a patch to review it. The authoring context remembers what it *meant* to write; a clean-context reviewer checks what the diff *actually* does.
   - **Shift review left:** Run deterministic checks and automated AI review *before* asking for human review so human attention stays focused on architecture, security boundaries, and subtle behavior.
   - **Fast rollbacks over paralyzing gatekeeping:** Keep recovery cheap (`wrangler rollback`, `git revert`) and feed every escaped bug back into tests and [`REVIEW.md`](../REVIEW.md).
2. **[Google Engineering Practices (`eng-practices`)](https://google.github.io/eng-practices/review/):**
   - **Standard of review:** Approve a PR once it improves the overall code health of the repository, even if it is not "perfect."
   - **Keep PRs small and single-purpose:** Separate features, bug fixes, and unrelated refactors into distinct PRs.
   - **Speed & respect:** Prioritize timely reviews, critique code rather than authors, and explain *why* a change matters.
3. **[Conventional Comments](https://conventionalcomments.org/):**
   - Prefix review comments with explicit labels (`issue`, `suggestion`, `nitpick`, `question`, `praise`) and blocking status so authors know immediately what must be resolved before merge.

---

## 2. Three-Layer Shift-Left Verification Pipeline

```mermaid
flowchart LR
    PR["Author Change"] --> L1["Layer 1: Deterministic Gates<br/>npm run check (lint, typecheck, test)"]
    L1 --> L2["Layer 2: Clean-Context AI Review<br/>Read-only pass against REVIEW.md"]
    L2 --> L3["Layer 3: Human Review<br/>Risk tier, architecture & evidence packet"]
    L3 --> MERGE["Merge to main"]
```

- **Layer 1 — Deterministic Automated Gates (Local + CI):** Every change must pass `npm run check` (`npm run lint`, `npm run typecheck`, `npm test`), enforced on every push and PR by [`.github/workflows/ci.yml`](../.github/workflows/ci.yml). Reviewers never waste time flagging issues already caught here (formatting, unused `_` vars, types, or disallowed JS comments).
- **Layer 2 — Independent AI Review (Clean Context):** Before opening a PR or finalizing an autonomous phase, run a fresh session or read-only review subagent against [`REVIEW.md`](../REVIEW.md). Focus on:
  - Auth & secret boundaries (`verifyToken`, token storage, redaction)
  - Core pipeline invariants (`evaluatePreRules`, `shouldSuppressForQuietHours`, `runTriage`, `dispatchNotifications`, `notifyFailure`)
  - Runtime portability (`src/core/`, `src/providers/`, `src/notifiers/`, `src/routes/`, `src/app.js` working identically under `src/worker.js` and `src/server.js`)
  - Documentation drift (`docs/ARCHITECTURE.md`, `docs/API.md`, `docs/DEPLOYMENT.md`, `README.md`)
  - Cross-verify every finding against the actual files to drop false positives before reporting.
- **Layer 3 — High-Leverage Human Review:** Maintainers inspect the author's **evidence packet**, verify risk-tier classification, and evaluate security, schema compatibility, and architectural tradeoffs.

---

## 3. Risk-Tiered Review Matrix

Paths below match [`REVIEW.md`](../REVIEW.md) and [`.github/CODEOWNERS`](../.github/CODEOWNERS). When a PR touches multiple tiers, the **highest tier** governs the entire PR.

| Tier | Paths | Required Checks | Human Approval | Rollback Plan Required? |
|------|-------|-----------------|----------------|-------------------------|
| **Tier 0 (Low)** | `README.md`, `docs/**` (excluding `AGENTS.md`, `REVIEW.md`), `.github/ISSUE_TEMPLATE/**`, `.github/PULL_REQUEST_TEMPLATE.md`, test-only additions in `test/` | `npm run check` + clean-context check for link/fact accuracy | 1 maintainer or fast-track review after green checks | No |
| **Tier 1 (Medium)** | `src/app.js`, `src/worker.js`, `src/server.js`, `src/core/parse-email.js`, `src/core/rules.js`, `src/core/triage.js`, `src/providers/**`, `src/notifiers/**`, `src/routes/diagnostics.js`, `src/routes/settings.js`, `src/ui/**` | `npm run check` + independent review against [`REVIEW.md`](../REVIEW.md) + evidence packet | 1 human reviewer (maintainer or informed contributor) | Recommended for behavior changes |
| **Tier 2 (High)** | `src/routes/auth.js`, `src/routes/inbound.js`, `src/core/config.js`, `src/core/settings.js`, `src/core/store.js`, `wrangler.jsonc`, `package.json`, `package-lock.json`, `eslint.config.js`, `tsconfig.json`, `.github/workflows/**`, `.github/CODEOWNERS`, `.github/SECURITY.md`, `AGENTS.md`, `REVIEW.md` | `npm run check` + independent review + evidence packet | **Mandatory maintainer approval (`@HaHaBlah`)** | **Yes** (explicit rollback steps in PR) |

---

## 4. Evidence Packets

Instead of forcing reviewers to reconstruct intent or guess whether an edge case was exercised, PRs use [`.github/PULL_REQUEST_TEMPLATE.md`](../.github/PULL_REQUEST_TEMPLATE.md) to attach concrete **verification evidence**.

### Example Evidence Packet (Hypothetical Change to `src/core/rules.js`)

```markdown
## Summary
Handle RFC 5322 display names with quoted commas in `matchesSenderPattern()`.

## Change Type & Risk Tier
- [x] Bug fix
- [x] Tier 1 (Medium Risk) — `src/core/rules.js`, `test/rules.test.js`, `docs/ARCHITECTURE.md`

## Verification Evidence
- `npm run check`: passed (eslint: 0 errors, tsc: 0 errors, node --test: 54/54 passed).
- Added unit test `"matchesSenderPattern extracts address when display name contains commas"` in `test/rules.test.js` using synthetic inputs.
- Ran clean-context review pass against `REVIEW.md`: no blocking issues; verified `evaluatePreRules` precedence unchanged.
```

---

## 5. Communication Standard: Conventional Comments

Use `<label> (blocking | non-blocking): <explanation>` so intent is unambiguous:

| Label | When to Use | Repository Example |
|-------|-------------|--------------------|
| `issue (blocking):` | Bug, security flaw, broken invariant, missing test, or out-of-sync docs | `issue (blocking): This new /test/rules route in src/routes/diagnostics.js runs before verifyToken(request, env, "ADMIN_TOKEN", "X-Admin-Token"), leaving it unauthenticated.` |
| `issue (blocking):` | Shared-state mutation or missing isolation | `issue (blocking): Calling Promise.all() instead of Promise.allSettled() in dispatchNotifications() lets one failing Discord webhook abort delivery to Pushover and ntfy.` |
| `suggestion (non-blocking):` | Clear improvement that is not required to fix a defect | `suggestion (non-blocking): Reuse normalizeRuleList() from src/core/rules.js instead of duplicating comma/newline splitting here.` |
| `nitpick (non-blocking):` | Minor naming or clarity preference (**cap at 3 per review**) | `nitpick (non-blocking): Rename res2 to fallbackResponse in src/providers/openai.js for clarity.` |
| `question:` | Genuine question before deciding if a change is needed | `question: Should this new provider also fall back to env.AI_MODELS when settings.aiModels is empty, or only use its defaultModels?` |
| `praise:` | Call out clean design or thorough tests | `praise: Great boundary tests in test/parse-email.test.js covering Q-encoded subjects and HTML entity decoding.` |

> **Important:** Never request inline or JSDoc comments in `.js` files. [`eslint.config.js`](../eslint.config.js) enforces `local/no-comments: error` repository-wide.

---

## 6. Author & Reviewer Checklists

### Author Pre-PR Checklist
- [ ] PR is scoped to one logical change and targets `main`.
- [ ] `npm run check` passes locally with zero errors and offline/mocked tests only.
- [ ] Independent clean-context review pass completed against [`REVIEW.md`](../REVIEW.md).
- [ ] [`docs/ARCHITECTURE.md`](./ARCHITECTURE.md) (and [`docs/API.md`](./API.md), [`docs/DEPLOYMENT.md`](./DEPLOYMENT.md), or [`README.md`](../README.md) if affected) updated in the same PR.
- [ ] PR template filled out with risk tier, verification evidence, and (for Tier 2) a rollback plan.
- [ ] No real tokens, keys, `.dev.vars`, or PII included in code, tests, or screenshots.

### Reviewer Checklist
- [ ] Confirm risk tier matches modified paths (escalate to Tier 2 if auth, ingest, config, store, CI, or review policy changed).
- [ ] Verify the evidence packet supports the claims (`npm run check` + targeted tests).
- [ ] Check `REVIEW.md` invariants (auth, portability, rule precedence, quiet hours, fallback loop, `Promise.allSettled`, minimal UI).
- [ ] Use Conventional Comments, tie findings to `path:line`, and cap non-blocking nits at ≤ 3.
- [ ] Approve promptly once overall code health improves and no blocking issues remain.

---

## 7. Fast Rollbacks & Incident-to-Rule Feedback Loop

When an issue reaches production, recovery comes before post-mortem analysis:

1. **Mitigate and roll back immediately:** Follow [Rollback & Recovery](./DEPLOYMENT.md#7-rollback--recovery) (`npx wrangler deployments` and `npx wrangler rollback`, or `git revert <sha>`).
2. **Identify the missed layer:** Ask *"Which layer (`npm run check`, unit tests in `test/`, `REVIEW.md`, or human review) should have caught this?"*
3. **Close the loop permanently:**
   - Add an offline regression test in the appropriate `test/*.test.js` suite.
   - If the bug reflects a recurring failure mode or subtle invariant, add a concise check to the **Learned Rules** section of [`REVIEW.md`](../REVIEW.md) (or add a lint/type rule if it can be checked deterministically).
