/*
 * The "On this page" links must open their section and keep keyboard focus aligned with the URL
 * across clicks, Enter, Back and Forward. As plain `#` links they changed the address and nothing
 * else: the router read the click as Back and restored the old scroll position.
 */
import { expect, test } from '@playwright/test';

// macOS WebKit requires Option+Tab (Alt+Tab) to move keyboard focus to links when full keyboard
// access is off; Chromium and Firefox move to links on Tab.
const tabToLinkKey = (browserName: string) => (browserName === 'webkit' ? 'Alt+Tab' : 'Tab');

test.describe('On this page contents links', () => {
  test.beforeEach(async ({ page, isMobile }) => {
    test.skip(isMobile, 'The contents list is hidden on phones.');
    await page.goto('/methodology');
    await expect(page.locator('.method-toc a').first()).toBeVisible();
  });

  test('each "On this page" link opens and focuses its section', async ({ page }) => {
    const links = page.locator('.method-toc a');
    await expect(links).toHaveCount(6);
    for (const link of await links.all()) {
      const id = (await link.getAttribute('href'))!.split('#')[1];
      await link.click();
      await expect(page.locator(`#${id} h2`)).toBeInViewport();
      await expect(page.locator(`#${id} h2`)).toBeFocused();
      await expect(page).toHaveURL(new RegExp(`/methodology#${id}$`));
    }
  });

  test('from the keyboard, Enter, Tab, Back and Forward keep focus and Tab order in sync', async ({
    page,
    browserName,
  }) => {
    const nextLinkKey = tabToLinkKey(browserName);
    const toc = page.locator('.method-toc');
    const pricingLink = toc.getByRole('link', { name: 'Pricing' });
    const evidenceLink = toc.getByRole('link', { name: 'Evidence & freshness' });

    await pricingLink.focus();
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/\/methodology#pricing$/);
    await expect(page.locator('#pricing h2')).toBeInViewport();
    await expect(page.locator('#pricing h2')).toBeFocused();
    await page.keyboard.press(nextLinkKey);
    await expect(page.locator('#pricing a').first()).toBeFocused();

    await page.goBack();
    await expect(page).toHaveURL(/\/methodology$/);
    await expect(page.locator('h1')).toBeInViewport();
    await expect(pricingLink).toBeFocused();
    await page.keyboard.press(nextLinkKey);
    await expect(evidenceLink).toBeFocused();

    await page.goForward();
    await expect(page).toHaveURL(/\/methodology#pricing$/);
    await expect(page.locator('#pricing h2')).toBeInViewport();
    await expect(page.locator('#pricing h2')).toBeFocused();
    await page.keyboard.press(nextLinkKey);
    await expect(page.locator('#pricing a').first()).toBeFocused();
  });

  test('Back and Forward between two sections update focus and Tab order', async ({
    page,
    browserName,
  }) => {
    const nextLinkKey = tabToLinkKey(browserName);
    const toc = page.locator('.method-toc');
    const pricingLink = toc.getByRole('link', { name: 'Pricing' });
    const evidenceLink = toc.getByRole('link', { name: 'Evidence & freshness' });

    await pricingLink.focus();
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/\/methodology#pricing$/);
    await expect(page.locator('#pricing h2')).toBeFocused();
    await page.keyboard.press(nextLinkKey);
    await expect(page.locator('#pricing a').first()).toBeFocused();

    await evidenceLink.focus();
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/\/methodology#evidence$/);
    await expect(page.locator('#evidence h2')).toBeInViewport();
    await expect(page.locator('#evidence h2')).toBeFocused();
    await page.keyboard.press(nextLinkKey);
    await expect(page.locator('#evidence a').first()).toBeFocused();

    await page.goBack();
    await expect(page).toHaveURL(/\/methodology#pricing$/);
    await expect(page.locator('#pricing h2')).toBeInViewport();
    await expect(page.locator('#pricing h2')).toBeFocused();
    await page.keyboard.press(nextLinkKey);
    await expect(page.locator('#pricing a').first()).toBeFocused();

    await page.goForward();
    await expect(page).toHaveURL(/\/methodology#evidence$/);
    await expect(page.locator('#evidence h2')).toBeInViewport();
    await expect(page.locator('#evidence h2')).toBeFocused();
    await page.keyboard.press(nextLinkKey);
    await expect(page.locator('#evidence a').first()).toBeFocused();

    await page.goBack();
    await expect(page).toHaveURL(/\/methodology#pricing$/);
    await expect(page.locator('#pricing h2')).toBeFocused();

    await page.goBack();
    await expect(page).toHaveURL(/\/methodology$/);
    await expect(page.locator('h1')).toBeInViewport();
    await expect(pricingLink).toBeFocused();
    await page.keyboard.press(nextLinkKey);
    await expect(evidenceLink).toBeFocused();
  });

  for (const action of ['click', 'Enter']) {
    test(`a first ${action} keeps the query string and Back/Forward restore URL and focus`, async ({
      page,
      browserName,
    }) => {
      const nextLinkKey = tabToLinkKey(browserName);
      const url = '/methodology?from=guide&topic=cost%20estimate';
      await page.goto(url);
      const toc = page.locator('.method-toc');
      const link = toc.getByRole('link', { name: 'Pricing' });
      const nextLink = toc.getByRole('link', { name: 'Evidence & freshness' });
      if (action === 'click') await link.click();
      else await link.press('Enter');

      await expect(page).toHaveURL(`${url}#pricing`);
      await expect(page.locator('#pricing h2')).toBeFocused();
      await expect(page.locator('#pricing h2')).toBeInViewport();
      await page.keyboard.press(nextLinkKey);
      await expect(page.locator('#pricing a').first()).toBeFocused();

      await page.goBack();
      await expect(page).toHaveURL(url);
      await expect(page.locator('h1')).toBeInViewport();
      await expect(link).toBeFocused();
      await page.keyboard.press(nextLinkKey);
      await expect(nextLink).toBeFocused();

      await page.goForward();
      await expect(page).toHaveURL(`${url}#pricing`);
      await expect(page.locator('#pricing h2')).toBeFocused();
      await expect(page.locator('#pricing h2')).toBeInViewport();
      await page.keyboard.press(nextLinkKey);
      await expect(page.locator('#pricing a').first()).toBeFocused();
    });
  }
});

test('initial load without a hash keeps focus on the main heading', async ({ page }) => {
  await page.goto('/methodology');
  await expect(page.locator('main h1')).toBeFocused();
});

test('direct load with a section hash focuses that section heading', async ({
  page,
  browserName,
  isMobile,
}) => {
  await page.goto('/methodology#pricing');
  await expect(page.locator('#pricing h2')).toBeInViewport();
  await expect(page.locator('#pricing h2')).toBeFocused();
  if (!isMobile) {
    await page.keyboard.press(tabToLinkKey(browserName));
    await expect(page.locator('#pricing a').first()).toBeFocused();
  }
});

test('on mobile, Back from a section hash restores focus to the main heading', async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, 'Desktop restores focus to the visible contents link instead.');
  await page.goto('/methodology');
  await page.getByRole('note', { name: 'Demo mode' }).getByRole('link', { name: 'Why?' }).click();
  await expect(page).toHaveURL(/\/methodology#data$/);
  await expect(page.locator('#data h2')).toBeInViewport();
  await expect(page.locator('#data h2')).toBeFocused();

  await page.goBack();
  await expect(page).toHaveURL(/\/methodology$/);
  await expect(page.locator('main h1')).toBeInViewport();
  await expect(page.locator('main h1')).toBeFocused();

  await page.goForward();
  await expect(page).toHaveURL(/\/methodology#data$/);
  await expect(page.locator('#data h2')).toBeInViewport();
  await expect(page.locator('#data h2')).toBeFocused();
});
