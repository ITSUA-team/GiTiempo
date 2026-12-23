import { BadRequestException, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DomainError } from '../errors/domain-error';
import { AllExceptionsFilter } from './all-exceptions.filter';

interface TestRequest {
  id: string;
  method: string;
  path: string;
  url: string;
}

function createResponse() {
  return {
    json: vi.fn(),
    status: vi.fn().mockReturnThis(),
  };
}

function createRequest(overrides: Partial<TestRequest> = {}): TestRequest {
  return {
    id: 'request-1',
    method: 'GET',
    path: '/test',
    url: '/test',
    ...overrides,
  };
}

function createHost(
  request: TestRequest,
  response: ReturnType<typeof createResponse>,
) {
  return {
    switchToHttp: () => ({
      getRequest: () => request,
      getResponse: () => response,
    }),
  };
}

function createFilter(nodeEnv = 'test'): AllExceptionsFilter {
  return new AllExceptionsFilter({
    get: vi.fn().mockReturnValue(nodeEnv),
  } as never as ConfigService<never, true>);
}

describe('AllExceptionsFilter', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('preserves typed recovery payloads in normalized HttpException envelopes', () => {
    const response = createResponse();
    const request = createRequest({
      method: 'POST',
      path: '/workspace/github/organizations',
      url: '/workspace/github/organizations',
    });
    const host = createHost(request, response);
    const filter = createFilter();

    filter.catch(
      new BadRequestException({
        code: 'workspace_github_organization_connection_required',
        error: 'BadRequest',
        message: 'Connect GitHub before adding an allowed organization',
        recovery: {
          organizationLogin: 'octo-org',
          reason: 'workspace_github_organization_connection_required',
          steps: [
            { id: 'install', status: 'unknown' },
            { id: 'approve', status: 'action_required' },
            { id: 'reconnect', status: 'disconnected' },
            { id: 'retry', status: 'blocked' },
          ],
        },
      }),
      host as never,
    );

    expect(response.status).toHaveBeenCalledWith(400);
    expect(response.json).toHaveBeenCalledWith({
      statusCode: 400,
      code: 'workspace_github_organization_connection_required',
      error: 'BadRequest',
      message: 'Connect GitHub before adding an allowed organization',
      recovery: {
        organizationLogin: 'octo-org',
        reason: 'workspace_github_organization_connection_required',
        steps: [
          { id: 'install', status: 'unknown' },
          { id: 'approve', status: 'action_required' },
          { id: 'reconnect', status: 'disconnected' },
          { id: 'retry', status: 'blocked' },
        ],
      },
      requestId: 'request-1',
    });
  });

  it('masks internal DomainError payloads in production', () => {
    const loggerError = vi
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);
    const response = createResponse();
    const host = createHost(createRequest(), response);
    const filter = createFilter('production');
    const exception = DomainError.internal(
      'invalid_duration_config',
      'Invalid duration: "JWT_ACCESS_TTL"',
    );

    filter.catch(exception, host as never);

    expect(response.status).toHaveBeenCalledWith(500);
    expect(response.json).toHaveBeenCalledWith({
      statusCode: 500,
      error: 'InternalServerError',
      message: 'Internal server error',
      requestId: 'request-1',
    });
    expect(loggerError).toHaveBeenCalledWith(
      expect.objectContaining({
        err: exception,
        requestId: 'request-1',
        path: '/test',
        method: 'GET',
      }),
      'Unhandled exception',
    );
  });

  it('redacts OAuth callback query params from error-level logs', () => {
    const loggerError = vi
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);
    const response = createResponse();
    const request = createRequest({
      url: '/auth/github/callback?code=abc123&state=xyz789',
    });
    const host = createHost(request, response);
    const filter = createFilter();

    filter.catch(new Error('boom'), host as never);

    expect(loggerError).toHaveBeenCalledWith(
      expect.objectContaining({
        path: '/auth/github/callback?code=[REDACTED]&state=[REDACTED]',
      }),
      'Unhandled exception',
    );
  });

  it('redacts OAuth callback query params from debug-level client-error logs', () => {
    const loggerDebug = vi
      .spyOn(Logger.prototype, 'debug')
      .mockImplementation(() => undefined);
    const response = createResponse();
    const request = createRequest({
      url: '/auth/github/callback?code=abc123&state=xyz789',
    });
    const host = createHost(request, response);
    const filter = createFilter();

    filter.catch(new BadRequestException('oauth failed'), host as never);

    expect(loggerDebug).toHaveBeenCalledWith(
      expect.objectContaining({
        path: '/auth/github/callback?code=[REDACTED]&state=[REDACTED]',
      }),
      'Bad Request',
    );
  });

  it('redacts the verification token path segment from error-level logs', () => {
    const loggerError = vi
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);
    const response = createResponse();
    const request = createRequest({
      url: '/auth/registration/verification/abc123',
    });
    const host = createHost(request, response);
    const filter = createFilter();

    filter.catch(new Error('boom'), host as never);

    expect(loggerError).toHaveBeenCalledWith(
      expect.objectContaining({
        path: '/auth/registration/verification/[REDACTED]',
      }),
      'Unhandled exception',
    );
  });

  it('keeps generic errors masked in production', () => {
    vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const response = createResponse();
    const host = createHost(createRequest(), response);
    const filter = createFilter('production');

    filter.catch(new Error('private database detail'), host as never);

    expect(response.status).toHaveBeenCalledWith(500);
    expect(response.json).toHaveBeenCalledWith({
      statusCode: 500,
      error: 'InternalServerError',
      message: 'Internal server error',
      requestId: 'request-1',
    });
  });

  it('normalizes the parser payload limit error to a safe 413 response', () => {
    const response = createResponse();
    const host = createHost(createRequest(), response);
    const filter = createFilter('production');

    filter.catch(
      Object.assign(new Error('request entity too large'), {
        type: 'entity.too.large',
        status: 413,
        statusCode: 413,
        limit: 1024 * 1024,
        body: 'private request body',
      }),
      host as never,
    );

    expect(response.status).toHaveBeenCalledWith(413);
    expect(response.json).toHaveBeenCalledWith({
      statusCode: 413,
      error: 'Payload Too Large',
      message: 'Request body is too large',
      requestId: 'request-1',
    });
  });

  it('does not expose arbitrary errors carrying a 413 status', () => {
    vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const response = createResponse();
    const host = createHost(createRequest(), response);
    const filter = createFilter('production');

    filter.catch(
      Object.assign(new Error('private failure'), {
        status: 413,
        statusCode: 413,
      }),
      host as never,
    );

    expect(response.status).toHaveBeenCalledWith(500);
    expect(response.json).toHaveBeenCalledWith({
      statusCode: 500,
      error: 'InternalServerError',
      message: 'Internal server error',
      requestId: 'request-1',
    });
  });
});
