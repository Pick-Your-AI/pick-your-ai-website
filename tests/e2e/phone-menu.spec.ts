import { expect, test, type Page } from '@playwright/test';

/*
 * The approved design closes the phone menu on every link and on Escape
 * (docs/design/pickyourai-complete.html, covered by concept-contract.spec.ts). These cover the site.
 */
test.skip(({ isMobile }) => !isMobile, 'the menu button only shows on small screens');

const menu = (page: Page) => page.getByRole('navigation', { name: 'Main navigation' });
const toggle = (page: Page) => page.getByRole('button', { name: /^(Open|Close) navigation$/ });

async function openMenu(page: Page) {
  await toggle(page).tap();
  await expect(menu(page)).toBeVisible();
}
async function expectClosed(page: Page) {
  await expect(menu(page)).toBeHidden();
  await expect(toggle(page)).toHaveAttribute('aria-expanded', 'false');
}

test('a link to the page already open closes the phone menu', async ({ page }) => {
  await page.goto('/');
  const discover = menu(page).getByRole('link', { name: 'Discover' });
  await openMenu(page);
  await discover.tap();
  await expectClosed(page);

  // The link is hidden with the menu, so keyboard focus moves to the heading, as on a new page.
  await openMenu(page);
  await discover.press('Enter');
  await expectClosed(page);
  await expect(page.getByRole('heading', { level: 1 })).toBeFocused();

  // The logo sits beside the menu and leads to the same page.
  await openMenu(page);
  await page.getByRole('banner').getByRole('link', { name: 'Pick Your AI' }).tap();
  await expectClosed(page);
});

test('the phone menu stays closed on return to the page it was opened on', async ({ page }) => {
  await page.goto('/');
  await openMenu(page);
  await menu(page).getByRole('link', { name: 'About' }).tap();
  await expect(page).toHaveURL(/\/about$/);
  await page.goBack();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(/Great AI starts/);
  await expectClosed(page);
});

test('Escape closes the phone menu and returns focus to its button', async ({ page }) => {
  await page.goto('/');
  await openMenu(page);
  await menu(page).getByRole('link', { name: 'Compare' }).focus();
  await page.keyboard.press('Escape');
  await expectClosed(page);
  await expect(toggle(page)).toBeFocused();
});

test('Escape closes a dialog over the phone menu and leaves the menu open', async ({ page }) => {
  await page.goto('/templates');
  await page
    .getByRole('button', { name: /Use this build/ })
    .first()
    .tap();
  await openMenu(page);
  await page.getByRole('button', { name: 'View JSON' }).press('Enter');
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toBeHidden();
  await expect(menu(page)).toBeVisible();
  await page.keyboard.press('Escape');
  await expectClosed(page);
});
