// Builds the four offer files (plans, api, endpoints, rentals) from the research snapshot.
// Run: node demo/voice-builder/offers/import.mjs --from <research dir>
// The research dir holds hosted-plans.json, api-prices.json, open-model-providers.json,
// gpu-rental.json and hf-router-models.json (a saved GET of https://router.huggingface.co/v1/models).
// Rights: Vast.ai rows and every OpenRouter-derived value are dropped here, never published.
// Spot-check corrections (offers/SPOTCHECK.md) are applied in CORRECTIONS below.
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import catalog from '../catalog.json' with { type: 'json' };

const here = dirname(fileURLToPath(import.meta.url));
const argFrom = process.argv.indexOf('--from');
if (argFrom < 0 || !process.argv[argFrom + 1]) {
  console.error('usage: node demo/voice-builder/offers/import.mjs --from <research dir>');
  process.exit(2);
}
const from = process.argv[argFrom + 1];
const load = (name) => JSON.parse(readFileSync(join(from, name), 'utf8'));
const hosted = load('hosted-plans.json');
const apiPrices = load('api-prices.json');
const openProviders = load('open-model-providers.json');
const gpuRental = load('gpu-rental.json');
const hfRouter = load('hf-router-models.json');

const SNAPSHOT = '2026-12-02';
const PER_M = 'USD per 1M tokens';
const HF_ROUTER = 'https://router.huggingface.co/v1/models';
const HF_PRICING = 'https://huggingface.co/docs/inference-providers/pricing';
const HF_SECURITY = 'https://huggingface.co/docs/inference-providers/security';

// One sourced/inferred/unknown fact. A null value is always 'unknown'.
function fact(value, source, checked, status = 'sourced', extra = {}) {
  const out = { value: value ?? null };
  if (extra.unit) out.unit = extra.unit;
  out.source = source ?? null;
  out.checked = checked ?? null;
  out.status = value == null ? 'unknown' : status;
  if (extra.note) out.note = extra.note;
  return out;
}
const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const round = (v, d = 6) => (v == null ? null : Math.round(v * 10 ** d) / 10 ** d);

// Values re-fetched during the spot-check that differ from the research JSON.
const CORRECTIONS = {
  plans: {
    // perplexity.ai/hub/pricing (2026-12-02) still says 'limited daily usage' but no longer
    // mentions Pro Searches on the Free card.
    'perplexity-free': { limits: "'Good for limited daily usage'" },
  },
};

// ---------------------------------------------------------------- plans
// Curation of each research record: stable id, scope, seat rules and which privacy family
// applies. Values here only restate the research text in structured form; anything the
// research marks [INFERENCE] stays 'inferred'.
const PRIVACY = {
  'chatgpt-consumer': { trainingDefault: 'on', optOut: 'yes' },
  'claude-consumer': { trainingDefault: 'user_choice', optOut: 'yes' },
  'gemini-consumer': { trainingDefault: 'on', trainingStatus: 'inferred', optOut: 'yes' },
  'copilot-consumer': { trainingDefault: 'on', optOut: 'yes' },
  'perplexity-consumer': { trainingDefault: 'on', optOut: 'yes' },
  'mistral-consumer': { trainingDefault: 'on', optOut: 'yes' },
  'grok-consumer': { trainingDefault: 'unknown', optOut: 'yes' },
  meta: { trainingDefault: 'on', optOut: 'unknown' },
  deepseek: { trainingDefault: 'on', optOut: 'yes' },
  business: { trainingDefault: 'off', optOut: 'not_applicable' },
  unknown: { trainingDefault: 'unknown', optOut: 'unknown' },
};

const START = {
  chatgpt: 'https://chatgpt.com/pricing/',
  chatgptBusiness: 'https://chatgpt.com/business/pricing/',
  claude: 'https://claude.com/pricing',
  gemini: 'https://gemini.google/subscriptions/',
  workspace: 'https://workspace.google.com/pricing',
  m365: 'https://www.microsoft.com/en-us/microsoft-365/buy/compare-all-microsoft-365-products',
  copilotBusiness: 'https://www.microsoft.com/en-us/copilot/pricing/business',
  perplexity: 'https://www.perplexity.ai/enterprise/pricing',
  mistral: 'https://mistral.ai/pricing',
  grok: 'https://grok.com/pricing',
  meta: 'https://www.meta.ai/',
  deepseek: 'https://www.deepseek.com/en',
  apple: 'https://support.apple.com/en-us/121115',
};

const CLAUDE_TEAM_SEATS = {
  min: 2,
  max: 150,
  source: 'https://claude.com/pricing',
  note: "'For teams of 2 to 150'",
};
const WORKSPACE_SEATS = {
  min: null,
  max: 300,
  source: 'https://workspace.google.com/pricing',
  note: 'Max 300 users on Business plans; minimum not published',
};
const OWNER_ONLY = 'AI features for the account owner only';

