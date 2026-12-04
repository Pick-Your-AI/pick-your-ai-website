// Builds the offer files from the research snapshot: plans, api, endpoints and rentals (phase 2)
// plus team-admin, compliance, onprem, facility and checklists (phase 3, from <research dir>/phase3).
// Run: node demo/voice-builder/offers/import.mjs --from <research dir>
// The research dir holds hosted-plans.json, api-prices.json, open-model-providers.json,
// gpu-rental.json and hf-router-models.json (a saved GET of https://router.huggingface.co/v1/models).
// Rights: Vast.ai rows from the research scrape and every OpenRouter-derived value are dropped
// here, never published. Vast.ai offers reach rentals.json only through United Compute (CC BY 4.0,
// offers/refresh.mjs); a re-import keeps the United Compute rows already in rentals.json.
// Spot-check corrections (offers/SPOTCHECK.md) are applied in CORRECTIONS below.
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import catalog from '../catalog.json' with { type: 'json' };
import { mergeRentals } from './sources.js';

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

// Wording fixes applied to the phase 3 files' text on every import (QA 2026-12-03): no file
// names in buyer text, the vendor's own company name as its DPA page writes it (checked
// 2026-12-03: spacexsi.com/legal/data-processing-addendum, "SpaceX Super Intelligence Data
// Processing Addendum"), and a pricing-table cell restated as a sentence.
const TEXT_FIXES = [
  [/\s*\(see compliance\.json\)/g, ''],
  [/;\s*see [\w-]+\.json [^.;]*\./g, '.'],
  [/\(Mistral, SpaceXSI\)/g, '(for example Mistral, and SpaceX Super Intelligence for Grok)'],
  [/^SpaceXSI \(formerly xAI\)$/, 'SpaceX Super Intelligence (SpaceXSI, formerly xAI)'],
  [
    /^no Compliance API Logs Platform on Business$/,
    'no — the audit-log platform (Compliance API) is on Enterprise, not Business',
  ],
  // Names quoted with straight single quotes ('Google Workspace', a FedRAMP listing) read as
  // stray marks in buyer text: typographic double quotes instead.
  [/(^|[\s(;,/])'([^'\n]+?)'(?=$|[\s,;:.)/—])/g, '$1“$2”'],
];
/** Every string in `value` with TEXT_FIXES applied (a new value; the input is not changed). */
function fixText(value) {
  if (typeof value === 'string')
    return TEXT_FIXES.reduce((s, [re, to]) => s.replace(re, to), value);
  if (Array.isArray(value)) return value.map(fixText);
  if (value && typeof value === 'object')
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, fixText(v)]));
  return value;
}

/**
 * A plan's title from its product and plan name without a doubled word: "Microsoft 365 Copilot"
 * + "Copilot Business" → "Microsoft 365 Copilot Business"; a plan name that already starts with
 * the product is used as is.
 */
function planTitle(product, plan) {
  const p = String(product ?? '').trim();
  const n = String(plan ?? '').trim();
  if (!p) return n;
  if (!n) return p;
  if (n.toLowerCase().startsWith(p.toLowerCase())) return n;
  const pw = p.split(/\s+/);
  const nw = n.split(/\s+/);
  for (let k = Math.min(pw.length, nw.length); k > 0; k -= 1) {
    if (pw.slice(-k).join(' ').toLowerCase() === nw.slice(0, k).join(' ').toLowerCase())
      return [...pw, ...nw.slice(k)].join(' ');
  }
  return `${p} ${n}`;
}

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
        name: planTitle(rec.product, rec.plan),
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
        title: planTitle(rec.product, planName),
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
        name: 'Vast.ai marketplace (all rows of the research scrape)',
        reason:
          'Vast.ai Terms prohibit automated retrieval to compile a database without written permission; Vast.ai offers appear only through United Compute (CC BY 4.0, rows with via: unitedcompute)',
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

// ---------------------------------------------------------------- phase 3: teams, compliance, on-prem, facility
// Research files live in <research dir>/phase3. Rights (phase3.md §7): Uptime, CBRE and ABA are
// cited as single figures or short paraphrases with links; certifications and BAAs are what the
// vendor states (status 'vendor_states'), never a verdict. Requirement outcomes below
// ('yes' | 'no' | 'not_confirmed') restate the research text: 'yes' means the vendor states the
// feature or agreement is offered for that plan or service (conditions in the note), 'no' means
// the vendor or registry states it is not, and anything unclear, inferred or unpublished is
// 'not_confirmed'.
const phase3 = (name) => load(join('phase3', name));
const teamAdmin = phase3('team-admin.json');
const compliance = phase3('compliance.json');
const onpremHardware = phase3('onprem-hardware.json');
const facility = phase3('facility.json');
const checklists = phase3('regulated-checklists.json');

const REQUIREMENTS = [
  'sso',
  'scim',
  'audit_logs',
  'retention_controls',
  'residency_us',
  'residency_eu',
  'baa',
  'no_training',
  'dpa',
  'fedramp_moderate',
];
// Which admin/compliance fact is the evidence for each requirement.
const REQUIREMENT_FACT = {
  sso: 'sso',
  scim: 'scim',
  audit_logs: 'audit_logs',
  retention_controls: 'retention_controls',
  residency_us: 'residency',
  residency_eu: 'residency',
  baa: 'baa',
  no_training: 'no_training',
  dpa: 'dpa',
  fedramp_moderate: 'fedramp',
};
const OUTCOMES = new Set(['yes', 'no', 'not_confirmed']);
const FEDRAMP_FILE = 'https://marketplace.fedramp.gov/products';
const NOT_LISTED =
  'no listing found in the FedRAMP Marketplace data file (GSA, updated 2026-05-19)';
const INFERRED_NOTE = /\[INFERENCE\]|search[- ]result|search-engine|snippet/i;

function textOf(v) {
  if (v == null) return null;
  if (Array.isArray(v)) return v.map(textOf).join(', ');
  if (typeof v === 'object') {
    return Object.entries(v)
      .map(([k, x]) => `${k.replace(/_/g, ' ')}: ${textOf(x)}`)
      .join('; ');
  }
  return typeof v === 'string' ? v.replace(/\s*\[INFERENCE\]\s*/g, ' ').trim() : v;
}

// A research fact {value, source_url, checked_at, note} as an offer fact.
function rf(f, status = 'sourced', over = {}) {
  const value = 'value' in over ? over.value : textOf(f?.value);
  const note = 'note' in over ? over.note : f?.note;
  const inferred = INFERRED_NOTE.test(
    `${typeof f?.value === 'string' ? f.value : ''} ${note ?? ''}`,
  );
  return fact(
    value,
    over.source ?? f?.source_url,
    f?.checked_at ?? SNAPSHOT,
    status === 'sourced' && inferred ? 'inferred' : status,
    { note: note || undefined },
  );
}

function outcomeOf(req, raw, where) {
  const [outcome, note] = Array.isArray(raw) ? raw : [raw];
  if (!OUTCOMES.has(outcome)) throw new Error(`${where}: bad outcome ${outcome} for ${req}`);
  return { outcome, fact: REQUIREMENT_FACT[req], ...(note ? { note } : {}) };
}
const outcomes = (table, where) =>
  Object.fromEntries(
    REQUIREMENTS.map((req) => [req, outcomeOf(req, table[req] ?? 'not_confirmed', where)]),
  );

