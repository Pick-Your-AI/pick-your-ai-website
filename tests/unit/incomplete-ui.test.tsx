import { render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import { DataContext } from '../../src/app/data-context';
import { createFixtureProviders } from '../../src/data/fixture/providers';
import { primarySelection } from '../../src/domain/activation';
import { createDraft, setEnabled } from '../../src/domain/build';
import { PartList } from '../../src/features/catalog/PartList';
import BuildSummaryPage from '../../src/pages/BuildSummaryPage';
import { apiChat, buildWith, BY_ID, contradictory, NOW } from './scenarios';

vi.mock('../../src/app/builder-context', () => ({ useBuilder: vi.fn() }));

const { useBuilder } = await import('../../src/app/builder-context');

function show(build = buildWith([]), revisions = [build]) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  vi.mocked(useBuilder).mockReturnValue({
    draft: { ...createDraft(build), revisions },
    ready: true,
    catalogById: BY_ID,
    lastChange: null,
    saveState: { status: 'saved' },
    apply: vi.fn(),
    startNew: vi.fn(),
    open: vi.fn(),
    restore: vi.fn(),
  });
  return render(
    <QueryClientProvider client={client}>
      <DataContext.Provider value={createFixtureProviders({ now: () => NOW })}>
        <MemoryRouter>
          <BuildSummaryPage />
        </MemoryRouter>
      </DataContext.Provider>
    </QueryClientProvider>,
  );
}

describe('incomplete build wording', () => {
  it('links retained revision history to the build comparison chooser', async () => {
    const build = buildWith([]);
    show(build, [{ ...build, revision: build.revision - 1 }, build]);
    expect(await screen.findByRole('link', { name: 'Compare two revisions' })).toHaveAttribute(
      'href',
      '/compare?mode=builds',
    );
  });

  it('shows provisional completion guidance while retaining the raw failure', async () => {
    show();
    const panel = await screen.findByTestId('overall-status');
    await waitFor(() => expect(panel).toHaveTextContent('Incomplete'));
    expect(panel).toHaveTextContent('required choices are still open');
    expect(panel).toHaveTextContent('Provisional inference');
    // Guidance now names the workload from coverage, and never lists the rule's four kinds.
    expect(panel).toHaveTextContent('Choose the workload you want to support.');
    // The frozen presence rule still fails; incompleteness is presentation only.
    expect(await screen.findAllByText('Fail')).not.toHaveLength(0);
  });

  it('retains Incompatible for real conflicts', async () => {
    show(contradictory());
    const panel = await screen.findByTestId('overall-status');
    await waitFor(() => expect(panel).toHaveTextContent('Incompatible'));
    expect(panel).not.toHaveTextContent('Incomplete');
  });

  it('points summary and catalog views to the builder when a required choice is switched off', async () => {
    const base = apiChat();
    const disabled = setEnabled(base, primarySelection(base, 'workload')!.id, false);

    const summary = show(disabled);
    const summaryPanel = await screen.findByTestId('overall-status');
    await waitFor(() =>
      expect(summaryPanel).toHaveTextContent(/Re-enable a workload \/ use case in the builder/i),
    );
    expect(summaryPanel).not.toHaveTextContent(/parts table/i);
    summary.unmount();

    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const rail = render(
      <QueryClientProvider client={client}>
        <DataContext.Provider value={createFixtureProviders({ now: () => NOW })}>
          <MemoryRouter initialEntries={['/catalog/model?show=all']}>
            <PartList mode="kind" kind="model" />
          </MemoryRouter>
        </DataContext.Provider>
      </QueryClientProvider>,
    );
    const railStatus = await within(rail.container).findByTestId('overall-status');
    await waitFor(() =>
      expect(railStatus).toHaveTextContent(/Re-enable a workload \/ use case in the builder/i),
    );
    expect(railStatus).not.toHaveTextContent(/parts table/i);
  });

  it('tells the user to re-enable a switched-off part that an active presence rule requires', async () => {
    // The knowledge base is registry-optional, so coverage never lists it as disabled; the RAG
    // pipeline's presence rule still requires it, and picking it again would keep it switched off.
    const base = buildWith([
      ['workload', 'document-qa'],
      ['deployment_mode', 'api'],
      ['model_provider', 'aurora'],
      ['model', 'aurora-large'],
      ['context_policy', 'standard-8k'],
      ['data_source', 'file-share'],
      ['knowledge_base', 'policies'],
      ['embedding_model', 'embed-768'],
      ['vector_database', 'vectorstore'],
      ['rag_pipeline', 'dense'],
    ]);
    const disabled = setEnabled(base, primarySelection(base, 'knowledge_base')!.id, false);

    show(disabled);
    const panel = await screen.findByTestId('overall-status');
    await waitFor(() =>
      expect(panel).toHaveTextContent(/Re-enable a knowledge base in the builder/i),
    );
    expect(panel).not.toHaveTextContent(/Select a knowledge base/i);
  });
});
