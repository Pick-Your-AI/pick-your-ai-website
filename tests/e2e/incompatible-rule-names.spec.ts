import { expect, test } from '@playwright/test';

/* The rule an Incompatible option breaks is named under its badge, inside the row or phone card. */
test('the ticket-triage starter names the broken rules before a pick changes', async ({ page }) => {
  await page.goto('/templates');
  await page
    .locator('.template-showcase')
    .filter({ hasText: 'Ticket-triage agent' })
    .getByRole('button', { name: /Use this build/ })
    .click();
  await expect(page).toHaveURL(/\/builder$/);

  for (const [kind, option, rule] of [
    ['guardrail', 'Demo PII Filter', 'rule.tool.mutation.guardrails'],
    ['agent-framework', 'Demo Flow (TypeScript)', 'rule.agent.mcp.framework'],
  ] as const) {
    await page.goto(`/catalog/${kind}?show=all`);
    const row = page.locator('tbody tr').filter({ has: page.getByRole('link', { name: option }) });
    const badge = row.getByText('Incompatible', { exact: true });
    const name = row.getByText(rule);
    await expect(badge).toBeVisible();
    await expect(name).toBeVisible();

    const [card, chip, text] = await Promise.all(
      [row, badge, name].map(async (part) => (await part.boundingBox())!),
    );
    expect(text!.x).toBeGreaterThanOrEqual(card!.x);
    expect(text!.x + text!.width).toBeLessThanOrEqual(card!.x + card!.width);
    expect(text!.y).toBeGreaterThanOrEqual(chip!.y + chip!.height - 1);
  }
});
