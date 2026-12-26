/*
 * The "On this page" links must open their section. As plain `#` links they changed the address and
 * nothing else: the router read the click as Back and restored the old scroll position.
 */
import { expect, test } from '@playwright/test';

test.beforeEach(async ({ page, isMobile }) => {
  test.skip(isMobile, 'The contents list is hidden on phones.');
  await page.goto('/methodology');
  await expect(page.locator('.method-toc a').first()).toBeVisible();
});

test('each "On this page" link opens its section', async ({ page }) => {
  const links = page.locator('.method-toc a');
  await expect(links).toHaveCount(6);
  for (const link of await links.all()) {
    const id = (await link.getAttribute('href'))!.split('#')[1];
    await link.click();
    await expect(page.locator(`#${id} h2`)).toBeInViewport();
    await expect(page).toHaveURL(new RegExp(`/methodology#${id}$`));
  }
});

test('from the keyboard, the next Tab starts in the section, and Back returns', async ({
  page,
}) => {
  await page.locator('.method-toc').getByRole('link', { name: 'Pricing' }).focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('#pricing h2')).toBeInViewport();
  await page.keyboard.press('Tab');
  await expect(page.locator('#pricing a').first()).toBeFocused();

  await page.goBack();
  await expect(page).toHaveURL(/\/methodology$/);
  await expect(page.locator('h1')).toBeInViewport();
});

for (const action of ['click', 'Enter']) {
  test(`a first ${action} keeps the query string and Back restores the original URL`, async ({
    page,
  }) => {
    const url = '/methodology?from=guide&topic=cost%20estimate';
    await page.goto(url);
    const link = page.locator('.method-toc').getByRole('link', { name: 'Pricing' });
    if (action === 'click') await link.click();
    else await link.press('Enter');

    await expect(page).toHaveURL(`${url}#pricing`);
    await expect(page.locator('#pricing h2')).toBeFocused();
    await expect(page.locator('#pricing h2')).toBeInViewport();
    await page.goBack();
    await expect(page).toHaveURL(url);
    await expect(page.locator('h1')).toBeInViewport();
  });
}
