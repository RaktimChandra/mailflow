export type EmailStatus = 'scheduled' | 'throttled' | 'sending' | 'sent' | 'failed';
export type MailView = 'scheduled' | 'sent';

export interface User {
  id: number;
  email: string;
  name: string;
  avatarUrl: string | null;
}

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

export interface EmailPage {
  items: EmailListItem[];
  nextCursor: string | null;
}

export interface SearchResult {
  engine: 'elasticsearch' | 'mysql';
  items: EmailListItem[];
  highlights: Record<string, { subject?: string; body?: string; recipient?: string }>;
}

export interface Counts {
  scheduled: number;
  sent: number;
  throttled: number;
  failed: number;
}

export interface Sender {
  id: number;
  email: string;
  displayName: string;
  hourlyLimit: number;
  minDelayMs: number;
}

export interface SlackStatus {
  enabled: boolean;
  connected: boolean;
  teamName: string | null;
  channelName: string | null;
  connectedAt: string | null;
}

export interface ScheduleResult {
  campaignId: number;
  scheduled: number;
  duplicatesRemoved: number;
  invalid: string[];
  invalidCount: number;
  firstSendAt: string | null;
  lastPlannedSendAt: string | null;
  replayed: boolean;
}
