# Security Policy

## Supported Versions

Security fixes are applied to the latest commit on the `main` branch. Self-hosted and Cloudflare Workers deployments should stay updated with `main`.

| Version / Branch | Supported |
| ---------------- | --------- |
| `main` (latest)  | Supported |
| Older commits    | Update to `main` |

## Reporting a Vulnerability

**Please do not report security vulnerabilities through public GitHub issues, discussions, or pull requests.**

Instead, report suspected vulnerabilities privately via [GitHub Private Vulnerability Reporting](https://github.com/HaHaBlah/Email-Push-Notifications/security/advisories/new).

Please include:
- A clear description of the vulnerability and affected component or route.
- Step-by-step reproduction instructions using sanitized dummy inputs (never include real `ADMIN_TOKEN`, `INGEST_TOKEN`, API keys, webhook URLs, or personal email payloads).
- Potential security impact and any suggested remediation.

## Response Targets

- **Acknowledgment:** within 3 business days.
- **Triage & status update:** within 7 business days.

## Project Security Model & Scope

- **Capability tokens:** `/settings*` and `/test/*` require `ADMIN_TOKEN`; `POST /inbound/email` requires `INGEST_TOKEN`. Prefer passing credentials via `Authorization: Bearer <token>` or `X-Admin-Token` / `X-Ingest-Token` headers rather than `?token=` query strings for automated clients so secrets do not appear in access logs or browser history.
- **Secret storage & precedence:** `env.ADMIN_TOKEN` and `env.INGEST_TOKEN` (set via `npx wrangler secret put` or environment variables) take precedence over values stored in `SETTINGS_KV` / `SETTINGS_STORE`. For self-hosted Node.js (`src/server.js`), `dataFile` stores persisted settings and tokens as JSON on disk—restrict filesystem permissions appropriately.
- **Untrusted email & LLM prompt surface:** Inbound MIME, HTML, and webhook JSON payloads come from untrusted senders and are normalized by `parseEmail()` before interpolation into `urgencyPrompt`. Deterministic `neverUrgentSenders` and `ignoreKeywords` rules run prior to AI model invocation.
- **Outbound notifiers:** Notification targets (`webhook`, `discord`, `slack`, `ntfy`, etc.) are configured exclusively behind `ADMIN_TOKEN`.
