/* An option marked Incompatible names the rule it breaks in the list, before anything is changed. */
import { render, screen, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router';
import { expect, it, vi } from 'vitest';
import { DataContext } from '../../src/app/data-context';
import { useBuilder } from '../../src/app/builder-context';
import { ToastProvider } from '../../src/components/feedback';
import type { ComponentKind } from '../../src/contracts';
import { createFixtureProviders } from '../../src/data/fixture/providers';
import { STARTERS } from '../../src/data/fixture/starters';
import { createDraft } from '../../src/domain/build';
import { PartList } from '../../src/features/catalog/PartList';
import { BY_ID, NOW } from './scenarios';

vi.mock('../../src/app/builder-context', () => ({ useBuilder: vi.fn() }));

it.each<[ComponentKind, string, string, string]>([
  ['guardrail', 'Demo PII Filter', 'rule.tool.mutation.guardrails', 'Demo Shield'],
  [
    'agent_framework',
    'Demo Flow (TypeScript)',
    'rule.agent.mcp.framework',
    'Demo AgentKit (Python)',
  ],
])('names the rule beside the badge for a %s', async (kind, broken, rule, fitting) => {
  const apply = vi.fn();
  vi.mocked(useBuilder).mockReturnValue({
    draft: createDraft(STARTERS.find((s) => s.id === 'ticket-triage-agent')!.build()),
    ready: true,
    catalogById: BY_ID,
    lastChange: null,
    saveState: { status: 'saved' },
    apply,
    startNew: vi.fn(),
    open: vi.fn(),
    restore: vi.fn(),
  });
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })}
    >
      <DataContext.Provider value={createFixtureProviders({ now: () => NOW })}>
        <MemoryRouter initialEntries={[`/catalog/${kind}?show=all`]}>
          <ToastProvider>
            <PartList mode="kind" kind={kind} />
          </ToastProvider>
        </MemoryRouter>
      </DataContext.Provider>
    </QueryClientProvider>,
  );
  const table = await screen.findByRole('table');
  const row = (name: string) => within(table).getByRole('link', { name }).closest('tr')!;
  const cell = (await within(row(broken)).findByText('Incompatible')).closest('td')!;
  expect(cell).toHaveTextContent(`Breaks ${rule}`);
  expect(row(fitting)).not.toHaveTextContent('Breaks');
  expect(apply).not.toHaveBeenCalled();
});
