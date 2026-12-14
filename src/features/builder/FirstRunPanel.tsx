/*
 * Builder entry state (design phase 3, docs/design/builder-first-run.md).
 *
 * `LayerRail` maps the seven tiers as progress. `FirstRunPanel` answers "What are you building?"
 * with the existing starter fixtures; picking one goes through the same `startNew(template, name)`
 * path as the home page. Card counts are derived from each starter's tiers, never typed.
 */
import { Link } from 'react-router';
import type { BuildSnapshot, Tier } from '../../contracts';
import { kindDef, kindsInTier } from '../../contracts';
import type { BuildContext } from '../../domain/activation';
import { kindNeed, primarySelection } from '../../domain/activation';
import { STARTERS } from '../../data/fixture/starters';
import { Icon } from '../../components/icon';
import { LAYERS } from '../../lib/layers';

function tierStatus(tier: Tier, ctx: BuildContext, build: BuildSnapshot) {
  const kinds = kindsInTier(tier).map((k) => k.kind);
  const chosen = (k: string) => build.selections.some((s) => s.enabled && s.kind === k);
  const required = kinds.filter((k) => kindNeed(k, ctx.mode) === 'needed');
  if (required.length) {
    // Same test as coverage(): a required kind counts only with an enabled primary selection.
    const done = required.filter((k) => primarySelection(build, k)).length;
    return {
      text: `${done} of ${required.length} required`,
      required: true,
      done: done === required.length,
    };
  }
  const any = kinds.some(chosen);
  // Unknown is not optional: until a deployment mode is chosen, a mode-dependent tier may be required.
  if (!any && kinds.some((k) => kindNeed(k, ctx.mode) === 'depends_on_mode'))
    return { text: 'needs a mode', required: false, done: false };
  return { text: any ? 'chosen' : 'optional', required: false, done: any };
}

export function LayerRail({ ctx, build }: { ctx: BuildContext; build: BuildSnapshot }) {
  return (
    <ol className="bf-rail" aria-label="Stack layers, T0 to T6">
      {LAYERS.map((layer) => {
        const s = tierStatus(layer.tier, ctx, build);
        const cls = ['bf-rail-item', s.required ? 'is-required' : '', s.done ? 'is-done' : '']
          .filter(Boolean)
          .join(' ');
        return (
          <li key={layer.tier} className={cls}>
            <Link to={`/catalog?layer=${layer.tier}`}>
              <span className="bf-rail-tier">{layer.tier}</span>
              <strong>{layer.name}</strong>
              <small>{s.text}</small>
            </Link>
          </li>
        );
      })}
    </ol>
  );
}

const CARD_TITLES: Record<string, string> = {
  'api-support-chat': 'Customer support chat',
  'document-qa-rag': 'Answers over our own documents',
  'ticket-triage-agent': 'An agent that takes actions',
};

export function FirstRunPanel({
  onStarter,
  onBlank,
  browseCount,
}: {
  onStarter: (build: BuildSnapshot, name: string) => void;
  /** Opens the first required kind: the "Start with my workload" path. */
  onBlank: () => void;
  browseCount: number;
}) {
  const starters = STARTERS.filter((s) => s.id in CARD_TITLES);
  return (
    <section className="pfirst" aria-labelledby="first-run-heading">
      <h2 id="first-run-heading" className="pfirst-h">
        What are you building?
      </h2>
      <p className="pfirst-sub">
        Pick a starting point and we prefill the stack. You can change anything after.
      </p>
      <div className="pfirst-cards">
        {starters.map((starter) => {
          const layers = new Set(starter.build().selections.map((s) => kindDef(s.kind).tier)).size;
          return (
            <button
              key={starter.id}
              type="button"
              className="pfirst-card"
              onClick={() => onStarter(starter.build(), starter.title)}
            >
              <span className="pfirst-card-text">
                <strong>{CARD_TITLES[starter.id]}</strong>
                <span>{starter.summary}</span>
              </span>
              <span className="pfirst-card-meta">
                {layers} of {LAYERS.length} layers <Icon name="arrow-right" />
              </span>
            </button>
          );
        })}
      </div>
      <div className="pfirst-actions">
        <button type="button" className="pbtn pbtn-primary" onClick={onBlank}>
          Start with my workload / use case <Icon name="arrow-right" />
        </button>
        <span className="dim">or</span>
        <Link to="/catalog">browse all {browseCount} components</Link>
      </div>
    </section>
  );
}
