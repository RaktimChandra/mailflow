# Architecture

This document explains how MailFlow schedules and sends email, why each piece is shaped the way it is, and what happens when things fail.

## Components

| Process | Responsibility |
| --- | --- |
| `api` (`src/server.ts`) | HTTP API, OAuth flows, validation, scheduling, Bull Board, runs migrations on boot |
| `worker` (`src/worker.ts`) | Processes the `email-send` and `notifications` queues, reconciles on boot. Run as many as you like |
| `web` | Next.js dashboard; talks only to its own origin |
| MySQL | Source of truth for users, senders, campaigns, emails, Slack connections |
| Redis | BullMQ queues, the rate ledger, send receipts, alert de-duplication. AOF on, `noeviction` |
| Elasticsearch | Search read model, rebuilt from MySQL at any time |

## Data model

```
users 1-n campaigns 1-n emails n-1 senders
users 1-1 slack_connections
```

- `campaigns` holds the message once (subject, sanitised HTML, plain-text part, pacing settings, idempotency key).
- `emails` is one row per recipient with `seq` (position in the campaign), `status` (`scheduled`, `throttled`, `sending`, `sent`, `failed`), `scheduled_at` (the original plan), `next_attempt_at` (the current effective time), a `lease_until` for send claims, and `finished_at`, which is NULL while pending.
- Indexes follow the queries. Scheduled view: `(user_id, finished_at, next_attempt_at, id)`. Sent view: `(user_id, finished_at, id)`. Reconciler: `(finished_at, id)`. Ordering lookups: `(campaign_id, seq)`. Lists use keyset pagination on the same columns, so page 50 costs the same as page 1.
- SMTP passwords and Slack tokens are encrypted at rest with AES-256-GCM (`src/lib/crypto.ts`), with a versioned envelope so the scheme can rotate.
- All times are stored in UTC; the browser renders local time, and Slack renders each reader's own timezone through `<!date>` tokens.

## Scheduling a campaign

`POST /api/campaigns`:

1. Validate with Zod; normalise and de-duplicate recipients (first occurrence wins, order kept).
2. Sanitise the HTML against an allowlist that matches what the editor can produce, and derive a plain-text part.
3. Plan send times with `planSendTimes`: start time, plus the campaign delay between emails, rolling to the next window when the campaign's hourly cap is used. This uses the same window arithmetic as the ledger, so the plan the user sees is the plan that runs, unless other campaigns compete for the same mailbox.
4. Insert the campaign and its emails in one transaction (multi-row inserts in chunks of 500).
5. Add one delayed job per email with `addBulk`, job id `email-<id>`.
6. Index into Elasticsearch in the background.

If step 5 fails after step 4 committed, the rows are safe. A retry with the same `Idempotency-Key` replays the original response and re-enqueues anything pending, and the boot reconciler does the same for everything.

## The rate ledger

The central question is: when may this email be sent? Most implementations ask "can I send now?", increment a counter, and push the job back when the answer is no. That has three problems. Deferred jobs all wake at the top of the next hour and stampede. Order is lost, because whoever retries first wins. And checking and incrementing as separate commands lets two workers both see "199" and both send.

MailFlow instead reserves the earliest valid slot, atomically, in one Lua script (`src/queue/rate-ledger.ts`).

Each job carries a list of scopes, each with its own limit per window and minimum gap:

| Scope | Limit | Gap |
| --- | --- | --- |
| `sender:<id>` | `senders.hourly_limit` or `MAX_EMAILS_PER_HOUR_PER_SENDER` | `MIN_DELAY_BETWEEN_SENDS_MS` |
| `campaign:<id>` | the composer's hourly limit (optional) | the composer's delay between emails |
| `global:all` | `MAX_EMAILS_PER_HOUR_GLOBAL` (0 = off) | none |

The script reads Redis `TIME` as the single clock, then walks forward:

```
t = now
repeat
  for each scope:
    if t < pace(scope) + gap: t = pace + gap
    if count(scope, window(t)) >= limit: t = start of next window
until no scope moved t
increment count(scope, window(t)) and set pace(scope) = t for every scope
return t
```

Consequences:

- **The limit cannot be exceeded.** Checking and committing are one atomic step, across any number of workers and hosts.
- **Order survives a backlog.** If 1,000 emails are due at once with a limit of 200, reservations 201 to 400 get consecutive slots in the next window, spaced by the gap, in the order they were reserved.
- **No polling.** A job that gets a future slot calls `job.moveToDelayed(slot)` and throws `DelayedError`, which BullMQ treats as a deliberate reschedule and does not count as a failed attempt. It wakes once, exactly at its slot.
- **Clock-skew free.** Slots are computed on the Redis clock; workers only use the relative wait.
- **Fast.** About 12,000 reservations per second from one laptop-class Redis.