const certFact = (list, f) =>
  list
    ? fact(
        `vendor states: ${list.join('; ')}`,
        f?.source_url,
        f?.checked_at ?? SNAPSHOT,
        'vendor_states',
        {
          note: 'what the vendor states on its own pages; report scope and validity dates not checked',
        },
      )
    : fact(null, f?.source_url, f?.checked_at ?? SNAPSHOT, 'unknown', {
        note: f?.note ?? 'not published on the fetched official page',
      });

const complianceById = new Map(compliance.providers.map((p) => [p.id, p]));

// A FedRAMP fact from a compliance record; a null listing becomes the sourced "no listing" text.
function fedrampFact(id, value) {
  const f = complianceById.get(id)?.fedramp;
  if (!f) throw new Error(`no FedRAMP record ${id}`);
  if (value) return rf(f, 'sourced', { value });
  if (f.value == null)
    return rf(f, 'sourced', { value: NOT_LISTED, source: f.source_url ?? FEDRAMP_FILE });
  return rf(f);
}

const NAMED_ONLY = "not named in the FedRAMP listing 'ChatGPT Enterprise and API Platform'";
const OPENAI_CERTS = ['SOC 2 Type 2', 'ISO/IEC 27001, 27017, 27018 and 27701'];
const ANTHROPIC_CERTS = ['SOC 2 Type I and Type II', 'ISO 27001:2022', 'ISO/IEC 42001:2023'];
const MISTRAL_CERTS = ['SOC 2 Type II', 'ISO 27001 and 27701'];
const MS_CERTS = ['ISO 27001', 'ISO 42001', 'ISO/IEC 27018 commitment'];
const PERPLEXITY_CERTS = ['SOC 2 Type II', 'PCI DSS'];
const NO_RESIDENCY = 'no data-residency option published';
const ENTERPRISE_EDU = 'for new Enterprise and Edu customers';

