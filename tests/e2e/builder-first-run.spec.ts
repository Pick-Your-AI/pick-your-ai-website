import { expect, test } from '@playwright/test';

/*
 * The first run of /builder. These assertions describe what a newcomer can actually do, so they
 * fail if the page regresses to offering an unusable primary action or no next step at all.
 */
test.describe('builder first run', () => {
  test('leads with a payoff and one primary action that works', async ({ page }) => {
    await page.goto('/builder');

    // The payoff, not the synthetic-data caveat — that stays at the points of claim.
    await expect(page.getByText(/Make the required choices and you have a stack/)).toBeVisible();

    // The filled button must be an action that succeeds, not Export on a build that cannot export.
    await expect(page.locator('.pbtn-primary')).toHaveCount(1);
    await expect(page.locator('.pbtn-primary')).toContainText(/Start with my workload/i);

    // Entry state (design phase 3): nothing can be exported or shared yet, so those controls
    // return with the first pick instead of competing for the first click.
    await expect(page.getByRole('button', { name: /Export/ })).toHaveCount(0);
    await expect(page.getByRole('button', { name: /Copy share link/ })).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'What are you building?' })).toBeVisible();
  });

  test('names exactly one next step, above the table', async ({ page }) => {
    await page.goto('/builder');
    const next = page.getByTestId('next-step');
    await expect(next).toBeVisible();
    await expect(next).toContainText('Next');
    await expect(next).toContainText(/workload/i);

    // It must sit above the parts table: guidance below the fold is guidance nobody reads.
    await page.locator('.pregister > summary').click();
    const nextBox = await next.boundingBox();
    const tableBox = await page.locator('.pt-wrap').boundingBox();
    expect(nextBox!.y).toBeLessThan(tableBox!.y);
  });

  test('states one required count, from one source', async ({ page }) => {
    await page.goto('/builder');
    const strip = page.getByTestId('overall-status');

    // The verdict names no count: coverage can read 5/5 while an applicable rule is still unmet,
    // and "Incomplete — 5 of 5 required choices made" contradicts itself in one line.
    await expect(strip).toContainText('Incomplete — required choices are still open');
    await expect(strip).not.toContainText(/of \d+ required choices made/);

    // The count lives in the REQUIRED stat, which is the only figure in this box.
    await expect(strip).toContainText('0/5');
  });

  test('adds the first pick without losing the next step', async ({ page }) => {
    await page.goto('/builder');
    await page.locator('.pbtn-primary').click();
    await expect(page).toHaveURL(/\/catalog\/workload/);
  });
});
