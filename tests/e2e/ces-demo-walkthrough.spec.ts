/*
 * CES 2027 demo walkthrough guard (website #359).
 *
 * The booth script (proposed in PR #367) and the offline card
 * (docs/delivery/ces-2027/offline-demo.html) quote exact display values for the
 * "Self-hosted open model on one GPU (demo)" starter. Every merge to `main` deploys to production,
 * so a change to the fixture catalog, pricebook, rules or labels can make the spoken script wrong
 * without anyone noticing. This spec does the same steps as the presenter, on the desktop and
 * mobile projects, and fails if one of the values listed in docs/delivery/ces-2027/REHEARSAL.md
 * changes. If it fails on purpose, update the script, the offline card and REHEARSAL.md in the
 * same PR.
 *
 * Values are synthetic fixture output, not real prices or capacity results. The demo banner on
 * every route is covered by smoke.spec.ts, and horizontal scroll on /builder and /templates by
 * no-horizontal-scroll.spec.ts.
 */
import { expect, test } from '@playwright/test';

const STARTER = 'Self-hosted open model on one GPU';
const UNKNOWN_RULES = ['rule.vram.estimate.fit', 'rule.vram.per.device.fit'];

test('CES demo: one-GPU starter shows the scripted verdict and cost', async ({ page }) => {
  // Step 1: open the starter list in a fresh context (no saved builds).
  await page.goto('/templates');
  const card = page.locator('.template-showcase', { hasText: STARTER });
  await expect(card).toContainText('$793.00 per 30 days · illustrative');

  // Step 2: the presenter uses the keyboard, so activate the button with Enter, not a click.
  await card.getByRole('button', { name: /Use this build/ }).focus();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/builder$/);

  // The builder must open at the top with focus on its heading, so the status strip is in view.
  await expect(page.getByRole('heading', { level: 1, name: 'Build your stack' })).toBeFocused();
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);

  // Step 3: "three of the seven layers" and the status strip verdict. The verdict and the cost
  // come from separate queries, so every value uses a retrying assertion.
  await expect(page.getByLabel('3 of 7 layers selected')).toBeAttached();
  const status = page.getByTestId('overall-status');
  await expect(status).toContainText('Unknowns — 2 checks unknown');
  await expect(status).toContainText('Unknown is not a pass.');
  await expect(status).toContainText(/Required\s*9\/9/i);
  await expect(status).toContainText(/Selected\s*10/i);
  await expect(status).toContainText(/Est\. monthly\s*\$793\.00/i);
  await expect(status).toContainText(/Unknown checks\s*2/i);

  // Step 4: the two unknowns the presenter names, each an error-level rule with outcome Unknown.
  for (const rule of UNKNOWN_RULES) {
    const finding = page.locator('.pfinding', { hasText: rule });
    await expect(finding).toBeVisible();
    await expect(finding.locator('.pfinding-meta')).toHaveText(/^\s*Unknown\s*$/);
    await expect(finding.locator('.pfinding-why')).toContainText(`${rule} · severity error`);
  }

  // Step 5: the total keeps its synthetic labels next to the amount.
  const foot = page.locator('.pt-foot');
  await expect(foot).toContainText('$793.00');
  await expect(foot).toContainText('/30 days · synthetic estimate');
  await expect(foot).toContainText(/Not a quote · synthetic demo pricebook/i);

  // Backup: the presenter opens the summary from the builder. It holds the parts and counts that
  // the offline card quotes.
  await page.getByRole('link', { name: 'Summary', exact: true }).click();
  await expect(page).toHaveURL(/\/summary$/);
  const body = page.locator('body');
  await expect(body).toContainText(
    '45 rule outcomes for revision 1: 19 pass, 0 fail, 2 unknown, 24 not applicable. Readiness: Blocked.',
  );
  for (const part of ['Demo Open 8B', 'Demo Serve', 'Demo C24 GPU']) {
    await expect(body).toContainText(part);
  }
  await expect(body).toContainText('Requested context tokens: 4,096');
  await expect(body).toContainText('$793.00 / 30 days');
  const gpuRow = page.locator('tr', { hasText: 'Gpu hour' });
  await expect(gpuRow).toContainText(/Gpu hour\s*720\s*\$1\.10\s*\$792\.00/);
  await expect(body).toContainText('Demo data.');
});
