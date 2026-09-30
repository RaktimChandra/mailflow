import type { PoolConnection } from 'mysql2/promise';
import { execute, pool, query, type Db, type Row } from '../../infra/db.js';
import { chunk } from '../../lib/async.js';

export type EmailStatus = 'scheduled' | 'throttled' | 'sending' | 'sent' | 'failed';
export type EmailView = 'scheduled' | 'sent';

export interface EmailListItem {
  id: number;
  campaignId: number;
  recipient: string;
  subject: string;
  preview: string;
  status: EmailStatus;
  scheduledAt: string;
  nextAttemptAt: string;
  sentAt: string | null;
  finishedAt: string | null;
  senderEmail: string;
  starred: boolean;
  attempts: number;
  lastError: string | null;
}

export interface EmailDetail extends EmailListItem {
  bodyHtml: string;
  senderName: string;
  previewUrl: string | null;
  messageId: string | null;
}

/** Everything the worker needs to send one email, in a single round trip. */
export interface SendableEmail {
  id: number;
  userId: number;
  campaignId: number;
  senderId: number;
  seq: number;
  recipient: string;
  status: EmailStatus;
  attempts: number;
  subject: string;
  bodyHtml: string;
  bodyText: string;
  campaignDelayMs: number;
  campaignHourlyLimit: number | null;
}

const iso = (d: Date | null) => (d ? d.toISOString() : null);

// ---------------------------------------------------------------- campaigns

export interface NewCampaign {
  userId: number;
  senderId: number;
  subject: string;
  bodyHtml: string;
  bodyText: string;
  startAt: Date;
  delayMs: number;
  hourlyLimit: number | null;
  idempotencyKey: string | null;
  recipients: { email: string; plannedAt: Date }[];
}

