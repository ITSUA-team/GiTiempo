import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import nodemailer from 'nodemailer';
import type { Env } from '../../config/env.validation';

export interface DeliverRegistrationEmailInput {
  email: string;
  token: string;
}

@Injectable()
export class RegistrationEmailDeliveryService {
  private readonly logger = new Logger(RegistrationEmailDeliveryService.name);

  constructor(private readonly config: ConfigService<Env, true>) {}

  async deliver(input: DeliverRegistrationEmailInput): Promise<void> {
    // The completion link must open the user-web SPA route, not the API
    // origin (F10): /register/complete/:token only exists on the SPA.
    const completionUrl = buildCompletionUrl(
      this.config.get('USER_SPA_URL', { infer: true }),
      input.token,
    );
    const isProduction =
      this.config.get('NODE_ENV', { infer: true }) === 'production';
    // Same production guard as the invite flow: the fallback flag never wins
    // over NODE_ENV, and registration links are always masked in logs (D3).
    const consoleFallback =
      !isProduction &&
      this.config.get('REGISTRATION_EMAIL_CONSOLE_FALLBACK', { infer: true });

    if (consoleFallback) {
      this.logger.log({
        event: 'registration_email.delivery.console_fallback',
        email: input.email,
        completionUrl: sanitizeCompletionUrl(completionUrl),
      });
      return;
    }

    // This SMTP wiring (production guard, transporter, getAuth) mirrors
    // InviteDeliveryService.deliver verbatim — copy in
    // src/invites/services/invite-delivery.service.ts. Update both together
    // until a shared helper is extracted from the pair.
    const transporter = nodemailer.createTransport({
      host: this.config.get('SMTP_HOST', { infer: true }),
      port: this.config.get('SMTP_PORT', { infer: true }),
      secure: this.config.get('SMTP_PORT', { infer: true }) === 465,
      auth: this.getAuth(),
    });

    await transporter.sendMail({
      from: this.config.get('EMAIL_FROM', { infer: true }),
      to: input.email,
      subject: 'Finish creating your GiTiempo account',
      text: [
        'Finish creating your account by confirming this email address.',
        '',
        'Open this link to complete your registration:',
        completionUrl,
        '',
        'The link can be used only once.',
        'If you did not request it, you can safely ignore this email.',
      ].join('\n'),
    });
  }

  private getAuth(): { user: string; pass: string } | undefined {
    const user = this.config.get('SMTP_USER', { infer: true });
    const pass = this.config.get('SMTP_PASSWORD', { infer: true });
    if (!user || !pass) return undefined;
    return { user, pass };
  }
}

// D3: the verification link is a path segment so a GET page-open carries no
// query params; the token lives only in the URL path and the mail body.
function buildCompletionUrl(appUrl: string, token: string): string {
  return `${appUrl.replace(/\/+$/, '')}/register/complete/${token}`;
}

function sanitizeCompletionUrl(rawUrl: string): string {
  const url = new URL(rawUrl);
  const segments = url.pathname.split('/');
  segments[segments.length - 1] = '[redacted]';
  url.pathname = segments.join('/');
  return url.toString();
}
