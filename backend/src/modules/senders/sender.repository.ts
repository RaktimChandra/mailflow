import { execute, query, type Row } from '../../infra/db.js';

export interface Sender {
  id: number;
  email: string;
  displayName: string;
  smtpHost: string;
  smtpPort: number;
  smtpSecure: boolean;
  smtpUser: string;
  smtpPassEnc: string;
  hourlyLimit: number | null;
  isActive: boolean;
  updatedAt: Date;
}

interface SenderRow extends Row {
  id: number;
  email: string;
  display_name: string;
  smtp_host: string;
  smtp_port: number;
  smtp_secure: number;
  smtp_user: string;
  smtp_pass_enc: string;
  hourly_limit: number | null;
  is_active: number;
  updated_at: Date;
}

const toSender = (r: SenderRow): Sender => ({
  id: Number(r.id),
  email: r.email,
  displayName: r.display_name,
  smtpHost: r.smtp_host,
  smtpPort: Number(r.smtp_port),
  smtpSecure: r.smtp_secure === 1,
  smtpUser: r.smtp_user,
  smtpPassEnc: r.smtp_pass_enc,
  hourlyLimit: r.hourly_limit === null ? null : Number(r.hourly_limit),
  isActive: r.is_active === 1,
  updatedAt: r.updated_at,
});

export async function listActiveSenders(): Promise<Sender[]> {
  return (await query<SenderRow>('SELECT * FROM senders WHERE is_active = 1 ORDER BY id')).map(toSender);
}

export async function findSenderById(id: number): Promise<Sender | null> {
  const [row] = await query<SenderRow>('SELECT * FROM senders WHERE id = ?', [id]);
  return row ? toSender(row) : null;
}

export async function countSenders(): Promise<number> {
  const [row] = await query<Row>('SELECT COUNT(*) AS n FROM senders');
  return Number(row?.n ?? 0);
}

export async function upsertSender(input: {
  email: string;
  displayName: string;
  smtpHost: string;
  smtpPort: number;
  smtpSecure: boolean;
  smtpUser: string;
  smtpPassEnc: string;
  hourlyLimit: number | null;
}): Promise<void> {
  await execute(
    `INSERT INTO senders (email, display_name, smtp_host, smtp_port, smtp_secure, smtp_user, smtp_pass_enc, hourly_limit)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE display_name = VALUES(display_name), smtp_host = VALUES(smtp_host),
       smtp_port = VALUES(smtp_port), smtp_secure = VALUES(smtp_secure), smtp_user = VALUES(smtp_user),
       smtp_pass_enc = VALUES(smtp_pass_enc), hourly_limit = VALUES(hourly_limit), is_active = 1`,
    [
      input.email.toLowerCase(),
      input.displayName,
      input.smtpHost,
      input.smtpPort,
      input.smtpSecure ? 1 : 0,
      input.smtpUser,
      input.smtpPassEnc,
      input.hourlyLimit,
    ],
  );
}
