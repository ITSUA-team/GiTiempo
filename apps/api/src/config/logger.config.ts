import { randomUUID } from 'node:crypto';
import { ConfigService } from '@nestjs/config';
import { LoggerModule } from 'nestjs-pino';
import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  req as pinoReqSerializer,
  res as pinoResSerializer,
} from 'pino-std-serializers';
import type { Env } from './env.validation';

const REQUEST_ID_HEADER = 'x-request-id';
const SENSITIVE_QUERY_PARAM_NAMES = new Set(['code', 'state', 'token']);
const REDACTED_QUERY_VALUE = '[REDACTED]';

export const SENSITIVE_LOG_REDACT_PATHS: string[] = [
  'req.headers.authorization',
  'req.headers.cookie',
  'req.body.firebaseIdToken',
  'req.body.googleIdToken',
  'req.body.refreshToken',
  'req.body.password',
  'res.body.accessToken',
  'res.body.refreshToken',
];

// OAuth callback and invite-link URLs carry one-time credentials in their
// query string, so logged URLs keep the parameter names but drop the values.
export function sanitizeLoggedUrl(url: string | undefined): string | undefined {
  if (!url) return url;
  const queryStart = url.indexOf('?');
  if (queryStart === -1) return url;
  const pathname = url.slice(0, queryStart);
  const sanitizedQuery = url
    .slice(queryStart + 1)
    .split('&')
    .map((pair) => {
      const valueStart = pair.indexOf('=');
      if (valueStart === -1) return pair;
      const name = pair.slice(0, valueStart);
      return SENSITIVE_QUERY_PARAM_NAMES.has(name)
        ? `${name}=${REDACTED_QUERY_VALUE}`
        : pair;
    })
    .join('&');
  return `${pathname}?${sanitizedQuery}`;
}

export function compactReqSerializer(req: IncomingMessage & { id?: string }) {
  return {
    method: req.method,
    url: sanitizeLoggedUrl(req.url),
    ...(req.id ? { id: req.id } : {}),
  };
}

function extendedReqSerializer(req: IncomingMessage) {
  return {
    ...pinoReqSerializer(req),
    url: sanitizeLoggedUrl(req.url),
  };
}

function compactResSerializer(res: ServerResponse) {
  return {
    statusCode: res.statusCode,
  };
}

export const LoggerModuleConfig = LoggerModule.forRootAsync({
  inject: [ConfigService],
  useFactory: (config: ConfigService<Env, true>) => {
    const nodeEnv = config.get('NODE_ENV', { infer: true });
    const level = config.get('LOG_LEVEL', { infer: true });
    const isDev = nodeEnv === 'development';
    const extended = config.get('LOG_EXTENDED', { infer: true });

    return {
      pinoHttp: {
        level,
        genReqId: (req: IncomingMessage, res: ServerResponse) => {
          const incoming = req.headers[REQUEST_ID_HEADER];
          const id =
            (Array.isArray(incoming) ? incoming[0] : incoming) ?? randomUUID();
          res.setHeader(REQUEST_ID_HEADER, id);
          return id;
        },
        customProps: (req) => ({
          requestId: (req as { id?: string }).id,
        }),
        serializers: extended
          ? { req: extendedReqSerializer, res: pinoResSerializer }
          : { req: compactReqSerializer, res: compactResSerializer },
        ...(isDev
          ? {
              transport: {
                target: 'pino-pretty',
                options: {
                  colorize: true,
                  singleLine: !extended,
                  translateTime: 'HH:MM:ss.l',
                  ignore: 'pid,hostname',
                },
              },
            }
          : {}),
        redact: {
          paths: SENSITIVE_LOG_REDACT_PATHS,
          censor: '[REDACTED]',
        },
        autoLogging: {
          ignore: (req: { url?: string }) =>
            req.url === '/commons/health' ||
            req.url === '/commons/health/live' ||
            req.url === '/commons/health/ready',
        },
      },
    };
  },
});