const PLAN_META = {
  'OpenAI|ChatGPT|Free': {
    id: 'chatgpt-free',
    scope: 'personal',
    privacy: 'chatgpt-consumer',
    start: 'chatgpt',
  },
  'OpenAI|ChatGPT|Go': {
    id: 'chatgpt-go',
    scope: 'personal',
    privacy: 'chatgpt-consumer',
    start: 'chatgpt',
  },
  'OpenAI|ChatGPT|Plus': {
    id: 'chatgpt-plus',
    scope: 'personal',
    privacy: 'chatgpt-consumer',
    start: 'chatgpt',
  },
  'OpenAI|ChatGPT|Pro (Pro 100 / Pro 200 / Pro 500)': {
    split: [
      { id: 'chatgpt-pro-100', plan: 'Pro 100' },
      { id: 'chatgpt-pro-200', plan: 'Pro 200', tier: 'Pro 200' },
      { id: 'chatgpt-pro-500', plan: 'Pro 500', tier: 'Pro 500' },
    ],
    scope: 'personal',
    privacy: 'chatgpt-consumer',
    start: 'chatgpt',
  },
  'OpenAI|ChatGPT|Business (formerly Team) — Standard seat': {
    id: 'chatgpt-business-standard',
    plan: 'Business — Standard seat',
    scope: 'team',
    privacy: 'business',
    start: 'chatgptBusiness',
    seats: {
      min: 1,
      max: 200,
      source: 'https://help.openai.com/en/articles/8792828-what-is-chatgpt-team',
      note: 'Pricing page says teams of 2–200; help center says a workspace can start with 1 paid seat',
    },
  },
  'OpenAI|ChatGPT|Business — Premium seat': {
    id: 'chatgpt-business-premium',
    scope: 'team',
    privacy: 'business',
    start: 'chatgptBusiness',
    inherit: 'chatgpt-business-standard',
    seats: {
      min: 1,
      max: 200,
      source: 'https://help.openai.com/en/articles/8792828-what-is-chatgpt-team',
      note: 'Pricing page says teams of 2–200; help center says a workspace can start with 1 paid seat',
    },
  },
  'OpenAI|ChatGPT|Enterprise': {
    id: 'chatgpt-enterprise',
    scope: 'enterprise',
    privacy: 'business',
    start: 'chatgptBusiness',
  },
  'OpenAI|ChatGPT|Edu': {
    id: 'chatgpt-edu',
    scope: 'education',
    privacy: 'business',
    start: 'chatgptBusiness',
  },
  'Anthropic|Claude|Free': {
    id: 'claude-free',
    scope: 'personal',
    privacy: 'claude-consumer',
    start: 'claude',
  },
  'Anthropic|Claude|Pro': {
    id: 'claude-pro',
    scope: 'personal',
    privacy: 'claude-consumer',
    start: 'claude',
  },
  'Anthropic|Claude|Max': {
    id: 'claude-max',
    scope: 'personal',
    privacy: 'claude-consumer',
    start: 'claude',
    inherit: 'claude-pro',
  },
  'Anthropic|Claude|Ultra': {
    id: 'claude-ultra',
    scope: 'personal',
    privacy: 'claude-consumer',
    start: 'claude',
    inherit: 'claude-max',
  },
  'Anthropic|Claude|Team — Standard seat': {
    id: 'claude-team-standard',
    scope: 'team',
    privacy: 'business',
    start: 'claude',
    seats: CLAUDE_TEAM_SEATS,
  },
  'Anthropic|Claude|Team — Premium seat': {
    id: 'claude-team-premium',
    scope: 'team',
    privacy: 'business',
    start: 'claude',
    seats: CLAUDE_TEAM_SEATS,
    inherit: 'claude-team-standard',
  },
  'Anthropic|Claude|Enterprise': {
    id: 'claude-enterprise',
    scope: 'enterprise',
    privacy: 'business',
    start: 'claude',
    annualOnly: true,
    usageBilled: 'usage billed at API rates',
    seats: {
      min: 20,
      max: null,
      source: 'https://claude.com/pricing/enterprise',
      note: '20-seat minimum, billed annually',
    },
  },
  'Anthropic|Claude|Education': {
    id: 'claude-education',
    scope: 'education',
    privacy: 'unknown',
    start: 'claude',
  },
  'Google|Gemini app|Free': {
    id: 'gemini-free',
    scope: 'personal',
    privacy: 'gemini-consumer',
    start: 'gemini',
  },
  'Google|Google AI plans|Google AI Plus': {
    id: 'google-ai-plus',
    scope: 'personal',
    privacy: 'gemini-consumer',
    start: 'gemini',
  },
  'Google|Google AI plans|Google AI Pro': {
    id: 'google-ai-pro',
    scope: 'personal',
    privacy: 'gemini-consumer',
    start: 'gemini',
  },
  'Google|Google AI plans|Google AI Ultra': {
    split: [
      { id: 'google-ai-ultra', plan: 'Google AI Ultra' },
      { id: 'google-ai-ultra-20x', plan: 'Google AI Ultra 20x', tier: 'Ultra 20x' },
    ],
    scope: 'personal',
    privacy: 'gemini-consumer',
    start: 'gemini',
  },
  'Google|Google Workspace|Business Starter': {
    id: 'workspace-business-starter',
    scope: 'team',
    privacy: 'business',
    start: 'workspace',
    seats: WORKSPACE_SEATS,
  },
  'Google|Google Workspace|Business Standard': {
    id: 'workspace-business-standard',
    scope: 'team',
    privacy: 'business',
    start: 'workspace',
    seats: WORKSPACE_SEATS,
  },
  'Google|Google Workspace|Business Plus': {
    id: 'workspace-business-plus',
    scope: 'team',
    privacy: 'business',
    start: 'workspace',
    seats: WORKSPACE_SEATS,
  },
  'Google|Google Workspace|Enterprise': {
    id: 'workspace-enterprise',
    scope: 'enterprise',
    privacy: 'business',
    start: 'workspace',
  },
  'Microsoft|Microsoft Copilot (consumer)|Free': {
    id: 'copilot-free',
    scope: 'personal',
    privacy: 'copilot-consumer',
    start: 'm365',
  },
  'Microsoft|Microsoft 365|Personal (includes Copilot)': {
    id: 'm365-personal',
    scope: 'personal',
    privacy: 'copilot-consumer',
    start: 'm365',
  },
  'Microsoft|Microsoft 365|Family (includes Copilot for owner)': {
    id: 'm365-family',
    scope: 'family',
    privacy: 'copilot-consumer',
    start: 'm365',
    aiSeats: { max: 1, note: OWNER_ONLY },
  },
  'Microsoft|Microsoft 365|Premium (successor to Copilot Pro)': {
    id: 'm365-premium',
    scope: 'family',
    privacy: 'copilot-consumer',
    start: 'm365',
    aiSeats: { max: 1, note: OWNER_ONLY },
  },
  'Microsoft|Microsoft Copilot|Copilot Pro (discontinued)': {
    skip: 'discontinued; no longer sold',
  },
  'Microsoft|Microsoft 365 Copilot|Copilot Business (SMB add-on)': {
    id: 'm365-copilot-business',
    scope: 'team',
    privacy: 'business',
    start: 'copilotBusiness',
    addOn: 'a Microsoft 365 business licence (Copilot Business is an add-on)',
    usageBilled: 'advanced AI billed as used',
    seats: {
      min: null,
      max: 300,
      source: 'https://www.microsoft.com/en-us/copilot/pricing/business',
      note: 'Up to 300 users',
    },
  },
  'Microsoft|Microsoft 365 Copilot|Microsoft 365 Copilot (Enterprise)': {
    id: 'm365-copilot-enterprise',
    scope: 'enterprise',
    privacy: 'business',
    start: 'copilotBusiness',
    addOn: 'a qualifying Microsoft 365 licence (Copilot is licensed per user on top)',
    usageBilled: 'advanced AI billed as used',
  },
  'Perplexity|Perplexity|Free (Standard)': {
    id: 'perplexity-free',
    plan: 'Free',
    scope: 'personal',
    privacy: 'perplexity-consumer',
    start: 'perplexity',
  },
  'Perplexity|Perplexity|Pro': {
    id: 'perplexity-pro',
    scope: 'personal',
    privacy: 'perplexity-consumer',
    start: 'perplexity',
  },
  'Perplexity|Perplexity|Max': {
    id: 'perplexity-max',
    scope: 'personal',
    privacy: 'perplexity-consumer',
    start: 'perplexity',
  },
  'Perplexity|Perplexity|Enterprise Pro': {
    id: 'perplexity-enterprise-pro',
    scope: 'team',
    privacy: 'business',
    start: 'perplexity',
  },
  'Perplexity|Perplexity|Enterprise Max': {
    id: 'perplexity-enterprise-max',
    scope: 'team',
    privacy: 'business',
    start: 'perplexity',
  },
  'Mistral AI|Vibe (formerly Le Chat)|Free': {
    id: 'mistral-free',
    scope: 'personal',
    privacy: 'mistral-consumer',
    start: 'mistral',
    priceInferredUs: true,
  },
  'Mistral AI|Vibe (formerly Le Chat)|Pro': {
    id: 'mistral-pro',
    scope: 'personal',
    privacy: 'mistral-consumer',
    start: 'mistral',
    priceInferredUs: true,
  },
  'Mistral AI|Vibe (formerly Le Chat)|Team': {
    id: 'mistral-team',
    scope: 'team',
    privacy: 'mistral-consumer',
    start: 'mistral',
    priceInferredUs: true,
    seats: {
      min: 2,
      max: null,
      source: 'https://mistral.ai/pricing',
      status: 'inferred',
      note: 'Calculator shows $50/mo, implying a 2-user minimum',
    },
  },
  'Mistral AI|Vibe (formerly Le Chat)|Enterprise': {
    id: 'mistral-enterprise',
    scope: 'enterprise',
    privacy: 'business',
    start: 'mistral',
  },
  'xAI / SpaceXSI|Grok|Free': {
    id: 'grok-free',
    scope: 'personal',
    privacy: 'grok-consumer',
    start: 'grok',
  },
  'xAI / SpaceXSI|Grok|Plus': {
    id: 'grok-plus',
    scope: 'personal',
    privacy: 'grok-consumer',
    start: 'grok',
  },
  'xAI / SpaceXSI|Grok|Premium': {
    id: 'grok-premium',
    scope: 'personal',
    privacy: 'grok-consumer',
    start: 'grok',
  },
  'xAI / SpaceXSI|Grok|Super': {
    id: 'grok-super',
    scope: 'personal',
    privacy: 'grok-consumer',
    start: 'grok',
  },
  'xAI / SpaceXSI|Grok|Ultra': {
    id: 'grok-ultra',
    scope: 'personal',
    privacy: 'grok-consumer',
    start: 'grok',
  },
  'xAI / SpaceXSI|Grok|Teams / Enterprise': {
    id: 'grok-business',
    scope: 'enterprise',
    privacy: 'unknown',
    start: 'grok',
  },
  'Meta|Meta AI|Free (only published tier)': {
    id: 'meta-ai-free',
    plan: 'Free',
    scope: 'personal',
    privacy: 'meta',
    start: 'meta',
  },
  'DeepSeek|DeepSeek Chat|Free (no paid consumer plan published)': {
    id: 'deepseek-free',
    plan: 'Free',
    scope: 'personal',
    privacy: 'deepseek',
    start: 'deepseek',
  },
  'Apple|Apple Intelligence (incl. Siri AI beta)|Included with OS': {
    id: 'apple-intelligence',
    plan: 'Included with OS',
    scope: 'included',
    privacy: 'unknown',
    start: 'apple',
    chat: { value: 'Siri AI (beta) and writing tools', key: 'voice' },
  },
};

const ENTITLEMENT_LABELS = {
  chat: 'Chat assistant',
  models: 'Models',
  voice: 'Voice',
  image_generation: 'Image creation',
  image_understanding: 'Reads images',
  file_upload: 'File uploads',
  web_search: 'Web search',
  deep_research: 'Deep research',
  agents_coding: 'Coding and agents',
  memory: 'Memory',
  context_window: 'Context window',
  other: 'Also includes',
};

function pickSource(rec, pattern, fallback) {
  const hit = rec.sources.find((s) => pattern.test(s.supports ?? ''));
  return hit ? { url: hit.url, checked: hit.checked } : fallback;
}

function vendorName(v) {
  return v === 'xAI / SpaceXSI' ? 'xAI' : v;
}

