# outlook-email-pushover

AI email triage on Cloudflare Workers (`src/worker.js`) and standalone Node.js (`src/server.js`). Inbound email is parsed, filtered by deterministic rules, evaluated by configurable AI models, and urgent mail dispatches mobile push notifications to one or more targets.

## How It Works

1. Email arrives via Cloudflare Email Routing (`email()` handler) or HTTP webhook (`POST /inbound/email`, supporting CloudMailin, Resend Inbound, Mailgun, and raw MIME).
2. `parseEmail()` decodes MIME, RFC 2047 headers, HTML, and webhook JSON payloads.
3. Pre-triage rules check sender allow/ignore lists and keyword/regex patterns before calling AI, and quiet hours suppress non-priority alerts on schedule.
4. Remaining mail runs through the optional Stage 1 local decision cascade (`local-decision`) and selected AI provider (`cloudflare`, `openai`-compatible, `anthropic`, or `gemini`) with sequential model fallback.
5. Urgent mail dispatches concurrently (`Promise.allSettled`) to enabled matching targets (`ntfy`, `pushover`, `telegram`, `bark`, `gotify`, `pushbullet`, `discord`, `slack`, `webhook`, `local-mobile`, `apns`, `fcm`), with optional AI summarization or full-body formatting.
6. Unhandled triage failures alert enabled targets when `notifyOnError` is enabled.

## Quick Deploy

### Zero-GitHub One-Command Deploy (Recommended)

Deploy directly to Cloudflare with no GitHub account or Cloudflare GitHub App required:

```bash
npx --yes github:HaHaBlah/Email-Push-Notifications
```

Or from a local checkout:

```bash
npm install
npm run quick-deploy
```

This authenticates via Wrangler OAuth, provisions `SETTINGS_KV` and `AI`, creates any missing `ADMIN_TOKEN` / `INGEST_TOKEN` secrets while preserving existing ones, and prints your Settings UI and Webhook Ingest URLs.

### One-Click Button (Requires GitHub)

[![Deploy to Cloudflare Workers](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/HaHaBlah/Email-Push-Notifications)

Zero required environment variables — after deploying, open your Worker URL (`/`) and click **Create Workspace & Open Settings** to auto-generate tokens, sign in via an `HttpOnly` session cookie, and configure/test your push channel in the Quick Start wizard.

> If clicking the button reports `"Your GitHub authorization has expired"`, uninstall **Cloudflare Workers and Pages** under **GitHub → Settings → Applications → Installed GitHub Apps** and retry, or use the zero-GitHub `npx` / `npm run quick-deploy` flow above.

## Setup

- **Zero-domain (`workers.dev` + HTTP webhook):** Deploy with the button above or `npm run quick-deploy`, open `/` (or `/settings?token=YOUR_ADMIN_TOKEN`), add/test a push channel in **Quick Start**, copy the **Webhook Ingest URL**, and point CloudMailin or Resend Inbound at it.
- **Custom domain (Cloudflare Email Routing):** Enable **Email Routing** on your Cloudflare domain, route an address or catch-all to this Worker, deploy, and configure targets in `/settings`.
- **Self-hosted Node.js / Docker:** Run `npm start` or `docker compose up -d` (set `SQLITE_FILE` and `ENABLE_CONVERSATION_BUFFER=true` for persistent SQLite + chat burst buffering).
- **Vercel / Deno Deploy / Cloudflare DO:** See [Deployment & Configuration Guide](docs/DEPLOYMENT.md) for `vercel.json` + Upstash Redis, `deno.js` + Deno KV, and optional `wrangler.do.jsonc` Durable Object buffering.
- **Direct connectors & `SecretVault`:** Import `outlook-email-pushover/connectors` for read-only **Telegram MTProto** personal chat (optional `telegram` package on Node/Docker), MS Graph, Gmail API, JMAP, IMAP/IDLE, Slack Events, Discord Bot/relay, WhatsApp Cloud/bridge, Teams, Telegram Bot, Matrix, and ops webhooks. Note that opt-in personal Discord user-token relays carry user-side ToS/ban risk.

See [Deployment & Configuration Guide](docs/DEPLOYMENT.md) for CLI flags, environment variables, channel setup gotchas, observability, and rollback steps.

## Settings UI & Verification

Open `/settings?token=YOUR_ADMIN_TOKEN` to configure AI provider/models, sensitivity, temperature, body limits, pre-rules, quiet hours, the urgency prompt (`{{sender}}`, `{{subject}}`, `{{body}}`, `{{to}}`, `{{date}}`), `summarize` toggle, notification targets (`accountTypes` filtering + Telegram chat discovery), and config export/import/reset, as well as inline pipeline tests (`/test/inbound`, `/test/ai`, `/test/notify`).

See [HTTP API & Webhook Reference](docs/API.md) for all endpoints, authentication headers, schemas, and `curl` examples.

## Commands

- `npm run check` — run ESLint, `wrangler types && tsc --noEmit`, and **offline** `node --test` checks.
- `npm run dev` — start local Worker dev server at `http://localhost:8787`.
- `npm run quick-deploy` — zero-GitHub Cloudflare deploy + token provisioning.

See [`package.json`](package.json) for all available scripts (`test`, `deploy`, `tail`, `lint`, `typecheck`).

## Documentation

- [Technical Architecture](docs/ARCHITECTURE.md) — implemented v1 + Phases 5–8 modules, pipeline flow, providers, notifiers, connectors, storage, and trust boundaries.
- [Target Architecture & Topologies](docs/TARGET_ARCHITECTURE.md) — hexagonal ports (Phases 5–8 implemented in `src/`) and separate Mobile/SaaS repository boundaries.
- [HTTP API & Webhook Reference](docs/API.md) — auth tokens/headers, ingest/settings/diagnostic endpoints, `TriageResult` schema, and `curl` examples.
- [Deployment & Configuration Guide](docs/DEPLOYMENT.md) — Cloudflare deploy, webhook ingest, custom domain routing, Node.js self-hosting, env vars, observability, and rollback.
- [Code Review Guide](docs/CODE_REVIEW.md) — shift-left review layers, **evidence packets**, Conventional Comments, and checklists.
- [Contributing Guide](docs/CONTRIBUTING.md) — PR workflow, coding standards, **offline** testing rules, and doc sync triggers.
- [Mobile SDK & Android Bridge Guide](docs/MOBILE_BRIDGE.md) — `NotificationListenerService` ingest bridge, mobile runtime port mapping, and grouping/collapsing semantics.
- [Project Plan](docs/PLAN.md) — product scope and Phases 1–8 checklists.
- [User E2E Testing Plan](docs/E2E_TESTING.md) — stage-by-stage **live** **canary** runbooks and **sign-off** contracts (Stages 1–5).
- [Agent Instructions](AGENTS.md) — repo entry rules, doc triggers, guardrails, and execution workflow.
- [Automated Review Policy](REVIEW.md) — **clean-context review** procedure, **risk tiers**, invariants, and learned rules.
- [Security Policy](.github/SECURITY.md) — private vulnerability reporting and token/prompt security model.

## Contributing

Read the [Contributing Guide](docs/CONTRIBUTING.md), [Code Review Guide](docs/CODE_REVIEW.md), and [Security Policy](.github/SECURITY.md) before opening a PR. AI coding agents must follow [AGENTS.md](AGENTS.md) and verify changes against [REVIEW.md](REVIEW.md).
