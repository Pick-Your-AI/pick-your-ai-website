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
  await expect(toggle(page)).toHaveAccessibleName('Close navigation');
  await expect(toggle(page)).toHaveAttribute('aria-expanded', 'true');
}
async function expectClosed(page: Page) {
  await expect(menu(page)).toBeHidden();
  await expect(toggle(page)).toHaveAccessibleName('Open navigation');
  await expect(toggle(page)).toHaveAttribute('aria-expanded', 'false');
}

test('a link to the page already open closes the phone menu', async ({ page }) => {
  await page.goto('/');
  const discover = menu(page).getByRole('link', { name: 'Discover' });
  const heading = page.getByRole('heading', { level: 1 });
  await openMenu(page);
  // Start away from the heading that received focus on initial load.
  await toggle(page).focus();
  await discover.tap();
  await expectClosed(page);
  await expect(heading).toBeFocused();

  await openMenu(page);
  await discover.press('Enter');
  await expectClosed(page);
  await expect(heading).toBeFocused();

  // The logo sits beside the menu and leads to the same page.
  await openMenu(page);
  await page.getByRole('banner').getByRole('link', { name: 'Pick Your AI' }).tap();
  await expectClosed(page);
});

test('Back and Forward keep the phone menu closed when returning to a page', async ({ page }) => {
  await page.goto('/');
  const heading = page.getByRole('heading', { level: 1 });
  await openMenu(page);
  await menu(page).getByRole('link', { name: 'About' }).tap();
  await expect(page).toHaveURL(/\/about$/);
  await expect(heading).toHaveText(/AI is complicated/);
  await expectClosed(page);

  // Leave About once with the menu closed and once with it open.
  for (const openOnAbout of [false, true]) {
    if (openOnAbout) await openMenu(page);
    await page.goBack();
    await expect(page).toHaveURL(/\/$/);
    await expect(heading).toHaveText(/Great AI starts/);
    await expectClosed(page);
    await page.goForward();
    await expect(page).toHaveURL(/\/about$/);
    await expect(heading).toHaveText(/AI is complicated/);
    await expectClosed(page);
  }
});

async function closeWithEscape(page: Page) {
  // Capture what the button exposes when focus lands, before a later render can correct it.
  const atFocus = await toggle(page).evaluateHandle((button) => {
    const states: { label: string | null; expanded: string | null }[] = [];
    button.addEventListener('focus', () => {
      states.push({ label: button.ariaLabel, expanded: button.ariaExpanded });
    });
    return states;
  });
  await page.keyboard.press('Escape');
  await expectClosed(page);
  await expect(toggle(page)).toBeFocused();
  expect(await atFocus.jsonValue()).toEqual([{ label: 'Open navigation', expanded: 'false' }]);
}

test('Escape closes the phone menu and returns focus to its button', async ({ page }) => {
  await page.goto('/');
  await openMenu(page);
  const compare = menu(page).getByRole('link', { name: 'Compare' });
  await compare.focus();
  await expect(compare).toBeFocused();
  await closeWithEscape(page);
});

test('Escape returns focus to the menu button even from outside the nav', async ({ page }) => {
  await page.goto('/');
  await openMenu(page);
  const stack = page.getByRole('banner').getByRole('link', { name: /Your stack/ });
  await stack.focus();
  await expect(stack).toBeFocused();
  await closeWithEscape(page);
});

test('changing and clearing catalog filters leaves the phone menu open', async ({ page }) => {
  await page.goto('/catalog');
  await openMenu(page);
  await page.getByRole('button', { name: /^Show \d+ incompatible$/ }).tap();
  await expect(page.getByRole('button', { name: /^Hide \d+ incompatible$/ })).toBeVisible();
  await expect(menu(page)).toBeVisible();
  await page.getByRole('button', { name: 'Clear all' }).tap();
  await expect(page).toHaveURL(/\/catalog$/);
  await expect(menu(page)).toBeVisible();

  await menu(page).getByRole('link', { name: 'Catalog' }).tap();
  await expectClosed(page);
});

test('links, Back and Forward close the menu even on the same path', async ({ page }) => {
  await page.goto('/catalog?layer=T1');
  await openMenu(page);
  await menu(page).getByRole('link', { name: 'Catalog' }).tap();
  await expect(page).toHaveURL(/\/catalog$/);
  await expectClosed(page);
  await expect(page.getByRole('heading', { level: 1, name: /All components/ })).toBeFocused();
  await openMenu(page);
  await page.goBack();
  await expect(page).toHaveURL(/\/catalog\?layer=T1$/);
  await expectClosed(page);
  await openMenu(page);
  await page.goForward();
  await expect(page).toHaveURL(/\/catalog$/);
  await expectClosed(page);
});

test('Escape closes a dialog over the phone menu and leaves the menu open', async ({ page }) => {
  await page.goto('/templates');
  await page
    .getByRole('button', { name: /Use this build/ })
    .first()
    .tap();
  await openMenu(page);
  const viewJson = page.getByRole('button', { name: 'View JSON' });
  await viewJson.press('Enter');
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toBeHidden();
  await expect(menu(page)).toBeVisible();
  await expect(viewJson).toBeFocused();
  await closeWithEscape(page);
});
