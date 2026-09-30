import nodemailer, { type Transporter } from 'nodemailer';
import mysql from 'mysql2/promise';
import { env } from '../../config/env.js';
import { decryptSecret, encryptSecret } from '../../lib/crypto.js';
import { logger } from '../../lib/logger.js';
import { countSenders, upsertSender, type Sender } from './sender.repository.js';

/**
 * Makes sure there is at least one sending mailbox.
 *  1. Mailboxes listed in SMTP_SENDERS are upserted (source of truth when present).
 *  2. Otherwise, on an empty table, Ethereal test accounts are created once and
 *     stored encrypted, so a fresh clone works with zero SMTP setup.
 * A MySQL named lock keeps concurrent boots from provisioning twice.
 */
export async function bootstrapSenders(): Promise<void> {
  const conn = await mysql.createConnection({ uri: env.DATABASE_URL });
  try {
    await conn.query('SELECT GET_LOCK(?, 30)', ['mailflow_sender_bootstrap']);

    for (const s of env.SMTP_SENDERS) {
      await upsertSender({
        email: s.email,
        displayName: s.name,
        smtpHost: s.host,
        smtpPort: s.port,
        smtpSecure: s.secure,
        smtpUser: s.user,
        smtpPassEnc: encryptSecret(s.pass),
        hourlyLimit: s.hourlyLimit ?? null,
      });
    }
    if (env.SMTP_SENDERS.length > 0) {
      logger.info({ count: env.SMTP_SENDERS.length }, 'senders loaded from SMTP_SENDERS');
      return;
    }

    if ((await countSenders()) > 0 || env.ETHEREAL_AUTO_PROVISION_COUNT === 0) return;

    for (let i = 0; i < env.ETHEREAL_AUTO_PROVISION_COUNT; i++) {
      const account = await nodemailer.createTestAccount();
      await upsertSender({
        email: account.user,
        displayName: `Ethereal Sender ${i + 1}`,
        smtpHost: account.smtp.host,
        smtpPort: account.smtp.port,
        smtpSecure: account.smtp.secure,
        smtpUser: account.user,
        smtpPassEnc: encryptSecret(account.pass),
        hourlyLimit: null,
      });
      logger.info({ email: account.user }, 'provisioned Ethereal sender');
    }
  } catch (err) {
    logger.error({ err }, 'sender bootstrap failed; set SMTP_SENDERS or check network access to Ethereal');
  } finally {
    await conn.query('SELECT RELEASE_LOCK(?)', ['mailflow_sender_bootstrap']).catch(() => undefined);
    await conn.end();
  }
}

export function effectiveHourlyLimit(sender: Pick<Sender, 'hourlyLimit'>): number {
  return sender.hourlyLimit ?? env.MAX_EMAILS_PER_HOUR_PER_SENDER;
}

/**
 * One pooled SMTP transport per sender, rebuilt only when the sender row
 * changes. Pooling reuses TCP/TLS sessions, which matters at a steady send rate.
 */
const transports = new Map<number, { version: number; transport: Transporter }>();

export function getTransport(sender: Sender): Transporter {
  const version = sender.updatedAt.getTime();
  const cached = transports.get(sender.id);
  if (cached && cached.version === version) return cached.transport;
  cached?.transport.close();

  const transport = nodemailer.createTransport({
    pool: true,
    maxConnections: 2,
    host: sender.smtpHost,
    port: sender.smtpPort,
    secure: sender.smtpSecure,
    auth: { user: sender.smtpUser, pass: decryptSecret(sender.smtpPassEnc) },
    connectionTimeout: 15_000,
    greetingTimeout: 10_000,
    socketTimeout: 30_000,
  });
  transports.set(sender.id, { version, transport });
  return transport;
}

export function closeTransports(): void {
  for (const { transport } of transports.values()) transport.close();
  transports.clear();
}