function planPrice(rec, meta, split) {
  const p = rec.price;
  const src = { url: p.url, checked: p.checked };
  const periodText = String(p.period ?? '');
  const perSeat = /per (user|seat)/.test(periodText);
  const billing = [];
  let base = num(p.amount);
  if (split?.tier) {
    const alt = (p.alternatives ?? []).find((a) => a.tier === split.tier);
    base = num(alt?.amount);
  }
  if (base != null) {
    const yearlyCommit = /annual|billed annually|paid yearly/.test(periodText);
    billing.push({
      kind:
        yearlyCommit || meta.annualOnly
          ? 'annual'
          : periodText === 'included'
            ? 'included'
            : 'monthly',
      value: base,
      period: 'month',
      perSeat,
      source: src.url,
      checked: src.checked,
      status: meta.priceInferredUs ? 'inferred' : 'sourced',
      note: [periodText, p.notes].filter(Boolean).join('; ') || undefined,
    });
  }
  if (!split?.tier) {
    for (const alt of p.alternatives ?? []) {
      if (alt.tier) continue;
      const amount = num(alt.amount);
      if (amount == null) continue;
      const yearly = alt.period && /^year/.test(alt.period);
      billing.push({
        kind: alt.billing === 'promo' ? 'promo' : alt.billing === 'monthly' ? 'monthly' : 'annual',
        value: yearly ? round(amount / 12, 2) : amount,
        period: 'month',
        perSeat: perSeat || /per (user|seat)/.test(alt.period ?? ''),
        upfront: yearly ? amount : (num(alt.total) ?? undefined),
        source: src.url,
        checked: src.checked,
        status: 'sourced',
        note:
          [
            yearly ? `${amount} per year, shown as a monthly equivalent` : null,
            alt.period,
            alt.notes,
          ]
            .filter(Boolean)
            .join('; ') || undefined,
      });
    }
  }
  // Headline: a no-commitment monthly price when one is published, else the annual one.
  const monthly = billing.find((b) => b.kind === 'monthly' || b.kind === 'included');
  const annual = billing.find((b) => b.kind === 'annual');
  const head = monthly ?? annual ?? null;
  const price = head
    ? {
        value: head.value,
        currency: 'USD',
        period: 'month',
        perSeat: head.perSeat,
        annualOnly: !monthly || Boolean(meta.annualOnly),
        source: head.source,
        checked: head.checked,
        status: head.status,
        note: head.note,
      }
    : null;
  if (price && meta.priceInferredUs) {
    price.note = [
      price.note,
      'pricing page region selector showed France with $ prices; US price assumed the same',
    ]
      .filter(Boolean)
      .join('; ');
  }
  const priceRegion = String(p.region ?? '');
  return { price, billing, priceRegion, salesLed: base == null };
}

function planEntitlements(rec, meta) {
  const src = pickSource(
    rec,
    /feature|inclusion|plan contents|plan card|price\/features|prices\/features|price\/limits/i,
    { url: rec.price.url, checked: rec.price.checked },
  );
  const out = [];
  const chat = meta.chat ?? { value: 'yes — chat assistant (listed on the plan page)' };
  out.push({
    key: 'chat',
    label: ENTITLEMENT_LABELS.chat,
    value: chat.value,
    source: src.url,
    checked: src.checked,
    status: 'sourced',
  });
  for (const [key, label] of Object.entries(ENTITLEMENT_LABELS)) {
    if (key === 'chat') continue;
    const v = rec.includes?.[key];
    if (v == null) continue;
    out.push({
      key,
      label,
      value: v,
      source: src.url,
      checked: src.checked,
      status: /\[INFERENCE\]/.test(v) ? 'inferred' : 'sourced',
    });
  }
  return out;
}

function planPrivacy(rec, meta) {
  const fam = PRIVACY[meta.privacy];
  const pv = rec.privacy ?? {};
  const fallback = { url: rec.price.url, checked: rec.price.checked };
  const trainSrc = pickSource(rec, /training|no training|privacy|opt-out/i, fallback);
  const retSrc = pickSource(rec, /retention|delet|privacy/i, trainSrc);
  const known = (v) => v != null && !/^not published/i.test(v);
  const td = fam.trainingDefault;
  return {
    trainingDefault: fact(
      td === 'unknown' ? null : td,
      trainSrc.url,
      trainSrc.checked,
      fam.trainingStatus ?? 'sourced',
      {
        note: pv.training_default ?? 'not published on fetched pages',
      },
    ),
    optOut: fact(
      fam.optOut === 'unknown' ? null : fam.optOut,
      trainSrc.url,
      trainSrc.checked,
      'sourced',
      {
        note: pv.training_opt_out ?? 'not published on fetched pages',
      },
    ),
    retention: fact(known(pv.retention) ? pv.retention : null, retSrc.url, retSrc.checked),
    businessNoTraining: fact(
      /^yes/.test(pv.no_training_commitment ?? '') ? true : null,
      trainSrc.url,
      trainSrc.checked,
    ),
    source: trainSrc.url,
    checked: trainSrc.checked,
  };
}

function planPolicies(rec) {
  const pv = rec.privacy ?? {};
  const fallback = { url: rec.price.url, checked: rec.price.checked };
  const rows = [
    ['min_age', 'Minimum age', pv.min_age, /age/i],
    ['ads', 'Ads', pv.ads, /ads/i],
    ['hipaa', 'HIPAA / BAA', pv.hipaa_baa, /BAA|HIPAA/i],
    ['soc2', 'SOC 2', pv.soc2, /certif|SOC/i],
    ['data_residency', 'Data residency', pv.data_residency, /residency|PRC|storage/i],
  ];
  return rows
    .filter(([, , v]) => v != null)
    .map(([key, label, v, re]) => {
      const s = pickSource(rec, re, fallback);
      const unknown = /^not published/i.test(v);
      return {
        key,
        label,
        value: unknown ? null : v,
        source: s.url,
        checked: s.checked,
        status: unknown ? 'unknown' : /\[INFERENCE\]/.test(v) ? 'inferred' : 'sourced',
      };
    });
}

function planLimits(rec, id) {
  const s = pickSource(rec, /limit|usage|tiers/i, {
    url: rec.price.url,
    checked: rec.price.checked,
  });
  const published = CORRECTIONS.plans[id]?.limits ?? rec.limits?.published;
  const rows = [];
  if (published && !/^not published$/i.test(published)) {
    rows.push({
      label: 'Published limits',
      value: published,
      source: s.url,
      checked: s.checked,
      status: /\[INFERENCE\]/.test(published) ? 'inferred' : 'sourced',
    });
  }
  const caps = rec.limits?.numeric_caps;
  rows.push({
    label: 'Numeric caps',
    value: caps && !/not published/.test(caps) ? caps : null,
    source: s.url,
    checked: s.checked,
    status: caps && !/not published/.test(caps) ? 'sourced' : 'unknown',
  });
  if (rec.limits?.relative) {
    rows.push({
      label: 'Relative usage',
      value: rec.limits.relative,
      source: s.url,
      checked: s.checked,
      status: 'sourced',
    });
  }
  return rows;
}

function buildPlans() {
  const plans = [];
  const excluded = [];
  for (const rec of hosted) {
    const key = `${rec.vendor}|${rec.product}|${rec.plan}`;
    const meta = PLAN_META[key];
    if (!meta) throw new Error(`no curation for plan ${key}`);
    if (meta.skip) {
      excluded.push({
        name: `${rec.product} ${rec.plan}`,
        reason: meta.skip,
        source: rec.price.url,
      });
      continue;
    }
    for (const split of meta.split ?? [null]) {
      const id = split?.id ?? meta.id;
      const planName = split?.plan ?? meta.plan ?? rec.plan;
      const { price, billing, priceRegion, salesLed } = planPrice(rec, meta, split);
      const seatsMeta = meta.seats;
      plans.push({
        id,
        vendor: vendorName(rec.vendor),
        product: rec.product,
        plan: planName,
        title: `${rec.product} ${planName}`,
        scope: meta.scope,
        salesLed,
        price,
        priceRegion,
        billing,
        seats: seatsMeta
          ? {
              min: seatsMeta.min,
              max: seatsMeta.max,
              source: seatsMeta.source,
              checked: SNAPSHOT,
              status: seatsMeta.status ?? 'sourced',
              note: seatsMeta.note,
            }
          : null,
        aiSeats: meta.aiSeats
          ? {
              max: meta.aiSeats.max,
              source: rec.price.url,
              checked: rec.price.checked,
              status: 'sourced',
              note: meta.aiSeats.note,
            }
          : null,
        extraUnknowns: [meta.usageBilled, meta.addOn ? `cost of ${meta.addOn}` : null].filter(
          Boolean,
        ),
        inherit: meta.inherit ?? null,
        entitlements: planEntitlements(rec, meta),
        limits: planLimits(rec, id),
        privacy: planPrivacy(rec, meta),
        policies: planPolicies(rec),
        platforms: rec.platforms ?? [],
        notes: rec.notes ?? null,
        start: { url: START[meta.start], kind: 'official' },
        affiliate: null,
        sources: rec.sources,
      });
    }
  }
  // Plans whose page says "same as <other plan>" carry that plan's entitlements, marked so.
  const byId = Object.fromEntries(plans.map((p) => [p.id, p]));
  const resolve = (p) => {
    if (!p.inherit) return p.entitlements;
    const parent = resolve(byId[p.inherit]);
    const own = new Set(p.entitlements.map((e) => e.key));
    const inherited = parent
      .filter((e) => !own.has(e.key))
      .map((e) => ({ ...e, note: `same as ${byId[p.inherit].title} per the plan page` }));
    return [...p.entitlements, ...inherited];
  };
  for (const p of plans) p.entitlements = resolve(p);
  for (const p of plans) delete p.inherit;
  return { plans, excluded };
}

