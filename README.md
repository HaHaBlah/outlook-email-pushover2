# outlook-email-pushover

AI email triage on Cloudflare Workers (or self-hosted Node.js). Inbound email is parsed, evaluated against deterministic rules and configurable LLM/decision models, and urgent mail triggers mobile push notifications to one or more targets.

## How it works

1. Inbound email arrives via Cloudflare Email Routing (`email` handler) or HTTP webhook (`POST /inbound/email?token=INGEST_TOKEN`, compatible with CloudMailin, Resend Inbound, and raw MIME).
2. `parseEmail` extracts sender, recipient, subject, and clean text body (MIME, quoted-printable, Base64/Q-encoded headers, HTML stripping, and webhook JSON).
3. Deterministic pre-triage rules check allowlists, ignore lists, and keyword/regex matches before calling AI, and quiet hours can suppress non-priority alerts.
4. Remaining emails are evaluated by the selected AI provider (`cloudflare`, `openai`-compatible, `anthropic`, or `gemini`) with automatic model fallback.
5. Urgent mail dispatches notifications to all enabled matching targets (`ntfy`, `pushover`, `telegram`, `bark`, `gotify`, `pushbullet`, `discord`, `slack`, or custom `webhook`).
6. If triage fails, enabled targets receive a failure alert (configurable).

## Quick Deploy

