import { describe, expect, it, vi } from 'vitest';
import {
  INVITE_EMAIL_SEND_TIMEOUT_MS,
  InviteDeliveryService,
} from './invite-delivery.service';

const sendMailMock = vi.fn().mockResolvedValue(undefined);
const closeTransportMock = vi.fn();

vi.mock('nodemailer', () => ({
  default: {
    createTransport: vi.fn(() => ({
      sendMail: sendMailMock,
      close: closeTransportMock,
    })),
  },
}));

function makeService(
  consoleFallback: boolean,
  showSecrets = false,
  nodeEnv: 'development' | 'production' | 'test' = 'development',
) {
  const configGet = vi.fn((key: string) => {
    if (key === 'NODE_ENV') return nodeEnv;
    if (key === 'INVITES_EMAIL_CONSOLE_FALLBACK') return consoleFallback;
    if (key === 'INVITES_EMAIL_CONSOLE_FALLBACK_SHOW_SECRETS') {
      return showSecrets;
    }
    if (key === 'SMTP_HOST') return 'smtp.example.com';
    if (key === 'SMTP_PORT') return 587;
    if (key === 'EMAIL_FROM') return 'noreply@example.com';
    if (key === 'SMTP_USER') return undefined;
    if (key === 'SMTP_PASSWORD') return undefined;
    if (key === 'USER_SPA_URL') return 'http://localhost:5173';
    return undefined;
  });
  const config = { get: configGet } as never;
  return new InviteDeliveryService(config);
}

const inviteUrl = 'http://localhost:5173/invites/accept?token=secret-token';
const passwordSetupUrl =
  'https://firebase.test/reset?mode=resetPassword&oobCode=test-code&continueUrl=http%3A%2F%2Flocalhost%3A5173%2Finvites%2Faccept%3Ftoken%3Dsecret-token';
const redactedInviteUrl =
  'http://localhost:5173/invites/accept?token=%5Bredacted%5D';
const redactedPasswordSetupUrl =
  'https://firebase.test/reset?mode=resetPassword&oobCode=%5Bredacted%5D&continueUrl=%5Bredacted%5D';

