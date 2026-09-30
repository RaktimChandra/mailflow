/**
 * Forward-only, versioned schema migrations. Each entry runs once, inside the
 * advisory lock taken by the runner, and is recorded in schema_migrations.
 * Never edit a shipped migration: add a new one.
 */
export interface Migration {
  version: number;
  name: string;
  statements: string[];
}

export const migrations: Migration[] = [
  {
    version: 1,
    name: 'initial_schema',
    statements: [
      `CREATE TABLE IF NOT EXISTS users (
        id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
        email         VARCHAR(320)    NOT NULL,
        name          VARCHAR(200)    NOT NULL,
        avatar_url    VARCHAR(1024)   NULL,
        google_sub    VARCHAR(64)     NULL,
        password_hash VARCHAR(100)    NULL,
        created_at    DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
        updated_at    DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
        PRIMARY KEY (id),
        UNIQUE KEY uq_users_email (email),
        UNIQUE KEY uq_users_google_sub (google_sub)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

      `CREATE TABLE IF NOT EXISTS senders (
        id            INT UNSIGNED    NOT NULL AUTO_INCREMENT,
        email         VARCHAR(320)    NOT NULL,
        display_name  VARCHAR(200)    NOT NULL,
        smtp_host     VARCHAR(255)    NOT NULL,
        smtp_port     SMALLINT UNSIGNED NOT NULL,
        smtp_secure   TINYINT(1)      NOT NULL DEFAULT 0,
        smtp_user     VARCHAR(320)    NOT NULL,
        smtp_pass_enc TEXT            NOT NULL,
        hourly_limit  INT UNSIGNED    NULL COMMENT 'Overrides MAX_EMAILS_PER_HOUR_PER_SENDER when set',
        is_active     TINYINT(1)      NOT NULL DEFAULT 1,
        created_at    DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
        updated_at    DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
        PRIMARY KEY (id),
        UNIQUE KEY uq_senders_email (email)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

      `CREATE TABLE IF NOT EXISTS campaigns (
        id              BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
        user_id         BIGINT UNSIGNED NOT NULL,
        sender_id       INT UNSIGNED    NOT NULL,
        subject         VARCHAR(998)    NOT NULL,
        body_html       MEDIUMTEXT      NOT NULL,
        body_text       MEDIUMTEXT      NOT NULL,
        start_at        DATETIME(3)     NOT NULL,
        delay_ms        INT UNSIGNED    NOT NULL,
        hourly_limit    INT UNSIGNED    NULL,
        recipient_count INT UNSIGNED    NOT NULL,
        idempotency_key VARCHAR(100)    NULL,
        created_at      DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
        PRIMARY KEY (id),
        UNIQUE KEY uq_campaigns_user_idempotency (user_id, idempotency_key),
        KEY ix_campaigns_user_created (user_id, created_at),
        CONSTRAINT fk_campaigns_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE,
        CONSTRAINT fk_campaigns_sender FOREIGN KEY (sender_id) REFERENCES senders (id)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

      `CREATE TABLE IF NOT EXISTS emails (
        id              BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
        campaign_id     BIGINT UNSIGNED NOT NULL,
        user_id         BIGINT UNSIGNED NOT NULL,
        sender_id       INT UNSIGNED    NOT NULL,
        seq             INT UNSIGNED    NOT NULL COMMENT 'Position within the campaign, used to keep send order',
        recipient       VARCHAR(320)    NOT NULL,
        status          ENUM('scheduled','throttled','sending','sent','failed') NOT NULL DEFAULT 'scheduled',
        scheduled_at    DATETIME(3)     NOT NULL COMMENT 'Originally planned send time',
        next_attempt_at DATETIME(3)     NOT NULL COMMENT 'Current effective send time; moves on throttle or retry',
        attempts        TINYINT UNSIGNED NOT NULL DEFAULT 0,
        lease_until     DATETIME(3)     NULL COMMENT 'Send-claim lease; guards against double sends',
        sent_at         DATETIME(3)     NULL COMMENT 'When SMTP accepted the message',
        finished_at     DATETIME(3)     NULL COMMENT 'Set once the email reaches sent or failed; NULL means still pending',
        message_id      VARCHAR(255)    NULL,
        preview_url     VARCHAR(1024)   NULL,
        last_error      VARCHAR(1000)   NULL,
        starred         TINYINT(1)      NOT NULL DEFAULT 0,
        created_at      DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
        updated_at      DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
        PRIMARY KEY (id),
        UNIQUE KEY uq_emails_campaign_recipient (campaign_id, recipient),
        KEY ix_emails_user_pending (user_id, finished_at, next_attempt_at, id),
        KEY ix_emails_user_finished (user_id, finished_at, id),
        KEY ix_emails_pending (finished_at, id),
        KEY ix_emails_campaign_seq (campaign_id, seq),
        KEY ix_emails_updated (updated_at),
        CONSTRAINT fk_emails_campaign FOREIGN KEY (campaign_id) REFERENCES campaigns (id) ON DELETE CASCADE,
        CONSTRAINT fk_emails_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE,
        CONSTRAINT fk_emails_sender FOREIGN KEY (sender_id) REFERENCES senders (id)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

      `CREATE TABLE IF NOT EXISTS slack_connections (
        user_id         BIGINT UNSIGNED NOT NULL,
        team_id         VARCHAR(32)     NOT NULL,
        team_name       VARCHAR(255)    NOT NULL,
        channel_id      VARCHAR(32)     NULL,
        channel_name    VARCHAR(255)    NULL,
        webhook_url_enc TEXT            NOT NULL,
        access_token_enc TEXT           NULL,
        connected_at    DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
        PRIMARY KEY (user_id),
        CONSTRAINT fk_slack_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
    ],
  },
];