const TEAM = {
  'openai-chatgpt-business': {
    fedramp: ['openai-api', NAMED_ONLY],
    certs: ['SOC 2 Type 2'],
    meets: {
      sso: 'yes',
      scim: 'no',
      audit_logs: 'no',
      retention_controls: [
        'not_confirmed',
        'the privacy page says admins control retention; the plan table offers custom retention and zero retention only on contracted plans',
      ],
      residency_us: 'no',
      residency_eu: 'no',
      baa: ['no', 'self-serve Business is not BAA-eligible'],
      no_training: 'yes',
      dpa: 'yes',
      fedramp_moderate: [
        'no',
        "the FedRAMP listing names 'ChatGPT Enterprise and API Platform', not Business",
      ],
    },
  },
  'openai-chatgpt-enterprise': {
    fedramp: ['openai-api'],
    certs: [...OPENAI_CERTS, 'CSA STAR (company level)'],
    meets: {
      sso: 'yes',
      scim: 'yes',
      audit_logs: 'yes',
      retention_controls: 'yes',
      residency_us: ['yes', ENTERPRISE_EDU],
      residency_eu: ['yes', ENTERPRISE_EDU],
      baa: [
        'yes',
        'only for ChatGPT for Healthcare, Enterprise with Regulated Workspace, ChatGPT FedRAMP and ChatGPT for Clinicians; covers listed features; needs a signed agreement',
      ],
      no_training: 'yes',
      dpa: 'yes',
      fedramp_moderate: ['yes', "listing 'ChatGPT Enterprise and API Platform', 20x Moderate"],
    },
  },
  'openai-chatgpt-edu': {
    fedramp: ['openai-api', NAMED_ONLY],
    certs: OPENAI_CERTS,
    meets: {
      sso: 'yes',
      scim: 'yes',
      audit_logs: [
        'not_confirmed',
        'inferred: the Compliance API page groups Edu with Enterprise; the Edu page does not mention audit logs',
      ],
      retention_controls: 'yes',
      residency_us: ['yes', ENTERPRISE_EDU],
      residency_eu: ['yes', ENTERPRISE_EDU],
      baa: ['no', 'not on the vendor’s list of HIPAA-eligible products'],
      no_training: 'yes',
      dpa: [
        'not_confirmed',
        'Edu data falls under a Student Data Privacy Agreement, not the standard DPA',
      ],
      fedramp_moderate: [
        'no',
        "the FedRAMP listing names 'ChatGPT Enterprise and API Platform', not Edu",
      ],
    },
  },
  'anthropic-claude-team': {
    fedramp: ['anthropic-api'],
    certs: ANTHROPIC_CERTS,
    meets: {
      sso: 'yes',
      scim: 'no',
      audit_logs: 'no',
      retention_controls: 'no',
      residency_us: ['not_confirmed', NO_RESIDENCY],
      residency_eu: ['not_confirmed', NO_RESIDENCY],
      baa: ['no', 'the HIPAA-ready offering is Enterprise only'],
      no_training: 'yes',
      dpa: 'yes',
      fedramp_moderate: ['no', NOT_LISTED],
    },
  },
  'anthropic-claude-enterprise': {
    fedramp: ['anthropic-api'],
    certs: ANTHROPIC_CERTS,
    meets: {
      sso: 'yes',
      scim: 'yes',
      audit_logs: 'yes',
      retention_controls: 'yes',
      residency_us: ['not_confirmed', NO_RESIDENCY],
      residency_eu: ['not_confirmed', NO_RESIDENCY],
      baa: [
        'yes',
        'the Primary Owner must turn on HIPAA mode and accept the BAA; some features are not covered',
      ],
      no_training: 'yes',
      dpa: 'yes',
      fedramp_moderate: ['no', NOT_LISTED],
    },
  },
  'google-workspace-gemini': {
    fedramp: ['google-workspace-fedramp'],
    certs: [
      'SOC 1, 2 and 3',
      'ISO 9001',
      'ISO/IEC 27001, 27701, 27017, 27018 and 42001 (stated for Gemini)',
    ],
    meets: {
      sso: [
        'not_confirmed',
        'Google accounts are the identity; third-party SAML single sign-on is not stated on the fetched pages',
      ],
      scim: ['not_confirmed', 'not stated on the fetched pages'],
      audit_logs: 'yes',
      retention_controls: ['yes', 'admins set Gemini prompt retention from 90 days to indefinite'],
      residency_us: [
        'not_confirmed',
        'data regions cover Workspace data on supported editions; Gemini coverage is not stated',
      ],
      residency_eu: [
        'not_confirmed',
        'data regions cover Workspace data on supported editions; Gemini coverage is not stated',
      ],
      baa: [
        'yes',
        'accept the Business Associate Amendment in the Admin console; only services on the HIPAA Included Functionality list',
      ],
      no_training: 'yes',
      dpa: 'yes',
      fedramp_moderate: [
        'yes',
        "listing 'Google Workspace', FedRAMP High; the privacy hub says Gemini has FedRAMP High",
      ],
    },
    byPlan: {
      'workspace-business-starter': {
        residency_us: ['no', 'Business Starter is not a data-region edition'],
        residency_eu: ['no', 'Business Starter is not a data-region edition'],
      },
    },
  },
  'microsoft-copilot-business': {
    fedramp: [
      'microsoft-365-gov',
      'not stated for the commercial Copilot Business add-on; Microsoft 365 GCC and GCC High are separate listings',
    ],
    certs: MS_CERTS,
    meets: {
      sso: ['yes', 'sign-in through the Microsoft Entra ID tenant'],
      scim: [
        'not_confirmed',
        'users and licences come from the Microsoft 365 tenant directory; no separate SCIM statement',
      ],
      audit_logs: 'yes',
      retention_controls: 'yes',
      residency_us: [
        'yes',
        'Copilot is a covered workload in the Product Terms data-residency commitments',
      ],
      residency_eu: ['yes', 'EU Data Boundary; the Anthropic-model subprocessor is outside it'],
      baa: ['yes', 'offered by default through the Microsoft DPA; Copilot is listed in scope'],
      no_training: 'yes',
      dpa: 'yes',
      fedramp_moderate: [
        'not_confirmed',
        'Copilot Business is a commercial add-on; a FedRAMP scope for it is not stated',
      ],
    },
  },
  'microsoft-365-copilot-enterprise': {
    fedramp: ['microsoft-365-gov'],
    certs: MS_CERTS,
    meets: {
      sso: ['yes', 'sign-in through the Microsoft Entra ID tenant'],
      scim: [
        'not_confirmed',
        'users and licences come from the Microsoft 365 tenant directory; no separate SCIM statement',
      ],
      audit_logs: 'yes',
      retention_controls: 'yes',
      residency_us: [
        'yes',
        'Copilot is a covered workload in the Product Terms data-residency commitments',
      ],
      residency_eu: ['yes', 'EU Data Boundary; the Anthropic-model subprocessor is outside it'],
      baa: ['yes', 'offered by default through the Microsoft DPA; Copilot is listed in scope'],
      no_training: 'yes',
      dpa: 'yes',
      fedramp_moderate: [
        'not_confirmed',
        'sold as an add-on in Microsoft 365 GCC (Moderate) and GCC High (High); Copilot’s own authorization boundary is not stated',
      ],
    },
  },
  'perplexity-enterprise-pro': {
    fedramp: ['perplexity-api'],
    certs: PERPLEXITY_CERTS,
    meets: {
      sso: 'yes',
      scim: 'yes',
      audit_logs: 'yes',
      retention_controls: [
        'not_confirmed',
        'admins choose session retention only with an Enterprise Max seat or at least 50 Enterprise Pro seats',
      ],
      residency_us: ['not_confirmed', NO_RESIDENCY],
      residency_eu: ['not_confirmed', NO_RESIDENCY],
      baa: [
        'not_confirmed',
        'PHI is prohibited unless a BAA is signed; eligibility is not published',
      ],
      no_training: 'yes',
      dpa: 'yes',
      fedramp_moderate: ['no', "listing 'Perplexity Enterprise and API Platform' is 20x Low"],
    },
  },
  'perplexity-enterprise-max': {
    fedramp: ['perplexity-api'],
    certs: PERPLEXITY_CERTS,
    meets: {
      sso: 'yes',
      scim: 'yes',
      audit_logs: 'yes',
      retention_controls: ['yes', 'admins choose how long sessions are kept'],
      residency_us: ['not_confirmed', NO_RESIDENCY],
      residency_eu: ['not_confirmed', NO_RESIDENCY],
      baa: [
        'not_confirmed',
        'PHI is prohibited unless a BAA is signed; eligibility is not published',
      ],
      no_training: 'yes',
      dpa: 'yes',
      fedramp_moderate: ['no', "listing 'Perplexity Enterprise and API Platform' is 20x Low"],
    },
  },
  'mistral-vibe-team': {
    fedramp: ['mistral-api'],
    certs: MISTRAL_CERTS,
    meets: {
      sso: ['not_confirmed', 'not listed on the Team card (listed for Enterprise)'],
      scim: 'not_confirmed',
      audit_logs: ['not_confirmed', 'not listed on the Team card (listed for Enterprise)'],
      retention_controls: 'not_confirmed',
      residency_us: [
        'not_confirmed',
        'an optional US endpoint is described for the API, not for Team',
      ],
      residency_eu: [
        'yes',
        'hosted in the EEA by default; some features use subprocessors outside the EU',
      ],
      baa: 'not_confirmed',
      no_training: ['no', 'trains on inputs and outputs by default unless you opt out'],
      dpa: 'yes',
      fedramp_moderate: ['no', NOT_LISTED],
    },
  },
  'mistral-vibe-enterprise': {
    fedramp: ['mistral-api'],
    certs: MISTRAL_CERTS,
    meets: {
      sso: 'yes',
      scim: 'not_confirmed',
      audit_logs: 'yes',
      retention_controls: 'not_confirmed',
      residency_us: [
        'not_confirmed',
        'on-premises and private-cloud deployment offered; US hosting is not stated',
      ],
      residency_eu: ['yes', 'hosted in the EEA by default'],
      baa: 'not_confirmed',
      no_training: 'yes',
      dpa: 'yes',
      fedramp_moderate: ['no', NOT_LISTED],
    },
  },
  'xai-grok-business': {
    fedramp: ['xai-api'],
    certs: ['SOC 2 Type II', 'ISO 27001'],
    meets: {
      sso: 'yes',
      scim: 'yes',
      audit_logs: 'yes',
      retention_controls: ['yes', 'custom retention through sales'],
      residency_us: ['not_confirmed', 'offered on Enterprise; regions not published'],
      residency_eu: ['not_confirmed', 'offered on Enterprise; regions not published'],
      baa: ['not_confirmed', 'HIPAA is claimed; BAA terms are not published'],
      no_training: 'yes',
      dpa: 'yes',
      fedramp_moderate: ['no', "'Grok for Government' is In Process, not authorized"],
    },
  },
};

// Team-admin join keys are hosted-plans 'Vendor|Plan'; PLAN_META keys are 'Vendor|Product|Plan'.
function planIdsFor(joinKey, planIds) {
  const [vendor, plan] = joinKey.split('|');
  const ids = [];
  for (const [key, meta] of Object.entries(PLAN_META)) {
    const [v, , p] = key.split('|');
    if (v !== vendor || p !== plan || meta.skip) continue;
    ids.push(...(meta.split ? meta.split.map((s) => s.id) : [meta.id]));
  }
  if (!ids.length) throw new Error(`team-admin join ${joinKey} matches no plan`);
  for (const id of ids) if (!planIds.has(id)) throw new Error(`team-admin join ${id} not in plans`);
  return ids;
}

