import { resetTestDb } from './reset-test-db.js';

export default async function globalSetup(): Promise<void> {
  await resetTestDb();
}
