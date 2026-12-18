import { pino, type Logger } from 'pino';

export const redactPaths = [
  'req.headers.authorization',
  'req.headers.cookie',
  'req.headers["x-api-key"]',
  '*.password',
  '*.password2',
  '*.passwordHash',
  '*.currentPassword',
  '*.newPassword',
  '*.token',
  '*.refreshToken',
];

export function createLogger(level = 'info'): Logger {
  return pino({ level, redact: { paths: redactPaths, censor: '[REDACTED]' } });
}