// ---------------------------------------------------------------- API price sheets
const API_TIER = {
  'gpt-6.2-astra': ['flagship', 'current'],
  'gpt-6.2-sol': ['mid', 'current'],
  'gpt-6.1-terra': ['small', 'current'],
  'gpt-6-luna': ['small', 'current'],
  'gpt-5.6-luna': ['small', 'previous'],
  'gpt-5.5': ['flagship', 'previous'],
  'gpt-5.4-mini': ['small', 'previous'],
  'gpt-5.4-nano': ['small', 'previous'],
  'gpt-5-nano': ['small', 'legacy'],
  'claude-fable-5-2': ['flagship', 'current'],
  'claude-mythos-5-2': ['flagship', 'limited'],
  'claude-opus-5-5': ['mid', 'current'],
  'claude-sonnet-5-5': ['mid', 'current'],
  'claude-haiku-5-5': ['small', 'current'],
  'claude-haiku-4-5': ['small', 'legacy'],
  'gemini-4-carbon': ['flagship', 'current'],
  'gemini-4-neon': ['mid', 'current'],
  'gemini-4-hydrogen': ['mid', 'current'],
  'gemini-4-argon': ['flagship', 'deprecated'],
  'gemini-3.8-flash': ['small', 'current'],
  'gemini-3.6-flash': ['small', 'previous'],
  'gemini-3.5-flash-lite': ['small', 'current'],
  'gemini-3.1-flash-lite': ['small', 'previous'],
  'gemini-3.1-pro-preview': ['mid', 'previous'],
  'gemini-2.5-flash-lite': ['small', 'legacy'],
  'grok-4.7': ['flagship', 'current'],
  'grok-4.3': ['small', 'current'],
  'grok-4.20-0309-non-reasoning': ['small', 'current'],
  'mistral-large-4-0': ['flagship', 'current'],
  'mistral-small-4-0': ['small', 'current'],
  'ministral-3-14b': ['small', 'current'],
  'ministral-3-8b': ['small', 'current'],
  'ministral-3-3b': ['small', 'current'],
  'deepseek-flash': ['small', 'current'],
  'deepseek-v4-pro': ['flagship', 'current'],
  'amazon.nova-2-pro': ['flagship', 'preview'],
  'amazon.nova-premier': ['flagship', 'previous'],
  'amazon.nova-2-lite': ['small', 'current'],
  'amazon.nova-pro': ['mid', 'previous'],
  'amazon.nova-lite': ['small', 'previous'],
  'amazon.nova-micro': ['small', 'previous'],
  'command-a-plus': ['flagship', 'current'],
  'command-r': ['mid', 'current'],
  'command-r7b': ['small', 'current'],
  'command-r-plus-08-2024': ['mid', 'legacy'],
  command: ['mid', 'legacy'],
};

const API_DISPLAY = {
  openai: 'OpenAI',
  anthropic: 'Anthropic',
  google: 'Google',
  xai: 'xAI',
  mistral: 'Mistral AI',
  deepseek: 'DeepSeek',
  'amazon-nova': 'Amazon',
  cohere: 'Cohere',
};

// Display names exactly as the vendor's pricing or model page writes them (checked 2026-12-02).
// `page`: 'model' = OpenAI/xAI per-model docs page, 'source' = the model's card (Mistral), else
// the provider's pricing page. The research JSON only carries API ids.
const API_NAMES = {
  'gpt-6.2-astra': ['GPT-6.2 Astra', 'model'],
  'gpt-6.2-sol': ['GPT-6.2 Sol', 'model'],
  'gpt-6.1-terra': ['GPT-6.1 Terra', 'model'],
  'gpt-6-luna': ['GPT-6 Luna', 'model'],
  'gpt-5.6-luna': ['GPT-5.6 Luna', 'model'],
  'gpt-5.5': ['GPT-5.5', 'model'],
  'gpt-5.4-mini': ['GPT-5.4 mini', 'model'],
  'gpt-5.4-nano': ['GPT-5.4 nano', 'model'],
  'gpt-5-nano': ['GPT-5 nano', 'model'],
  'claude-fable-5-2': ['Claude Fable 5.2'],
  'claude-mythos-5-2': ['Claude Mythos 5.2'],
  'claude-opus-5-5': ['Claude Opus 5.5'],
  'claude-sonnet-5-5': ['Claude Sonnet 5.5'],
  'claude-haiku-5-5': ['Claude Haiku 5.5'],
  'claude-haiku-4-5': ['Claude Haiku 4.5'],
  'gemini-4-carbon': ['Gemini 4 Carbon'],
  'gemini-4-neon': ['Gemini 4 Neon'],
  'gemini-4-hydrogen': ['Gemini 4 Hydrogen'],
  'gemini-4-argon': ['Gemini 4 Argon'],
  'gemini-3.8-flash': ['Gemini 3.8 Flash'],
  'gemini-3.6-flash': ['Gemini 3.6 Flash'],
  'gemini-3.5-flash-lite': ['Gemini 3.5 Flash-Lite'],
  'gemini-3.1-flash-lite': ['Gemini 3.1 Flash-Lite'],
  'gemini-3.1-pro-preview': ['Gemini 3.1 Pro Preview'],
  'gemini-2.5-flash-lite': ['Gemini 2.5 Flash-Lite'],
  'grok-4.7': ['Grok 4.7', 'model'],
  'grok-4.3': ['Grok 4.3', 'model'],
  'grok-4.20-0309-non-reasoning': ['Grok 4.20 (Non-Reasoning)', 'model'],
  'mistral-large-4-0': ['Mistral Large 4', 'source'],
  'mistral-small-4-0': ['Mistral Small 4', 'source'],
  'ministral-3-14b': ['Ministral 3 (14B)', 'source'],
  'ministral-3-8b': ['Ministral 3 (8B)', 'source'],
  'ministral-3-3b': ['Ministral 3 (3B)', 'source'],
  'deepseek-flash': ['DeepSeek-V4.1-Flash-1017'],
  'deepseek-v4-pro': ['DeepSeek-V4-Pro-0813'],
  'amazon.nova-2-pro': ['Amazon Nova 2 Pro (Preview)'],
  'amazon.nova-premier': ['Amazon Nova Premier'],
  'amazon.nova-2-lite': ['Amazon Nova 2 Lite'],
  'amazon.nova-pro': ['Amazon Nova Pro'],
  'amazon.nova-lite': ['Amazon Nova Lite'],
  'amazon.nova-micro': ['Amazon Nova Micro'],
  'command-a-plus': ['Command A+'],
  'command-r': ['Command R'],
  'command-r7b': ['Command R7B'],
  'command-r-plus-08-2024': ['Command R+ 08-2024'],
  command: ['Command'],
};
const MODEL_PAGE = {
  openai: (id) => `https://developers.openai.com/api/docs/models/${id}`,
  xai: (id) => `https://docs.x.ai/developers/models/${id}`,
};

function apiName(provider, modelId, cardSource, pricingUrl) {
  const entry = API_NAMES[modelId];
  if (!entry) throw new Error(`no display name for API model ${modelId}`);
  const [name, page] = entry;
  const url =
    page === 'model' ? MODEL_PAGE[provider](modelId) : page === 'source' ? cardSource : pricingUrl;
  return { name, nameSource: { url, checked: SNAPSHOT } };
}

function splitModelId(raw) {
  const m = /^(\S+)(?:\s+\((.+)\))?$/.exec(raw.trim());
  return { modelId: m[1], qualifier: m[2] ?? null };
}

