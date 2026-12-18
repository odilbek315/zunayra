import { pino, type DestinationStream, type Logger } from 'pino';

export const redactPaths = [
  'req.headers.authorization',
  'req.headers.cookie',
  'req.headers["x-api-key"]',
  'res.headers["set-cookie"]',
  '*.password',
  '*.password2',
  '*.passwordHash',
  '*.currentPassword',
  '*.newPassword',
  '*.token',
  '*.refreshToken',
];

export function createLogger(level = 'info', destination?: DestinationStream): Logger {
  const opts = { level, redact: { paths: redactPaths, censor: '[REDACTED]' } };
  return destination ? pino(opts, destination) : pino(opts);
}

/**
 * pino-http serializer for responses: status code only. The default one logs every
 * response header, including `set-cookie: refresh_token=...`.
 */
export const resSerializer = (res: { statusCode?: number }) => ({ statusCode: res.statusCode });
