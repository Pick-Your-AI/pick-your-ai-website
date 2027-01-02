import { expect, test, type Page } from '@playwright/test';

/*
 * The neutrality policy on /legal points to the CRM paragraph further up the page. A plain `#crm`
 * anchor changed the address, but the router then restored the old scroll position, so the first
 * activation did not show the paragraph.
 */
const privacyLink = (page: Page) => page.getByRole('link', { name: 'Privacy', exact: true });

for (const how of ['click', 'Enter'] as const) {
  test(`the first ${how} on the Privacy link shows the CRM paragraph`, async ({ page }) => {
    await page.goto('/legal?from=test');
    const link = privacyLink(page);
    if (how === 'click') await link.click();
    else {
      await link.focus();
      await page.keyboard.press('Enter');
    }
    await expect(page).toHaveURL(/\/legal\?from=test#crm$/);
    // The router holds its scroll position for a few frames after a navigation; read it after that.
    await page.evaluate(async () => {
      for (let i = 0; i < 30; i++) await new Promise((resolve) => requestAnimationFrame(resolve));
    });
    await expect(page.locator('#crm > strong')).toBeInViewport();

    await page.keyboard.press('Tab');
    await expect(page.getByRole('link', { name: 'privacy notice for contacts' })).toBeFocused();
  });
}

test('a modified click on the Privacy link opens a new tab and leaves this one alone', async ({
  page,
  context,
}) => {
  await page.goto('/legal');
  const opened = context.waitForEvent('page');
  await privacyLink(page).click({ modifiers: ['ControlOrMeta'] });
  await expect(await opened).toHaveURL(/\/legal#crm$/);
  await expect(page).toHaveURL(/\/legal$/);
  await expect(page.locator('#crm')).not.toBeFocused();
});
