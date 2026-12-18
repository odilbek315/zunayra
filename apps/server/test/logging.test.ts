import { Writable } from 'node:stream';
import { pino } from 'pino';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createLogger } from '../src/logger.js';
import { MailcowClient } from '../src/mailcow/client.js';
import { MailcowService } from '../src/mailcow/service.js';
import { SUPER_ADMIN, createTestApp } from './helpers/auth.js';
import { resetDb, testPrisma } from './helpers/db.js';
import { startMock, type StartedMock } from './helpers/mock-mailcow.js';

let mock: StartedMock;
beforeAll(async () => {
  mock = await startMock();
});
afterAll(async () => {
  await mock.close();
});
beforeEach(async () => {
  mock.state.clear();
  await resetDb(testPrisma);
});

function capture() {
  const chunks: string[] = [];
  const stream = new Writable({
    write(chunk: Buffer, _enc, cb) {
      chunks.push(chunk.toString());
      cb();
    },
  });
  return { stream, text: () => chunks.join('') };
}

describe('request logging never leaks secrets', () => {
  it('omits refresh cookie, access token, user and mailbox passwords', async () => {
    const out = capture();
    const logger = createLogger('info', out.stream);
    const mailcow = new MailcowService(
      new MailcowClient({ baseUrl: mock.url, apiKey: mock.apiKey, timeoutMs: 400, retries: 0, logger: pino({ level: 'silent' }) }),
    );
    const app = createTestApp({ mailcow, logger });
    const auth = (t: string) => ({ Authorization: `Bearer ${t}` });

    expect((await request(app).post('/api/auth/register').send(SUPER_ADMIN)).status).toBe(201);
    const login = await request(app).post('/api/auth/login').send({ email: SUPER_ADMIN.email, password: SUPER_ADMIN.password });
    expect(login.status).toBe(200);
    const cookie1 = (login.headers['set-cookie'] as unknown as string[]).find((c) => c.startsWith('refresh_token='))!.split(';')[0]!;
    const refresh = await request(app).post('/api/auth/refresh').set('Cookie', cookie1);
    expect(refresh.status).toBe(200);
    const cookie2 = (refresh.headers['set-cookie'] as unknown as string[]).find((c) => c.startsWith('refresh_token='))!.split(';')[0]!;
    const token = refresh.body.accessToken as string;

    const d = await request(app).post('/api/domains').set(auth(token)).send({ name: 'company.uz' });
    expect(d.status).toBe(201);
    const boxPw = 'MailboxPassw0rd77';
    const box = await request(app)
      .post('/api/mailboxes')
      .set(auth(token))
      .send({ domainId: d.body.domain.id, localPart: 'info', displayName: 'Info', password: boxPw });
    expect(box.status).toBe(201);
    const resetPw = 'ResetPassw0rd88';
    const reset = await request(app).post(`/api/mailboxes/${box.body.id}/reset-password`).set(auth(token)).send({ password: resetPw });
    expect(reset.status).toBe(204);

    const logged = out.text();
    expect(logged).toContain('"statusCode"'); // request logs were actually captured
    for (const secret of [
      cookie1.split('=')[1]!,
      cookie2.split('=')[1]!,
      login.body.accessToken as string,
      token,
      SUPER_ADMIN.password,
      boxPw,
      resetPw,
    ]) {
      expect(logged).not.toContain(secret);
    }
    expect(logged.toLowerCase()).not.toContain('set-cookie');
  });
});
