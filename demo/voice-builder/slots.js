// Domain schema for the local-hardware scenario: every decision is a slot.
// The engine (engine.js) is generic: it derives open questions, Jev questions, screen layout,
// invalidation and narration from these definitions. Adding a decision means adding a slot here.
//
// Slot fields
//   id, label, icon          identity; label also names the slot in navigation questions
//   kind                     'choice' (pick one option) | 'boolean' (yes/no preference)
//   relevant(c)              part of the build right now (else hidden; a set value is dropped)
//   required(c)              an open question while relevant and unset
//   question(c)              what the assistant asks (screen heading and voice)
//   jev                      instruction for the Jev question that fills this slot
//   options(c)               [{ value, label, spoken, describe, disabled?, effect?, transient? }]
//   aliases(c)               extra Jev answers that resolve to an option ("the newest one")
//   unsupported              { describe, say } for things the demo does not cover
//   pill(c)                  left-column summary of the decided value (null hides it)
//   render(c, r)             sections for the right column; r gives highlight/action helpers
//   facts(c, value)          rows [label, value] for "tell me more" and compare
//   say(c, value)            spoken "tell me more"
//   onSet(c, value)          follow-up actions (e.g. hardware implies on-premise)
import { ASSUMPTIONS as A, CONTEXTS, HARDWARE, MODELS, RAM_OPTIONS } from './data.js';
import { modelFit, placeArtifact, placements, recipes, speedWord, waysOut } from './estimator.js';

const gb = (n) => (n >= 100 ? Math.round(n).toLocaleString('en') : n.toFixed(1));
const sayGb = (n) => `${n >= 100 ? Math.round(n) : Math.round(n * 10) / 10} gigabytes`;
const month = (iso) =>
  new Date(`${iso}T00:00:00Z`).toLocaleString('en', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });
const shortMonth = (iso) =>
  new Date(`${iso}T00:00:00Z`).toLocaleString('en', {
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });
const byNewest = [...MODELS].sort((a, b) => b.created.localeCompare(a.created));
const placementWord = (fit) =>
  ({ gpu: 'GPU only', unified: 'unified memory', offload: 'RAM offload' })[fit] ?? 'does not fit';
const TAG = { best: 'BEST QUALITY', fastest: 'FASTEST', headroom: 'MOST HEADROOM' };
const machineWord = (hw) => (hw.kind === 'mac' ? 'Mac' : 'desktop');
const capacityOf = (hw) => (hw.kind === 'mac' ? hw.unifiedGb : hw.vramGb);

/** Everything the slots need, derived from the decided values. */
export function makeContext(values, detail = 2) {
  const hw = values.hw
    ? {
        ...HARDWARE[values.hw],
        ramGb: HARDWARE[values.hw].kind === 'desktop' ? (values.ram ?? null) : null,
      }
    : null;
  const model = MODELS.find((m) => m.key === values.model) ?? null;
  const opts = {
    reserve: Boolean(values.reserve),
    contextTokens: values.ctx ?? A.defaultContextTokens,
  };
  const ready = Boolean(model && hw && (hw.kind === 'mac' || hw.ramGb != null));
  const fit = ready ? modelFit(model, hw, opts) : null;
  const artifact = model?.artifacts.find((a) => a.q === values.recipe) ?? null;
  const chosen = ready && artifact ? placeArtifact(model, artifact, hw, opts) : null;
  return { values, hw, model, opts, ready, fit, chosen, detail };
}

function recipeName(artifact, detail) {
  if (detail <= 2) return `${artifact.bits}-bit`;
  if (detail === 3) return `${artifact.bits}-bit · ${artifact.q}`;
  return `${artifact.q} (${gb(artifact.gb)} GB)`;
}

