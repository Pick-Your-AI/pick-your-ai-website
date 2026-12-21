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
