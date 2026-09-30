# MailFlow

Schedule outreach emails to thousands of recipients, send them at a controlled pace from multiple mailboxes, and never exceed a mailbox's hourly limit, even with many workers running and processes restarting mid-send.

Built for the ReachInbox (Outbox Labs) full-stack assignment.

- **Live app:** https://raktim-mailflow.duckdns.org
- **Queue dashboard:** https://raktim-mailflow.duckdns.org/admin/queues (password-protected; credentials available on request)
- **API reference:** https://raktim-mailflow.duckdns.org/api/docs
- **Deployment:** single Hostinger VPS (Ubuntu 24.04) running Docker Compose behind Caddy with automatic HTTPS

| Layer | Choice |
| --- | --- |
| API and workers | TypeScript, Express 5, BullMQ 6 on Redis |
| Storage | MySQL 8 (source of truth), Redis with AOF (queue and rate ledger), Elasticsearch 9 (search) |
| Mail | Nodemailer over SMTP, Ethereal mailboxes provisioned automatically |
| Web | Next.js 16, React 19, Tailwind CSS 4, SWR, Tiptap |
| Auth and integrations | Google OAuth 2.0 (authorization code + PKCE), Slack OAuth v2 (incoming webhooks) |
| Delivery | Docker Compose, Caddy with automatic HTTPS, GitHub Actions CI |

## Screenshots

| Scheduled, with rate-limited emails | Compose with CSV upload and Send Later |
| --- | --- |
| ![Scheduled](docs/screenshots/scheduled-rate-limited.png) | ![Compose](docs/screenshots/compose.png) |
| **Sent, including a bounced address** | **Email detail** |
| ![Sent](docs/screenshots/sent.png) | ![Detail](docs/screenshots/detail.png) |

## How it works

```mermaid
flowchart LR
  B[Browser] -->|HTTPS, one origin| C[Caddy]
  C -->|/api, /admin/queues| A[API]
  C -->|everything else| W[Next.js]
  A -->|campaign + emails, one transaction| M[(MySQL)]
  A -->|delayed job per email| Q[(Redis: BullMQ)]
  A -.->|index| E[(Elasticsearch)]
  Q --> K[Workers x N]
  K -->|reserve a send slot, atomic Lua| R[(Redis: rate ledger)]
  K -->|claim with lease, then send| S[SMTP / Ethereal]
  K -->|status| M
  K -->|limit reached| N[Notification queue] --> SL[Slack]
```

1. **Schedule.** `POST /api/campaigns` validates and de-duplicates recipients, plans every send time (start time, delay between emails, hourly cap), stores the campaign and its emails in one MySQL transaction, and adds one delayed BullMQ job per email. Job ids are derived from the email id, so enqueueing is idempotent. There is no cron anywhere.
2. **Wake up.** Each job wakes at its planned time and asks the **rate ledger** in Redis for a send slot.
3. **Reserve a slot.** The ledger is one Lua script. It finds the earliest instant that satisfies every constraint at once (the mailbox's hourly limit, the minimum gap between sends, the campaign's own pace and cap) and reserves that instant, atomically. If the slot is now, the job sends. If it is later, the job goes back to sleep as a delayed job until exactly that slot. It does not poll and is not dropped.
4. **Send.** The worker claims the email row with a short lease, sends over pooled SMTP with a deterministic `Message-ID`, writes a receipt, and marks it sent.
5. **Alert.** The moment a mailbox fills its hour, a Slack alert is queued (at most one per mailbox per window) and delivered to whichever channel the user connected, looked up at delivery time.

The full design, with failure analysis, is in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Requirement map

| Requirement | Where it lives |
| --- | --- |
| BullMQ delayed jobs, no cron | `backend/src/queue/queues.ts`, `email.processor.ts` (re-delays with `moveToDelayed`) |
| Survives restarts without losing or duplicating | Redis AOF + boot reconciler (`queue/reconciler.ts`) + lease claim + send receipts; proven by the e2e suite with `SIGKILL` and a wiped queue |
| Worker concurrency (configurable) | `WORKER_CONCURRENCY`; safe with several worker containers (`--scale worker=3`) |
| Minimum delay between sends | `MIN_DELAY_BETWEEN_SENDS_MS` per mailbox, plus the composer's per-campaign delay |
| Hourly limit per sender from env, safe across workers | `MAX_EMAILS_PER_HOUR_PER_SENDER` (+ optional per-sender override and `MAX_EMAILS_PER_HOUR_GLOBAL`), enforced by the atomic ledger in `queue/rate-ledger.ts` |
| Over-limit emails move to the next window, in order | Ledger reserves consecutive future slots; campaign order is kept even under concurrency |
| 1000+ emails at once | Chunked inserts and bulk enqueue: 1,000 recipients accepted in 228 ms, 5,000 in 647 ms. Ledger sustains about 12,000 reservations/s |
| Slack OAuth, alert on limit, no crash without Slack, no redeploy | `modules/slack/*`, `queue/notification.processor.ts` |
| Elasticsearch search | `modules/emails/email.search.ts`: as-you-type on subject and address, fuzzy body match, highlighting; MySQL fallback if ES is down |
| Bull Board, protected | `/admin/queues` behind HTTP Basic auth |
| Google login with name, email and avatar | `modules/auth/auth.routes.ts` (PKCE, verified email only) |
| Scheduled and Sent tabs, loading, empty and error states | `frontend/src/components/mail/MailboxView.tsx` |
| Compose: CSV upload with count, start time, delay, hourly limit | `frontend/src/app/(app)/compose/ComposeView.tsx`, `components/compose/*` |

