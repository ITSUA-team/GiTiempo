import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import nodemailer from 'nodemailer';
import type { Env } from '../../config/env.validation';

export interface DeliverInviteInput {
  email: string;
  inviteUrl: string;
  passwordSetupUrl: string;
  workspaceName: string;
}

type InviteEmailTransporter = ReturnType<typeof nodemailer.createTransport>;

/**
 * Hard wall-clock ceiling for one SMTP send. Nodemailer only enforces connect,
 * greeting, and inactivity timeouts — none bounds the total send duration —
 * while resendInvite holds the invite row FOR UPDATE and a pool connection
 * across this delivery, so an unbounded send wedges both with no
 * self-recovery.
 */
export const INVITE_EMAIL_SEND_TIMEOUT_MS = 30_000;

@Injectable()
export class InviteDeliveryService {
  private readonly logger = new Logger(InviteDeliveryService.name);

  /** Overridden in tests to keep the ceiling tight. */
  private sendTimeoutMs = INVITE_EMAIL_SEND_TIMEOUT_MS;

  constructor(private readonly config: ConfigService<Env, true>) {}

  async deliver(input: DeliverInviteInput): Promise<void> {
    const nodeEnv = this.config.get('NODE_ENV', { infer: true });
    const isProduction = nodeEnv === 'production';
    const consoleFallback =
      !isProduction &&
      this.config.get('INVITES_EMAIL_CONSOLE_FALLBACK', { infer: true });
    const showSecrets =
      nodeEnv === 'development' &&
      this.config.get('INVITES_EMAIL_CONSOLE_FALLBACK_SHOW_SECRETS', {
        infer: true,
      });

    if (consoleFallback) {
      this.logger.log({
        event: 'invites.delivery.console_fallback',
        email: input.email,
        inviteUrl: showSecrets
          ? input.inviteUrl
          : sanitizeInviteUrl(input.inviteUrl),
        passwordSetupUrl: showSecrets
          ? input.passwordSetupUrl
          : sanitizePasswordSetupUrl(input.passwordSetupUrl),
      });
      return;
    }

    const transporter = nodemailer.createTransport({
      host: this.config.get('SMTP_HOST', { infer: true }),
      port: this.config.get('SMTP_PORT', { infer: true }),
      secure: this.config.get('SMTP_PORT', { infer: true }) === 465,
      auth: this.getAuth(),
    });

    const send = transporter.sendMail({
      from: this.config.get('EMAIL_FROM', { infer: true }),
      to: input.email,
      subject: `You're invited to ${input.workspaceName}`,
      text: [
        `You've been invited to ${input.workspaceName}.`,
        '',
        'Open this app-hosted password setup link if you need to set or reset your Firebase password:',
        input.passwordSetupUrl,
        '',
        'After saving your password, return to this invite accept page:',
        input.inviteUrl,
        '',
        'Sign in with the invited email, then accept the invite to create workspace access.',
      ].join('\n'),
    });
    await this.withinSendDeadline(transporter, send);
  }

  /**
   * Races the send against the hard ceiling and closes the transport when it
   * fires: the resend transaction holds the invite row lock and a pool
   * connection while awaiting this delivery, so a send without a total-duration
   * bound wedges both until an operator intervenes. The losing send promise is
   * already silenced at the call site, so an abort never surfaces as an
   * unhandled rejection.
   *
   * This mirrors RegistrationEmailDeliveryService.withinSendDeadline — update
   * both together until a shared helper is extracted from the pair.
   */
  private async withinSendDeadline(
    transporter: InviteEmailTransporter,
    send: Promise<unknown>,
  ): Promise<void> {
    send.catch(() => undefined);
    let deadlineTimer: ReturnType<typeof setTimeout> | undefined;
    const deadline = new Promise<never>((_, reject) => {
      deadlineTimer = setTimeout(() => {
        transporter.close();
        reject(
          new Error(
            `invite email send timed out after ${this.sendTimeoutMs}ms`,
          ),
        );
      }, this.sendTimeoutMs);
    });
    try {
      await Promise.race([send, deadline]);
    } finally {
      clearTimeout(deadlineTimer);
    }
  }

  private getAuth(): { user: string; pass: string } | undefined {
    const user = this.config.get('SMTP_USER', { infer: true });
    const pass = this.config.get('SMTP_PASSWORD', { infer: true });
    if (!user || !pass) return undefined;
    return { user, pass };
  }
}

function sanitizeInviteUrl(rawUrl: string): string {
  const url = new URL(rawUrl);
  if (url.searchParams.has('token')) {
    url.searchParams.set('token', '[redacted]');
  }
  return url.toString();
}

function sanitizePasswordSetupUrl(rawUrl: string): string {
  const url = new URL(rawUrl);
  for (const key of ['oobCode', 'continueUrl']) {
    if (url.searchParams.has(key)) {
      url.searchParams.set(key, '[redacted]');
    }
  }
  return url.toString();
}
