/*
 * Discover (home). The opening is the scroll story (features/landing); the sections after it keep
 * the approved design mock's structure, copy and class names (`docs/design/pickyourai-complete.html`,
 * `#homeScreen`). Their numbers and component names come from the contract-driven demo catalog,
 * never from the mock's placeholder dataset. Everything shown is synthetic demo data and is
 * labelled as such.
 */
import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { BASELINE_RULESET, KIND_LABELS, kindDef, kindsInTier } from '../contracts';
import { useCatalog } from '../app/queries';
import { useBuilder } from '../app/builder-context';
import { useData } from '../app/data-context';
import { STARTERS, type Starter } from '../data/fixture/starters';
import { LAYERS } from '../lib/layers';
import { Icon, type IconName } from '../components/icon';
import LandingStory from '../features/landing/LandingStory';
import { afterFirstPaint } from '../contracts/after-first-paint';

const STARTER_STYLE: Record<string, { icon: IconName; tone: string }> = {
  'api-support-chat': { icon: 'message', tone: '' },
  'self-hosted-one-gpu': { icon: 'cpu', tone: 'gold' },
  'document-qa-rag': { icon: 'database', tone: 'blue' },
  'ticket-triage-agent': { icon: 'workflow', tone: 'purple' },
};

function StarterCard({ starter, index }: { starter: Starter; index: number }) {
  const navigate = useNavigate();
  const { startNew } = useBuilder();
  const style = STARTER_STYLE[starter.id] ?? { icon: 'layers' as IconName, tone: '' };
  const layers = new Set(starter.build().selections.map((s) => kindDef(s.kind).tier)).size;
  return (
    <button
      className="template-card"
      type="button"
      onClick={() => {
        startNew(starter.build(), starter.title);
        void navigate('/builder');
      }}
    >
      <div className="template-top">
        <span className={style.tone ? `template-icon ${style.tone}` : 'template-icon'}>
          <Icon name={style.icon} />
        </span>
        <span className="template-type">STARTER / {String(index + 1).padStart(2, '0')}</span>
      </div>
      <h3>{starter.title.replace(/\s*\(demo\)$/i, '')}</h3>
      <p>{starter.summary}</p>
      <div className="template-bottom">
        <span>
          {layers} of {LAYERS.length} layers prefilled
        </span>
        <Icon name="arrow-up-right" />
      </div>
    </button>
  );
}

function Templates() {
  const { mode } = useData();
  if (mode !== 'fixture') return null;
  return (
    <section className="section templates" id="templates">
      <div className="container">
        <div className="section-head">
          <div>
            <div className="eyebrow">A BETTER STARTING POINT</div>
            <h2>What are you building?</h2>
            <p className="section-subtitle">
              Skip the blank canvas. Open a preconfigured stack, then swap components to match your
              needs. These are synthetic demonstration templates, not endorsements.
            </p>
          </div>
          <Link className="subtle-link" to="/builder">
            Or start from scratch <Icon name="arrow-right" />
          </Link>
        </div>
        <div className="template-grid">
          {STARTERS.map((s, i) => (
            <StarterCard key={s.id} starter={s} index={i} />
          ))}
        </div>
      </div>
    </section>
  );
}