export async function insertCampaign(conn: PoolConnection, c: NewCampaign): Promise<{ campaignId: number; emailIds: number[] }> {
  const res = await execute(
    `INSERT INTO campaigns (user_id, sender_id, subject, body_html, body_text, start_at, delay_ms, hourly_limit, recipient_count, idempotency_key)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [c.userId, c.senderId, c.subject, c.bodyHtml, c.bodyText, c.startAt, c.delayMs, c.hourlyLimit, c.recipients.length, c.idempotencyKey],
    conn,
  );
  const campaignId = res.insertId;

  // Multi-row inserts in bounded chunks: one round trip per 500 rows keeps a
  // 10k-recipient campaign to ~20 statements without blowing max_allowed_packet.
  let seq = 0;
  for (const part of chunk(c.recipients, 500)) {
    const placeholders = part.map(() => '(?, ?, ?, ?, ?, ?, ?)').join(', ');
    const values = part.flatMap((r) => [campaignId, c.userId, c.senderId, seq++, r.email, r.plannedAt, r.plannedAt]);
    await execute(
      `INSERT INTO emails (campaign_id, user_id, sender_id, seq, recipient, scheduled_at, next_attempt_at) VALUES ${placeholders}`,
      values,
      conn,
    );
  }
  const ids = await query<Row>('SELECT id FROM emails WHERE campaign_id = ? ORDER BY seq', [campaignId], conn);
  return { campaignId, emailIds: ids.map((r) => Number(r.id)) };
}

export async function findCampaignByIdempotencyKey(userId: number, key: string): Promise<{ id: number; recipientCount: number } | null> {
  const [row] = await query<Row>('SELECT id, recipient_count FROM campaigns WHERE user_id = ? AND idempotency_key = ?', [userId, key]);
  return row ? { id: Number(row.id), recipientCount: Number(row.recipient_count) } : null;
}

export async function campaignTimeRange(campaignId: number): Promise<{ first: Date; last: Date } | null> {
  const [row] = await query<Row>(
    'SELECT MIN(scheduled_at) AS first, MAX(scheduled_at) AS last FROM emails WHERE campaign_id = ?',
    [campaignId],
  );
  return row?.first ? { first: row.first as Date, last: row.last as Date } : null;
}

// ---------------------------------------------------------------- worker side

export async function loadSendableEmail(id: number): Promise<SendableEmail | null> {
  const [r] = await query<Row>(
    `SELECT e.id, e.user_id, e.campaign_id, e.sender_id, e.seq, e.recipient, e.status, e.attempts,
            c.subject, c.body_html, c.body_text, c.delay_ms, c.hourly_limit
       FROM emails e JOIN campaigns c ON c.id = e.campaign_id
      WHERE e.id = ?`,
    [id],
  );
  if (!r) return null;
  return {
    id: Number(r.id),
    userId: Number(r.user_id),
    campaignId: Number(r.campaign_id),
    senderId: Number(r.sender_id),
    seq: Number(r.seq),
    recipient: r.recipient,
    status: r.status,
    attempts: Number(r.attempts),
    subject: r.subject,
    bodyHtml: r.body_html,
    bodyText: r.body_text,
    campaignDelayMs: Number(r.delay_ms),
    campaignHourlyLimit: r.hourly_limit === null ? null : Number(r.hourly_limit),
  };
}

/** Records that the email now waits for a later slot (pacing or rate limit). */
export async function markWaiting(id: number, nextAttemptAt: Date, status: 'scheduled' | 'throttled'): Promise<void> {
  await execute(
    "UPDATE emails SET status = ?, next_attempt_at = ? WHERE id = ? AND status IN ('scheduled','throttled')",
    [status, nextAttemptAt, id],
  );
}

/**
 * Atomic send claim. Succeeds only if nobody holds a live lease and the email
 * is not already final. Combined with the BullMQ job lock this makes a double
 * send require two independent failures at once.
 */
export async function claimForSend(id: number, leaseMs: number): Promise<boolean> {
  const res = await execute(
    `UPDATE emails
        SET status = 'sending', attempts = attempts + 1,
            lease_until = DATE_ADD(UTC_TIMESTAMP(3), INTERVAL ? MICROSECOND)
      WHERE id = ?
        AND (status IN ('scheduled','throttled') OR (status = 'sending' AND lease_until < UTC_TIMESTAMP(3)))`,
    [leaseMs * 1000, id],
  );
  return res.affectedRows === 1;
}

export async function markSent(id: number, r: { messageId: string; previewUrl: string | null; sentAt: Date }): Promise<void> {
  await execute(
    `UPDATE emails SET status = 'sent', sent_at = ?, finished_at = ?, message_id = ?, preview_url = ?,
            lease_until = NULL, last_error = NULL
      WHERE id = ? AND status <> 'sent'`,
    [r.sentAt, r.sentAt, r.messageId, r.previewUrl, id],
  );
}

export async function markRetry(id: number, nextAttemptAt: Date, error: string): Promise<void> {
  await execute(
    "UPDATE emails SET status = 'scheduled', next_attempt_at = ?, lease_until = NULL, last_error = ? WHERE id = ? AND status = 'sending'",
    [nextAttemptAt, error.slice(0, 1000), id],
  );
}

export async function markFailed(id: number, error: string): Promise<void> {
  await execute(
    `UPDATE emails SET status = 'failed', finished_at = UTC_TIMESTAMP(3), lease_until = NULL, last_error = ?
      WHERE id = ? AND status NOT IN ('sent','failed')`,
    [error.slice(0, 1000), id],
  );
}

export async function pendingCountForSender(userId: number, senderId: number): Promise<number> {
  const [row] = await query<Row>(
    'SELECT COUNT(*) AS n FROM emails WHERE user_id = ? AND sender_id = ? AND finished_at IS NULL',
    [userId, senderId],
  );
  return Number(row?.n ?? 0);
}

// ---------------------------------------------------------------- reconciler

export async function listPendingAfter(afterId: number, limit: number): Promise<{ id: number; nextAttemptAt: Date; status: EmailStatus }[]> {
  const rows = await query<Row>(
    'SELECT id, next_attempt_at, status FROM emails WHERE finished_at IS NULL AND id > ? ORDER BY id LIMIT ?',
    [afterId, limit],
  );
  return rows.map((r) => ({ id: Number(r.id), nextAttemptAt: r.next_attempt_at, status: r.status }));
}

// ---------------------------------------------------------------- read API

const LIST_SELECT = `
  SELECT e.id, e.campaign_id, e.recipient, e.status, e.scheduled_at, e.next_attempt_at, e.sent_at, e.finished_at,
         e.starred, e.attempts, e.last_error, c.subject, LEFT(c.body_text, 160) AS preview, s.email AS sender_email
    FROM emails e
    JOIN campaigns c ON c.id = e.campaign_id
    JOIN senders s ON s.id = e.sender_id`;

const toListItem = (r: Row): EmailListItem => ({
  id: Number(r.id),
  campaignId: Number(r.campaign_id),
  recipient: r.recipient,
  subject: r.subject,
  preview: String(r.preview ?? '').replace(/\s+/g, ' ').trim(),
  status: r.status,
  scheduledAt: iso(r.scheduled_at)!,
  nextAttemptAt: iso(r.next_attempt_at)!,
  sentAt: iso(r.sent_at),
  finishedAt: iso(r.finished_at),
  senderEmail: r.sender_email,
  starred: r.starred === 1,
  attempts: Number(r.attempts),
  lastError: r.last_error,
});

export interface ListOptions {
  userId: number;
  view: EmailView;
  limit: number;
  cursor: { at: string; id: number } | null;
  status?: EmailStatus | undefined;
  starredOnly?: boolean | undefined;
}

/**
 * Keyset pagination on the same columns as the covering index, so page 50 is
 * as cheap as page 1 (no OFFSET scans).
 *   scheduled: pending emails, soonest first   -> (next_attempt_at ASC, id ASC)
 *   sent:      finished emails, newest first   -> (finished_at DESC, id DESC)
 */
export async function listEmails(o: ListOptions): Promise<{ items: EmailListItem[]; nextCursor: string | null }> {
  const params: unknown[] = [o.userId];
  let where = 'e.user_id = ?';
  let order: string;

  if (o.view === 'scheduled') {
    where += ' AND e.finished_at IS NULL';
    if (o.cursor) {
      where += ' AND (e.next_attempt_at > ? OR (e.next_attempt_at = ? AND e.id > ?))';
      params.push(new Date(o.cursor.at), new Date(o.cursor.at), o.cursor.id);
    }
    order = 'e.next_attempt_at ASC, e.id ASC';
  } else {
    where += ' AND e.finished_at IS NOT NULL';
    if (o.cursor) {
      where += ' AND (e.finished_at < ? OR (e.finished_at = ? AND e.id < ?))';
      params.push(new Date(o.cursor.at), new Date(o.cursor.at), o.cursor.id);
    }
    order = 'e.finished_at DESC, e.id DESC';
  }
  if (o.status) {
    where += ' AND e.status = ?';
    params.push(o.status);
  }
  if (o.starredOnly) where += ' AND e.starred = 1';

  params.push(o.limit + 1);
  const rows = await query<Row>(`${LIST_SELECT} WHERE ${where} ORDER BY ${order} LIMIT ?`, params);
  const items = rows.slice(0, o.limit).map(toListItem);
  const last = items[items.length - 1];
  const nextCursor =
    rows.length > o.limit && last
      ? encodeCursor({ at: o.view === 'scheduled' ? last.nextAttemptAt : last.finishedAt!, id: last.id })
      : null;
  return { items, nextCursor };
}

export function encodeCursor(c: { at: string; id: number }): string {
  return Buffer.from(JSON.stringify([c.at, c.id])).toString('base64url');
}

export function decodeCursor(raw: string | undefined): { at: string; id: number } | null {
  if (!raw) return null;
  try {
    const [at, id] = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8')) as [string, number];
    if (typeof at !== 'string' || !Number.isInteger(id) || Number.isNaN(Date.parse(at))) return null;
    return { at, id };
  } catch {
    return null;
  }
}

export async function countByView(userId: number): Promise<{ scheduled: number; sent: number; throttled: number; failed: number }> {
  const [row] = await query<Row>(
    `SELECT SUM(finished_at IS NULL) AS scheduled, SUM(finished_at IS NOT NULL) AS sent,
            SUM(status = 'throttled') AS throttled, SUM(status = 'failed') AS failed
       FROM emails WHERE user_id = ?`,
    [userId],
  );
  return {
    scheduled: Number(row?.scheduled ?? 0),
    sent: Number(row?.sent ?? 0),
    throttled: Number(row?.throttled ?? 0),
    failed: Number(row?.failed ?? 0),
  };
}

export async function getEmailDetail(userId: number, id: number): Promise<EmailDetail | null> {
  const [r] = await query<Row>(
    `SELECT e.id, e.campaign_id, e.recipient, e.status, e.scheduled_at, e.next_attempt_at, e.sent_at, e.finished_at,
            e.starred, e.attempts, e.last_error, e.preview_url, e.message_id,
            c.subject, LEFT(c.body_text, 160) AS preview, c.body_html,
            s.email AS sender_email, s.display_name AS sender_name
       FROM emails e JOIN campaigns c ON c.id = e.campaign_id JOIN senders s ON s.id = e.sender_id
      WHERE e.id = ? AND e.user_id = ?`,
    [id, userId],
  );
  if (!r) return null;
  return { ...toListItem(r), bodyHtml: r.body_html, senderName: r.sender_name, previewUrl: r.preview_url, messageId: r.message_id };
}

export async function setStarred(userId: number, id: number, starred: boolean): Promise<boolean> {
  const res = await execute('UPDATE emails SET starred = ? WHERE id = ? AND user_id = ?', [starred ? 1 : 0, id, userId]);
  return res.affectedRows === 1;
}

/** Degraded-mode search used only when Elasticsearch is unreachable. */
export async function searchEmailsSql(userId: number, q: string, view: EmailView | undefined, limit: number): Promise<EmailListItem[]> {
  const like = `%${q.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
  const viewClause = view === 'scheduled' ? ' AND e.finished_at IS NULL' : view === 'sent' ? ' AND e.finished_at IS NOT NULL' : '';
  const rows = await query<Row>(
    `${LIST_SELECT} WHERE e.user_id = ?${viewClause} AND (e.recipient LIKE ? OR c.subject LIKE ? OR c.body_text LIKE ?)
     ORDER BY e.id DESC LIMIT ?`,
    [userId, like, like, like, limit],
  );
  return rows.map(toListItem);
}

// ---------------------------------------------------------------- search indexing source

export interface IndexableEmail {
  id: number;
  userId: number;
  campaignId: number;
  recipient: string;
  subject: string;
  body: string;
  status: EmailStatus;
  senderEmail: string;
  scheduledAt: string;
  nextAttemptAt: string;
  sentAt: string | null;
  finishedAt: string | null;
}

export async function loadIndexable(ids: readonly number[], db: Db = pool): Promise<IndexableEmail[]> {
  if (ids.length === 0) return [];
  const rows = await query<Row>(
    `SELECT e.id, e.user_id, e.campaign_id, e.recipient, e.status, e.scheduled_at, e.next_attempt_at, e.sent_at, e.finished_at,
            c.subject, c.body_text, s.email AS sender_email
       FROM emails e JOIN campaigns c ON c.id = e.campaign_id JOIN senders s ON s.id = e.sender_id
      WHERE e.id IN (?)`,
    [ids],
    db,
  );
  return rows.map((r) => ({
    id: Number(r.id),
    userId: Number(r.user_id),
    campaignId: Number(r.campaign_id),
    recipient: r.recipient,
    subject: r.subject,
    body: r.body_text,
    status: r.status,
    senderEmail: r.sender_email,
    scheduledAt: iso(r.scheduled_at)!,
    nextAttemptAt: iso(r.next_attempt_at)!,
    sentAt: iso(r.sent_at),
    finishedAt: iso(r.finished_at),
  }));
}

export async function listAllEmailIdsAfter(afterId: number, limit: number): Promise<number[]> {
  const rows = await query<Row>('SELECT id FROM emails WHERE id > ? ORDER BY id LIMIT ?', [afterId, limit]);
  return rows.map((r) => Number(r.id));
}

export async function listPendingOfCampaign(userId: number, campaignId: number): Promise<{ id: number; nextAttemptAt: Date }[]> {
  const rows = await query<Row>(
    'SELECT id, next_attempt_at FROM emails WHERE user_id = ? AND campaign_id = ? AND finished_at IS NULL ORDER BY seq',
    [userId, campaignId],
  );
  return rows.map((r) => ({ id: Number(r.id), nextAttemptAt: r.next_attempt_at }));
}

/** Hydrates search hits from MySQL, re-checking ownership and keeping hit order. */
export async function listByIds(userId: number, ids: readonly number[]): Promise<EmailListItem[]> {
  if (ids.length === 0) return [];
  const rows = await query<Row>(`${LIST_SELECT} WHERE e.user_id = ? AND e.id IN (?)`, [userId, ids]);
  const byId = new Map(rows.map((r) => [Number(r.id), toListItem(r)]));
  return ids.map((id) => byId.get(id)).filter((x): x is EmailListItem => Boolean(x));
}

/** State of the email just before this one in the same campaign, for ordering. */
export async function predecessorState(campaignId: number, seq: number): Promise<{ pending: boolean; nextAttemptAt: Date } | null> {
  const [r] = await query<Row>('SELECT finished_at, next_attempt_at FROM emails WHERE campaign_id = ? AND seq = ?', [campaignId, seq - 1]);
  return r ? { pending: r.finished_at === null, nextAttemptAt: r.next_attempt_at } : null;
}

export async function listIdsUpdatedSince(since: Date, afterId: number, limit: number): Promise<number[]> {
  const rows = await query<Row>('SELECT id FROM emails WHERE updated_at >= ? AND id > ? ORDER BY id LIMIT ?', [since, afterId, limit]);
  return rows.map((r) => Number(r.id));
}
