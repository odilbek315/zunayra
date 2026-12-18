import { config as loadEnv } from 'dotenv';
import { defineConfig } from '@playwright/test';

loadEnv({ path: '../server/.env', quiet: true });

const PORT = Number(process.env.E2E_PORT ?? 5180);
const root = '../..';

export default defineConfig({
  testDir: './e2e',
  timeout: 90_000,
  workers: 1,
  reporter: [['list']],
  use: { baseURL: `http://localhost:${PORT}`, trace: 'retain-on-failure' },
  webServer: [
    { command: 'npm run dev:mock', cwd: root, port: 8899, reuseExistingServer: true, timeout: 60_000 },
    { command: 'npm run dev -w @zunayra/server', cwd: root, url: 'http://localhost:4010/api/health', reuseExistingServer: true, timeout: 90_000 },
    { command: 'npm run dev -w @zunayra/client', cwd: root, env: { CLIENT_PORT: String(PORT) }, url: `http://localhost:${PORT}`, reuseExistingServer: true, timeout: 60_000 },
  ],
});