function buildApi() {
  const providers = [];
  const models = [];
  for (const p of apiPrices.providers) {
    const isAws = p.provider === 'amazon-nova';
    const rateSource = isAws ? p.machine_readable : p.pricing_url;
    const modifiers = Object.entries(p.modifiers ?? {}).map(([key, value]) => ({
      key,
      value: typeof value === 'string' ? value : JSON.stringify(value),
      source: p.pricing_url,
      checked: p.checked,
      status: 'sourced',
    }));
    providers.push({
      id: p.provider,
      name: p.name,
      vendor: API_DISPLAY[p.provider],
      pricingUrl: p.pricing_url,
      machineReadable: p.machine_readable ?? null,
      region: p.region ?? null,
      checked: p.checked,
      modifiers,
    });
    for (const m of p.models) {
      const { modelId, qualifier } = splitModelId(m.id);
      const [tier, status] =
        API_TIER[modelId] ??
        (() => {
          throw new Error(`no tier for API model ${modelId}`);
        })();
      const src = m.source ?? rateSource;
      const unit = { unit: PER_M };
      const conflict = m.conflict ? { note: `source conflict: ${m.conflict}` } : {};
      let cached = fact(num(m.cached_input), src, p.checked, 'sourced', unit);
      if (num(m.cached_input) == null && isAws && /nova-2/.test(modelId) && num(m.input) != null) {
        cached = fact(round(m.input * 0.25), p.pricing_url, p.checked, 'inferred', {
          unit: PER_M,
          note: 'derived: pricing page says cache reads cost 75% less than the on-demand input price',
        });
      }
      const lc = m.long_context
        ? {
            thresholdInputTokens: m.long_context.threshold_input_tokens,
            compare: p.provider === 'xai' ? 'gte' : 'gt',
            appliesTo: 'whole request',
            input: fact(num(m.long_context.input), src, p.checked, 'sourced', unit),
            cachedInput: fact(num(m.long_context.cached_input), src, p.checked, 'sourced', unit),
            output: fact(num(m.long_context.output), src, p.checked, 'sourced', unit),
            note:
              m.long_context.note ??
              (typeof p.modifiers?.long_context === 'string'
                ? p.modifiers.long_context
                : undefined),
          }
        : null;
      const cacheWrites = [];
      for (const [k, label] of [
        ['cache_write_5m', '5-minute cache write'],
        ['cache_write_1h', '1-hour cache write'],
        ['cache_write_30m', '30-minute cache write'],
        ['cache_write_12h', '12-hour cache write'],
      ]) {
        if (num(m[k]) != null)
          cacheWrites.push({ label, ...fact(m[k], src, p.checked, 'sourced', unit) });
      }
      let cacheStorage =
        num(m.cache_storage_per_1m_tokens_hour) != null
          ? fact(m.cache_storage_per_1m_tokens_hour, src, p.checked, 'sourced', {
              unit: 'USD per 1M tokens per hour',
            })
          : null;
      if (modelId === 'gemini-3.6-flash') {
        // Spot-check: the pricing page lists a storage price for 3.6 Flash too.
        cacheStorage = fact(0.5, src, SNAPSHOT, 'sourced', {
          unit: 'USD per 1M tokens per hour',
          note: '$1.00 from 2027-01-01',
        });
      }
      models.push({
        id: `${p.provider}:${modelId}`,
        modelId,
        ...apiName(p.provider, modelId, m.source, p.pricing_url),
        qualifier,
        provider: p.provider,
        vendor: API_DISPLAY[p.provider],
        tier,
        tierNote: m.tier,
        status,
        rates: {
          input: fact(num(m.input), src, p.checked, 'sourced', { ...unit, ...conflict }),
          cachedInput: cached,
          output: fact(num(m.output), src, p.checked, 'sourced', { ...unit, ...conflict }),
        },
        cacheWrites,
        cacheStorage,
        longContext: lc,
        batch: m.batch
          ? {
              input: fact(num(m.batch.input), src, p.checked, 'sourced', unit),
              output: fact(num(m.batch.output), src, p.checked, 'sourced', unit),
            }
          : null,
        offPeak: m.off_peak
          ? {
              input: fact(num(m.off_peak.input), src, p.checked, 'sourced', unit),
              cachedInput: fact(num(m.off_peak.cached_input), src, p.checked, 'sourced', unit),
              output: fact(num(m.off_peak.output), src, p.checked, 'sourced', unit),
              note: p.modifiers?.off_peak,
            }
          : null,
        priceChange: m.price_change
          ? {
              effective: m.price_change.effective,
              input: fact(num(m.price_change.input), src, p.checked, 'sourced', unit),
              cachedInput: fact(num(m.price_change.cached_input), src, p.checked, 'sourced', unit),
              output: fact(num(m.price_change.output), src, p.checked, 'sourced', unit),
            }
          : null,
        regionalRates: m.geo_or_in_region
          ? {
              input: fact(num(m.geo_or_in_region.input), src, p.checked, 'sourced', unit),
              output: fact(num(m.geo_or_in_region.output), src, p.checked, 'sourced', unit),
              note: 'Geo cross-region / in-region rows; the main rates are Global cross-region inference',
            }
          : null,
        pricingScope: m.pricing_scope ?? (isAws ? 'Global cross-region inference' : null),
        contextLimit: fact(num(m.context_window), m.context_source ?? src, p.checked, 'sourced', {
          unit: 'tokens',
        }),
        maxOutput: fact(
          num(m.max_output) ?? (typeof m.max_output === 'string' ? m.max_output : null),
          m.context_source ?? src,
          p.checked,
          'sourced',
          { unit: 'tokens' },
        ),
        concurrencyLimit:
          num(m.concurrency_limit) != null
            ? fact(m.concurrency_limit, src, p.checked, 'sourced', { unit: 'requests' })
            : null,
        notes: [m.notes, m.price_note].filter(Boolean),
        start: { url: p.pricing_url, kind: 'official' },
        affiliate: null,
      });
    }
  }
  return { providers, models };
}

// ---------------------------------------------------------------- open-model endpoints
// Provider-page model names → Hugging Face repo id. Null: no open-weights repo found on the
// HF router; the endpoint is kept and recorded by name.
const OPEN_ALIASES = {
  'glm-5.3': 'zai-org/GLM-5.3',
  'glm 5.3': 'zai-org/GLM-5.3',
  'glm-5.3-flash': 'zai-org/GLM-5.3-Flash',
  'glm 5.3 flash': 'zai-org/GLM-5.3-Flash',
  'glm-5.2': 'zai-org/GLM-5.2',
  'glm-5.4': null,
  'glm-4.7': 'zai-org/GLM-4.7',
  'deepseek v4.1 flash 1017': 'deepseek-ai/DeepSeek-V4.1-Flash-1017',
  'deepseek-v4.1-flash-1017': 'deepseek-ai/DeepSeek-V4.1-Flash-1017',
  'deepseek v4.1 flash': 'deepseek-ai/DeepSeek-V4.1-Flash',
  'deepseek v4 pro 0813': 'deepseek-ai/DeepSeek-V4-Pro-0813',
  'deepseek-v4-pro-0813': 'deepseek-ai/DeepSeek-V4-Pro-0813',
  'deepseek-v4-flash': 'deepseek-ai/DeepSeek-V4-Flash',
  'deepseek-v4-flash-0731': 'deepseek-ai/DeepSeek-V4-Flash-0731',
  'deepseek-v3.2': 'deepseek-ai/DeepSeek-V3.2',
  'kimi k3.1 pro': 'moonshotai/Kimi-K3.1-Pro',
  'kimi-k3.1-pro': 'moonshotai/Kimi-K3.1-Pro',
  'kimi k3': 'moonshotai/Kimi-K3',
  'kimi-k3': 'moonshotai/Kimi-K3',
  'kimi-k2.6': 'moonshotai/Kimi-K2.6',
  'qwen4 max': null,
  'qwen 4 max': null,
  'qwen 3.8 max': null,
  'qwen3.8 flash': null,
  'qwen3.7-max': null,
  'qwen3.7-plus': null,
  'qwen3.6-plus': null,
  'qwen3.5 9b': 'Qwen/Qwen3.5-9B',
  'qwen3.5-9b': 'Qwen/Qwen3.5-9B',
  'qwen3.8-27b': 'Qwen/Qwen3.8-27B',
  'qwen 3.8 27b': 'Qwen/Qwen3.8-27B',
  'qwen/qwen3.8-27b': 'Qwen/Qwen3.8-27B',
  'qwen3.6-35b-a3b': 'Qwen/Qwen3.6-35B-A3B',
  'qwen3.6-27b': 'Qwen/Qwen3.6-27B',
  'qwen3.5-397b-a17b': 'Qwen/Qwen3.5-397B-A17B',
  'gpt-oss-120b': 'openai/gpt-oss-120b',
  'gpt oss 120b': 'openai/gpt-oss-120b',
  'openai gpt oss 120b': 'openai/gpt-oss-120b',
  'openai/gpt-oss-120b': 'openai/gpt-oss-120b',
  'openai/gpt-oss-20b': 'openai/gpt-oss-20b',
  'minimax m3.1 flash': 'MiniMaxAI/MiniMax-M3.1-Flash',
  'minimax m3': 'MiniMaxAI/MiniMax-M3',
  'nvidia nemotron 3.5 super vl': 'nvidia/NVIDIA-Nemotron-3.5-Super-VL-120B-A12B-BF16',
  'nvidia nemotron 3 ultra': 'nvidia/NVIDIA-Nemotron-3-Ultra-550B-A55B-BF16',
  'nvidia nemotron 3.5 lightning 30b a3b': 'nvidia/NVIDIA-Nemotron-3.5-Lightning-30B-A3B-BF16',
  'nvidia-nemotron-3-super-120b-a12b': 'nvidia/NVIDIA-Nemotron-3-Super-120B-A12B-FP8',
  'llama-3.3-70b-versatile': 'meta-llama/Llama-3.3-70B-Instruct',
  'llama-3.3-70b-instruct': 'meta-llama/Llama-3.3-70B-Instruct',
  'llama-3.1-8b-instant': 'meta-llama/Llama-3.1-8B-Instruct',
  'meta-llama-3.1-8b-instruct': 'meta-llama/Llama-3.1-8B-Instruct',
  'llama-4-scout-17b-16e': 'meta-llama/Llama-4-Scout-17B-16E-Instruct',
  'gemma-4-31b-it': 'google/gemma-4-31B-it',
  'gemma-4-26b-a4b-it': 'google/gemma-4-26B-A4B-it',
  'gemma-3-27b-it': 'google/gemma-3-27b-it',
  'mistral-small-3.2-24b-instruct-2506': 'mistralai/Mistral-Small-3.2-24B-Instruct-2506',
};
// Name suffixes that mark a separately priced endpoint of the same model.
const VARIANT_SUFFIX = [
  [/\s*\((preview|enterprise)\)\s*$/i, null],
  [/[\s-]+fast$/i, 'fast'],
  [/-turbo$/i, 'turbo'],
];

