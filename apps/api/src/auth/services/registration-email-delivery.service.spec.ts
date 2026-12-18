import { describe, expect, it, vi } from 'vitest';
import {
  RegistrationEmailDeliveryService,
  type DeliverRegistrationEmailInput,
} from './registration-email-delivery.service';

const sendMailMock = vi.fn().mockResolvedValue(undefined);

vi.mock('nodemailer', () => ({
  default: {
    createTransport: vi.fn(() => ({ sendMail: sendMailMock })),
  },
}));

function makeService(
  consoleFallback: boolean,
  nodeEnv: 'development' | 'production' | 'test' = 'development',
) {
  const configGet = vi.fn((key: string) => {
    if (key === 'NODE_ENV') return nodeEnv;
    if (key === 'REGISTRATION_EMAIL_CONSOLE_FALLBACK') return consoleFallback;
    if (key === 'SMTP_HOST') return 'smtp.example.com';
    if (key === 'SMTP_PORT') return 587;
    if (key === 'EMAIL_FROM') return 'noreply@example.com';
    if (key === 'SMTP_USER') return undefined;
    if (key === 'SMTP_PASSWORD') return undefined;
    // Distinct origins (F10): APP_URL is the API, USER_SPA_URL is the SPA the
    // completion link must open.
    if (key === 'APP_URL') return 'https://api.example.com';
    if (key === 'USER_SPA_URL') return 'https://app.example.com';
    return undefined;
  });
  const config = { get: configGet } as never;
  return new RegistrationEmailDeliveryService(config);
}

const input: DeliverRegistrationEmailInput = {
  email: 'test@example.com',
  token: 'vQ0Q3v3A_2bK0ZcC8wXy4J1v1l0R7gT9zKqB2nD6hS0',
};
const completionUrl = `https://app.example.com/register/complete/${input.token}`;
const sanitizedCompletionUrl =
  'https://app.example.com/register/complete/[redacted]';

describe('RegistrationEmailDeliveryService', () => {
  it('logs a token-redacted completion link through the console fallback', async () => {
    sendMailMock.mockClear();

    const service = makeService(true);
    const logSpy = vi.spyOn(service['logger'], 'log');

    await service.deliver(input);

    expect(logSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        event: 'registration_email.delivery.console_fallback',
        email: 'test@example.com',
        completionUrl: sanitizedCompletionUrl,
      }),
    );
    expect(logSpy).not.toHaveBeenCalledWith(
      expect.objectContaining({ completionUrl }),
    );
    expect(sendMailMock).not.toHaveBeenCalled();
  });

  it('masks the link in the console fallback even in test environments', async () => {
    sendMailMock.mockClear();

    const service = makeService(true, 'test');
    const logSpy = vi.spyOn(service['logger'], 'log');

    await service.deliver(input);

    expect(logSpy).toHaveBeenCalledTimes(1);
    const [payload] = logSpy.mock.calls[0] as unknown as [
      { completionUrl: string },
    ];
    expect(payload.completionUrl).toBe(sanitizedCompletionUrl);
    expect(payload.completionUrl).not.toContain(input.token);
    expect(sendMailMock).not.toHaveBeenCalled();
  });

  it('sends the completion link over SMTP when the fallback is disabled', async () => {
    sendMailMock.mockClear();

    const service = makeService(false);
    const logSpy = vi.spyOn(service['logger'], 'log');

    await service.deliver(input);

    expect(logSpy).not.toHaveBeenCalled();
    expect(sendMailMock).toHaveBeenCalledWith(
      expect.objectContaining({
        from: 'noreply@example.com',
        to: 'test@example.com',
        text: expect.stringContaining(completionUrl),
      }),
    );
    expect(sendMailMock).toHaveBeenCalledWith(
      expect.objectContaining({
        text: expect.stringContaining(
          'Open this link to complete your registration:',
        ),
      }),
    );
  });

  it('sends over SMTP in production even when the fallback flag is set', async () => {
    sendMailMock.mockClear();

    const service = makeService(true, 'production');
    const logSpy = vi.spyOn(service['logger'], 'log');

    await service.deliver(input);

    expect(logSpy).not.toHaveBeenCalled();
    expect(sendMailMock).toHaveBeenCalledWith(
      expect.objectContaining({
        to: 'test@example.com',
        text: expect.stringContaining(completionUrl),
      }),
    );
  });

  it('points the completion link at USER_SPA_URL, never at the API origin', async () => {
    sendMailMock.mockClear();

    const service = makeService(false);

    await service.deliver(input);

    const mail = sendMailMock.mock.lastCall?.[0] as { text: string };
    expect(mail.text).toContain(completionUrl);
    expect(mail.text).not.toContain('https://api.example.com');
  });

  it('builds the link as a USER_SPA_URL path segment, not a query param', async () => {
    sendMailMock.mockClear();

    const service = makeService(false);

    await service.deliver(input);

    const mail = sendMailMock.mock.lastCall?.[0] as { text: string };
    expect(mail.text).toContain('/register/complete/');
    expect(mail.text).not.toContain('?');
  });
});
