import { execute, query, type Row } from '../../infra/db.js';
import { decryptSecret, encryptSecret } from '../../lib/crypto.js';

export interface SlackConnection {
  userId: number;
  teamId: string;
  teamName: string;
  channelId: string | null;
  channelName: string | null;
  webhookUrl: string;
  accessToken: string | null;
  connectedAt: Date;
}

export async function getSlackConnection(userId: number): Promise<SlackConnection | null> {
  const [r] = await query<Row>('SELECT * FROM slack_connections WHERE user_id = ?', [userId]);
  if (!r) return null;
  return {
    userId: Number(r.user_id),
    teamId: r.team_id,
    teamName: r.team_name,
    channelId: r.channel_id,
    channelName: r.channel_name,
    webhookUrl: decryptSecret(r.webhook_url_enc),
    accessToken: r.access_token_enc ? decryptSecret(r.access_token_enc) : null,
    connectedAt: r.connected_at,
  };
}

export async function saveSlackConnection(c: Omit<SlackConnection, 'connectedAt'>): Promise<void> {
  await execute(
    `INSERT INTO slack_connections (user_id, team_id, team_name, channel_id, channel_name, webhook_url_enc, access_token_enc)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE team_id = VALUES(team_id), team_name = VALUES(team_name), channel_id = VALUES(channel_id),
       channel_name = VALUES(channel_name), webhook_url_enc = VALUES(webhook_url_enc),
       access_token_enc = VALUES(access_token_enc), connected_at = CURRENT_TIMESTAMP(3)`,
    [
      c.userId,
      c.teamId,
      c.teamName,
      c.channelId,
      c.channelName,
      encryptSecret(c.webhookUrl),
      c.accessToken ? encryptSecret(c.accessToken) : null,
    ],
  );
}

export async function deleteSlackConnection(userId: number): Promise<void> {
  await execute('DELETE FROM slack_connections WHERE user_id = ?', [userId]);
}
