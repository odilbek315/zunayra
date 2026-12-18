import { expect, test } from '@playwright/test';

const password = process.env.SEED_ADMIN_PASSWORD ?? '';
const domain = `e2e-${Date.now()}.uz`;

test('admin flow: login, domain, mailbox, DNS check, monitoring', async ({ page }) => {
  test.skip(!password, 'SEED_ADMIN_PASSWORD is not set in apps/server/.env');

  await page.goto('/login');
  await page.getByLabel('Email').fill('admin@demo.local');
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible();

  await page.goto('/domains');
  await page.getByRole('button', { name: 'Add domain' }).click();
  const org = page.getByLabel('Organizations');
  if (await org.count()) await org.selectOption({ index: 1 });
  await page.getByLabel('Name').fill(domain);
  await page.getByRole('button', { name: 'Save' }).click();
  await page.getByPlaceholder('Search…').fill(domain);
  await expect(page.getByRole('link', { name: domain })).toBeVisible();

  await page.goto('/mailboxes');
  await page.getByRole('button', { name: /^Add mailbox/ }).click();
  await page.getByRole('dialog').getByRole('combobox').selectOption({ label: domain });
  await page.getByLabel('Mailbox name (before @)').fill('info');
  await page.getByLabel('Display name').fill('E2E Info');
  await page.getByRole('dialog').getByLabel('Password').fill('E2e-Passw0rd-123!');
  await page.getByRole('button', { name: 'Save' }).click();
  await page.getByPlaceholder('Search…').fill('info@' + domain);
  await expect(page.getByText(`info@${domain}`)).toBeVisible();

  await page.goto('/domains');
  await page.getByPlaceholder('Search…').fill(domain);
  await page.getByRole('link', { name: domain }).click();
  await page.getByRole('button', { name: 'DNS' }).click();
  await page.getByRole('button', { name: /check/i }).click();
  await expect(page.locator('tbody td span[title] >> nth=0')).toBeVisible({ timeout: 60_000 });

  await page.goto('/monitoring');
  await expect(page.getByRole('heading', { name: 'Monitoring' })).toBeVisible();
});
