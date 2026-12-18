/// <reference types="vitest/config" />
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react()],
  server: { port: Number(process.env.CLIENT_PORT ?? 5173), strictPort: !!process.env.CLIENT_PORT, proxy: { '/api': 'http://localhost:4010' } },
  test: { exclude: ['e2e/**', 'node_modules/**'], environment: 'jsdom', globals: true, setupFiles: ['./src/test/setup.ts'] },
});