A reservation is stored in the job's data. If the worker was down long enough that the reserved window closed, the reservation is discarded and a fresh one taken, so late sends always count against the window they actually happen in.

### Keeping campaign order under concurrency

With five concurrent workers, emails 1 and 2 of a campaign can start at the same millisecond, and whichever reaches Redis first reserves first. Before reserving, email n waits until email n-1 has reserved (a tiny Redis key per campaign), unless n-1 is already finished or is not due yet (for example, backing off after an SMTP error). The wait is bounded at 1.5 s, so a stuck predecessor can delay the rest but never block them. Different campaigns are never serialised against each other.

## Sending safely

Two guards make a double send need two independent failures at once.

1. **BullMQ job lock.** One job per email id, locked while active, with stall detection (`lockDuration` 60 s, `maxStalledCount` 2).
2. **MySQL lease claim.** `UPDATE emails SET status='sending', lease_until = now + 120s WHERE id=? AND (status IN ('scheduled','throttled') OR lease expired)`. Only one claimer can win.

After SMTP accepts the message, the worker writes a receipt to Redis (`mf:receipt:<id>`) before updating MySQL. If the process dies between those two steps, the next run finds the receipt and finalises the row without sending again. The remaining window is the time between SMTP's `250 OK` and a local Redis `SET`, a fraction of a millisecond. The `Message-ID` is deterministic (`<mf-<emailId>.<campaignId>@<sender domain>>`), so even that theoretical duplicate is identifiable by receiving systems.

SMTP errors are classified. A 5xx, an authentication error or an envelope error is permanent: the email is marked `failed` immediately, with no retry storm. A 4xx or a network error is transient: exponential backoff with jitter, up to `MAX_SEND_ATTEMPTS`. Each retry takes a fresh slot, so retries also respect the limits.

## Restarts and recovery

| Event | What happens |
| --- | --- |
| Graceful stop (`docker compose stop`, deploy) | Workers stop fetching, finish in-flight sends (30 s grace), close SMTP pools |
| Hard kill of a worker | The active job's lock expires and it is re-run. The lease and receipt prevent a second send |
| Worker down while emails come due | They wait in Redis. On restart they are processed immediately, in order, re-paced from "now" |
| Redis restart | AOF restores queues and ledger counters |
| Redis data lost entirely | On boot the reconciler walks every pending row in MySQL and re-creates any missing job at its `next_attempt_at` |
| Crash between the MySQL commit and the enqueue | Same reconciler, or a client retry with the same Idempotency-Key |
| Elasticsearch down | Indexing pauses behind a circuit breaker, search falls back to MySQL, and changes are back-filled when ES returns |
| Slack down or slow | Alerts are their own queue with retries, so sending is never blocked. A revoked webhook removes the connection |

Each of the first five rows is exercised by `npm run test:e2e`.

## Slack

- OAuth v2 with the `incoming-webhook` scope: the user picks a channel on Slack's consent screen, and we store the resulting webhook (encrypted) against their account.
- `state` is a signed, short-lived token naming the user, and a nonce cookie binds it to the browser that started the flow, preventing login CSRF.
- Alerts are enqueued with de-duplication: `SET NX` on `(scope, window, user)` plus a deterministic job id, so one full hour produces one message.
- They fire when the last slot of a window is used, and whenever a job is deferred because the current window is already full.
- The connection is read when the alert is delivered, so connecting Slack later takes effect on the next alert with no restart. Users without Slack are skipped with a log line.

## Security

- Google sign-in uses the authorization code flow with PKCE, requires `email_verified`, and when it links to an existing password account it clears that password (defence against account pre-hijacking).
- Passwords use bcrypt (cost 12), with a constant-time path for unknown emails and rate limiting on credential endpoints.
- Sessions are HS256 JWTs in an `httpOnly`, `SameSite=Lax`, `Secure` cookie. Writes from a foreign `Origin` are rejected.
- Email HTML is sanitised server-side and rendered in a sandboxed iframe in the dashboard. Elasticsearch highlights are HTML-escaped by ES itself.
- Subjects are stripped of line breaks (header injection). Bull Board is behind Basic auth with a constant-time comparison.
- Configuration is validated at boot; a missing secret stops the process with a clear message instead of failing later.

## Scaling notes

- **Workers** scale horizontally without coordination: limits are enforced in Redis, not in process memory.
- **API** instances are stateless.
- **Redis** is the throughput ceiling for the ledger, far above any single mailbox's allowed send rate. For Redis Cluster, ledger keys already use `{hash tags}` per scope; a multi-scope reservation would need its scopes co-located or a two-phase reservation.
- **MySQL** writes per email are small, single-row updates by primary key.
