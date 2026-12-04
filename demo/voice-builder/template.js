// Phrase templates (phrasebook.json). Every user-facing sentence and label comes from data.
//
// Template syntax
//   {path}            value from the scope (dot path: {model.spoken}, {item.gb})
//   {path|f|g:arg}    formatters, applied left to right (see FORMATS)
//   {@key}            another phrase, rendered with the same scope (phrases combine)
// A phrase is a string or a list of variants; a variant is a string or
// { text, minDetail?, maxDetail? } (detail 1 = plain words … 5 = expert).
// Variants are picked with a seeded random generator: varied wording, yet a replay with the same
// seed says the same words. The same variant is not used twice in a row for a key.

const hash = (s) => {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
};
const mulberry32 = (a) => () => {
  a = (a + 0x6d2b79f5) | 0;
  let t = Math.imul(a ^ (a >>> 15), 1 | a);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

const date = (iso, month) =>
  new Date(`${iso}T00:00:00Z`).toLocaleString('en', { month, year: 'numeric', timeZone: 'UTC' });
const num = (n) =>
  n >= 100 ? Math.round(n).toLocaleString('en') : (Math.round(n * 10) / 10).toString();

export function get(scope, path) {
  let v = scope;
  for (const k of path.split('.')) {
    if (v == null) return undefined;
    v = v[k];
  }
  return v;
}

export function createPhrasebook(book, { seed = 'seed' } = {}) {
  const last = new Map();
  let base = seed;
  let counter = 0;

  const FORMATS = {
    gb: (v) => num(v), // 23.8, 159.5, 4,892
    fixed1: (v) => Number(v).toFixed(1),
    fixed2: (v) => Number(v).toFixed(2),
    // $0.35, $4.80, $12, $8,499: cents only below $10
    usd: (v) => `$${Number(v) < 10 ? Number(v).toFixed(2) : Math.round(v).toLocaleString('en')}`,
    int: (v) => Math.round(v).toLocaleString('en'),
    pct: (v) => `${Math.round(v * 100)}%`,
    // 0.95 → "95th", 0.5 → "50th", 0.99 → "99th" (an ordinal percentile)
    pctile: (v) => {
      const n = Math.round(v * 100);
      const suffix =
        n % 100 >= 11 && n % 100 <= 13 ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' }[n % 10] ?? 'th');
      return `${n}${suffix}`;
    },
    month: (v) => date(v, 'long'),
    shortMonth: (v) => date(v, 'short'),
    lower: (v) => String(v).toLowerCase(),
    upper: (v) => String(v).toUpperCase(),
    // {optionsSpoken|upto:3} keeps the first three entries (long lists are read as examples)
    upto: (v, n) => (v ?? []).slice(0, Number(n)),
    list: (v, conj) => andList(v, conj),
    count: (v) => (Array.isArray(v) ? v.length : 0),
    // {options|where:tag} keeps entries whose item has a truthy "tag"
    where: (v, path) => (v ?? []).filter((el) => get(el.item ?? el, path)),
    // {options|map:recipe.tagged} renders a phrase per entry (entry as "item", itself as "option")
    map: (v, key, scope, detail) =>
      (v ?? []).map((el) => say(key, { ...scope, item: el.item ?? el, option: el }, { detail })),
    // {fit|phrase:status.fit} renders the phrase "status.fit.<value>"
    phrase: (v, prefix, scope, detail) => say(`${prefix}.${v}`, scope, { detail }),
  };

  function andList(items, conj = 'and') {
    const xs = (items ?? []).filter(Boolean);
    if (xs.length <= 1) return xs.join('');
    return `${xs.slice(0, -1).join(', ')} ${say(`word.${conj}`, {})} ${xs.at(-1)}`;
  }

  function render(template, scope, { detail = 2 } = {}) {
    if (template == null) return '';
    return String(template)
      .replace(/\{([^{}]+)\}/g, (_, expr) => {
        const [head, ...fmts] = expr.split('|');
        let v = head.startsWith('@')
          ? say(head.slice(1), scope, { detail })
          : get(scope, head.trim());
        for (const f of fmts) {
          if (v == null || v === '') return '';
          const [name, arg] = f.split(':');
          const fn = FORMATS[name];
          if (!fn) throw new Error(`Unknown format ${name} in "${template}"`);
          v = fn(v, arg, scope, detail);
        }
        return v == null ? '' : String(v);
      })
      .replace(/\s+([,.;:!?])/g, '$1')
      .replace(/\s{2,}/g, ' ')
      .trim();
  }

  function variants(key, detail) {
    const entry = book[key];
    if (entry == null) throw new Error(`Missing phrase "${key}"`);
    const all = (Array.isArray(entry) ? entry : [entry]).map((v) =>
      typeof v === 'string' ? { text: v } : v,
    );
    const fit = all.filter((v) => (v.minDetail ?? 1) <= detail && detail <= (v.maxDetail ?? 5));
    return fit.length ? fit : all;
  }

  function say(key, scope = {}, { detail = 2 } = {}) {
    const vs = variants(key, detail);
    let i = 0;
    if (vs.length > 1) {
      const rnd = mulberry32(hash(`${base}:${key}:${counter++}`));
      i = Math.floor(rnd() * vs.length);
      if (i === last.get(key)) i = (i + 1) % vs.length;
    }
    last.set(key, i);
    return render(vs[i].text, scope, { detail });
  }

  return {
    say,
    render,
    list: andList,
    has: (key) => key in book,
    /** [pattern, replacement] pairs that turn screen text into speakable text. */
    speech: book['speech.replace'] ?? [],
    /** New seed per turn: replaying a session with the same seeds gives the same words. */
    reseed(s) {
      base = s;
      counter = 0;
    },
  };
}
