import { expect, test } from '@playwright/test';

test('the catalog header compares the checked parts in selection order', async ({ page }) => {
  await page.goto('/catalog/accelerator?show=all');
  const compare = page.getByRole('main').getByRole('link', { name: 'Compare', exact: true });
  await expect(compare).toHaveAttribute('href', '/compare');
  for (const name of ['Compare Demo C80 GPU', 'Compare Demo C24 GPU']) {
    const part = page.getByRole('checkbox', { name });
    await part.click();
    await expect(part).toBeChecked();
  }
  await compare.click();

  await expect(page.getByRole('combobox', { name: /slot 1/i })).toHaveValue('demo.accelerator.c80');
  await expect(page.getByRole('combobox', { name: /slot 2/i })).toHaveValue('demo.accelerator.c24');
  await expect(page.getByRole('combobox', { name: /slot 3/i })).toHaveValue('');
});

test('model comparisons distinguish restricted weights from open access and unknown fit', async ({
  page,
}) => {
  await page.goto('/compare?ids=demo~model~open-8b,demo~model~open-70b');
  const descriptions = page.getByRole('row', { name: /What it is/ }).getByRole('cell');
  await expect(descriptions.nth(0)).toContainText(/open weights.*unknown/i);
  await expect(descriptions.nth(1)).toContainText(/restricted weight access.*unknown/i);
  await expect(page.getByRole('row', { name: /^Weight access/ })).toContainText('Restricted');

  await page.goto('/catalog/embedding-model/demo~embedding_model~embed-768');
  await expect(page.locator('.detail-lead')).toContainText(/licence.*unknown/i);
});

test('the declared licence filter includes restricted models without promising open source', async ({
  page,
}) => {
  await page.goto('/catalog/model?show=all&oss=1');
  await expect(page.getByRole('link', { name: 'Demo Open 70B' })).toBeVisible();
  await page.getByLabel('Search these components').fill('Aurora');
  await expect(page.getByRole('row', { name: /No components match/ })).toContainText(
    'Declared licence only',
  );
});
