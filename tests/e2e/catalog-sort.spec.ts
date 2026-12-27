import { expect, test } from '@playwright/test';

test('catalog sort survives switching between table and cards', async ({ page }) => {
  await page.setViewportSize({ width: 760, height: 860 });
  await page.goto('/catalog/compute-profile?show=all');
  const sort = page.getByRole('combobox', { name: 'Sort by' });
  const names = page.getByRole('rowheader').getByRole('link');
  await expect(sort).toBeVisible();
  await sort.selectOption({ label: 'Component, Z to A' });
  await expect(names).toHaveText([
    'On-prem 2× R48 node',
    'Nimbus 4× C80 instance',
    'Nimbus 1× C24 instance',
  ]);
  await page.reload();
  await expect(sort.getByRole('option', { selected: true })).toHaveText('Component, Z to A');
  await expect(page).toHaveURL(/show=all/);

  await page.setViewportSize({ width: 761, height: 860 });
  await expect(sort).toBeHidden();
  const header = page.getByRole('columnheader', { name: 'Component' });
  await expect(header).toHaveAttribute('aria-sort', 'descending');
  await header.getByRole('button').click();

  await page.setViewportSize({ width: 360, height: 780 });
  await expect(sort.getByRole('option', { selected: true })).toHaveText('Component, A to Z');
  await sort.selectOption({ label: 'Recommended' });
  await expect(page).toHaveURL(/\/catalog\/compute-profile\?show=all$/);
});

test('a mobile sort keeps the full spec key in a saved link', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 840 });
  await page.goto('/catalog/model-provider?show=all');
  const sort = page.getByRole('combobox', { name: 'Sort by' });
  await sort.selectOption({ label: 'Supported auth, descending' });
  await expect(page).toHaveURL(
    (url) =>
      url.searchParams.get('sort') === 'spec:supported_auth' &&
      url.searchParams.get('dir') === 'desc',
  );
  await page.reload();
  await expect(sort.getByRole('option', { selected: true })).toHaveText(
    'Supported auth, descending',
  );
  await expect(page.getByRole('rowheader').getByRole('link')).toHaveText([
    'Demo Provider Aurora',
    'Demo Open Weights Lab',
  ]);
});