function modelStatus(c, m) {
  if (!c.hw) return null;
  const f = modelFit(m, c.hw, c.opts);
  if (f.fit === 'gpu') return ['ok', '✓ Fits on GPU · est.'];
  if (f.fit === 'unified') return ['ok', '✓ Fits in memory · est.'];
  if (f.fit === 'offload') return ['warn', '◐ RAM offload · est.'];
  if (
    c.hw.kind === 'desktop' &&
    c.hw.ramGb == null &&
    modelFit(m, { ...c.hw, ramGb: Math.max(...RAM_OPTIONS) }, c.opts).fit !== 'none'
  ) {
    return ['m', '? depends on your RAM'];
  }
  return ['bad', "✗ Doesn't fit"];
}

// Facts rows are [label, shown value, spoken value?]; only rows with a spoken value are read aloud
// (e.g. in comparisons), so codes like "UD-Q4_K_M" stay on screen.
function placementFacts(c, p) {
  const rows = [
    ['Quantization', p.artifact.q],
    ['File size', `${gb(p.artifact.gb)} GB`, sayGb(p.artifact.gb)],
    [
      c.hw.kind === 'mac' ? 'Memory' : 'GPU memory',
      `${gb(p.gpuGb)} of ${capacityOf(c.hw)} GB`,
      `about ${sayGb(p.gpuGb)}`,
    ],
  ];
  if (c.hw.kind === 'desktop')
    rows.push([
      'System RAM',
      p.ramGb ? `${gb(p.ramGb)} GB offloaded` : 'none',
      p.ramGb ? `${sayGb(p.ramGb)} offloaded` : 'none',
    ]);
  rows.push([
    'KV cache',
    `${gb(p.kvGb)} GB at ${CONTEXTS.find((x) => x.tokens === c.opts.contextTokens)?.label ?? c.opts.contextTokens}`,
  ]);
  rows.push(['Speed', `${speedWord(p.fit)} · estimate`, speedWord(p.fit)]);
  rows.push(['Engine', `llama.cpp (${c.hw.backend})`]);
  rows.push(['Source', p.artifact.repo]);
  return rows;
}

function recipeTags(c) {
  const tags = new Map();
  for (const r of recipes(c.model, c.hw, c.opts)) tags.set(r.placement.artifact.q, r.kind);
  return tags;
}

