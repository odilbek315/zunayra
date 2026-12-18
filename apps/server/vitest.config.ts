import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    testTimeout: 30000, // argon2 hashing in test setup is slow
    fileParallelism: false,
    include: ['test/**/*.test.ts'],
    globalSetup: ['./test/setup/global-setup.ts'],
  },
});
