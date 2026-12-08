import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';

test('foreign saved heads stay unreadable and explicit deletion preserves the foreign key', async ({
  page,
}, testInfo) => {
  const build = JSON.parse(readFileSync('contracts/v1/examples/build.json', 'utf8'));
  const raw = JSON.stringify({ build, revisions: [build], changes: [] });
  const requestedId = 'build.synthetic-requested';
  await page.addInitScript(
    ({ raw, requestedId, foreignId }) => {
      localStorage.setItem('pyai.builds.index', JSON.stringify([requestedId]));
      localStorage.setItem(`pyai.build.${requestedId}`, raw);
      localStorage.setItem(`pyai.build.${foreignId}`, raw);
    },
    { raw, requestedId, foreignId: build.id },
  );
  await page.goto('/builds');
  await expect(page.getByRole('heading', { name: 'Unreadable saved build' })).toBeVisible();
  await expect(page.getByText(requestedId, { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Open build →' })).toHaveCount(0);
  expect(await page.evaluate((id) => localStorage.getItem(`pyai.build.${id}`), requestedId)).toBe(
    raw,
  );
  await page.screenshot({
    path: testInfo.outputPath('unreadable-saved-build.png'),
    fullPage: true,
  });
  await page.getByRole('button', { name: 'Delete unreadable saved build' }).click();
  await page
    .getByRole('group', { name: 'Confirm delete' })
    .getByRole('button', { name: 'Yes, delete' })
    .click();
  await expect(page.getByRole('heading', { name: 'Unreadable saved build' })).toHaveCount(0);
  expect(
    await page.evaluate((id) => localStorage.getItem(`pyai.build.${id}`), requestedId),
  ).toBeNull();
  expect(await page.evaluate((id) => localStorage.getItem(`pyai.build.${id}`), build.id)).toBe(raw);
});

test('initial browser storage denial reports an unsaved draft', async ({ page }, testInfo) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, 'localStorage', {
      configurable: true,
      get() {
        throw new DOMException('Synthetic denied storage', 'SecurityError');
      },
    });
  });
  await page.goto('/templates');
  await page
    .getByRole('button', { name: /Use this starter|Start with/i })
    .first()
    .click();
  await expect(page.getByRole('status').filter({ hasText: 'Not saved:' })).toContainText(
    'Browser storage is unavailable.',
  );
  await page.screenshot({
    path: testInfo.outputPath('denied-browser-storage.png'),
    fullPage: true,
  });
});

test('Save a copy opens the builder with a visible local failure and an export', async ({
  page,
}, testInfo) => {
  await page.goto('/templates');
  await page
    .getByRole('button', { name: /Use this starter|Start with/i })
    .first()
    .click();
  await expect(page).toHaveURL(/\/builder$/);
  await expect
    .poll(() =>
      page.evaluate(() => {
        const id = localStorage.getItem('pyai.currentBuildId');
        const raw = id && localStorage.getItem(`pyai.build.${id}`);
        return raw ? JSON.parse(raw).build.selections.length : 0;
      }),
    )
    .toBeGreaterThanOrEqual(2);
  await page
    .getByRole('navigation', { name: 'Main navigation' })
    .getByRole('link', { name: 'My Builds' })
    .click();
  await expect(page.getByRole('button', { name: 'Save a copy', exact: true })).toBeVisible();
  await page.evaluate(() => {
    const setItem = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key: string, value: string) {
      if (key === 'pyai.builds.index') {
        throw new DOMException('Synthetic denied storage', 'QuotaExceededError');
      }
      return setItem.call(this, key, value);
    };
  });
  await page.getByRole('button', { name: 'Save a copy', exact: true }).click();
  await expect(page).toHaveURL(/\/builder$/);
  await expect(page.getByRole('status').filter({ hasText: 'Not saved:' })).toBeVisible();
  const downloaded = page.waitForEvent('download');
  await page.getByRole('button', { name: /^Export$/ }).click();
  await (await downloaded).saveAs(testInfo.outputPath('synthetic-copy-export.json'));
  await page.screenshot({ path: testInfo.outputPath('copy-save-error.png'), fullPage: true });
});