export const SLOTS = [
  {
    id: 'family',
    label: 'model family',
    icon: 'model',
    kind: 'choice',
    static: true,
    relevant: (c) => !c.values.model,
    required: () => true,
    question: () => 'What would you like to run? You can say: the new Qwen model.',
    jev: 'Which AI model family does the speaker want to run, if any?',
    options: () => [
      {
        value: 'qwen',
        label: 'Qwen models',
        spoken: 'Qwen models',
        describe: 'Qwen, or a Qwen model',
      },
    ],
    unsupported: {
      describe: 'A different named AI model or model family, not Qwen',
      say: 'Only Qwen models are loaded in this demo.',
    },
    pill: () => ({ label: 'Qwen models', icon: 'model' }),
    render: (c, r) => [
      { type: 'heading', key: 'h-family', text: 'What would you like to run?' },
      {
        type: 'chips',
        items: [
          {
            key: 'c-qwen',
            label: 'Qwen models',
            action: r.act('family', 'qwen'),
            w: 140,
            solid: r.hl('family', 'qwen'),
          },
        ],
      },
      {
        type: 'text',
        key: 't-try',
        text: 'Try saying: "I want to run the new Qwen model at home."',
      },
    ],
  },
  {
    id: 'hosting',
    label: 'hosting',
    icon: 'server',
    kind: 'choice',
    static: true,
    relevant: () => true,
    required: () => false,
    question: () => 'Where do you want to run it?',
    jev: 'Where does the speaker want to run the model?',
    options: () => [
      {
        value: 'on_premise',
        label: 'On-premise',
        spoken: 'on your own machine',
        describe: 'At home, on their own computer or laptop, on-premise, or locally',
      },
      {
        value: 'cloud',
        label: 'Cloud',
        spoken: 'the cloud',
        describe: 'In the cloud, on a hosted service, or on a rented server',
        disabled: 'Cloud hosting is not in this demo yet; local machines only.',
      },
    ],
    pill: (c) => (c.hw ? null : { label: 'On-premise', icon: 'server' }),
    render: () => [],
  },
  {
    id: 'model',
    label: 'model',
    icon: 'model',
    kind: 'choice',
    static: true,
    relevant: (c) => Boolean(c.values.family || c.values.model),
    required: () => true,
    question: (c) =>
      c.hw ? 'Which model would you like?' : 'Here are the Qwen models, newest first. Which one?',
    jev: 'Which Qwen model does the speaker pick or refer to, if any?',
    options: () =>
      byNewest.map((m) => ({
        value: m.key,
        label: `${m.l1} ${m.l2}`,
        spoken: m.spoken,
        describe: m.describe,
      })),
    aliases: () => [
      {
        value: 'newest',
        describe: 'The new, newest or latest Qwen model, without naming one',
        resolve: byNewest[0].key,
      },
    ],
    pill: (c) => ({ label: c.model.id.split('/')[1], icon: 'model' }),
    facts: (c, value) => {
      const m = MODELS.find((x) => x.key === value);
      const rows = [
        ['Repository', m.id],
        ['Released', shortMonth(m.created), month(m.created)],
        ['Parameters', m.params, `${m.params.replace(' B', '')} billion`],
        ...m.notes.map((n) => ['Note', n]),
        [
          'Smallest file',
          `${gb(Math.min(...m.artifacts.map((a) => a.gb)))} GB`,
          sayGb(Math.min(...m.artifacts.map((a) => a.gb))),
        ],
        ['Licence', m.licence],
        ['Intelligence Index', 'pending AA snapshot'],
      ];
      const status = modelStatus(c, m);
      if (status)
        rows.push([
          `On your ${machineWord(c.hw)}`,
          status[1],
          status[1].replace(/^[^A-Za-z?]+/, '').replace(' · est.', ', estimated'),
        ]);
      return rows;
    },
    say: (c, value) => {
      const m = MODELS.find((x) => x.key === value);
      const smallest = Math.min(...m.artifacts.map((a) => a.gb));
      const status = modelStatus(c, m);
      const fit = status
        ? ` On your ${machineWord(c.hw)}: ${status[1].replace(/^[^A-Za-z?]+/, '').replace(' · est.', ', estimated')}.`
        : '';
      return `${m.spoken} was released in ${month(m.created)}, has ${m.params.replace(' B', ' billion')} parameters, and its smallest file is ${sayGb(smallest)}.${fit}`;
    },
    render: (c, r) => [
      {
        type: 'heading',
        key: 'h-model',
        text: `Qwen models, newest first${c.hw ? ` · fit on your ${machineWord(c.hw)}` : ''}${r.focused ? ' (revisiting)' : ''}`,
      },
      {
        type: 'models',
        items: byNewest.map((m) => ({
          key: m.key,
          tip: `model:${m.key}`,
          l1: m.l1,
          l2: m.l2,
          meta:
            c.detail >= 3 ? `${m.params} params · ${shortMonth(m.created)}` : shortMonth(m.created),
          status: modelStatus(c, m),
          hl: r.hl('model', m.key),
          action: r.act('model', m.key),
        })),
      },
    ],
  },
  {
    id: 'hw',
    label: 'hardware',
    icon: 'gpu',
    kind: 'choice',
    static: true,
    relevant: () => true,
    required: () => true,
    question: () =>
      'What hardware do you have? An RTX 5090 desktop, or a MacBook Pro with the M5 Max?',
    jev: 'Which computer does the speaker say they have or want to use?',
    options: () =>
      Object.values(HARDWARE).map((h) => ({
        value: h.key,
        label: h.label,
        spoken: h.spoken,
        describe:
          h.kind === 'mac'
            ? `${h.describe}, or a Mac or MacBook`
            : `${h.describe}, or simply "a 5090"`,
      })),
    unsupported: {
      describe: 'A different computer or graphics card',
      say: 'Only an RTX 5090 desktop and an M5 Max MacBook Pro are in this demo.',
    },
    onSet: () => [{ type: 'set', slot: 'hosting', value: 'on_premise' }],
    pill: (c) => ({ label: c.hw.label, icon: c.hw.kind === 'mac' ? 'cpu' : 'gpu' }),
    facts: (c, value) => {
      const h = HARDWARE[value];
      return h.kind === 'mac'
        ? [
            [
              'GPU memory',
              '128 GB unified (shared with CPU)',
              '128 gigabytes, shared with the CPU',
            ],
            ['Bandwidth', '614 GB/s', '614 gigabytes per second'],
            ['CPU', h.cpu],
            ['Backend', h.backend],
          ]
        : [
            ['GPU memory', '32 GB VRAM', '32 gigabytes'],
            ['Bandwidth', '~1,792 GB/s (secondary sources)', 'about 1,800 gigabytes per second'],
            ['System RAM', c.values.ram ? `${c.values.ram} GB` : 'not said yet'],
            ['CPU', h.cpu],
            ['Backend', h.backend],
          ];
    },
    say: (c, value) => {
      const h = HARDWARE[value];
      return h.kind === 'mac'
        ? 'The MacBook Pro with the M5 Max has 128 gigabytes of unified memory shared by the CPU and GPU, with 614 gigabytes per second of bandwidth.'
        : 'The RTX 5090 has 32 gigabytes of video memory. Anything bigger has to spill into system RAM, which is slower.';
    },
    render: (c, r) => [
      {
        type: 'heading',
        key: 'h-hw',
        text: `What hardware do you have?${r.focused ? ' (revisiting)' : ''}`,
      },
      {
        type: 'cards',
        w: 196,
        items: Object.values(HARDWARE).map((h) => ({
          key: `hw-${h.key}`,
          icon: h.kind === 'mac' ? 'cpu' : 'gpu',
          l1: h.label,
          l2: h.kind === 'mac' ? '128 GB unified memory' : '32 GB VRAM',
          action: r.act('hw', h.key),
          hl: r.hl('hw', h.key),
        })),
      },
    ],
  },
  {
    id: 'ram',
    label: 'system RAM',
    icon: 'ram',
    kind: 'choice',
    static: true,
    relevant: (c) => c.hw?.kind === 'desktop',
    required: () => true,
    question: () => 'How much RAM does your desktop have?',
    jev: 'How much system memory (RAM) does the speaker say their computer has?',
    options: () =>
      RAM_OPTIONS.map((n) => ({
        value: n,
        label: `${n} GB RAM`,
        spoken: `${n} gigabytes of RAM`,
        describe: `${n} GB of RAM`,
      })),
    unsupported: {
      describe: 'Another amount of RAM',
      say: 'This demo covers 32, 64 or 128 gigabytes of RAM.',
    },
    pill: (c) => ({ label: `${c.values.ram} GB RAM`, icon: 'ram' }),
    render: (c, r) => [
      { type: 'heading', key: 'h-ram', text: 'How much RAM does your desktop have?' },
      {
        type: 'chips',
        items: RAM_OPTIONS.map((n) => ({
          key: `ram-${n}`,
          label: `${n} GB`,
          action: r.act('ram', n),
          w: 90,
          solid: r.hl('ram', n),
        })),
      },
    ],
  },
  {
    id: 'reserve',
    label: 'keep memory free for other apps',
    icon: 'shield',
    kind: 'boolean',
    static: true,
    relevant: (c) => Boolean(c.hw),
    required: () => false,
    jev: 'Does the speaker want to keep using their computer for other things while the model runs, or leave memory free for other apps?',
    spoken: () => `keeping ${A.reserveGb} gigabytes free for your other apps`,
    pill: () => ({ label: `Keep ${A.reserveGb} GB free for me`, icon: 'shield' }),
    render: () => [],
  },
  {
    id: 'wayOut',
    label: 'way out',
    icon: 'rack',
    kind: 'choice',
    relevant: (c) => c.ready && c.fit.fit === 'none',
    required: () => true,
    question: (c) => {
      const w = waysOut(c.model, c.hw, c.opts);
      return `Do you want a different model${w.alternative ? `, like ${w.alternative.spoken}` : ''}, or plan bigger hardware?`;
    },
    jev: 'Which way out does the speaker pick for a model that does not fit?',
    options: (c) => {
      const w = waysOut(c.model, c.hw, c.opts);
      const later = (what) =>
        `${what} builds are not in this demo yet. Pick a different model to continue.`;
      return [
        {
          value: 'different_model',
          label: 'Different model',
          sub: w.alternative ? `${w.alternative.l2} fits` : 'none fits here',
          icon: 'model',
          spoken: 'a different model',
          describe: 'A different, smaller model that fits',
          transient: true,
          effect: () =>
            w.alternative ? [{ type: 'set', slot: 'model', value: w.alternative.key }] : [],
        },
        {
          value: 'more_gpus',
          label: 'More GPUs',
          sub: `≥ ${w.gpus5090} × RTX 5090`,
          icon: 'gpu',
          spoken: 'more GPUs',
          describe: 'Buy more graphics cards',
          note: later('Multi-GPU'),
        },
        {
          value: 'ram_server',
          label: 'Huge-RAM server',
          sub: `≥ ${w.ramServerGb} GB RAM, slow`,
          icon: 'ram',
          spoken: 'a huge-RAM server',
          describe: 'A server with lots of RAM',
          note: later('Server'),
        },
        {
          value: 'server_rack',
          label: 'Server rack',
          sub: w.rackGpus ? `≥ ${w.rackGpus} × 96 GB GPUs` : 'datacenter GPUs',
          icon: 'rack',
          spoken: 'a server rack',
          describe: 'A server rack or datacenter GPUs',
          note: later('Rack'),
        },
        {
          value: 'hosted_api',
          label: 'Hosted API',
          sub: 'if a provider serves it',
          icon: 'cloud',
          spoken: 'a hosted API',
          describe: 'Use a hosted API or the cloud',
          note: later('Hosted'),
        },
      ];
    },
    pill: (c) => ({
      label: `Plan: ${
        SLOT('wayOut')
          .options(c)
          .find((o) => o.value === c.values.wayOut).label
      }`,
      icon: 'rack',
    }),
    render: (c, r) => {
      const w = waysOut(c.model, c.hw, c.opts);
      const options = SLOT('wayOut').options(c);
      const sections = [
        ...SLOT('model').render(c, { ...r, focused: false }),
        {
          type: 'heading',
          key: 'h-miss',
          text: `${c.model.l1} ${c.model.l2} needs at least ${gb(w.smallestGb)} GB (smallest file). Your ${machineWord(c.hw)} has ${w.capacityGb} GB.`,
        },
        {
          type: 'text',
          key: 't-miss',
          text: 'File sizes are a lower bound: enough to prove a miss. Ways out:',
        },
        {
          type: 'cards',
          items: options.map((o) => ({
            key: `out-${o.value}`,
            icon: o.icon,
            l1: o.label,
            l2: o.sub,
            action: r.act('wayOut', o.value),
            hl: r.hl('wayOut', o.value),
          })),
        },
      ];
      const picked = options.find((o) => o.value === c.values.wayOut);
      if (picked?.note)
        sections.push({ type: 'text', key: 't-wayout', cls: 'warn', text: picked.note });
      return sections;
    },
  },
  {
    id: 'recipe',
    label: 'version (quantization)',
    icon: 'engine',
    kind: 'choice',
    relevant: (c) => c.ready && c.fit.fit !== 'none',
    required: () => true,
    question: (c) => {
      const tags = recipeTags(c);
      const named = [...tags].map(
        ([q, kind]) =>
          `${c.model.artifacts.find((a) => a.q === q).bits}-bit for ${kind === 'best' ? 'best quality' : kind === 'fastest' ? 'speed' : 'the most headroom'}`,
      );
      return `Here are the versions that fit: ${named.join(', ')}. Which one?`;
    },
    jev: 'Which version of the model (quantization option) does the speaker pick?',
    options: (c) => {
      const tags = recipeTags(c);
      return placements(c.model, c.hw, c.opts)
        .filter((p) => p.fit !== 'none')
        .map((p) => {
          const tag = tags.get(p.artifact.q);
          return {
            value: p.artifact.q,
            label: recipeName(p.artifact, c.detail),
            spoken: `the ${p.artifact.bits}-bit version`,
            describe: `${tag ? `${TAG[tag].toLowerCase()}: ` : ''}the ${p.artifact.bits}-bit one (${p.artifact.q}), ${placementWord(p.fit)}`,
          };
        });
    },
    pill: (c) => ({
      label: `${recipeName(c.chosen.artifact, c.detail)} · llama.cpp · ${placementWord(c.chosen.fit)}`,
      icon: 'engine',
    }),
    facts: (c, value) =>
      placementFacts(
        c,
        placeArtifact(
          c.model,
          c.model.artifacts.find((a) => a.q === value),
          c.hw,
          c.opts,
        ),
      ),
    say: (c, value) => {
      const p = placeArtifact(
        c.model,
        c.model.artifacts.find((a) => a.q === value),
        c.hw,
        c.opts,
      );
      const where =
        p.fit === 'offload'
          ? `, plus ${sayGb(p.ramGb)} in system RAM, which is slower`
          : p.fit === 'unified'
            ? ' of unified memory'
            : ' of GPU memory, with nothing in system RAM';
      return `The ${p.artifact.bits}-bit version is a ${sayGb(p.artifact.gb)} file. It needs about ${sayGb(p.gpuGb)}${where}. These are estimates.`;
    },
    render: (c, r) => {
      const tags = recipeTags(c);
      const cap = capacityOf(c.hw);
      const fits = placements(c.model, c.hw, c.opts).filter((p) => p.fit !== 'none');
      const recommended = fits.filter((p) => tags.has(p.artifact.q));
      const others = fits.filter((p) => !tags.has(p.artifact.q));
      const sections = [
        {
          type: 'heading',
          key: 'h-recipes',
          text: `${c.model.id.split('/')[1]} on your ${machineWord(c.hw)}${c.opts.reserve ? `, ${A.reserveGb} GB kept free` : ''}${r.focused ? ' (revisiting)' : ''}`,
        },
        {
          type: 'recipes',
          items: recommended.map((p) => ({
            key: `R-${p.artifact.q}`,
            tag: TAG[tags.get(p.artifact.q)],
            title: recipeName(p.artifact, c.detail),
            sub: `llama.cpp · ${p.fit === 'offload' ? `${p.ramGb.toFixed(1)} GB in RAM` : placementWord(p.fit)}`,
            memLabel: `${c.hw.kind === 'mac' ? 'Memory' : 'GPU'} ${p.gpuGb.toFixed(1)} / ${cap} GB`,
            memFrac: p.gpuGb / cap,
            reserveFrac: c.hw.kind === 'mac' || c.opts.reserve ? p.poolGb / cap : null,
            ramLabel:
              c.hw.kind === 'desktop'
                ? p.ramGb
                  ? `RAM +${p.ramGb.toFixed(1)} GB of ${c.hw.ramGb}`
                  : 'RAM: model not in RAM'
                : null,
            ramFrac: c.hw.kind === 'desktop' ? p.ramGb / c.hw.ramGb : 0,
            speed: `${speedWord(p.fit)} · est.`,
            status: ['warn', '? Likely fits · estimate'],
            hl: r.hl('recipe', p.artifact.q),
            action: r.act('recipe', p.artifact.q),
          })),
        },
      ];
      const chips = [
        {
          key: 'c-reserve',
          label: c.opts.reserve
            ? `Keeping ${A.reserveGb} GB free · undo`
            : `Keep ${A.reserveGb} GB free for my apps`,
          action: c.opts.reserve ? 'clear:reserve' : r.act('reserve', true),
          w: 240,
          solid: c.opts.reserve,
        },
        ...others.slice(0, 2).map((p) => ({
          key: `also-${p.artifact.q}`,
          label: `Also fits: ${recipeName(p.artifact, Math.min(c.detail, 3))}`,
          action: r.act('recipe', p.artifact.q),
          w: 180,
        })),
      ];
      sections.push({ type: 'chips', items: chips });
      sections.push({
        type: 'text',
        key: 't-recipes',
        text: `Estimates at ${CONTEXTS.find((x) => x.tokens === c.opts.contextTokens)?.label} context: file + KV cache + ${A.engineOverheadGb} GB overhead.${c.hw.kind === 'mac' ? ` Line = ${Math.round(A.macGpuShare * 100)}% GPU share (assumption).` : ''}`,
      });
      return sections;
    },
  },
  {
    id: 'ctx',
    label: 'context length',
    icon: 'ctx',
    kind: 'choice',
    static: true,
    relevant: (c) => Boolean(c.chosen),
    required: () => true,
    question: () =>
      'How much context, or conversation memory, do you need? 32 thousand tokens is plenty for chat.',
    jev: 'How much context (conversation memory) does the speaker want?',
    options: (c) =>
      CONTEXTS.map((x) => ({
        value: x.tokens,
        label: `Context ${x.label}`,
        spoken: `${Math.round(x.tokens / 1024)} thousand tokens of context`,
        describe: {
          32768: '32K tokens, short conversations, or the default',
          131072: '128K tokens, long documents',
          262144: '256K or 262K tokens, the maximum',
        }[x.tokens],
        placement:
          c.chosen &&
          placeArtifact(c.model, c.chosen.artifact, c.hw, { ...c.opts, contextTokens: x.tokens }),
      })),
    pill: (c) => ({
      label: `Context ${CONTEXTS.find((x) => x.tokens === c.values.ctx).label}`,
      icon: 'ctx',
    }),
    render: (c, r) => [
      { type: 'heading', key: 'h-ctx', text: 'How much context (conversation memory)?' },
      {
        type: 'options',
        items: SLOT('ctx')
          .options(c)
          .map((o) => {
            const p = o.placement;
            const status =
              p.fit === 'gpu' || p.fit === 'unified'
                ? ['ok', '✓ within budget']
                : p.fit === 'offload'
                  ? ['warn', `◐ spills ${p.ramGb.toFixed(1)} GB to RAM`]
                  : ['bad', '✗ too big'];
            return {
              key: `X-${o.value}`,
              big: CONTEXTS.find((x) => x.tokens === o.value).label,
              l2: `+${p.kvGb.toFixed(1)} GB · total ${p.totalGb.toFixed(1)} GB`,
              status,
              action: r.act('ctx', o.value),
              hl: r.hl('ctx', o.value),
            };
          }),
      },
    ],
  },
  {
    id: 'usage',
    label: 'how you will use it',
    icon: 'code',
    kind: 'choice',
    static: true,
    relevant: (c) => Boolean(c.chosen),
    required: () => true,
    question: () => 'How will you use it: in a chat app, or from your own code?',
    jev: 'How will the speaker use the model?',
    options: () => [
      {
        value: 'chat',
        label: 'Chat app',
        sub: 'type and talk',
        icon: 'chat',
        spoken: 'a chat app',
        describe: 'Chatting with it in an app or a web chat UI',
      },
      {
        value: 'api',
        label: 'API from my code',
        sub: 'OpenAI-compatible',
        icon: 'code',
        spoken: 'the API from your code',
        describe: 'Calling it from their own code, scripts, an API, or an app they build',
      },
    ],
    pill: (c) =>
      c.values.usage === 'api'
        ? { label: 'Use: API from my code', icon: 'code' }
        : { label: 'Use: chat app', icon: 'chat' },
    render: (c, r) => [
      { type: 'heading', key: 'h-use', text: 'How will you use it?' },
      {
        type: 'cards',
        w: 196,
        items: SLOT('usage')
          .options(c)
          .map((o) => ({
            key: `use-${o.value}`,
            icon: o.icon,
            l1: o.label,
            l2: o.sub,
            action: r.act('usage', o.value),
            hl: r.hl('usage', o.value),
          })),
      },
    ],
  },
];