function buildTeamAdmin(planIds) {
  return teamAdmin.plans.map((r) => {
    const cur = TEAM[r.id];
    if (!cur) throw new Error(`no curation for team-admin ${r.id}`);
    const certs = r.certifications;
    const meets = outcomes(cur.meets, r.id);
    const byPlan = Object.fromEntries(
      Object.entries(cur.byPlan ?? {}).map(([id, table]) => [
        id,
        Object.fromEntries(
          Object.entries(table).map(([req, raw]) => [req, outcomeOf(req, raw, `${r.id}/${id}`)]),
        ),
      ]),
    );
    return {
      id: r.id,
      vendor: r.vendor,
      title: r.plan,
      planIds: r.joins_hosted_plans.flatMap((k) => planIdsFor(k, planIds)),
      seats: {
        min: rf(r.seat_minimum),
        max: r.seat_maximum
          ? rf(r.seat_maximum)
          : fact(null, r.seat_minimum?.source_url, r.seat_minimum?.checked_at),
      },
      admin: {
        sso: rf(r.sso),
        scim: rf(r.scim),
        admin_console: rf(r.admin_console),
        audit_logs: rf(r.audit_logs),
        retention_controls: rf(r.data_retention_controls),
        residency: rf(r.data_residency),
        no_training: rf(r.no_training_default),
        dpa: rf(r.dpa),
        baa: rf(r.baa, 'vendor_states'),
        fedramp: fedrampFact(...cur.fedramp),
        certifications: certFact(cur.certs, certs),
      },
      meets,
      ...(Object.keys(byPlan).length ? { byPlan } : {}),
      trustCenter: r.trust_center
        ? { url: r.trust_center.url ?? null, note: r.trust_center.note ?? null }
        : null,
    };
  });
}

