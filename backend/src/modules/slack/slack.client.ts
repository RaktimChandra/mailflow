import { env } from '../../config/env.js';

const SLACK_API = 'https://slack.com/api';

export class SlackRevokedError extends Error {
  constructor(reason: string) {
    super(`Slack connection is no longer valid: ${reason}`);
    this.name = 'SlackRevokedError';
  }
}

export interface SlackOAuthResult {
  accessToken: string;
  teamId: string;
  teamName: string;
  webhookUrl: string;
  channelId: string | null;
  channelName: string | null;
}

interface OAuthV2Response {
  ok: boolean;
  error?: string;
  access_token?: string;
  team?: { id: string; name: string };
  incoming_webhook?: { url: string; channel: string; channel_id: string };
}

export async function exchangeSlackCode(code: string, redirectUri: string): Promise<SlackOAuthResult> {
  const res = await fetch(`${SLACK_API}/oauth.v2.access`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: env.SLACK_CLIENT_ID,
      client_secret: env.SLACK_CLIENT_SECRET,
      code,
      redirect_uri: redirectUri,
    }),
    signal: AbortSignal.timeout(10_000),
  });
  const data = (await res.json()) as OAuthV2Response;
  if (!data.ok || !data.access_token || !data.team || !data.incoming_webhook) {
    throw new Error(`Slack OAuth exchange failed: ${data.error ?? `HTTP ${res.status}`}`);
  }
  return {
    accessToken: data.access_token,
    teamId: data.team.id,
    teamName: data.team.name,
    webhookUrl: data.incoming_webhook.url,
    channelId: data.incoming_webhook.channel_id ?? null,
    channelName: data.incoming_webhook.channel ?? null,
  };
}

/**
 * Posts to an incoming webhook. Distinguishes a revoked/removed webhook
 * (permanent: stop trying, drop the connection) from transient failures
 * (throw so the notification job retries with backoff).
 */
export async function postToWebhook(webhookUrl: string, payload: object): Promise<void> {
  const res = await fetch(webhookUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(10_000),
  });
  if (res.ok) return;
  const body = (await res.text()).trim();
  const permanent = ['no_service', 'no_team', 'team_disabled', 'invalid_token', 'channel_is_archived', 'action_prohibited', 'no_active_hooks'];
  if (res.status === 404 || res.status === 410 || permanent.includes(body)) throw new SlackRevokedError(body || `HTTP ${res.status}`);
  throw new Error(`Slack webhook returned HTTP ${res.status}: ${body.slice(0, 200)}`);
}

export async function revokeSlackToken(token: string): Promise<void> {
  await fetch(`${SLACK_API}/auth.revoke`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/x-www-form-urlencoded' },
    signal: AbortSignal.timeout(10_000),
  });
}