// `siblings`: lower-cased names listed on the same page. A suffix only marks a variant when
// the page also lists the plain model; otherwise it is just that provider's name for it.
function parseOpenName(raw, siblings) {
  let name = raw.trim();
  let variant = null;
  const flags = [];
  for (const [re, v] of VARIANT_SUFFIX) {
    const m = re.exec(name);
    if (m) {
      if (v) variant = v;
      else flags.push(m[1].toLowerCase());
      name = name.slice(0, m.index).trim();
    }
  }
  if (variant && !siblings.has(name.toLowerCase())) variant = null;
  return { name, variant, flags };
}

const HF_PROVIDER_ID = { fireworks: 'fireworks-ai' };
const OWN_POLICY = {
  fireworks: { zeroRetention: true, kind: 'own' },
  groq: { zeroRetention: true, kind: 'own' },
  deepinfra: { zeroRetention: true, kind: 'own' },
};

const catalogByRepo = new Map(catalog.models.map((m) => [m.repo.toLowerCase(), m]));
const slugOf = (s) =>
  s
    .toLowerCase()
    .replace(/^[^/]+\//, '')
    .replace(/[^a-z0-9.]+/g, '-')
    .replace(/^-|-$/g, '');

function modelRef(hfId, nameAsListed) {
  const cat = hfId ? catalogByRepo.get(hfId.toLowerCase()) : null;
  return {
    openModelId: cat ? cat.id : slugOf(hfId ?? nameAsListed),
    catalogId: cat?.id ?? null,
    hfId: hfId ?? null,
    name: hfId ? hfId.split('/')[1] : nameAsListed,
  };
}

// Endpoint records are stored compactly: numbers plus a field → source-key map (`src`), keys
// resolving through the file's `sources` table to { url, checked, label }. offers.js expands
// them into full facts.
function buildEndpoints() {
  const checked = SNAPSHOT;
  const sources = {
    hf: { url: HF_ROUTER, checked, label: 'Hugging Face router model list' },
    'hf-security': {
      url: HF_SECURITY,
      checked,
      label: 'Hugging Face Inference Providers security',
    },
    'hf-pricing': { url: HF_PRICING, checked, label: 'Hugging Face Inference Providers pricing' },
  };
  const hfIndex = new Map();
  for (const m of hfRouter.data) {
    for (const pr of m.providers) {
      if (pr.status !== 'live') continue;
      hfIndex.set(`${pr.provider}|${m.id.toLowerCase()}`, { model: m, pr });
    }
  }
  const endpoints = [];
  const providers = {};
  const unmatchedNames = new Set();
  const usedHf = new Set();
  const pageProviders = openProviders.providers.filter(
    (p) =>
      Array.isArray(p.models) &&
      p.models.length > 0 &&
      p.id !== 'openrouter' &&
      p.id !== 'huggingface',
  );

  // Retention/training policy per provider, from its own pages only.
  const providerEntry = (id, name, pricingKey) => {
    if (providers[id]) return providers[id];
    const page = openProviders.providers.find((p) => p.id === id);
    let policy = null;
    if (OWN_POLICY[id] && page?.data_policy?.source) {
      const key = `${id}-policy`;
      sources[key] = {
        url: page.data_policy.source,
        checked: page.checked,
        label: `${page.name} data handling`,
      };
      policy = {
        zeroRetention: true,
        noTraining: true,
        noTrainingStatus: 'inferred',
        noTrainingNote:
          'not stored by default, so not available for training; training is not addressed explicitly',
        summary: page.data_policy.summary,
        src: key,
      };
    }
    providers[id] = { id, name, pricing: pricingKey, policy, note: page?.note ?? null };
    return providers[id];
  };

  // 1) Provider pages (official, first).
  for (const p of pageProviders) {
    sources[p.id] = { url: p.pricing_url, checked: p.checked, label: `${p.name} pricing` };
    providerEntry(p.id, p.name, p.id);
    const siblings = new Set(p.models.map((r) => String(r.model).trim().toLowerCase()));
    for (const row of p.models) {
      const { name, variant, flags } = parseOpenName(row.model, siblings);
      const key = name.toLowerCase();
      if (!(key in OPEN_ALIASES))
        throw new Error(`no alias for open model '${row.model}' (${p.id})`);
      const hfId = OPEN_ALIASES[key];
      if (!hfId) unmatchedNames.add(name);
      const ref = modelRef(hfId, name);
      const hfProv = HF_PROVIDER_ID[p.id] ?? p.id;
      const hfKey = hfId ? `${hfProv}|${hfId.toLowerCase()}` : null;
      const hf = hfKey && !variant ? hfIndex.get(hfKey) : null;
      if (hf) usedHf.add(hfKey);
      const variants = [];
      for (const [k, label] of [
        ['priority', 'priority'],
        ['spot', 'spot (best effort)'],
        ['promo', 'promotion'],
      ]) {
        if (Array.isArray(row[k])) {
          const [vin, vcached, vout] = row[k];
          variants.push({ kind: k, label, in: num(vin), cachedIn: num(vcached), out: num(vout) });
        }
      }
      const ctxPage = row.context;
      const ctx = hf?.pr.context_length
        ? { value: hf.pr.context_length, src: 'hf' }
        : {
            value:
              num(ctxPage) ??
              (typeof ctxPage === 'string' ? Number.parseFloat(ctxPage) * 1000 : null),
            src: p.id,
            note: typeof ctxPage === 'string' ? `listed as '${ctxPage}'` : undefined,
          };
      const claimed =
        row.speed_tps == null
          ? null
          : typeof row.speed_tps === 'number'
            ? row.speed_tps
            : Number(String(row.speed_tps).replace(/[~,]/g, ''));
      endpoints.push({
        id: `${p.id}:${ref.openModelId}${variant ? `:${variant}` : ''}`,
        provider: p.id,
        model: { ...ref, listedAs: row.model },
        variant,
        flags,
        via: hf ? ['direct', 'hf-router'] : ['direct'],
        in: num(row.input),
        cachedIn: num(row.cached_input),
        out: num(row.output),
        priceStatus: /unverified/.test(row.note ?? '') ? 'inferred' : 'sourced',
        priceNote: [row.price_note, row.note].filter(Boolean).join('; ') || undefined,
        variants,
        quantization: hf?.pr.quantization ?? null,
        contextLimit: ctx.value,
        contextNote: ctx.note,
        measured:
          hf && (hf.pr.first_token_latency_ms != null || hf.pr.throughput != null)
            ? { ttftMs: num(hf.pr.first_token_latency_ms), tps: num(hf.pr.throughput) }
            : null,
        claimedTps: claimed,
        hfRouterPrice: hf?.pr.pricing
          ? { in: num(hf.pr.pricing.input), out: num(hf.pr.pricing.output) }
          : null,
        src: {
          price: p.id,
          quantization: 'hf',
          context: ctx.src,
          measured: 'hf',
          claimed: p.id,
          start: p.id,
        },
      });
    }
  }

  // 2) Hugging Face router endpoints not already covered by a provider page.
  for (const m of hfRouter.data) {
    for (const pr of m.providers) {
      if (pr.status !== 'live') continue;
      const k = `${pr.provider}|${m.id.toLowerCase()}`;
      if (usedHf.has(k)) continue;
      const ref = modelRef(m.id, m.id);
      const pageId =
        Object.entries(HF_PROVIDER_ID).find(([, v]) => v === pr.provider)?.[0] ?? pr.provider;
      providerEntry(pageId, pr.provider_name, 'hf');
      endpoints.push({
        id: `${pageId}:${ref.openModelId}:hf`,
        provider: pageId,
        model: { ...ref, listedAs: m.id },
        variant: null,
        flags: [],
        via: ['hf-router'],
        in: num(pr.pricing?.input),
        cachedIn: num(pr.pricing?.input_cache_read),
        out: num(pr.pricing?.output),
        priceStatus: 'sourced',
        variants: [],
        quantization: pr.quantization ?? null,
        contextLimit: num(pr.context_length),
        measured:
          pr.first_token_latency_ms != null || pr.throughput != null
            ? { ttftMs: num(pr.first_token_latency_ms), tps: num(pr.throughput) }
            : null,
        claimedTps: null,
        hfRouterPrice: null,
        src: {
          price: 'hf',
          quantization: 'hf',
          context: 'hf',
          measured: 'hf',
          start: 'hf-pricing',
        },
      });
    }
  }

  const models = new Map();
  for (const e of endpoints) {
    const { openModelId, catalogId, hfId, name } = e.model;
    const m = models.get(openModelId) ?? { openModelId, catalogId, hfId, name, endpoints: 0 };
    m.endpoints += 1;
    models.set(openModelId, m);
  }
  const catalogIds = new Set(catalog.models.map((m) => m.id));
  return {
    sources,
    providers: Object.values(providers),
    models: [...models.values()].sort((a, b) => a.openModelId.localeCompare(b.openModelId)),
    endpoints,
    unmatched: {
      noOpenWeightsRepo: [...unmatchedNames].sort(),
      notInCatalog: [...models.values()]
        .filter((m) => !m.catalogId)
        .map((m) => m.name)
        .sort(),
      catalogWithoutEndpoints: [...catalogIds].filter((id) => !models.has(id)).sort(),
    },
  };
}

// ---------------------------------------------------------------- GPU rentals
const GPU_CLASSES = [
  [/gb200/, 'gb200', 'GB200', 192],
  [/gh200/, 'gh200-96gb', 'GH200 96GB', 96],
  [/b300/, 'b300', 'B300', 288],
  [/b200/, 'b200', 'B200', 180],
  [/h200.*nvl/, 'h200-nvl-143gb', 'H200 NVL 143GB', 143],
  [/h200/, 'h200-141gb', 'H200 141GB', 141],
  [/h100.*nvl/, 'h100-nvl-94gb', 'H100 NVL 94GB', 94],
  [/h100/, 'h100-80gb', 'H100 80GB', 80],
  [/a100.*40/, 'a100-40gb', 'A100 40GB', 40],
  [/a100/, 'a100-80gb', 'A100 80GB', 80],
  [/l40s/, 'l40s-48gb', 'L40S 48GB', 48],
  [/l40/, 'l40-48gb', 'L40 48GB', 48],
  [/\bl4\b/, 'l4-24gb', 'L4 24GB', 24],
  [/rtx ?pro ?6000|rtxpro6000/, 'rtx-pro-6000-96gb', 'RTX PRO 6000 96GB', 96],
  [/6000 ?ada/, 'rtx-6000-ada-48gb', 'RTX 6000 Ada 48GB', 48],
  [/a6000/, 'rtx-a6000-48gb', 'RTX A6000 48GB', 48],
  [/5090/, 'rtx-5090-32gb', 'RTX 5090 32GB', 32],
  [/4090/, 'rtx-4090-24gb', 'RTX 4090 24GB', 24],
  [/3090/, 'rtx-3090-24gb', 'RTX 3090 24GB', 24],
  [/mi300x/, 'mi300x-192gb', 'MI300X 192GB', 192],
  [/mi350x/, 'mi350x-288gb', 'MI350X 288GB', 288],
  [/\ba10\b/, 'a10-24gb', 'A10 24GB', 24],
  [/v100/, 'v100-16gb', 'V100 16GB', 16],
];
const CATALOG_HW = {
  'rtx-5090-32gb': ['desktop5090'],
  'rtx-4090-24gb': ['desktop4090'],
  'rtx-pro-6000-96gb': ['pro6000', 'rtxproserver'],
};

function gpuClass(text) {
  const t = String(text).toLowerCase();
  const hit = GPU_CLASSES.find(([re]) => re.test(t));
  return hit ? { gpu: hit[1], gpuLabel: hit[2], vramGb: hit[3] } : null;
}

// pricing_model text → commitment + term.
function commitmentOf(provider, model) {
  const m = String(model);
  if (/serverless/.test(m)) return ['serverless', 'serverless worker, billed while running'];
  if (/spot|interruptible|preemptible|low_priority/.test(m)) {
    return [
      'spot',
      /low_priority/.test(m)
        ? 'low priority (can be evicted)'
        : 'spot / preemptible (can be interrupted)',
    ];
  }
  if (/dws_flex_start/.test(m)) return ['flex', 'DWS Flex-start (queued start)'];
  if (/dws_calendar/.test(m)) return ['reserved', 'DWS Calendar mode (fixed future window)'];
  if (/^cud_1y|resource_cud_1y/.test(m)) return ['reserved', '1-year committed use'];
  if (/^cud_3y|resource_cud_3y/.test(m)) return ['reserved', '3-year committed use'];
  if (/flex_cud_1y/.test(m)) return ['reserved', '1-year flexible committed use'];
  if (/flex_cud_3y/.test(m)) return ['reserved', '3-year flexible committed use'];
  if (/reserved_1year/.test(m)) return ['reserved', '1-year reservation'];
  if (/reserved_3years/.test(m)) return ['reserved', '3-year reservation'];
  if (/reserved_5years/.test(m)) return ['reserved', '5-year reservation'];
  if (/1-click cluster/.test(m)) return ['reserved', '1-Click Cluster, 2 weeks to 1 year'];
  if (/secure_cloud/.test(m)) return ['on_demand', 'Secure Cloud, on demand'];
  if (/community_cloud/.test(m))
    return ['on_demand', 'Community Cloud (third-party hosts), on demand'];
  if (/^on.demand|cheapest_live/.test(m))
    return ['on_demand', provider === 'spheron' ? 'cheapest live on-demand rate' : 'on demand'];
  return null;
}

function buildRentals() {
  const rentals = [];
  const excluded = [];
  const providers = [];
  for (const p of gpuRental.providers) {
    if (p.id === 'vast') {
      excluded.push({
        name: 'Vast.ai marketplace (all rows)',
        reason:
          'Vast.ai Terms prohibit automated retrieval to compile a database without written permission',
        source: 'https://vast.ai/pricing',
      });
      continue;
    }
    if (p.id === 'cohere-model-vault') {
      excluded.push({
        name: 'Cohere Model Vault',
        reason:
          'managed hosting of Cohere models, not compute the user operates; out of rented_gpu scope',
        source: p.pricing_url,
      });
      continue;
    }
    const isApi = p.id === 'aws' || p.id === 'azure';
    const source = isApi ? p.machine_readable : p.pricing_url;
    providers.push({
      id: p.id,
      name: p.name,
      pricingUrl: p.pricing_url,
      machineReadable: p.machine_readable ?? null,
      checked: p.checked,
      billing: p.billing ?? null,
      note: p.note ?? null,
    });
    const regionDefault = p.id === 'aws' ? 'us-east-1' : p.id === 'gcp' ? 'us-central1' : null;
    const push = (row, override = {}) => {
      const cls = gpuClass(row.gpu);
      if (!cls) throw new Error(`unknown GPU '${row.gpu}' (${p.id})`);
      const c = override.commitment
        ? [override.commitment, override.term]
        : commitmentOf(p.id, row.pricing_model);
      if (!c) throw new Error(`unknown pricing model '${row.pricing_model}' (${p.id})`);
      const perGpu = num(override.perGpu ?? row.usd_per_gpu_hour);
      const perInstanceRow = num(override.instance ?? row.usd_per_instance_hour);
      let gpusPerUnit = num(row.gpus);
      let billing = perInstanceRow != null ? 'per_instance' : 'per_gpu';
      let minGpus = 1;
      let unitStatus = 'sourced';
      const unknowns = [];
      const notes = [];
      if (p.id === 'lambda') {
        const n =
          /on_demand_(\d+)x/.exec(row.pricing_model)?.[1] ??
          /, (\d+)\+? GPUs/.exec(row.pricing_model)?.[1];
        gpusPerUnit = Number(n ?? 1);
        billing = 'per_gpu';
        if (/1-click/.test(row.pricing_model)) {
          minGpus = gpusPerUnit;
          gpusPerUnit = 1;
          notes.push(`cluster of at least ${minGpus} GPUs`);
        }
      }
      if (p.id === 'coreweave') {
        notes.push(
          "the page also lists an 'Inference single GPU price' (instance price / 8); renting a single GPU was not checked",
        );
      }
      if (p.id === 'together-gpu-clusters') unknowns.push('minimum cluster size');
      if (p.id === 'spheron')
        notes.push(
          'marketplace: cheapest live offer at capture time; per-minute billing after a 20-minute minimum',
        );
      if (p.id === 'nebius' && c[0] === 'spot')
        notes.push("preemptible 'from' price; dynamic, can change every 15 minutes");
      if (/'from'/.test(row.pricing_model)) notes.push("listed as a 'from' price");
      if (row.gpu_count_note) {
        unitStatus = 'inferred';
        notes.push(row.gpu_count_note);
      }
      if (row.note) notes.push(row.note);
      gpusPerUnit ??= 1;
      const instanceHour =
        perInstanceRow ??
        (gpusPerUnit > 1 && perGpu != null ? round(perGpu * gpusPerUnit, 4) : perGpu);
      const id = `${p.id}:${row.instance_type ?? cls.gpu}:${row.pricing_model}`.replace(
        /\s+/g,
        '-',
      );
      // Record-level source/checked cover every number in the record; `status` lists the
      // fields that are not plainly sourced.
      const status = {};
      if (unitStatus !== 'sourced') status.gpusPerUnit = unitStatus;
      rentals.push({
        id,
        provider: p.id,
        sku: row.instance_type ?? row.gpu,
        gpu: cls.gpu,
        gpuLabel: row.gpu,
        vramGb: num(row.vram_gb) ?? num(Number(/(\d+)\s*gi?b/i.exec(row.gpu)?.[1])) ?? cls.vramGb,
        gpusPerUnit,
        minGpus,
        billing,
        commitment: c[0],
        term: c[1],
        perGpuHour: perGpu ?? (instanceHour != null ? round(instanceHour / gpusPerUnit, 4) : null),
        instanceHour,
        derived:
          perGpu == null
            ? 'perGpuHour'
            : perInstanceRow == null && gpusPerUnit > 1
              ? 'instanceHour'
              : null,
        region: row.region ?? regionDefault,
        notes,
        unknowns,
        status,
        source,
        checked: p.checked,
      });
    };
    for (const row of p.rows) {
      if (row.usd_per_gpu_hour == null && row.usd_per_instance_hour == null) {
        excluded.push({
          name: [`${p.name}:`, row.instance_type, row.gpu, row.pricing_model]
            .filter(Boolean)
            .join(' '),
          reason: row.note ?? 'no published price',
          source: p.pricing_url,
        });
        continue;
      }
      if (/placeholder/.test(row.note ?? '')) {
        excluded.push({
          name: `${p.name}: ${row.gpu} ${row.pricing_model}`,
          reason: 'API value of exactly 0.50 looks like a placeholder',
          source,
        });
        continue;
      }
      if (/Spot meter equal to on-demand/.test(row.note ?? '')) {
        excluded.push({
          name: `${p.name}: ${row.instance_type} ${row.pricing_model}`,
          reason: 'API spot price equals on-demand; unverified',
          source,
        });
        continue;
      }
      if (/last known/.test(row.pricing_model)) {
        excluded.push({
          name: `${p.name}: ${row.gpu}`,
          reason: `stale (${row.pricing_model})`,
          source,
        });
        continue;
      }
      push(row);
      if (num(row.spot) != null)
        push(row, { commitment: 'spot', term: 'spot (can be interrupted)', perGpu: row.spot });
      if (num(row.preemptible_from) != null)
        push(row, { commitment: 'spot', term: 'preemptible', perGpu: row.preemptible_from });
      if (num(row.preemptible) != null)
        push(row, { commitment: 'spot', term: 'preemptible', perGpu: row.preemptible });
      if (num(row.reserved_3_30d) != null)
        push(row, {
          commitment: 'reserved',
          term: 'reserved 3–30 days',
          perGpu: row.reserved_3_30d,
        });
      if (num(row.reserved_31_90d) != null)
        push(row, {
          commitment: 'reserved',
          term: 'reserved 31–90 days',
          perGpu: row.reserved_31_90d,
        });
    }
  }
  // Variant rows must not collide on id.
  const seen = new Map();
  for (const r of rentals) {
    const n = seen.get(r.id) ?? 0;
    seen.set(r.id, n + 1);
    if (n) r.id = `${r.id}:${r.commitment}-${n}`;
  }
  // Distinct GPUs with offers, in classifier order (offers.js matches names with `pattern`);
  // vramGb is the smallest any offer lists, for conservative sizing.
  const gpus = [];
  for (const [re, key, label] of GPU_CLASSES) {
    const rows = rentals.filter((r) => r.gpu === key);
    if (!rows.length) continue;
    gpus.push({
      gpu: key,
      label,
      pattern: re.source,
      vramGb: Math.min(...rows.map((r) => r.vramGb)),
      catalogHardware: CATALOG_HW[key] ?? [],
    });
  }
  return { providers, rentals, excluded, gpus };
}

// ---------------------------------------------------------------- write
const RIGHTS_COMMON =
  'Facts copied from the providers’ own published pages or official price APIs, with attribution; list prices as of the checked date; no endorsement implied.';
const header = (extra) => ({ snapshot: SNAPSHOT, market: 'US', currency: 'USD', ...extra });

const { plans, excluded: planExcluded } = buildPlans();
const api = buildApi();
const ep = buildEndpoints();
const rent = buildRentals();

const files = {
  'plans.json': {
    ...header({
      rights: `${RIGHTS_COMMON} Official vendor pricing, help-center and privacy pages only.`,
      research: 'hosted-plans.json',
      excluded: planExcluded,
    }),
    plans,
  },
  'api.json': {
    ...header({
      rights: `${RIGHTS_COMMON} Amazon Nova prices come from the AWS Price List API (bedrock.json), not the AWS website.`,
      research: 'api-prices.json',
      unit: PER_M,
      fieldsNote:
        'input = uncached input; cachedInput = cache read; output includes reasoning tokens where the provider says so; batch, off-peak and regional rates are informational and never applied by default',
    }),
    providers: api.providers,
    models: api.models,
  },
  'endpoints.json': {
    ...header({
      rights: `${RIGHTS_COMMON} Provider pages (Together, Fireworks, Groq, Cerebras, DeepInfra, Baseten) plus the Hugging Face router model list (attributed; HF passes provider prices through without markup). No OpenRouter-derived rows or flags (including its zero-data-retention list).`,
      research: 'open-model-providers.json (providers[] only), hf-router-models.json',
      unit: PER_M,
      excluded: [
        {
          name: 'OpenRouter snapshot (352 endpoints) and ZDR flags',
          reason: 'OpenRouter ToS forbid automated copying; permission not obtained',
          source: 'https://openrouter.ai/pricing',
        },
        {
          name: 'Nebius Token Factory price page',
          reason: 'JavaScript/login-gated; Nebius endpoints come only via the HF router',
          source: 'https://nebius.com/token-factory/prices',
        },
      ],
      unmatched: ep.unmatched,
    }),
    sources: ep.sources,
    providers: ep.providers,
    models: ep.models,
    endpoints: ep.endpoints,
  },
  'rentals.json': {
    ...header({
      rights: `${RIGHTS_COMMON} AWS EC2 and Azure prices come from their price APIs; Runpod from its GraphQL API; no Vast.ai data.`,
      research: 'gpu-rental.json',
      unit: 'USD per GPU-hour or per instance-hour',
      notes: [
        'Prices exclude tax, storage and data transfer unless the provider bundles them.',
        'Hyperscaler multi-GPU VMs bundle CPU, RAM and NVMe; their per-GPU figure is the instance price divided by GPU count.',
        'Marketplace prices (Spheron, Runpod community cloud) are snapshots: show them as "from $X, as of <date>".',
      ],
      excluded: rent.excluded,
    }),
    gpus: rent.gpus,
    providers: rent.providers,
    rentals: rent.rentals,
  },
};
for (const [name, body] of Object.entries(files)) {
  writeFileSync(join(here, name), `${JSON.stringify(body, null, 2)}\n`);
}
console.log(
  `plans ${plans.length}, api models ${api.models.length}, endpoints ${ep.endpoints.length} (${ep.models.length} models), rentals ${rent.rentals.length}`,
);