// Compliance records: which subject ids (API vendor ids from api.json, open-model provider ids
// from endpoints.json, the record's own id) each one answers for, and the curated outcomes.
// GPU rental clouds (rentals.json) have no record: their VM terms were not part of the research.
const NOT_STORED_ONLY = 'US processing for select serverless models; storage location not stated';
const COMPLIANCE = {
  'openai-api': {
    subjects: ['openai'],
    certs: [...OPENAI_CERTS, 'CSA STAR (company level)'],
    meets: {
      baa: [
        'yes',
        'needs the signed Business Associate and Healthcare Addendum and Modified Retention on the API organization',
      ],
      fedramp_moderate: ['yes', "listing 'ChatGPT Enterprise and API Platform', 20x Moderate"],
      residency_us: 'yes',
      residency_eu: ['yes', 'eligible organizations through sales; set per project'],
      retention_controls: [
        'yes',
        'zero data retention or modified abuse monitoring by prior approval',
      ],
      no_training: 'yes',
      dpa: 'yes',
    },
  },
  'anthropic-api': {
    subjects: ['anthropic'],
    certs: ANTHROPIC_CERTS,
    meets: {
      baa: ['yes', 'HIPAA-ready configuration; not every API feature is covered'],
      fedramp_moderate: ['no', NOT_LISTED],
      residency_us: ['yes', 'inference_geo us; workspace data is stored in the US'],
      residency_eu: ['no', 'workspace data at rest: the US is the only option'],
      retention_controls: ['yes', 'zero data retention by approval'],
      no_training: 'yes',
      dpa: 'yes',
    },
  },
  'google-gemini-api': {
    subjects: ['google'],
    certs: null,
    meets: {
      baa: ['no', 'not offered for this service; the terms forbid clinical use'],
      fedramp_moderate: ['no', NOT_LISTED],
      residency_us: ['no', 'no residency choice'],
      residency_eu: ['no', 'no residency choice'],
      retention_controls: [
        'no',
        'paid services log prompts for abuse detection; no zero retention stated',
      ],
      no_training: ['yes', 'paid services only; unpaid use improves products'],
      dpa: ['yes', 'paid services'],
    },
  },
  'google-vertex': {
    subjects: ['google-vertex'],
    certs: ['ISO 27001, 27017 and 27018', 'SOC 1, 2 and 3', 'PCI DSS'],
    meets: {
      baa: 'yes',
      fedramp_moderate: [
        'not_confirmed',
        'Google Cloud is FedRAMP High; Agent Platform’s own scope is not confirmed',
      ],
      residency_us: 'yes',
      residency_eu: 'yes',
      retention_controls: [
        'yes',
        'needs customer actions: abuse-logging exemption, session resumption and caching off',
      ],
      no_training: 'yes',
      dpa: 'yes',
    },
  },
  'xai-api': {
    subjects: ['xai'],
    certs: ['SOC 2 Type II', 'ISO 27001'],
    meets: {
      baa: ['not_confirmed', 'case by case through a BAA questionnaire'],
      fedramp_moderate: ['no', "'Grok for Government' is In Process, not authorized"],
      residency_us: [
        'not_confirmed',
        'the US regional endpoint keeps processing in the US; not a full residency guarantee',
      ],
      residency_eu: 'not_confirmed',
      retention_controls: [
        'not_confirmed',
        'deleted within 30 days; zero retention is not described',
      ],
      no_training: 'yes',
      dpa: 'yes',
    },
  },
  'mistral-api': {
    subjects: ['mistral'],
    certs: MISTRAL_CERTS,
    meets: {
      baa: 'not_confirmed',
      fedramp_moderate: ['no', NOT_LISTED],
      residency_us: [
        'not_confirmed',
        'optional US endpoint for inference; storage location not stated',
      ],
      residency_eu: ['yes', 'hosted in the EEA by default'],
      retention_controls: [
        'not_confirmed',
        'zero retention exists; activation terms were not captured',
      ],
      no_training: [
        'not_confirmed',
        'pay-as-you-go customers can opt out; the default is not stated',
      ],
      dpa: 'yes',
    },
  },
  'deepseek-api': {
    subjects: ['deepseek'],
    certs: null,
    meets: {
      baa: ['no', 'no BAA; the privacy policy says the service is not designed for sensitive data'],
      fedramp_moderate: ['no', NOT_LISTED],
      residency_us: ['no', 'stored in the People’s Republic of China'],
      residency_eu: ['no', 'stored in the People’s Republic of China'],
      retention_controls: 'not_confirmed',
      no_training: ['no', 'training is a listed purpose; an opt-out right is listed'],
      dpa: 'not_confirmed',
    },
  },
  'aws-bedrock': {
    subjects: ['amazon-nova', 'amazon-bedrock'],
    certs: ['ISO, SOC and CSA STAR Level 2 (in scope)'],
    meets: {
      baa: ['yes', 'HIPAA eligible under the AWS BAA'],
      fedramp_moderate: [
        'yes',
        'FedRAMP High in AWS GovCloud (US-West); AWS US East/West is Moderate; Bedrock is listed with a qualifier',
      ],
      residency_us: [
        'yes',
        'per AWS Region; cross-Region inference profiles can route across Regions',
      ],
      residency_eu: [
        'yes',
        'per AWS Region; cross-Region inference profiles can route across Regions',
      ],
      retention_controls: ['yes', 'data_retention_mode none per Region, account or project'],
      no_training: [
        'not_confirmed',
        'model providers cannot see prompts; a training statement was not captured',
      ],
      dpa: 'yes',
    },
  },
  'cohere-api': {
    subjects: ['cohere'],
    certs: ['SOC 2 Type II', 'ISO 27001', 'ISO 42001', 'Cyber Essentials'],
    meets: {
      baa: [
        'not_confirmed',
        'HIPAA is listed on the trust center; API BAA conditions are not stated',
      ],
      fedramp_moderate: ['no', NOT_LISTED],
      residency_us: ['yes', 'SaaS hosted in the USA'],
      residency_eu: 'not_confirmed',
      retention_controls: [
        'yes',
        'zero retention for enterprise customers with usage commitments, on request',
      ],
      no_training: [
        'not_confirmed',
        'opt-in or opt-out in Data Controls; the default is not stated',
      ],
      dpa: 'yes',
    },
  },
  'azure-openai-foundry': {
    subjects: ['azure'],
    certs: ['FedRAMP High P-ATO for Azure Commercial and Azure Government'],
    meets: {
      baa: ['yes', 'Azure is in scope of the Microsoft BAA, offered by default through the DPA'],
      fedramp_moderate: [
        'not_confirmed',
        'inferred from check marks in the audit-scope table; verify column by column',
      ],
      residency_us: ['yes', 'Data Zone US or a regional deployment'],
      residency_eu: ['yes', 'Data Zone EU or a regional deployment'],
      retention_controls: ['yes', 'modified abuse monitoring by approval'],
      no_training: 'yes',
      dpa: 'yes',
    },
  },
  together: {
    subjects: ['together'],
    certs: ['SOC 2 Type 2'],
    meets: {
      baa: 'not_confirmed',
      fedramp_moderate: ['no', NOT_LISTED],
      residency_us: ['not_confirmed', NOT_STORED_ONLY],
      residency_eu: ['not_confirmed', 'EU through private networking or dedicated endpoints'],
      retention_controls: ['yes', 'zero retention is on by default for new organizations'],
      no_training: 'yes',
      dpa: ['not_confirmed', 'listed in the gated trust center (search snippet)'],
    },
  },
  fireworks: {
    subjects: ['fireworks'],
    certs: ['ISO 27001', 'ISO 27701', 'ISO 42001', 'SOC 2 Type II'],
    meets: {
      baa: ['not_confirmed', 'vendor states HIPAA support; BAA conditions are not stated'],
      fedramp_moderate: ['no', NOT_LISTED],
      residency_us: ['yes', 'US-only serverless option'],
      residency_eu: 'not_confirmed',
      retention_controls: [
        'yes',
        'no prompt logging for open models by default; Batch and Responses APIs are exceptions',
      ],
      no_training: 'not_confirmed',
      dpa: 'not_confirmed',
    },
  },
  groq: {
    subjects: ['groq'],
    certs: null,
    meets: {
      baa: ['yes', 'published Business Associate Addendum; needs a Groq Services Agreement'],
      fedramp_moderate: ['no', NOT_LISTED],
      residency_us: ['yes', 'retained data is stored in the US'],
      residency_eu: ['no', 'retained data is stored in the US'],
      retention_controls: ['yes', 'zero retention toggle in Data Controls'],
      no_training: 'not_confirmed',
      dpa: ['not_confirmed', 'DPA page found through a search result, not fetched'],
    },
  },
  deepinfra: {
    subjects: ['deepinfra'],
    certs: ['SOC 2', 'ISO 27001'],
    meets: {
      baa: ['not_confirmed', 'whether it signs a BAA is not in the fetched text'],
      fedramp_moderate: ['no', NOT_LISTED],
      residency_us: ['yes', 'infrastructure in the USA'],
      residency_eu: ['no', 'only US locations are listed'],
      retention_controls: ['yes', 'inputs and outputs are not stored'],
      no_training: 'yes',
      dpa: ['not_confirmed', 'referenced in the trust FAQ; details not in the fetched text'],
    },
  },
  huggingface: {
    subjects: [],
    certs: ['SOC 2 Type 2 (Hub)'],
    meets: {
      baa: ['yes', 'through an Enterprise Plan'],
      fedramp_moderate: ['no', NOT_LISTED],
      residency_us: ['not_confirmed', 'the downstream provider’s location applies'],
      residency_eu: ['not_confirmed', 'the downstream provider’s location applies'],
      retention_controls: [
        'yes',
        'the router does not store request bodies; downstream provider policies apply',
      ],
      no_training: 'yes',
      dpa: ['yes', 'through an Enterprise Plan'],
    },
  },
  'nebius-token-factory': {
    subjects: ['nebius'],
    certs: [
      'SOC 2 Type II',
      'SOC 3',
      'ISO 22301, 27001, 27018, 27032, 27701, 27799 and 42001',
      'CSA STAR Level 1',
    ],
    meets: {
      baa: ['yes', 'signed BAA; only eligible API methods; zero retention must be on'],
      fedramp_moderate: ['no', NOT_LISTED],
      residency_us: [
        'not_confirmed',
        'public endpoints can change region; dedicated endpoints fix it',
      ],
      residency_eu: [
        'not_confirmed',
        'public endpoints can change region; dedicated endpoints fix it',
      ],
      retention_controls: ['yes', 'zero retention is an opt-in; the default stores prompts'],
      no_training: ['not_confirmed', 'the default stores data for speculative decoding'],
      dpa: ['not_confirmed', 'DPA page found through a search result, not fetched'],
    },
  },
  baseten: {
    subjects: ['baseten'],
    certs: ['SOC 2 Type II'],
    meets: {
      baa: ['yes', 'HIPAA support with a BAA'],
      fedramp_moderate: ['no', NOT_LISTED],
      residency_us: ['yes', 'choose a region per deployment'],
      residency_eu: 'not_confirmed',
      retention_controls: ['yes', 'zero retention by default for Model APIs'],
      no_training: 'not_confirmed',
      dpa: 'not_confirmed',
    },
  },
  cerebras: {
    subjects: ['cerebras'],
    certs: null,
    meets: {
      baa: 'not_confirmed',
      fedramp_moderate: ['no', NOT_LISTED],
      residency_us: 'not_confirmed',
      residency_eu: 'not_confirmed',
      retention_controls: ['yes', 'does not retain prompts or outputs'],
      no_training: 'not_confirmed',
      dpa: ['not_confirmed', 'DPA page found through a search result, not fetched'],
    },
  },
  'perplexity-api': {
    subjects: [],
    certs: PERPLEXITY_CERTS,
    meets: {
      baa: [
        'not_confirmed',
        'PHI is prohibited unless a BAA is signed; eligibility is not published',
      ],
      fedramp_moderate: ['no', "listing 'Perplexity Enterprise and API Platform' is 20x Low"],
      residency_us: 'not_confirmed',
      residency_eu: 'not_confirmed',
      retention_controls: 'not_confirmed',
      no_training: 'yes',
      dpa: 'yes',
    },
  },
  'google-workspace-fedramp': {
    subjects: [],
    // 'see team-admin' in the research: the BAA and certifications come from that record.
    teamAdmin: 'google-workspace-gemini',
    meets: {
      baa: [
        'yes',
        'accept the Business Associate Amendment in the Admin console; only services on the HIPAA Included Functionality list',
      ],
      fedramp_moderate: ['yes', "listing 'Google Workspace', FedRAMP High"],
      residency_us: [
        'not_confirmed',
        'data regions on supported editions; Gemini coverage is not stated',
      ],
      residency_eu: [
        'not_confirmed',
        'data regions on supported editions; Gemini coverage is not stated',
      ],
      retention_controls: ['yes', 'admins set Gemini prompt retention from 90 days to indefinite'],
      no_training: 'yes',
      dpa: 'yes',
    },
  },
  'microsoft-365-gov': {
    subjects: [],
    certs: null,
    meets: {
      baa: ['yes', 'Microsoft Copilot is in the BAA scope'],
      fedramp_moderate: [
        'yes',
        'Microsoft 365 GCC is Moderate and GCC High is High; Copilot is sold there as an add-on',
      ],
      residency_us: ['yes', 'US government clouds'],
      residency_eu: ['no', 'US government clouds'],
      retention_controls: 'not_confirmed',
      no_training: 'yes',
      dpa: 'yes',
    },
  },
};
// Vendor quotes the research kept verbatim that read as a verdict; restated as vendor claims.
const REWORD = {
  'fireworks.baa': 'vendor states HIPAA support; BAA conditions not stated',
  'deepinfra.baa':
    'vendor’s trust center lists HIPAA; whether it signs a BAA is not in the fetched text',
};