export const SLOT = (id) => SLOTS.find((s) => s.id === id);

/** Left-column machine picture. */
export function machineView(c) {
  if (!c.hw) return null;
  const cap = capacityOf(c.hw);
  return {
    kind: c.hw.kind,
    lines:
      c.hw.kind === 'mac'
        ? c.hw.lines
        : [c.hw.lines[0], c.hw.ramGb ? `${c.hw.ramGb} GB RAM` : 'RAM: not said yet', c.hw.cpu],
    memFrac: c.chosen ? c.chosen.gpuGb / cap : 0,
    memLabel: c.chosen
      ? `${c.hw.kind === 'mac' ? 'Memory' : 'GPU'} in use: ${c.chosen.gpuGb.toFixed(1)} GB (est.)`
      : c.hw.kind === 'mac'
        ? 'Memory: idle'
        : 'GPU: idle',
  };
}

/** Right column when every open question is answered. */
export function complete(c) {
  if (!c.chosen) return [];
  const other = Object.values(HARDWARE).find((h) => h.key !== c.hw.key);
  const fitText =
    c.chosen.fit === 'offload'
      ? `${c.chosen.ramGb.toFixed(1)} GB spills to RAM, slower`
      : 'no RAM offload';
  return [
    {
      type: 'summary',
      key: 'done',
      lines: [
        ['t b', 'Open questions: 0', 18],
        ['warn', '? Likely fits: estimate, not verified'],
        [
          't',
          `${c.hw.kind === 'mac' ? 'Memory' : 'GPU'}: ${c.chosen.gpuGb.toFixed(1)} of ${c.chosen.poolGb.toFixed(1)} GB usable${c.opts.reserve ? ` · ${A.reserveGb} GB kept free for you` : ''}`,
        ],
        [
          't',
          c.hw.kind === 'mac' ? 'Unified memory: model and apps share one pool' : `RAM: ${fitText}`,
        ],
        [
          't',
          `${c.values.usage === 'api' ? 'Serve with' : 'Run with'} llama.cpp (${c.hw.backend}): llama-server ${c.values.usage === 'api' ? 'gives an OpenAI-compatible API' : 'includes a web chat UI'}`,
        ],
        ['m', 'Becomes "verified" once a measurement for this setup exists.', 11],
      ],
    },
    {
      type: 'chips',
      items: [
        {
          key: 'n-other',
          label: `Compare with ${other.label}`,
          action: `set:hw:${other.key}`,
          w: 270,
        },
        { key: 'n-reset', label: 'Start over', action: 'reset', w: 120 },
      ],
    },
  ];
}