## Run it locally

Requirements: Node 22+, Docker.

```bash
docker compose up -d                      # MySQL, Redis, Elasticsearch

cd backend
cp .env.example .env                      # fill SESSION_SECRET and ENCRYPTION_KEY (commands inside)
npm install
npm run dev                               # API on :4000, runs migrations, creates Ethereal senders
npm run dev:worker                        # second terminal

cd ../frontend
npm install
npm run dev                               # http://localhost:3000
```

Email and password sign-in works with no further setup. Google sign-in and Slack need OAuth apps; [docs/SETUP_AND_DEPLOYMENT.md](docs/SETUP_AND_DEPLOYMENT.md) walks through creating both, and through deploying to a server with HTTPS.

## Tests

```bash
cd backend
npm test            # unit + ledger tests against live Redis
npm run test:e2e    # full system test, needs MySQL and Redis (docker compose up -d)
npm run simulate:load -- --emails 1000 --limit 200 --gap 2000 --workers 8
```

`test:e2e` starts the real API and worker processes, a local SMTP server that records deliveries, and a stand-in Slack webhook, then checks 28 behaviours through the public API:

```
PASS  never more than 3 sends per window  (per window: 3, 3, 1)
PASS  every recipient received exactly one email
PASS  delivery order matches submission order  (a01 a02 a03 a04 a05 a06 a07)
PASS  minimum delay between sends respected
PASS  Slack alert posted when the hourly limit was reached
PASS  Slack alerts are de-duplicated per window
PASS  repeated request with same Idempotency-Key is replayed, not duplicated
PASS  after SIGKILL + restart, overdue emails send exactly once
PASS  reconciler rebuilds lost jobs from MySQL and sends them once
PASS  SMTP 550 marks the email failed without retry storms
PASS  cross-origin write blocked
PASS  Bull Board requires credentials
PASS  no Message-ID was ever delivered twice
...
28/28 checks passed
```

The load simulator on 1,000 simultaneous emails with a 200/hour limit, 2 s spacing and 8 competing workers:

```
window start (UTC)        emails   first slot   last slot
2026-09-30 01:00:00         200   01:12:23     01:19:01
2026-09-30 02:00:00         200   02:00:00     02:06:38
2026-09-30 03:00:00         200   03:00:00     03:06:38
2026-09-30 04:00:00         200   04:00:00     04:06:38
2026-09-30 05:00:00         200   05:00:00     05:06:38
Max per window: 200 (limit 200) -> OK
Min spacing between sends: 2000 ms (gap 2000) -> OK
Dropped: 0
```

CI runs type checks, unit tests, the end-to-end suite and both production builds on every push.

## Trade-offs worth knowing

- **Fixed windows, not sliding.** Limits count per clock hour, which is what mailbox providers publish and what the brief describes. A sliding window would smooth the burst possible at an hour boundary (up to 2x the limit across the boundary) at the cost of a sorted set per sender. The ledger is one Lua script, so switching is a contained change.
- **At-least-once delivery, made as close to exactly-once as SMTP allows.** No system can atomically commit to MySQL and to a remote SMTP server. MailFlow narrows the gap to the time between SMTP accepting the message and a Redis write (a receipt checked before any resend), and stamps a deterministic `Message-ID` so a duplicate, if one ever happened, is recognisable downstream. The e2e suite's hard-kill test has never produced one.
- **MySQL is the truth, Redis is an index.** Losing Redis loses nothing: the reconciler rebuilds every pending job on boot at its original time.
- **Elasticsearch is best-effort.** Indexing never blocks sending. While ES is down, writes pause behind a circuit breaker, search falls back to MySQL, and changes are back-filled automatically when ES returns.
- **Order under concurrency.** Workers take turns within a campaign (bounded wait of 1.5 s), so parallel workers keep strict campaign order without serialising different campaigns.

## Project layout

```
backend/
  src/config        environment schema, validated at boot
  src/db            versioned migrations with a MySQL named lock
  src/modules       auth, campaigns, emails (+search), senders, slack, users
  src/queue         rate ledger, processors, reconciler, workers
  src/http          Express app, Bull Board, OpenAPI docs
  scripts/e2e.ts    end-to-end verification harness
  openapi.yaml      API contract
frontend/
  src/app           routes: login, scheduled, sent, compose, emails/[id]
  src/components    shell, mail list, composer, Slack card
  src/lib           API client, SWR hooks, recipient parsing
docs/               architecture, setup and deployment, demo script
```
