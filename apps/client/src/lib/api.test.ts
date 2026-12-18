import { beforeEach, describe, expect, it, vi } from 'vitest';
import { api, refreshAccessToken, setAccessToken } from './api';

const json = (status: number, body?: unknown) =>
  new Response(body === undefined ? null : JSON.stringify(body), { status });

describe('api refresh', () => {
  beforeEach(() => {
    setAccessToken('old');
    vi.restoreAllMocks();
  });

  it('shares one refresh request across parallel 401s and retries with the new token', async () => {
    let refreshCalls = 0;
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url === '/api/auth/refresh') {
        refreshCalls++;
        await new Promise((r) => setTimeout(r, 10));
        return json(200, { accessToken: 'new' });
      }
      const auth = (init?.headers as Record<string, string>).Authorization;
      return auth === 'Bearer new' ? json(200, { ok: true }) : json(401, { error: { code: 'UNAUTHORIZED', message: 'x' } });
    });
    vi.stubGlobal('fetch', fetchMock);
    const results = await Promise.all([api('/api/a'), api('/api/b'), api('/api/c')]);
    expect(results).toEqual([{ ok: true }, { ok: true }, { ok: true }]);
    expect(refreshCalls).toBe(1);
  });

  it('maps error envelope and calls auth-failure when refresh fails', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) =>
        url === '/api/auth/refresh' ? json(401, { error: { code: 'UNAUTHORIZED', message: 'no' } }) : json(401, { error: { code: 'UNAUTHORIZED', message: 'expired' } }),
      ),
    );
    await expect(api('/api/a')).rejects.toMatchObject({ status: 401, code: 'UNAUTHORIZED', message: 'expired' });
    expect(await refreshAccessToken()).toBeNull();
  });

  it('maps 4xx envelope without refreshing', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json(409, { error: { code: 'CONFLICT', message: 'exists' } })));
    await expect(api('/api/x', { method: 'POST', body: {} })).rejects.toMatchObject({ code: 'CONFLICT', message: 'exists' });
  });
});