function buildCompliance(teamRecords) {
  const teamById = new Map(teamRecords.map((t) => [t.id, t]));
  return compliance.providers.map((r) => {
    const cur = COMPLIANCE[r.id];
    if (!cur) throw new Error(`no curation for compliance ${r.id}`);
    const team = cur.teamAdmin ? teamById.get(cur.teamAdmin) : null;
    const reworded = (key, f, status) =>
      REWORD[`${r.id}.${key}`] ? rf(f, status, { value: REWORD[`${r.id}.${key}`] }) : rf(f, status);
    return {
      id: r.id,
      provider: r.provider,
      service: r.service,
      subjects: cur.subjects,
      facts: {
        baa: team ? { ...team.admin.baa } : reworded('baa', r.baa, 'vendor_states'),
        fedramp: fedrampFact(r.id),
        residency: rf(r.residency),
        retention_controls: rf(r.zero_retention),
        no_training: rf(r.no_training_default),
        dpa: rf(r.dpa),
        certifications: team
          ? { ...team.admin.certifications }
          : certFact(cur.certs, r.certifications),
      },
      meets: outcomes(cur.meets, r.id),
      trustCenter: r.trust_center
        ? { url: r.trust_center.url ?? null, note: r.trust_center.note ?? null }
        : null,
    };
  });
}

// On-prem systems: structured GPU count and accelerator memory restate the research text.
// Power: only Apple (measured wall power), DGX Station (total system power), DGX Spark (external
// supply rating) and DGX B300 (power consumption) publish a draw; PSU nameplates are kept apart.
const ONPREM = {
  'apple-mac-studio-m5max-36gb': {
    title: 'Apple Mac Studio (M5 Max, 36GB)',
    gpus: 1,
    memoryGb: 36,
    memoryKind: 'unified',
    priceStatus: 'inferred',
    powerKw: {
      max: 0.2,
      typical: null,
      idle: 0.007,
      basis: 'measured wall power at maximum load (Apple)',
    },
    start: 'https://www.apple.com/shop/buy-mac/mac-studio',
  },
  'apple-mac-studio-m5ultra': {
    title: 'Apple Mac Studio (M5 Ultra, 96GB)',
    gpus: 1,
    memoryGb: 96,
    memoryKind: 'unified',
    priceStatus: 'inferred',
    powerKw: {
      max: 0.385,
      typical: null,
      idle: 0.009,
      basis: 'measured wall power at maximum load on the 512GB test configuration (Apple)',
    },
    start: 'https://www.apple.com/shop/buy-mac/mac-studio',
  },
  'nvidia-dgx-spark': {
    title: 'NVIDIA DGX Spark (128GB)',
    catalogHw: 'dgxspark',
    gpus: 1,
    memoryGb: 128,
    memoryKind: 'unified',
    powerKw: { max: 0.24, typical: null, basis: 'external power supply rating; GB10 TDP 140 W' },
  },
  'dell-pro-max-gb300': {
    title: 'Dell Pro Max with GB300 (DGX Station class)',
    gpus: 1,
    memoryGb: 252,
    memoryKind: 'gpu',
    memoryNote: 'plus 496GB LPDDR5X CPU memory (748GB coherent)',
    powerKw: {
      max: 1.6,
      typical: null,
      basis: 'total system power (NVIDIA); needs a 20 A circuit',
    },
  },
  'supermicro-sys-212gb-fnr-01-g2': {
    title: 'Supermicro 2U, 2× RTX PRO 6000 Server Edition',
    gpus: 2,
    memoryGb: 192,
    memoryKind: 'gpu',
    powerKw: { max: null, typical: null, psuNameplateKw: 5.4 },
  },
  'supermicro-as-5126gs-tnrt-01-g2': {
    title: 'Supermicro 5U, 2× RTX PRO 6000 Server Edition',
    gpus: 2,
    memoryGb: 192,
    memoryKind: 'gpu',
    powerKw: { max: null, typical: null, psuNameplateKw: 16.2 },
  },
  'supermicro-sys-422ga-nrt-01-g2': {
    title: 'Supermicro 4U, 4× RTX PRO 6000 Server Edition',
    gpus: 4,
    memoryGb: 384,
    memoryKind: 'gpu',
    powerKw: { max: null, typical: null, psuNameplateKw: 12.8 },
  },
  'supermicro-sys-422ga-nrt-02-g2': {
    title: 'Supermicro 4U, 8× RTX PRO 6000 Server Edition',
    catalogHw: 'rtxproserver',
    gpus: 8,
    memoryGb: 768,
    memoryKind: 'gpu',
    powerKw: { max: null, typical: null, psuNameplateKw: 12.8 },
  },
  'lenovo-sr675-v3-ai-express': {
    title: 'Lenovo ThinkSystem SR675 V3 AI Express',
    gpus: null,
    gpusNote: 'platform supports up to 8 RTX PRO 6000; GPU content of the listed price not shown',
    memoryGb: null,
    memoryKind: 'gpu',
    quoteNote:
      "the 'starting at' web price does not show its GPU content, so a configured GPU system needs a quote",
    powerKw: { max: null, typical: null },
  },
  'hpe-dl380a-gen12': {
    title: 'HPE ProLiant Compute DL380a Gen12',
    gpus: null,
    gpusNote: 'up to 10 double-wide GPUs',
    memoryGb: null,
    memoryKind: 'gpu',
    powerKw: { max: null, typical: null },
  },
  'dell-poweredge-xe7745': {
    title: 'Dell PowerEdge XE7745',
    gpus: null,
    memoryGb: null,
    memoryKind: 'gpu',
    powerKw: { max: null, typical: null },
  },
  'nvidia-dgx-b300': {
    title: 'NVIDIA DGX B300 (8× B300)',
    gpus: 8,
    memoryGb: 2304,
    memoryKind: 'gpu',
    powerKw: { max: 14.5, typical: null, basis: 'power consumption (NVIDIA user guide)' },
  },
  'nvidia-gb300-nvl72': {
    title: 'NVIDIA GB300 NVL72 (rack-scale)',
    gpus: 72,
    gpusStatus: 'inferred',
    gpusNote: 'from the product name NVL72',
    memoryGb: null,
    memoryKind: 'gpu',
    powerKw: { max: null, typical: null },
  },
};

