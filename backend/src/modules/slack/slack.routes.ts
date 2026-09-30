import { randomBytes } from 'node:crypto';
import { Router } from 'express';
import { env, slackEnabled } from '../../config/env.js';
import { HttpError, serviceUnavailable } from '../../lib/errors.js';
import { logger } from '../../lib/logger.js';
import { currentUser, requireAuth, requireAuthOrRedirect } from '../auth/require-auth.js';
import { consumeFlowCookie, setFlowCookie, signToken, verifyToken } from '../auth/session.js';
import { exchangeSlackCode, postToWebhook, revokeSlackToken, SlackRevokedError } from './slack.client.js';
import { connectedMessage, testMessage } from './slack.messages.js';
import { deleteSlackConnection, getSlackConnection, saveSlackConnection } from './slack.repository.js';

export const slackRouter = Router();

const FLOW_COOKIE = 'mf_slack_flow';
const redirectUri = `${env.PUBLIC_APP_URL}/api/integrations/slack/callback`;
const back = (result: string) => `${env.PUBLIC_APP_URL}/scheduled?slack=${result}`;

slackRouter.get('/', requireAuth, async (req, res) => {
  const connection = await getSlackConnection(currentUser(req).id);
  res.json({
    enabled: slackEnabled,
    connected: Boolean(connection),
    teamName: connection?.teamName ?? null,
    channelName: connection?.channelName ?? null,
    connectedAt: connection?.connectedAt.toISOString() ?? null,
  });
});

/**
 * Starts Slack's OAuth v2 flow with the incoming-webhook scope: the user picks
 * the channel on Slack's consent screen and we receive a webhook bound to it.
 * The state parameter is a signed token naming the user, and a nonce cookie
 * binds it to this browser, so a callback cannot be replayed into someone
 * else's session (login CSRF).
 */
slackRouter.get('/connect', requireAuthOrRedirect, async (req, res) => {
  if (!slackEnabled) {
    res.redirect(back('not_configured'));
    return;
  }
  const nonce = randomBytes(16).toString('base64url');
  await setFlowCookie(res, FLOW_COOKIE, { nonce });
  const state = await signToken({ uid: currentUser(req).id, nonce }, 'slack-state', 600);
  const url = new URL('https://slack.com/oauth/v2/authorize');
  url.searchParams.set('client_id', env.SLACK_CLIENT_ID);
  url.searchParams.set('scope', 'incoming-webhook');
  url.searchParams.set('redirect_uri', redirectUri);
  url.searchParams.set('state', state);
  res.redirect(url.toString());
});

slackRouter.get('/callback', requireAuthOrRedirect, async (req, res) => {
  const user = currentUser(req);
  const flow = await consumeFlowCookie<{ nonce?: string }>(req, res, FLOW_COOKIE);
  const { code, state, error } = req.query as Record<string, string | undefined>;

  if (error) {
    res.redirect(back('cancelled'));
    return;
  }
  const claims = state ? await verifyToken<{ uid?: number; nonce?: string }>(state, 'slack-state') : null;
  if (!code || !claims || claims.uid !== user.id || !flow?.nonce || claims.nonce !== flow.nonce) {
    res.redirect(back('expired'));
    return;
  }

  try {
    const result = await exchangeSlackCode(code, redirectUri);
    await saveSlackConnection({
      userId: user.id,
      teamId: result.teamId,
      teamName: result.teamName,
      channelId: result.channelId,
      channelName: result.channelName,
      webhookUrl: result.webhookUrl,
      accessToken: result.accessToken,
    });
    await postToWebhook(result.webhookUrl, connectedMessage(result.teamName, env.PUBLIC_APP_URL)).catch((err) =>
      logger.warn({ err: (err as Error).message }, 'could not post Slack welcome message'),
    );
    logger.info({ userId: user.id, team: result.teamName }, 'Slack connected');
    res.redirect(back('connected'));
  } catch (err) {
    logger.error({ err }, 'Slack connection failed');
    res.redirect(back('failed'));
  }
});

slackRouter.post('/test', requireAuth, async (req, res) => {
  const user = currentUser(req);
  const connection = await getSlackConnection(user.id);
  if (!connection) throw new HttpError(409, 'not_connected', 'Connect Slack first.');
  try {
    await postToWebhook(connection.webhookUrl, testMessage(env.PUBLIC_APP_URL));
  } catch (err) {
    if (err instanceof SlackRevokedError) {
      await deleteSlackConnection(user.id);
      throw new HttpError(410, 'slack_revoked', 'Slack access was removed. Connect Slack again.');
    }
    throw serviceUnavailable('Slack did not accept the message. Try again in a moment.');
  }
  res.json({ delivered: true });
});

slackRouter.delete('/', requireAuth, async (req, res) => {
  const user = currentUser(req);
  const connection = await getSlackConnection(user.id);
  if (connection?.accessToken) {
    await revokeSlackToken(connection.accessToken).catch((err) =>
      logger.warn({ err: (err as Error).message }, 'Slack token revoke failed; removing locally anyway'),
    );
  }
  await deleteSlackConnection(user.id);
  res.status(204).end();
});