[![Deploy to Cloudflare Workers](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/HaHaBlah/Email-Push-Notifications)

## Setup

### Option A: Zero-domain (`workers.dev` + HTTP webhook ingest)

1. **Fork/clone this repo** and run `npm install`.
2. **Deploy**:
   ```bash
   npm run deploy
   ```
3. **Set secrets** (optional — `ADMIN_TOKEN` and `INGEST_TOKEN` auto-generate in `SETTINGS_KV` on first request if unset):
   ```bash
   npx wrangler secret put ADMIN_TOKEN
   npx wrangler secret put INGEST_TOKEN
   ```
4. **Open Settings UI** at `https://your-worker.your-subdomain.workers.dev/settings?token=YOUR_ADMIN_TOKEN`, copy the **Webhook Ingest URL**, and point CloudMailin or Resend Inbound at it.

### Option B: Custom domain (Cloudflare Email Routing)

1. Add your domain to Cloudflare and enable **Email Routing**.
2. Route your custom address (or catch-all) to this Worker.
3. Deploy and configure targets in `/settings?token=YOUR_ADMIN_TOKEN`.

### Option C: Self-hosted Node.js

Use `startNodeServer({ port: 8787, dataFile: "./data/settings.json", env })` from `src/server.js` with any OpenAI-compatible, Anthropic, or Gemini provider (no Cloudflare bindings required).

### Optional environment variables (`wrangler.jsonc` / `.dev.vars` / secrets)

- `AI_PROVIDER`: Default AI provider (`cloudflare`, `openai`, `anthropic`, `gemini`).
- `AI_MODELS`: Comma-separated fallback models (default: `cloudflare/auto,@cf/meta/llama-3.3-70b-instruct-fp8-fast,@cf/google/gemma-4-26b-a4b-it,@cf/meta/llama-3.1-8b-instruct`).
- `AI_GATEWAY_ID`: Optional Cloudflare AI Gateway ID (default: `email-triage`).
- `OPENAI_API_KEY` / `OPENAI_BASE_URL`, `ANTHROPIC_API_KEY`, `GEMINI_API_KEY`: Provider credentials if not set in `/settings`.
- `PUSHOVER_APP_TOKEN` / `PUSHOVER_USER_KEY`: Optional legacy Pushover fallback when no targets are saved in KV.

## Settings UI

Visit `/settings?token=YOUR_ADMIN_TOKEN` to configure:
- **AI provider & models** — Cloudflare Workers AI (including `@cf/cloudflare/clef`), OpenAI-compatible (OpenAI, OpenRouter, Groq, Ollama), Anthropic, or Google Gemini, plus sensitivity, temperature, and body length limit.
- **Pre-triage rules & quiet hours** — sender allow/ignore lists, keyword/regex rules, and scheduled quiet hours.
- **Urgency prompt & alert formatting** — edit the prompt template (`{{sender}}`, `{{subject}}`, `{{body}}`, `{{to}}`, `{{date}}`), priority/sound defaults, and error alerts.
- **Notification targets** — add, reorder, toggle, filter by account type (`PERSONAL`, `WORK`, `AUTOMATED`, `OTHER`), detect Telegram chat IDs, and test unsaved or saved targets inline.
- **Export / Reset** — download JSON config backup or reset rules/prompt to defaults.

## Pipeline verification (built-in endpoints)

Protected endpoints accept `?token=ADMIN_TOKEN`, `Authorization: Bearer ADMIN_TOKEN`, or `X-Admin-Token`:

| Endpoint | Method | Purpose |
|----------|--------|---------|
| `/settings` | GET / POST | Settings UI (HTML), JSON read (`Accept: application/json`), or partial merge save |
| `/settings/export` | GET | Export settings JSON |
| `/settings/reset` | POST | Reset rules/prompt to defaults (`{ keepTargets: true }`) |
| `/settings/rotate-token` | POST | Rotate `INGEST_TOKEN` or `ADMIN_TOKEN` |
| `/test/inbound` | GET / POST | Simulate an inbound email through the full triage + notify pipeline |
| `/test/ai` | POST | Dry-run rules + AI classification (no notifications sent) |
| `/test/notify` | POST | Test an unsaved target JSON payload directly |
| `/test/notify/:targetId` | GET / POST | Send a test notification to a saved target |
| `/test/telegram/chats` | POST | Fetch recent Telegram `chatId` values from `getUpdates` |
| `/providers` | GET | List available AI providers and metadata |
| `/notifiers` | GET | List supported notification channels and field schemas |
| `/inbound/email` | POST | Ingest webhook (`INGEST_TOKEN` via `?token=`, `Bearer`, or `X-Ingest-Token`) |

## Commands

- `npm test` — unit tests (`node --test`).
- `npm run dev` — local Worker at http://localhost:8787.
- `npm run deploy` — deploy to Cloudflare.
- `npm run tail` — live production logs.
- `npm run lint` — ESLint check.
- `npm run typecheck` — `wrangler types && tsc --noEmit`.
- `npm run check` — run lint, typecheck, and tests.

## Documentation

- [Technical Architecture](docs/ARCHITECTURE.md) — module layout, pipeline flow, security boundaries/invariants, providers, notifiers, and storage abstractions.
- [HTTP API & Webhook Reference](docs/API.md) — auth tokens/headers, ingest payloads, settings endpoints, diagnostic routes, and `curl` examples.
- [Deployment & Configuration Guide](docs/DEPLOYMENT.md) — Cloudflare deploy, webhook ingest, custom domain routing, Node.js self-hosting, observability, and rollback.
- [Code Review Guide](docs/CODE_REVIEW.md) — risk tiers, shift-left verification pipeline, evidence packets, and Conventional Comments.
- [Contributing Guide](docs/CONTRIBUTING.md) — GitHub workflow, AI-assisted contribution standards, coding rules, and testing requirements.
- [Project Plan](docs/PLAN.md) — product requirements and phase checklists.
- [Automated Review Guidelines](REVIEW.md) — machine-readable invariants and skip rules for clean-context reviews.
- [Security Policy](.github/SECURITY.md) — private vulnerability disclosure and token/prompt security model.

## Contributing

Contributions are welcome! Please read the [Contributing Guide](docs/CONTRIBUTING.md), [Code Review Guide](docs/CODE_REVIEW.md), and [Security Policy](.github/SECURITY.md) before opening a pull request.

**AI Coding Agents:** Read [AGENTS.md](AGENTS.md) for project rules and workflow requirements, and [REVIEW.md](REVIEW.md) for independent clean-context review checks and invariants.