function buildOnprem() {
  return onpremHardware.systems.map((s) => {
    const cur = ONPREM[s.id];
    if (!cur) throw new Error(`no curation for on-prem ${s.id}`);
    const p = s.price;
    const pv = p.value;
    const listed = typeof pv === 'object' && pv ? (pv.amount ?? pv.amount_from ?? null) : null;
    const quote = listed == null || Boolean(cur.quoteNote);
    const from = pv?.amount_from != null || pv?.amount_starting_at != null;
    const price = {
      ...fact(quote ? null : listed, p.source_url, p.checked_at, cur.priceStatus ?? 'sourced', {
        note:
          [
            quote ? (cur.quoteNote ?? 'quote required') : null,
            pv?.amount_starting_at != null
              ? `starting-at web price $${pv.amount_starting_at}`
              : null,
            typeof pv === 'object' && pv?.basis ? pv.basis : null,
            p.note,
          ]
            .filter(Boolean)
            .join('; ') || undefined,
      }),
      currency: 'USD',
      quote,
      from: from && !quote,
      asOf: quote ? null : `as of ${p.checked_at}, US online price`,
    };
    const gpuSrc = typeof pv === 'object' && pv?.gpus ? p.source_url : s.memory?.source_url;
    const rack = typeof s.rack_units?.value === 'number' ? s.rack_units.value : null;
    if (cur.catalogHw && !catalog.hardware.some((h) => h.id === cur.catalogHw))
      throw new Error(`on-prem ${s.id}: no catalog hardware ${cur.catalogHw}`);
    return {
      id: s.id,
      vendor: s.vendor,
      title: cur.title,
      product: s.product,
      class: s.class,
      // Same machine as a catalog.json hardware entry (sizing via capacity.js), else null.
      catalogHw: cur.catalogHw ?? null,
      gpus: fact(
        cur.gpus,
        gpuSrc,
        s.memory?.checked_at ?? p.checked_at,
        cur.gpusStatus ?? 'sourced',
        {
          note: cur.gpusNote ?? (typeof pv === 'object' ? pv?.gpus : undefined),
        },
      ),
      memoryGb: fact(cur.memoryGb, s.memory?.source_url, s.memory?.checked_at, 'sourced', {
        note: [cur.memoryKind === 'unified' ? 'unified memory' : 'GPU memory', cur.memoryNote]
          .filter(Boolean)
          .join('; '),
      }),
      memoryKind: cur.memoryKind,
      memory: rf(s.memory),
      price,
      power: rf(s.power),
      powerKw: { ...cur.powerKw },
      rackUnits: fact(rack, s.rack_units?.source_url, s.rack_units?.checked_at, 'sourced', {
        note: rack == null ? (textOf(s.rack_units?.value) ?? undefined) : undefined,
      }),
      formFactor: rf(s.form_factor),
      cooling: rf(s.cooling),
      start: cur.start ?? p.source_url,
    };
  });
}

// Facility: EIA Table 5.6.A by state (cents per kWh, latest month), Uptime PUE 1.52 and the CBRE
// colocation asking rate. Rights: one Uptime figure and one CBRE figure, cited with links; the
// Uptime trend series and the search-summary PUE figures are not imported.
const STATE_CODES = {
  Alabama: 'AL',
  Alaska: 'AK',
  Arizona: 'AZ',
  Arkansas: 'AR',
  California: 'CA',
  Colorado: 'CO',
  Connecticut: 'CT',
  Delaware: 'DE',
  'District of Columbia': 'DC',
  Florida: 'FL',
  Georgia: 'GA',
  Hawaii: 'HI',
  Idaho: 'ID',
  Illinois: 'IL',
  Indiana: 'IN',
  Iowa: 'IA',
  Kansas: 'KS',
  Kentucky: 'KY',
  Louisiana: 'LA',
  Maine: 'ME',
  Maryland: 'MD',
  Massachusetts: 'MA',
  Michigan: 'MI',
  Minnesota: 'MN',
  Mississippi: 'MS',
  Missouri: 'MO',
  Montana: 'MT',
  Nebraska: 'NE',
  Nevada: 'NV',
  'New Hampshire': 'NH',
  'New Jersey': 'NJ',
  'New Mexico': 'NM',
  'New York': 'NY',
  'North Carolina': 'NC',
  'North Dakota': 'ND',
  Ohio: 'OH',
  Oklahoma: 'OK',
  Oregon: 'OR',
  Pennsylvania: 'PA',
  'Rhode Island': 'RI',
  'South Carolina': 'SC',
  'South Dakota': 'SD',
  Tennessee: 'TN',
  Texas: 'TX',
  Utah: 'UT',
  Vermont: 'VT',
  Virginia: 'VA',
  Washington: 'WA',
  'West Virginia': 'WV',
  Wisconsin: 'WI',
  Wyoming: 'WY',
  'U.S. Total': 'US',
};

function buildFacility() {
  const e = facility.electricity;
  const month = e.latest_month;
  const rows = [];
  for (const r of e.rows) {
    const code = STATE_CODES[r.area];
    if (!code && r.type === 'state') throw new Error(`no state code for ${r.area}`);
    if (!code) continue;
    const cents = {
      residential: num(r.residential_cents_per_kwh_for_reference?.[month]),
      commercial: num(r.commercial_cents_per_kwh?.[month]),
      industrial: num(r.industrial_cents_per_kwh?.[month]),
    };
    rows.push({ code, area: r.area, ...cents });
  }
  if (rows.length !== 52) throw new Error(`expected 50 states + DC + US total, got ${rows.length}`);
  const [, cbre] = facility.colocation.references;
  const [he] = facility.colocation.references;
  return {
    electricity: {
      title: 'Average price of electricity to ultimate customers by end-use sector, by state',
      citation: 'U.S. Energy Information Administration, Electric Power Monthly, Table 5.6.A',
      source: e.source_url,
      checked: e.checked_at,
      status: 'sourced',
      month,
      released: e.release_date,
      nextRelease: e.next_release_date,
      unit: 'US cents per kWh',
      preliminary: true,
      caveats: [
        'average revenue per kWh for all customers in the sector, not a tariff',
        'demand charges, time-of-use and contract rates are not represented',
        'utilities may class a site as commercial or industrial differently',
        'residential averages are for home use only, never a facility tariff',
        `${month.slice(0, 4)} values are preliminary`,
      ],
      rows,
    },
    pue: {
      ...fact(facility.pue.value, facility.pue.source_url, facility.pue.checked_at, 'sourced', {
        note: 'industry average annual PUE (self-reported survey mean, n=644), Uptime Institute Global Data Center Survey 2026; an assumption, not a property of any facility; small rooms and closets are not represented',
      }),
      citation: 'Uptime Institute Global Data Center Survey 2026',
    },
    colocation: {
      quoteRequired: true,
      note: 'colocation is quote-based; there is no national public rate card',
      marketReference: {
        ...fact(196.25, cbre.source_url, cbre.checked_at, 'sourced', {
          note: 'average monthly asking rate for a 250–500 kW requirement in North American primary wholesale markets, H2 2025; broker market research, not an offer',
        }),
        unit: 'USD per kW-month',
        citation: 'CBRE, North America Data Center Trends H2 2025',
      },
      examples: [
        {
          ...fact(
            '$600/month cabinet with 1 Gbps, Fremont CA',
            he.source_url,
            he.checked_at,
            'sourced',
            {
              note: 'promotion, one per customer; power allotment not stated, so not usable for GPU density',
            },
          ),
          provider: 'Hurricane Electric',
        },
      ],
    },
  };
}

