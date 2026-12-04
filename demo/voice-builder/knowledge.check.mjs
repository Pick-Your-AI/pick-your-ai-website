// Checks knowledge.json and the explanations built from it, offline (no Jev, no network):
//   node demo/voice-builder/knowledge.check.mjs
// - every entry has a title, aliases, three levels, a known category and dated sources (https, or
//   a file in this repo); ids and aliases are unique; related ids, steps and options exist;
// - context kinds and levers name phrases that exist, and the explain.* phrases carry no number
//   of their own (every number comes from the build, so no claim is left without a source);
// - contextual answers quote the current build's numbers and change when the build changes.
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import phrasebook from './phrasebook.json' with { type: 'json' };
import { SLOT, explainSay, explainView, makeContext } from './domain.js';
import { CATEGORIES, ENTRIES, buildFacts, explainCriteria } from './knowledge.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const KINDS = new Set([
  'option',
  'step',
  'speed',
  'depth',
  'faster',
  'memory',
  'moe',
  'context',
  'kvcache',
  'quant',
  'offload',
  'estimate',
  'speculative',
]);
const failures = [];
const check = (name, fn) => {
  try {
    fn();
  } catch (error) {
    failures.push(`${name}: ${error.message}`);
  }
};

const ids = new Set();
const aliases = new Map();
for (const e of ENTRIES) {
  check(`entry ${e.id}`, () => {
    assert.ok(/^[a-z0-9_]+$/.test(e.id), 'id is snake_case');
    assert.ok(!ids.has(e.id), 'id is unique');
    ids.add(e.id);
    for (const f of ['title', 'short', 'detail', 'technical'])
      assert.ok(typeof e[f] === 'string' && e[f].trim(), `has ${f}`);
    assert.ok(e.category in CATEGORIES, `category ${e.category} exists`);
    assert.ok(e.aliases?.length, 'has aliases');
    for (const a of e.aliases) {
      const k = a.toLowerCase();
      assert.ok(!aliases.has(k), `alias "${a}" also used by ${aliases.get(k)}`);
      aliases.set(k, e.id);
    }
    assert.ok(e.sources?.length, 'has sources');
    for (const s of e.sources) {
      assert.ok(/^\d{4}-\d{2}-\d{2}$/.test(s.checked ?? ''), `${s.url}: checked date`);
      if (!/^https:\/\//.test(s.url))
        assert.ok(existsSync(resolve(root, s.url)), `${s.url}: repo file exists`);
    }
    for (const k of e.context ?? []) assert.ok(KINDS.has(k), `context kind ${k} is known`);
    if (e.step) assert.ok(SLOT(e.step), `step ${e.step} exists`);
    if (e.option) assert.ok(SLOT(e.option.slot), `option slot ${e.option.slot} exists`);
    if (e.compare) assert.ok(SLOT(e.compare.slot), `compare slot ${e.compare.slot} exists`);
    for (const l of e.levers ?? []) {
      assert.ok(l.say in phrasebook, `lever phrase ${l.say} exists`);
      if (l.slot) assert.ok(SLOT(l.slot), `lever slot ${l.slot} exists`);
    }
  });
}
check('related ids exist', () => {
  for (const e of ENTRIES) for (const r of e.related ?? []) assert.ok(ids.has(r), `${e.id} → ${r}`);
});
check('entry count', () => assert.ok(ENTRIES.length >= 60, `${ENTRIES.length} entries`));
check('explain phrases quote no numbers of their own', () => {
  for (const [k, v] of Object.entries(phrasebook)) {
    if (!k.startsWith('explain.')) continue;
    for (const t of [v].flat().map((x) => (typeof x === 'string' ? x : x.text))) {
      // Names such as "8-bit" or "256K" are terms, not claims.
      const literal = t.replace(/\{[^{}]*\}/g, '').replace(/256K|\d+-bit/g, '');
      assert.ok(!/\d/.test(literal), `${k}: "${t}"`);
    }
  }
});
check('Jev request carries ids and aliases only', () => {
  const size = JSON.stringify(explainCriteria()).length;
  assert.ok(size < 8000, `${size} characters`);
});

// Contextual answers use the current build's numbers.
const mac = {
  family: 'qwen',
  hosting: 'on_premise',
  hw: 'm5max',
  model: 'qnext',
  recipe: 'Q4_K_M',
  ctx: 262144,
  usage: 'chat',
};
const ultra = { ...mac, hw: 'studiom5u' };
const int = (n) => Math.round(n).toLocaleString('en');
for (const [name, values] of [
  ['M5 Max', mac],
  ['M5 Ultra', ultra],
]) {
  const c = makeContext(values, 2);
  const f = buildFacts(c);
  check(`${name}: build facts`, () => {
    assert.ok(f?.tps > 0 && f.tpsFull > 0 && f.tpsFull < f.tps, 'speed at start and full window');
  });
  check(`${name}: slower at 256K quotes this build`, () => {
    const s = explainSay('long_context_speed', c);
    assert.ok(s.includes(int(f.tps)) && s.includes(int(f.tpsFull)), s);
    assert.ok(s.includes('256K'), s);
  });
  check(`${name}: tokens per second quotes this machine`, () => {
    const s = explainSay('tokens_per_second', c);
    assert.ok(s.includes(c.hw.short) && s.includes(int(f.tps)), s);
  });
  check(`${name}: why llama.cpp answers from the build first`, () => {
    const s = explainSay('llama_cpp', c, { why: true });
    assert.ok(!s.startsWith(ENTRIES.find((e) => e.id === 'llama_cpp').short), s);
    assert.ok(/llama\.cpp/.test(s), s);
  });
  check(`${name}: what would make it faster names a lever or the limit`, () => {
    const s = explainSay('make_faster', c);
    assert.ok(/For your build|already runs/.test(s), s);
  });
  check(`${name}: panel has levels, build lines and sources`, () => {
    const v = explainView('kv_cache', c);
    assert.equal(v.texts.length, 2);
    assert.ok(v.build.length >= 1 && v.sources.length >= 1);
  });
}
check('answers differ between builds', () => {
  const a = explainSay('long_context_speed', makeContext(mac, 2));
  const b = explainSay('long_context_speed', makeContext(ultra, 2));
  assert.notEqual(a, b);
});
check('no build: says what is missing instead of numbers', () => {
  const s = explainSay('long_context_speed', makeContext({ family: 'qwen' }, 2));
  assert.ok(/Once a model/.test(s) && !/\d/.test(s.replace(/256K/g, '')), s);
});
check('levels follow detail', () => {
  const c1 = makeContext(mac, 1);
  const c4 = makeContext(mac, 4);
  const e = ENTRIES.find((x) => x.id === 'quantization');
  assert.ok(explainSay('quantization', c1).startsWith(e.short));
  assert.ok(explainSay('quantization', c4).startsWith(e.technical));
});

if (failures.length) {
  console.error(`knowledge: ${failures.length} failure(s)\n${failures.join('\n')}`);
  process.exit(1);
}
console.log(`knowledge: ${ENTRIES.length} concepts, ${aliases.size} aliases, all checks pass`);
