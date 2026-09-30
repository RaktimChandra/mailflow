import type { RateLimitNotification } from '../../queue/queues.js';

/** Slack renders <!date^…> in each reader's own timezone, with a plain fallback. */
const slackTime = (ms: number) => {
  const unix = Math.floor(ms / 1000);
  return `<!date^${unix}^{date_short_pretty} at {time}|${new Date(ms).toUTCString()}>`;
};

const scopeLabel: Record<RateLimitNotification['scope'], string> = {
  sender: 'Sender hourly limit reached',
  campaign: 'Campaign hourly limit reached',
  global: 'Workspace hourly limit reached',
};

export function rateLimitMessage(n: RateLimitNotification, pending: number, appUrl: string) {
  const title = scopeLabel[n.scope];
  const who = n.scope === 'campaign' ? `Campaign "${n.subject}"` : `Mailbox ${n.senderEmail}`;
  const summary = `${who} has sent ${n.limit} emails this hour.`;
  return {
    text: `${title}: ${summary}`,
    blocks: [
      { type: 'header', text: { type: 'plain_text', text: title } },
      {
        type: 'section',
        text: {
          type: 'mrkdwn',
          text: `${summary}\nNothing was dropped. Sending resumes ${slackTime(n.resumesAt)}.`,
        },
        fields: [
          { type: 'mrkdwn', text: `*Mailbox*\n${n.senderEmail}` },
          { type: 'mrkdwn', text: `*Limit*\n${n.limit} per hour` },
          { type: 'mrkdwn', text: `*Still queued*\n${pending}` },
          { type: 'mrkdwn', text: `*Campaign*\n${n.subject}` },
        ],
      },
      {
        type: 'actions',
        elements: [{ type: 'button', text: { type: 'plain_text', text: 'Open scheduled emails' }, url: `${appUrl}/scheduled` }],
      },
    ],
  };
}

export function connectedMessage(teamName: string, appUrl: string) {
  return {
    text: 'MailFlow is connected. You will get a message here whenever a mailbox reaches its hourly sending limit.',
    blocks: [
      {
        type: 'section',
        text: {
          type: 'mrkdwn',
          text: `*MailFlow is connected to ${teamName}.*\nYou will get a message here whenever a mailbox reaches its hourly sending limit.`,
        },
      },
      { type: 'context', elements: [{ type: 'mrkdwn', text: `<${appUrl}/scheduled|Open MailFlow>` }] },
    ],
  };
}

export function testMessage(appUrl: string) {
  return {
    text: 'Test alert from MailFlow. Rate-limit alerts will arrive in this channel.',
    blocks: [
      { type: 'section', text: { type: 'mrkdwn', text: '*Test alert from MailFlow.*\nRate-limit alerts will arrive in this channel.' } },
      { type: 'context', elements: [{ type: 'mrkdwn', text: `<${appUrl}/scheduled|Open MailFlow>` }] },
    ],
  };
}
