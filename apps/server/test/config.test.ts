import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.js';

const validEnv = {
  NODE_ENV: 'test',
  DATABASE_URL: 'postgresql://u:p@localhost:5432/db',
  JWT_ACCESS_SECRET: 'a'.repeat(32),
  JWT_REFRESH_SECRET: 'b'.repeat(32),
  CORS_ORIGIN: 'http://localhost:5173, http://localhost:4173',
  MAILCOW_BASE_URL: 'https://mail.company.uz',
  MAILCOW_API_KEY: 'k'.repeat(16),
  MAIL_HOSTNAME: 'mail.company.uz',
};

describe('loadConfig', () => {
  it('applies defaults and splits CORS origins', () => {
    const c = loadConfig(validEnv);
    expect(c.mailcow.timeoutMs).toBe(10000);
    expect(c.mailcow.retries).toBe(2);
    expect(c.port).toBe(4000);
    expect(c.accessTokenTtlSec).toBe(900);
    expect(c.refreshTokenTtlSec).toBe(604800);
    expect(c.logLevel).toBe('info');
    expect(c.webmailUrl).toBe('https://mail.company.uz/SOGo');
    expect(c.corsOrigins).toEqual(['http://localhost:5173', 'http://localhost:4173']);
  });

  it('parses optional server IP and DNS servers', () => {
    const c = loadConfig({ ...validEnv, SERVER_IPV4: '1.2.3.4', DNS_SERVERS: '1.1.1.1, 8.8.8.8' });
    expect(c.serverIpv4).toBe('1.2.3.4');
    expect(c.dnsServers).toEqual(['1.1.1.1', '8.8.8.8']);
  });

  it('throws naming JWT_ACCESS_SECRET when too short', () => {
    expect(() => loadConfig({ ...validEnv, JWT_ACCESS_SECRET: 'short12345' })).toThrow(/JWT_ACCESS_SECRET/);
  });

  it('throws when access and refresh secrets are equal', () => {
    expect(() => loadConfig({ ...validEnv, JWT_REFRESH_SECRET: validEnv.JWT_ACCESS_SECRET })).toThrow(
      /JWT_REFRESH_SECRET/,
    );
  });
  it('TRUST_PROXY defaults to false and accepts a hop count or "loopback"', () => {
    expect(loadConfig(validEnv).trustProxy).toBe(false);
    expect(loadConfig({ ...validEnv, TRUST_PROXY: 'false' }).trustProxy).toBe(false);
    expect(loadConfig({ ...validEnv, TRUST_PROXY: '0' }).trustProxy).toBe(false);
    expect(loadConfig({ ...validEnv, TRUST_PROXY: '2' }).trustProxy).toBe(2);
    expect(loadConfig({ ...validEnv, TRUST_PROXY: 'loopback' }).trustProxy).toBe('loopback');
    expect(() => loadConfig({ ...validEnv, TRUST_PROXY: 'true' })).toThrow(/TRUST_PROXY/);
    expect(() => loadConfig({ ...validEnv, TRUST_PROXY: '10.0.0.0/8' })).toThrow(/TRUST_PROXY/);
  });
});