// Checklists: evidence questions, not verdicts. ABA Opinion 512 is linked at its official URL
// (the text was read from an Internet Archive copy while americanbar.org was down).
const CHECKLIST_DOMAINS = {
  'us-healthcare-hipaa': { dataClass: 'health', short: 'hipaa' },
  'us-legal-aba-512': { dataClass: 'legal', short: 'aba512' },
  'us-public-sector-fedramp': { dataClass: 'public_sector', short: 'fedramp' },
  'eu-gdpr-art28': { dataClass: 'eu_personal', short: 'gdpr28' },
  'us-education-ferpa-coppa': { dataClass: 'student', short: 'ferpa' },
};

function buildChecklists() {
  return checklists.domains.map((d) => {
    const cur = CHECKLIST_DOMAINS[d.id];
    if (!cur) throw new Error(`no curation for checklist ${d.id}`);
    const official = d.sources.find((u) => !u.includes('web.archive.org')) ?? d.sources[0];
    return {
      id: d.id,
      dataClass: cur.dataClass,
      title: d.title,
      appliesWhen: d.applies_when,
      sources: d.sources.filter((u) => !u.includes('web.archive.org')),
      ...(d.source_note ? { sourceNote: d.source_note } : {}),
      questions: d.questions.map((q, i) => {
        const archived = q.source_url.includes('web.archive.org');
        return {
          id: `${cur.short}-${String(i + 1).padStart(2, '0')}`,
          question: q.question,
          why: q.basis,
          source: archived ? official : q.source_url,
          checked: q.checked_at,
          status: 'sourced',
          ...(archived ? { readVia: q.source_url } : {}),
        };
      }),
    };
  });
}

// No verdict words anywhere in the phase-3 files (rules: show evidence, never approval).
function assertNoVerdicts(name, body) {
  const bad = /\b(compliant|approved)\b/i;
  const walk = (v, path) => {
    if (typeof v === 'string' && bad.test(v))
      throw new Error(`${name}: verdict wording at ${path}: ${v}`);
    if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) walk(x, `${path}.${k}`);
  };
  walk(body, name);
}

// ---------------------------------------------------------------- write
const RIGHTS_COMMON =
  'Facts copied from the providers’ own published pages or official price APIs, with attribution; list prices as of the checked date; no endorsement implied.';
const header = (extra) => ({ snapshot: SNAPSHOT, market: 'US', currency: 'USD', ...extra });

const { plans, excluded: planExcluded } = buildPlans();
const api = buildApi();
const ep = buildEndpoints();
const rent = buildRentals();
const team = buildTeamAdmin(new Set(plans.map((p) => p.id)));
const comp = buildCompliance(team);
const onprem = buildOnprem();
const fac = buildFacility();
const lists = buildChecklists();
const PHASE3_RIGHTS =
  'Facts from vendor pricing, help-center, privacy, legal and trust pages, with attribution and the date checked. Certifications and agreements are what the vendor states, never a compliance verdict; null means not published on the fetched page (unknown, not "no").';

// United Compute rows come from offers/refresh.mjs, not the research dir: keep the ones already in
// rentals.json so a re-import changes only the hand-checked rows.
function withUnitedCompute(hand) {
  let current = null;
  try {
    current = JSON.parse(readFileSync(join(here, 'rentals.json'), 'utf8'));
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
  }
  const meta = current?.sources?.unitedcompute;
  if (!meta) return hand;
  return mergeRentals(hand, {
    rows: current.rentals.filter((r) => r.via === 'unitedcompute'),
    providers: current.providers.filter((p) => p.via === 'unitedcompute'),
    meta,
  });
}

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
  'rentals.json': withUnitedCompute({
    ...header({
      rights: `${RIGHTS_COMMON} AWS EC2 and Azure prices come from their price APIs; Runpod from its GraphQL API; no Vast.ai data.`,
      research: 'gpu-rental.json',
      unit: 'USD per GPU-hour or per instance-hour',
      notes: [
        'Prices exclude tax, storage and data transfer unless the provider bundles them.',
        'Hyperscaler multi-GPU VMs bundle CPU, RAM and NVMe; their per-GPU figure is the instance price divided by GPU count.',
        'Marketplace prices (Spheron, Runpod community cloud, United Compute community rows) are snapshots: show them as "from $X, as of <date>".',
      ],
      excluded: rent.excluded,
    }),
    gpus: rent.gpus,
    providers: rent.providers,
    rentals: rent.rentals,
  }),
  'team-admin.json': {
    ...header({
      rights: PHASE3_RIGHTS,
      research: 'phase3/team-admin.json',
      requirements: REQUIREMENTS,
      outcomes:
        "'yes': the vendor states it is offered for this plan (conditions in the note); 'no': the vendor states it is not; 'not_confirmed': unclear, inferred or not published",
    }),
    plans: team,
  },
  'compliance.json': {
    ...header({
      rights: `${PHASE3_RIGHTS} FedRAMP status comes from the GSA marketplace data file (US government work).`,
      research: 'phase3/compliance.json',
      requirements: REQUIREMENTS,
      fedramp: {
        source: compliance.fedramp_marketplace_snapshot.source,
        updated: compliance.fedramp_marketplace_snapshot.meta_last_change.slice(0, 10),
        note: 'the GSA data file can lag the live marketplace',
      },
    }),
    providers: comp,
  },
  'onprem.json': {
    ...header({
      rights:
        'Prices are facts with a date: as of the checked date, US online price, possibly during a promotion. Re-check before showing one as a current offer. Specs from vendor spec pages and user guides, with attribution.',
      research: 'phase3/onprem-hardware.json',
      notes: [
        'Prices exclude tax, shipping, support contracts, rack, PDU and network.',
        'PSU ratings are nameplate capacity including redundancy, not power draw.',
        'Quote-required systems have no price (null), never 0.',
      ],
    }),
    systems: onprem,
  },
  'facility.json': {
    ...header({
      rights:
        'EIA data are US government works (public domain), cited as: U.S. Energy Information Administration, Electric Power Monthly, Table 5.6.A. Uptime Institute and CBRE reports are © all rights reserved: one figure each is cited with attribution and a link; no tables or charts are reproduced. Colocation example from the provider’s own page.',
      research: 'phase3/facility.json',
    }),
    ...fac,
  },
  'checklists.json': {
    ...header({
      rights:
        'HHS, ED, eCFR, FTC and FedRAMP/GSA texts are US government works, cited with links. GDPR text from EUR-Lex, reused with acknowledgement. ABA Formal Opinion 512 is © ABA: questions paraphrase it and link the official URL. Vendor pages are cited only as examples.',
      research: 'phase3/regulated-checklists.json',
      disclaimer: checklists.disclaimer,
    }),
    domains: lists,
  },
};
for (const name of ['team-admin.json', 'compliance.json', 'checklists.json']) {
  files[name] = fixText(files[name]);
  assertNoVerdicts(name, files[name]);
}
for (const [name, body] of Object.entries(files)) {
  writeFileSync(join(here, name), `${JSON.stringify(body, null, 2)}\n`);
}
console.log(
  `plans ${plans.length}, api models ${api.models.length}, endpoints ${ep.endpoints.length} (${ep.models.length} models), rentals ${rent.rentals.length}`,
);
console.log(
  `team-admin ${team.length} (${team.reduce((n, t) => n + t.planIds.length, 0)} plans), compliance ${comp.length}, onprem ${onprem.length}, facility ${fac.electricity.rows.length} rows, checklists ${lists.length} domains (${lists.reduce((n, d) => n + d.questions.length, 0)} questions)`,
);