export const COMPLETE_SAY = (c) =>
  `That's everything. ${c.model.spoken}, the ${c.chosen.artifact.bits}-bit version, should fit on your ${machineWord(c.hw)}, as an estimate. ${c.values.usage === 'api' ? 'llama-server gives you an OpenAI-compatible API.' : 'llama-server includes a web chat.'}`;

/** What changed in the build, said out loud after a turn. */
export function consequence(prev, c) {
  const changed = (k) => prev.values[k] !== c.values[k];
  const parts = [];
  if (
    c.ready &&
    (changed('model') ||
      changed('hw') ||
      changed('ram') ||
      changed('reserve') ||
      (!prev.ready && c.ready))
  ) {
    const w = c.fit.fit === 'none' ? waysOut(c.model, c.hw, c.opts) : null;
    if (w)
      parts.push(
        `That model needs at least ${sayGb(w.smallestGb)}, and your ${machineWord(c.hw)} has ${w.capacityGb}, so it doesn't fit.`,
      );
    else if (c.fit.fit === 'gpu') parts.push('It fits on your GPU.');
    else if (c.fit.fit === 'unified') parts.push("It fits in your Mac's memory.");
    else if (c.fit.fit === 'offload')
      parts.push('It fits, but part of it spills into system RAM, which is slower.');
  }
  if (c.chosen && (changed('recipe') || changed('ctx'))) {
    const p = c.chosen;
    parts.push(
      `That uses about ${sayGb(p.gpuGb)}${p.ramGb ? ` plus ${sayGb(p.ramGb)} of RAM` : ''}.`,
    );
  }
  return parts.join(' ');
}
