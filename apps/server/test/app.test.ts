import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { errorHandler } from '../src/app.js';
import { AppError } from '../src/lib/errors.js';

const config = loadConfig({
  NODE_ENV: 'test',
  DATABASE_URL: 'postgresql://u:p@localhost:5432/db',
  JWT_ACCESS_SECRET: 'a'.repeat(32),
  JWT_REFRESH_SECRET: 'b'.repeat(32),
  CORS_ORIGIN: 'http://localhost:5173',
  MAILCOW_BASE_URL: 'https://mail.company.uz',
  MAILCOW_API_KEY: 'k'.repeat(16),
  MAIL_HOSTNAME: 'mail.company.uz',
  LOG_LEVEL: 'silent',
});

describe('app', () => {
  const app = createApp({ config });

  it('GET /api/health returns ok with security headers', async () => {
    const res = await request(app).get('/api/health');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'ok' });
    expect(res.headers['x-content-type-options']).toBe('nosniff');
  });

  it('unknown route returns 404 NOT_FOUND', async () => {
    const res = await request(app).get('/api/nope');
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
  });

  it('malformed JSON returns 400 VALIDATION_ERROR', async () => {
    const res = await request(app).post('/api/health').set('Content-Type', 'application/json').send('{bad');
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });
});

function fakeRes() {
  const res: any = {};
  res.status = vi.fn(() => res);
  res.json = vi.fn(() => res);
  res.headersSent = false;
  return res;
}

describe('errorHandler', () => {
  const req: any = { log: { error: vi.fn() } };

  it('maps unknown errors to 500 INTERNAL without leaking the message', () => {
    const res = fakeRes();
    errorHandler(new Error('secret db password'), req, res, vi.fn());
    expect(res.status).toHaveBeenCalledWith(500);
    const body = res.json.mock.calls[0][0];
    expect(body.error.code).toBe('INTERNAL');
    expect(JSON.stringify(body)).not.toContain('secret');
  });

  it('passes AppError through with its status', () => {
    const res = fakeRes();
    errorHandler(new AppError('CONFLICT', 'dup'), req, res, vi.fn());
    expect(res.status).toHaveBeenCalledWith(409);
    expect(res.json.mock.calls[0][0]).toEqual({ error: { code: 'CONFLICT', message: 'dup' } });
  });
});