describe('InviteDeliveryService', () => {
  it('skips console fallback when NODE_ENV is production even if config is true', async () => {
    sendMailMock.mockClear();

    const service = makeService(true, false, 'production');
    const logSpy = vi.spyOn(service['logger'], 'log');

    await service.deliver({
      email: 'test@example.com',
      inviteUrl,
      passwordSetupUrl,
      workspaceName: 'Test Workspace',
    });

    expect(logSpy).not.toHaveBeenCalled();
    expect(sendMailMock).toHaveBeenCalled();
  });

  it('uses console fallback in development when config is true', async () => {
    sendMailMock.mockClear();

    const service = makeService(true);
    const logSpy = vi.spyOn(service['logger'], 'log');

    await service.deliver({
      email: 'test@example.com',
      inviteUrl,
      passwordSetupUrl,
      workspaceName: 'Test Workspace',
    });

    expect(logSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        event: 'invites.delivery.console_fallback',
        email: 'test@example.com',
        passwordSetupUrl: redactedPasswordSetupUrl,
        inviteUrl: redactedInviteUrl,
      }),
    );
    expect(logSpy).not.toHaveBeenCalledWith(
      expect.objectContaining({
        inviteUrl,
        passwordSetupUrl,
      }),
    );
    expect(sendMailMock).not.toHaveBeenCalled();
  });

  it('allows full invite links in development when the debug flag is true', async () => {
    sendMailMock.mockClear();

    const service = makeService(true, true);
    const logSpy = vi.spyOn(service['logger'], 'log');

    await service.deliver({
      email: 'test@example.com',
      inviteUrl,
      passwordSetupUrl,
      workspaceName: 'Test Workspace',
    });

    expect(logSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        event: 'invites.delivery.console_fallback',
        email: 'test@example.com',
        inviteUrl,
        passwordSetupUrl,
      }),
    );
    expect(sendMailMock).not.toHaveBeenCalled();
  });

  it('redacts full invite links outside development even when the debug flag is true', async () => {
    sendMailMock.mockClear();

    const service = makeService(true, true, 'test');
    const logSpy = vi.spyOn(service['logger'], 'log');

    await service.deliver({
      email: 'test@example.com',
      inviteUrl,
      passwordSetupUrl,
      workspaceName: 'Test Workspace',
    });

    expect(logSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        inviteUrl: redactedInviteUrl,
        passwordSetupUrl: redactedPasswordSetupUrl,
      }),
    );
    expect(logSpy).not.toHaveBeenCalledWith(
      expect.objectContaining({
        inviteUrl,
        passwordSetupUrl,
      }),
    );
    expect(sendMailMock).not.toHaveBeenCalled();
  });

  it('uses SMTP when console fallback is false', async () => {
    sendMailMock.mockClear();
    const service = makeService(false);
    const logSpy = vi.spyOn(service['logger'], 'log');

    await service.deliver({
      email: 'test@example.com',
      inviteUrl,
      passwordSetupUrl,
      workspaceName: 'Test Workspace',
    });

    expect(logSpy).not.toHaveBeenCalled();
    expect(sendMailMock).toHaveBeenCalledWith(
      expect.objectContaining({
        to: 'test@example.com',
        text: expect.stringContaining(
          'Open this app-hosted password setup link if you need to set or reset your Firebase password:',
        ),
      }),
    );
    expect(sendMailMock).toHaveBeenCalledWith(
      expect.objectContaining({
        text: expect.stringContaining(passwordSetupUrl),
      }),
    );
    expect(sendMailMock).toHaveBeenCalledWith(
      expect.objectContaining({
        text: expect.stringContaining(
          'After saving your password, return to this invite accept page:',
        ),
      }),
    );
    expect(sendMailMock).toHaveBeenCalledWith(
      expect.objectContaining({
        text: expect.stringContaining(inviteUrl),
      }),
    );
  });

  it('aborts a send that hangs past the hard ceiling and closes the transport', async () => {
    // Nodemailer itself has no total send duration bound, and the resend
    // transaction waits on this delivery while holding the invite row FOR
    // UPDATE plus a pool connection — see INVITE_EMAIL_SEND_TIMEOUT_MS.
    sendMailMock.mockClear();
    closeTransportMock.mockClear();
    sendMailMock.mockImplementationOnce(() => new Promise(() => undefined));

    const service = makeService(false);
    service['sendTimeoutMs'] = 5;

    await expect(
      service.deliver({
        email: 'test@example.com',
        inviteUrl,
        passwordSetupUrl,
        workspaceName: 'Test Workspace',
      }),
    ).rejects.toThrow(/invite email send timed out after 5ms/);
    expect(closeTransportMock).toHaveBeenCalledTimes(1);
    expect(closeTransportMock).toHaveBeenCalledWith();
  });

  it('propagates the original send error with the transport untouched and the deadline cleared', async () => {
    vi.useFakeTimers();
    try {
      sendMailMock.mockClear();
      closeTransportMock.mockClear();
      sendMailMock.mockImplementationOnce(() =>
        Promise.reject(new Error('SMTP down')),
      );

      const service = makeService(false);
      service['sendTimeoutMs'] = INVITE_EMAIL_SEND_TIMEOUT_MS;

      await expect(
        service.deliver({
          email: 'test@example.com',
          inviteUrl,
          passwordSetupUrl,
          workspaceName: 'Test Workspace',
        }),
      ).rejects.toThrow('SMTP down');
      expect(closeTransportMock).not.toHaveBeenCalled();
      // The losing deadline timer must not outlive the settled send.
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('leaves the transport untouched and never fires the deadline for a send that settles in time', async () => {
    vi.useFakeTimers();
    try {
      sendMailMock.mockClear();
      closeTransportMock.mockClear();

      const service = makeService(false);
      service['sendTimeoutMs'] = 5_000;

      await expect(
        service.deliver({
          email: 'test@example.com',
          inviteUrl,
          passwordSetupUrl,
          workspaceName: 'Test Workspace',
        }),
      ).resolves.toBeUndefined();
      expect(closeTransportMock).not.toHaveBeenCalled();
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });
});
