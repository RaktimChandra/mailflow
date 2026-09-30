# Demo video script (under 5 minutes)

Before recording:

- On the server, set `RATE_LIMIT_WINDOW_MS=60000` and `MAX_EMAILS_PER_HOUR_PER_SENDER=5` in `.env`, then run `docker compose -f docker-compose.prod.yml up -d`.
- Prepare `leads.csv` with 12 addresses (any made-up addresses; Ethereal captures everything, nothing reaches real inboxes).
- Arrange tabs:
  1. the app, logged out;
  2. Bull Board at `/admin/queues`, already signed in;
  3. your Slack channel;
  4. an SSH terminal in `~/mailflow`.
- Close notifications. Record at 1080p.

Speak naturally. The lines below are a guide, not a script to read.

## 0:00 to 0:30, what this is

> "This is MailFlow, my submission for the ReachInbox assignment. It schedules emails with BullMQ delayed jobs, sends them at a controlled pace from multiple mailboxes, and enforces hourly limits that hold across any number of workers. For this recording I've shortened the rate-limit window from one hour to one minute and set the per-mailbox limit to 5, so we can see a full cycle on camera."

## 0:30 to 1:00, sign in

- Click **Login with Google** and pick your account.
- Point out your name, email and avatar in the sidebar, and the Scheduled and Sent counts.
- The Slack card shows it is connected. Click **Send test** and show the message arriving in Slack.

## 1:00 to 1:50, compose and schedule

- Click **Compose**, choose a **From** mailbox, and note "Mailbox limit 5 per hour" next to it.
- Click **Upload List** and pick `leads.csv`. Point out the recipient count and the "+N" chip.
- Type a subject and a short body, using bold or a list from the toolbar.
- Set **Delay between 2 emails** to 2 seconds.
- Open **Send Later** to show the presets, then cancel and click **Send now**.

> "Behind this, the API stored the campaign and all 12 emails in one MySQL transaction and created one delayed BullMQ job per email. There's no cron. Each job wakes up exactly at its time."

## 1:50 to 2:40, rate limiting and Slack

- On **Scheduled**, click refresh. The first five go out 2 seconds apart and move to **Sent**.
- The rest show amber **Rate limited** pills with the next window's time.
- Switch to Slack: "Sender hourly limit reached ... Nothing was dropped. Sending resumes at ...".

> "Each job reserves the earliest valid send slot atomically in Redis with a Lua script, so the limit can't be exceeded even with several workers racing. Over-limit emails get consecutive slots in the next window, in their original order, instead of all retrying at once."

## 2:40 to 3:20, Bull Board

- Switch to Bull Board and open the `email-send` queue: delayed jobs are waiting for their slots, completed jobs are listed.
- Open one delayed job to show its data and delay.
- Show the `notifications` queue with the Slack alert job.

## 3:20 to 4:20, restart without losing or duplicating

In the terminal:

```bash
docker kill --signal=SIGKILL mailflow-worker-1
```

> "I've just hard-killed the worker, as if the machine lost power mid-send."

Wait a few seconds, then point out in the app that nothing is sending. Bring it back:

```bash
docker compose -f docker-compose.prod.yml up -d worker
docker compose -f docker-compose.prod.yml logs --tail 20 worker
```

- Point to the "queue reconciliation finished" line in the logs.
- In the app, the remaining emails continue from where they stopped.

> "Jobs live in Redis with append-only persistence, MySQL is the source of truth, and on boot a reconciler recreates any job that's missing. A lease on each email row plus a send receipt in Redis make sure a crash mid-send doesn't send twice. My end-to-end test suite does exactly this kill, and also wipes the queue from Redis, and checks every recipient got exactly one email."

## 4:20 to 4:50, verify delivery and search

- On **Sent**, open an email and click **Open in Ethereal**: the real delivered message, with headers.
- Type a recipient name in the search bar to show the Elasticsearch-backed search with highlighting.

## 4:50 to 5:00, close

> "Code, architecture notes and the test suite are in the repository README. Thank you."

After recording, restore `RATE_LIMIT_WINDOW_MS=3600000` and your chosen limit, then run `up -d` again.
