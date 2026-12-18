const MAX_LEN = 500;

const SECRET_KV = /\b(sasl_password|password|passwd|pass|pwd)\s*[=:]\s*("[^"]*"|'[^']*'|\S+)/gi;
const AUTH_HEADER = /\bauthorization\s*:\s*[^\r\n]*/gi;
const BEARER = /\bbearer\s+[\w.~+/=-]+/gi;

/** Redacts credentials from a Mailcow log line and truncates it. */
export function sanitizeLogMessage(msg: string): string {
  const clean = String(msg ?? '')
    .replace(AUTH_HEADER, 'Authorization: [redacted]')
    .replace(BEARER, 'Bearer [redacted]')
    .replace(SECRET_KV, (_m, key: string) => `${key}=[redacted]`);
  return clean.length > MAX_LEN ? clean.slice(0, MAX_LEN) : clean;
}
