import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createMockMailcow, type MockState } from '@zunayra/mailcow-mock';

export interface StartedMock {
  url: string;
  apiKey: string;
  state: MockState;
  close: () => Promise<void>;
}

export async function startMock(opts: { seed?: boolean } = {}): Promise<StartedMock> {
  const apiKey = 'test-api-key-0123456789abcdef';
  const { app, state } = createMockMailcow({ apiKey, allowReset: true, seed: opts.seed ?? false });
  const server: Server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    apiKey,
    state,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}
