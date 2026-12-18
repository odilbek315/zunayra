import { createMockMailcow } from './app.js';

const apiKey = process.env.MOCK_API_KEY;
if (!apiKey) {
  console.error('MOCK_API_KEY is required');
  process.exit(1);
}
const port = Number(process.env.MOCK_PORT ?? 8899);
const { app } = createMockMailcow({
  apiKey,
  allowReset: process.env.MOCK_ALLOW_RESET === '1',
  seed: true,
});
app.listen(port, () => {
  console.log(`mailcow-mock (test double, not a mail server) listening on :${port}`);
});