function CatalogRows() {
  const catalog = useCatalog();
  return (
    <section className="section catalog-section" id="catalog">
      <div className="container">
        <div className="catalog-header">
          <div>
            <div className="eyebrow">EXPLORE THE ECOSYSTEM</div>
            <h2>Everything has a place.</h2>
            <p className="section-subtitle">
              Browse by the role each component plays, rather than scrolling an endless directory of
              AI tools.
            </p>
          </div>
          <span className="mono dim" style={{ fontSize: 10 }}>
            07 LAYERS / DEMO CATALOG
          </span>
        </div>
        <div className="catalog-rows">
          {LAYERS.map((layer) => {
            const kinds = kindsInTier(layer.tier).map((k) => k.kind);
            const count = (catalog.data?.items ?? []).filter((i) => kinds.includes(i.kind)).length;
            return (
              <div className="catalog-row" key={layer.tier}>
                <span className="catalog-ico">
                  <Icon name={layer.ico} />
                </span>
                <div className="catalog-info">
                  <h3>{layer.name}</h3>
                  <p>{layer.catalog}</p>
                </div>
                <div className="catalog-metric">
                  DEMO CATALOG
                  <strong>
                    {count} item{count === 1 ? '' : 's'}
                  </strong>
                </div>
                <div className="catalog-metric second">
                  ROLE
                  <strong>{layer.depend}</strong>
                </div>
                <div className="catalog-link">
                  <Link to={`/catalog?layer=${layer.tier}`} aria-label={`Browse ${layer.name}`}>
                    Browse <Icon name="arrow-right" />
                  </Link>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}

/** A real published rule, presented with the mock's "compatibility explainer" board. */
function RuleBoard() {
  const navigate = useNavigate();
  const rule =
    BASELINE_RULESET.rules.find((r) => r.id === 'rule.api.model.access') ??
    BASELINE_RULESET.rules[0]!;
  const [firstKind, secondKind] = rule.affected_kinds;
  const tiles = [firstKind, secondKind].filter(Boolean) as (typeof rule.affected_kinds)[number][];
  return (
    <div className="rule-board">
      <div className="rule-head">
        <strong>Compatibility explainer</strong>
        <span>PUBLISHED RULE</span>
      </div>
      <div className="rule-main">
        <div className="rule-case">
          {tiles.map((kind, i) => (
            <div key={kind} style={{ display: 'contents' }}>
              {i === 1 ? <div className="rule-cross">×</div> : null}
              <div className="rule-product">
                <span className={`component-logo ${i === 0 ? 'mint' : 'purple'}`}>
                  {KIND_LABELS[kind]
                    .split(' ')
                    .map((w) => w[0])
                    .join('')
                    .slice(0, 3)
                    .toUpperCase()}
                </span>
                <div>
                  <strong>{KIND_LABELS[kind]}</strong>
                  <small>{kindDef(kind).tier} · COMPONENT KIND</small>
                </div>
              </div>
            </div>
          ))}
        </div>
        <div className="rule-alert">
          <strong>
            <Icon name="alert" /> {rule.message}
          </strong>
          <p>
            {rule.on_unknown === 'block'
              ? 'When this rule cannot be decided, the build is blocked rather than assumed compatible.'
              : 'When this rule cannot be decided, the result is Unknown — never a pass.'}
          </p>
        </div>
        <div className="rule-fix">
          <span>
            Suggested fix: <strong>{rule.remediation}</strong>
          </span>
          <button
            className="btn btn-small btn-outline"
            type="button"
            onClick={() => void navigate('/builder')}
          >
            Try it in the builder <Icon name="arrow-right" />
          </button>
        </div>
      </div>
    </div>
  );
}

function Confidence() {
  return (
    <section className="section confidence-section" id="compatibility">
      <div className="container confidence-layout">
        <div className="confidence-copy">
          <div className="eyebrow">MORE THAN A CHECKMARK</div>
          <h2>
            Know what works. <span className="text-accent">Know what doesn&apos;t.</span>
          </h2>
          <p>
            A stack that looks good on paper can fall apart at deployment. PickYour.AI is designed
            to surface dependencies, contradictions and unknowns before you commit.
          </p>
          <div className="confidence-points">
            <div className="confidence-point">
              <Icon name="check-circle" /> Understand why a combination is supported.
            </div>
            <div className="confidence-point">
              <Icon name="alert" /> See missing requirements, not just red warning lights.
            </div>
            <div className="confidence-point">
              <Icon name="info" /> Unverified isn&apos;t quietly treated as compatible.
            </div>
          </div>
        </div>
        <RuleBoard />
      </div>
    </section>
  );
}

function EndCta() {
  const navigate = useNavigate();
  return (
    <section className="end-cta">
      <div className="container">
        <div className="cta-box">
          <div>
            <h2>Your next great build starts here.</h2>
            <p>Less tab-hopping. More building with confidence.</p>
          </div>
          <button
            className="btn btn-primary"
            type="button"
            onClick={() => void navigate('/builder')}
          >
            Open the stack builder <Icon name="arrow-right" />
          </button>
        </div>
      </div>
    </section>
  );
}

export default function HomePage() {
  // The sections below the story are seven viewports down: mount them after the first paint, so
  // the opening's first render stays one short task.
  const [below, setBelow] = useState(false);
  useEffect(() => afterFirstPaint(() => setBelow(true)), []);
  return (
    <div className="app-page">
      <LandingStory />
      {below ? (
        <div className="home-sections">
          <Templates />
          <CatalogRows />
          <Confidence />
          <EndCta />
        </div>
      ) : null}
    </div>
  );
}
