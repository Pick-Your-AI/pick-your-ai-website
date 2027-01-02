/*
 * Starting a build must be an explicit choice, never a silent recommendation.
 *
 * The builder's first visit opens an empty canvas so an unconfigured stack reads as `Incomplete`
 * rather than arriving pre-filled with someone else's picks. The landing page's primary call to
 * action used to bypass that rule: "Build your AI stack" seeded the builder from `STARTERS[0]`, so
 * the first thing a visitor saw was a complete stack with prices and a compatibility verdict that
 * they had not chosen. Choosing a starter stays available, but only as an explicit action.
 */
import { expect, test } from '@playwright/test';

test('the landing call to action starts a blank build, not a preselected stack', async ({
  page,
}) => {
  await page.goto('/');
  await page.waitForLoadState('networkidle');

  await page.getByRole('button', { name: /Build your AI stack/i }).click();
  await expect(page).toHaveURL(/\/builder$/);
  await page.waitForLoadState('networkidle');

  // An empty canvas: the status strip reports incompleteness, not a compatibility verdict.
  const status = page.getByTestId('overall-status');
  await expect(status).toContainText('Incomplete');
  await expect(status).toContainText('required choices are still open');

  // No component row carries a selection, so nothing was seeded.
  // An empty build opens on the first-run panel, which exists only at zero selections.
  await expect(page.getByRole('heading', { name: 'What are you building?' })).toBeVisible();
  await expect(page.getByRole('button', { name: /from your stack/ })).toHaveCount(0);

  // And the selected-row count in the status strip is zero.
  const summary = await status.innerText();
  const match = summary.match(/Selected\s*(\d+)/i);
  expect(match?.[1], `expected 0 selections, status was: ${summary}`).toBe('0');
});

test('"Or start from scratch" opens a blank build and keeps the old one', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: /Provider-API support chat/ }).click();
  const status = page.getByTestId('overall-status');
  await expect(status).toContainText(/Selected\s*7/i);

  // Leave right after a change, so the change must be saved too.
  await page.getByRole('textbox', { name: 'Build name' }).fill('Support desk');
  await page
    .getByRole('banner')
    .getByRole('link', { name: /Pick Your AI/ })
    .click();
  await page.getByText('Or start from scratch').click();

  await expect(status).toContainText(/Selected\s*0/i);
  await expect(page.getByRole('heading', { name: 'What are you building?' })).toBeVisible();

  await page.getByRole('link', { name: /Save \/ history/ }).click();
  const kept = page.locator('.saved-card', { hasText: 'Support desk' });
  await expect(kept).toContainText('3 of 7 layers configured');
});

test('a starter build is still reachable as an explicit choice', async ({ page }) => {
  await page.goto('/templates');
  await page.waitForLoadState('networkidle');
  const firstStarter = page.getByRole('button', { name: /Use this starter|Start with/i }).first();
  await expect(firstStarter).toBeVisible();
});
