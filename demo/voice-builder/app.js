// Voice builder demo: live mic → ElevenLabs realtime STT → Jev typed questions → build state → SVG view.
// Speech and clicks dispatch the same actions. Partial transcripts drive instant keyword hints and
// high-confidence Jev answers; committed segments apply normal-confidence answers.
import { ASSUMPTIONS as A, CONTEXTS, HARDWARE, MODELS, RAM_OPTIONS } from './data.js';
import { modelFit, placeArtifact, recipes, speedWord, waysOut } from './estimator.js';
import { startStt } from './stt.js';
import { createView } from './view.js';

// ---------- state ----------
const initialState = () => ({
  family: null, // 'qwen'
  hosting: null, // 'on_premise' | 'cloud'
  hw: null, // HARDWARE key
  ramGb: null,
  model: null, // MODELS key
  reserve: false,
  recipe: null, // artifact quantization id
  ctx: null, // context tokens
  usage: null, // 'chat' | 'api'
  wayOut: null,
  hints: {}, // tentative highlights: { model, hw, recipe, ctx }
  literacy: 1, // smoothed Jev score, 0..4; detail level = literacy + 1
  note: null,
});
let state = initialState();
const newestKey = [...MODELS].sort((a, b) => b.created.localeCompare(a.created))[0].key;

const TAG = { best: 'BEST QUALITY', fastest: 'FASTEST', headroom: 'MOST HEADROOM' };
const WAYOUT = {
  different_model: 'Different model',
  more_gpus: 'More GPUs',
  ram_server: 'Huge-RAM server',
  server_rack: 'Server rack',
  hosted_api: 'Hosted API',
};

const hwObj = () => (state.hw ? { ...HARDWARE[state.hw], ramGb: state.ramGb } : null);
const modelObj = () => MODELS.find((m) => m.key === state.model) ?? null;
const opts = (s = state) => ({
  reserve: s.reserve,
  contextTokens: s.ctx ?? A.defaultContextTokens,
});
const ctxLabel = (tokens) => CONTEXTS.find((c) => c.tokens === tokens)?.label ?? `${tokens} tokens`;
const detailLevel = () => Math.max(1, Math.min(5, Math.round(state.literacy) + 1));
const month = (iso) =>
  new Date(`${iso}T00:00:00Z`).toLocaleString('en', {
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });
const gb = (n) => (n >= 100 ? Math.round(n).toLocaleString('en') : n.toFixed(1));

function recipeName(artifact, detail) {
  if (detail <= 2) return `${artifact.bits}-bit`;
  if (detail === 3) return `${artifact.bits}-bit · ${artifact.q}`;
  return `${artifact.q} (${gb(artifact.gb)} GB)`;
}
const placementWord = (fit) =>
  ({ gpu: 'GPU only', unified: 'unified memory', offload: 'RAM offload' })[fit] ?? 'does not fit';

function chosenPlacement() {
  const model = modelObj();
  const hw = hwObj();
  if (!model || !hw || !state.recipe) return null;
  const artifact = model.artifacts.find((a) => a.q === state.recipe);
  return artifact ? placeArtifact(model, artifact, hw, opts()) : null;
}

function fitStatus(model, hw) {
  const f = modelFit(model, hw, opts());
  if (f.fit === 'gpu') return ['ok', '✓ Fits on GPU · est.'];
  if (f.fit === 'unified') return ['ok', '✓ Fits in memory · est.'];
  if (f.fit === 'offload') return ['warn', '◐ RAM offload · est.'];
  if (
    hw.kind === 'desktop' &&
    hw.ramGb == null &&
    modelFit(model, { ...hw, ramGb: Math.max(...RAM_OPTIONS) }, opts()).fit !== 'none'
  ) {
    return ['m', '? depends on your RAM'];
  }
  return ['bad', "✗ Doesn't fit"];
}

// ---------- actions (speech and clicks) ----------
function dispatch(action) {
  const [verb, field, value] = action.split(':');
  const s = state;
  s.note = null;
  if (verb === 'reset') {
    state = { ...initialState(), literacy: s.literacy };
  } else if (verb === 'toggle' && field === 'reserve') {
    s.reserve = !s.reserve;
  } else if (verb === 'clear') {
    if (field === 'model')
      Object.assign(s, { model: null, recipe: null, ctx: null, usage: null, wayOut: null });
    else if (field === 'hw')
      Object.assign(s, { hw: null, ramGb: null, recipe: null, wayOut: null });
    else if (field === 'family')
      Object.assign(s, {
        family: null,
        model: null,
        recipe: null,
        ctx: null,
        usage: null,
        wayOut: null,
      });
    else s[field] = null;
  } else if (verb === 'set') {
    if (field === 'family') s.family = value;
    else if (field === 'hosting') {
      s.hosting = value;
      if (value === 'cloud') s.note = 'Cloud hosting is not in this demo yet; local machines only.';
    } else if (field === 'hw') {
      const next = value === 'other' ? (s.hw === 'm5max' ? 'desktop5090' : 'm5max') : value;
      Object.assign(s, {
        hw: next,
        hosting: 'on_premise',
        recipe: null,
        wayOut: null,
        ramGb: next === 'm5max' ? null : s.ramGb,
      });
    } else if (field === 'ram') {
      if (s.hw !== 'm5max') s.ramGb = Number(value);
    } else if (field === 'model') {
      if (value !== s.model)
        Object.assign(s, {
          model: value,
          family: 'qwen',
          recipe: null,
          ctx: null,
          usage: null,
          wayOut: null,
        });
    } else if (field === 'recipe') {
      if (modelObj()?.artifacts.some((a) => a.q === value)) s.recipe = value;
    } else if (field === 'ctx') {
      s.ctx = Number(value);
    } else if (field === 'usage') {
      s.usage = value;
    } else if (field === 'wayout') {
      // Ways out only exist while the chosen model does not fit this machine.
      const model = modelObj();
      const hw = hwObj();
      if (model && hw && modelFit(model, hw, opts()).fit === 'none') {
        if (value === 'different_model') {
          const alt = waysOut(model, hw, opts()).alternative;
          if (alt) Object.assign(s, { model: alt.key, recipe: null, wayOut: null });
        } else {
          s.wayOut = value;
        }
      }
    }
  }
  s.hints = {};
  render();
}

// ---------- view model ----------
let current = { vm: null, recipes: [] };

function hardwareQuestion(sections) {
  sections.push({ type: 'heading', key: 'h-hw', text: 'What hardware do you have?' });
  sections.push({
    type: 'cards',
    w: 196,
    items: Object.values(HARDWARE).map((h) => ({
      key: `hw-${h.key}`,
      icon: h.kind === 'mac' ? 'cpu' : 'gpu',
      l1: h.label,
      l2: h.kind === 'mac' ? '128 GB unified memory' : '32 GB VRAM',
      action: `set:hw:${h.key}`,
      hl: state.hints.hw === h.key,
    })),
  });
}

function ramQuestion(sections) {
  sections.push({ type: 'heading', key: 'h-ram', text: 'How much RAM does your desktop have?' });
  sections.push({
    type: 'chips',
    items: RAM_OPTIONS.map((n) => ({
      key: `ram-${n}`,
      label: `${n} GB`,
      action: `set:ram:${n}`,
      w: 90,
    })),
  });
}

function modelsSection(sections, hw, detail) {
  sections.push({
    type: 'heading',
    key: 'h-models',
    text: `Qwen models, newest first${hw ? ` · fit on your ${hw.kind === 'mac' ? 'Mac' : 'desktop'}` : ''}`,
  });
  sections.push({
    type: 'models',
    items: [...MODELS]
      .sort((a, b) => b.created.localeCompare(a.created))
      .map((m) => ({
        key: m.key,
        l1: m.l1,
        l2: m.l2,
        meta: detail >= 3 ? `${m.params} params · ${month(m.created)}` : month(m.created),
        status: hw ? fitStatus(m, hw) : null,
        hl: state.model === m.key || state.hints.model === m.key,
        action: `set:model:${m.key}`,
      })),
  });
}

function derive() {
  const s = state;
  const hw = hwObj();
  const model = modelObj();
  const detail = detailLevel();
  const chosen = chosenPlacement();
  const capacity = hw ? (hw.kind === 'mac' ? hw.unifiedGb : hw.vramGb) : 1;
  const hwShort = hw?.kind === 'mac' ? 'Mac' : 'desktop';
  let shownRecipes = [];

  const left = [];
  if (s.hosting === 'cloud')
    left.push({
      key: 'hosting',
      label: 'Cloud (not in this demo)',
      icon: 'cloud',
      action: 'clear:hosting',
    });
  else if (s.hosting === 'on_premise' || hw)
    left.push({
      key: 'hosting',
      label: `On-premise · your ${hw ? hwShort : 'computer'}`,
      icon: 'server',
      action: 'clear:hosting',
    });
  if (s.family && !model)
    left.push({ key: 'family', label: 'Qwen models', icon: 'model', action: 'clear:family' });
  if (model)
    left.push({
      key: 'model',
      label: model.id.split('/')[1],
      icon: 'model',
      action: 'clear:model',
    });
  if (hw)
    left.push({
      key: 'hw',
      label: hw.kind === 'desktop' && hw.ramGb ? `${hw.label} · ${hw.ramGb} GB RAM` : hw.label,
      icon: hw.kind === 'mac' ? 'cpu' : 'gpu',
      action: 'clear:hw',
    });
  if (s.reserve)
    left.push({
      key: 'reserve',
      label: `Keep ${A.reserveGb} GB free for me`,
      icon: 'shield',
      action: 'toggle:reserve',
    });
  if (chosen)
    left.push({
      key: 'recipe',
      label: `${recipeName(chosen.artifact, detail)} · llama.cpp · ${placementWord(chosen.fit)}`,
      icon: 'engine',
      action: 'clear:recipe',
    });
  if (s.ctx)
    left.push({
      key: 'ctx',
      label: `Context ${ctxLabel(s.ctx)}`,
      icon: 'ctx',
      action: 'clear:ctx',
    });
  if (s.usage)
    left.push({
      key: 'usage',
      label: s.usage === 'api' ? 'Use: API from my code' : 'Use: chat app',
      icon: s.usage === 'api' ? 'code' : 'chat',
      action: 'clear:usage',
    });
  if (s.wayOut)
    left.push({
      key: 'wayout',
      label: `Plan: ${WAYOUT[s.wayOut]}`,
      icon: 'rack',
      action: 'clear:wayOut',
    });

  const machine = hw && {
    kind: hw.kind,
    lines:
      hw.kind === 'mac'
        ? hw.lines
        : [hw.lines[0], hw.ramGb ? `${hw.ramGb} GB RAM` : 'RAM: not said yet', hw.cpu],
    memFrac: chosen ? chosen.gpuGb / capacity : 0,
    memLabel: chosen
      ? `${hw.kind === 'mac' ? 'Memory' : 'GPU'} in use: ${chosen.gpuGb.toFixed(1)} GB (est.)`
      : hw.kind === 'mac'
        ? 'Memory: idle'
        : 'GPU: idle',
  };

  const sections = [];
  const needsRam = hw?.kind === 'desktop' && hw.ramGb == null;
  if (!s.family && !model) {
    sections.push({ type: 'heading', key: 'h-start', text: 'What would you like to run?' });
    sections.push({
      type: 'chips',
      items: [{ key: 'c-qwen', label: 'Qwen models', action: 'set:family:qwen', w: 140 }],
    });
    sections.push({
      type: 'text',
      key: 't-try',
      text: 'Try saying: "I want to run the new Qwen model at home."',
    });
    if (!hw) hardwareQuestion(sections);
    else if (needsRam) ramQuestion(sections);
  } else if (!model || !hw || needsRam) {
    modelsSection(sections, hw, detail);
    if (!hw) hardwareQuestion(sections);
    else if (needsRam) ramQuestion(sections);
  } else if (modelFit(model, hw, opts()).fit === 'none' && !chosen) {
    modelsSection(sections, hw, detail);
    const w = waysOut(model, hw, opts());
    sections.push({
      type: 'heading',
      key: 'h-miss',
      text: `${model.l1} ${model.l2} needs at least ${gb(w.smallestGb)} GB (smallest file). Your ${hwShort} has ${w.capacityGb} GB.`,
    });
    sections.push({
      type: 'text',
      key: 't-miss',
      text: 'File sizes are a lower bound: enough to prove a miss. Ways out:',
    });
    const outs = [
      ['different_model', 'model', w.alternative ? `${w.alternative.l2} fits` : 'none fits here'],
      ['more_gpus', 'gpu', `≥ ${w.gpus5090} × RTX 5090`],
      ['ram_server', 'ram', `≥ ${w.ramServerGb} GB RAM, slow`],
      ['server_rack', 'rack', w.rackGpus ? `≥ ${w.rackGpus} × 96 GB GPUs` : 'datacenter GPUs'],
      ['hosted_api', 'cloud', 'if a provider serves it'],
    ];
    sections.push({
      type: 'cards',
      items: outs.map(([k, ic, l2]) => ({
        key: `out-${k}`,
        icon: ic,
        l1: WAYOUT[k],
        l2,
        action: `set:wayout:${k}`,
        hl: s.wayOut === k,
      })),
    });
    if (s.wayOut)
      sections.push({
        type: 'text',
        key: 't-wayout',
        cls: 'warn',
        text: `${WAYOUT[s.wayOut]} builds are not in this demo yet. Pick a different model to continue.`,
      });
  } else if (!chosen) {
    shownRecipes = recipes(model, hw, opts());
    sections.push({
      type: 'heading',
      key: 'h-recipes',
      text: `${model.id.split('/')[1]} on your ${hwShort}${s.reserve ? `, ${A.reserveGb} GB kept free` : ''}`,
    });
    sections.push({
      type: 'recipes',
      items: shownRecipes.map(({ kind, placement: p }) => ({
        key: `R-${p.artifact.q}`,
        tag: TAG[kind],
        title: recipeName(p.artifact, detail),
        sub: `llama.cpp · ${p.fit === 'offload' ? `${p.ramGb.toFixed(1)} GB in RAM` : placementWord(p.fit)}`,
        memLabel: `${hw.kind === 'mac' ? 'Memory' : 'GPU'} ${p.gpuGb.toFixed(1)} / ${capacity} GB`,
        memFrac: p.gpuGb / capacity,
        reserveFrac: hw.kind === 'mac' || s.reserve ? p.poolGb / capacity : null,
        ramLabel:
          hw.kind === 'desktop'
            ? p.ramGb
              ? `RAM +${p.ramGb.toFixed(1)} GB of ${hw.ramGb}`
              : 'RAM: model not in RAM'
            : null,
        ramFrac: hw.kind === 'desktop' ? p.ramGb / hw.ramGb : 0,
        speed: `${speedWord(p.fit)} · est.`,
        status: ['warn', '? Likely fits · estimate'],
        hl: s.hints.recipe === kind,
        action: `set:recipe:${p.artifact.q}`,
      })),
    });
    sections.push({
      type: 'chips',
      items: [
        {
          key: 'c-reserve',
          label: s.reserve
            ? `Keeping ${A.reserveGb} GB free · undo`
            : `Keep ${A.reserveGb} GB free for my apps`,
          action: 'toggle:reserve',
          w: 240,
          solid: s.reserve,
        },
      ],
    });
    sections.push({
      type: 'text',
      key: 't-recipes',
      text: `Estimates at ${ctxLabel(opts().contextTokens)} context: file size + KV cache + ${A.engineOverheadGb} GB engine overhead.${hw.kind === 'mac' ? ` Line = ${Math.round(A.macGpuShare * 100)}% GPU share (assumption).` : ''}`,
    });
  } else if (!s.ctx || !s.usage) {
    if (!s.ctx) {
      sections.push({
        type: 'heading',
        key: 'h-ctx',
        text: 'How much context (conversation memory)?',
      });
      sections.push({
        type: 'options',
        items: CONTEXTS.map((c) => {
          const p = placeArtifact(model, chosen.artifact, hw, {
            ...opts(),
            contextTokens: c.tokens,
          });
          const status =
            p.fit === 'gpu' || p.fit === 'unified'
              ? ['ok', '✓ within budget']
              : p.fit === 'offload'
                ? ['warn', `◐ spills ${p.ramGb.toFixed(1)} GB to RAM`]
                : ['bad', '✗ too big'];
          return {
            key: `X-${c.tokens}`,
            big: c.label,
            l2: `+${p.kvGb.toFixed(1)} GB · total ${p.totalGb.toFixed(1)} GB`,
            status,
            action: `set:ctx:${c.tokens}`,
            hl: s.hints.ctx === c.tokens,
          };
        }),
      });
    }
    if (!s.usage) {
      sections.push({ type: 'heading', key: 'h-use', text: 'How will you use it?' });
      sections.push({
        type: 'cards',
        w: 196,
        items: [
          {
            key: 'use-chat',
            icon: 'chat',
            l1: 'Chat app',
            l2: 'type and talk',
            action: 'set:usage:chat',
          },
          {
            key: 'use-api',
            icon: 'code',
            l1: 'API from my code',
            l2: 'OpenAI-compatible',
            action: 'set:usage:api',
          },
        ],
      });
    }
  } else {
    const other = Object.values(HARDWARE).find((h) => h.key !== hw.key);
    const fitText =
      chosen.fit === 'offload'
        ? `${chosen.ramGb.toFixed(1)} GB spills to RAM, slower`
        : 'no RAM offload';
    sections.push({
      type: 'summary',
      key: 'done',
      lines: [
        ['t b', 'Open questions: 0', 18],
        ['warn', '? Likely fits: estimate, not verified'],
        [
          't',
          `${hw.kind === 'mac' ? 'Memory' : 'GPU'}: ${chosen.gpuGb.toFixed(1)} of ${chosen.poolGb.toFixed(1)} GB usable${s.reserve ? ` · ${A.reserveGb} GB kept free for you` : ''}`,
        ],
        [
          't',
          hw.kind === 'mac' ? 'Unified memory: model and apps share one pool' : `RAM: ${fitText}`,
        ],
        [
          't',
          `${s.usage === 'api' ? 'Serve with' : 'Run with'} llama.cpp (${hw.backend}): llama-server ${s.usage === 'api' ? 'gives an OpenAI-compatible API' : 'includes a web chat UI'}`,
        ],
        ['m', 'Becomes "verified" once a measurement for this setup exists.', 11],
      ],
    });
    sections.push({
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
    });
  }

  return { vm: { detail, left, machine, sections, note: s.note }, recipes: shownRecipes };
}

// ---------- Jev (TypeSafe decision model) ----------
const choice = (instructions, criteria) => ({ type: 'choice', instructions, criteria });
const noul = (instructions) => ({ type: 'noul', instructions });
const score = (instructions, levels) => ({ type: 'score', instructions, criteria: levels });
const SCOPE =
  ' Judge only speaker_said; options_on_screen and already_decided explain references such as "that one".';

function onScreenLabels(vm) {
  const out = [];
  for (const sec of vm.sections) {
    if (sec.type === 'heading' || sec.type === 'text') out.push(sec.text);
    else if (sec.type === 'models')
      out.push(...sec.items.map((m) => `${m.l1} ${m.l2}${m.status ? ` (${m.status[1]})` : ''}`));
    else if (sec.type === 'cards') out.push(...sec.items.map((c) => `${c.l1}: ${c.l2}`));
    else if (sec.type === 'recipes')
      out.push(...sec.items.map((r) => `${r.tag}: ${r.title}, ${r.sub}`));
    else if (sec.type === 'options') out.push(...sec.items.map((o) => `${o.big} context`));
    else if (sec.type === 'chips') out.push(...sec.items.map((c) => c.label));
  }
  return out;
}

function buildQuestions() {
  const vm = current.vm;
  const has = (type) => vm.sections.some((s) => s.type === type);
  const q = {
    family: choice(`Which AI model family does the speaker want to run, if any?${SCOPE}`, {
      qwen: 'Qwen, or a Qwen model',
      other_model: 'A different named AI model or model family, not Qwen',
      none: 'No model family mentioned',
    }),
    hosting: choice(`Where does the speaker want to run the model?${SCOPE}`, {
      on_premise: 'At home, on their own computer or laptop, on-premise, or locally',
      cloud: 'In the cloud, on a hosted service, or on a rented server',
      none: 'Not said',
    }),
    hardware: choice(`Which computer does the speaker say they have or want to use?${SCOPE}`, {
      desktop5090: `${HARDWARE.desktop5090.describe}, or simply "a 5090"`,
      m5max: `${HARDWARE.m5max.describe}, or a Mac or MacBook`,
      other: 'A different computer or graphics card',
      none: 'No computer or graphics card mentioned',
    }),
    ram: choice(`How much system memory (RAM) does the speaker say their computer has?${SCOPE}`, {
      ram_32: '32 GB of RAM',
      ram_64: '64 GB of RAM',
      ram_128: '128 GB of RAM',
      ram_other: 'Another amount of RAM',
      none: 'RAM not mentioned',
    }),
    model: choice(`Which Qwen model does the speaker pick or refer to, if any?${SCOPE}`, {
      ...Object.fromEntries(MODELS.map((m) => [m.key, m.describe])),
      newest: 'The new, newest or latest Qwen model, without naming a specific one',
      none: 'No specific model picked',
    }),
    headroom: noul(
      `Does the speaker want to keep using their computer for other things while the model runs, or leave memory free for other apps?${SCOPE}`,
    ),
    usage: choice(`How will the speaker use the model?${SCOPE}`, {
      chat: 'Chatting with it in an app or a web chat UI',
      api: 'Calling it from their own code, scripts, an API, or an app they build',
      none: 'Not mentioned',
    }),
    reset: noul('Does the speaker ask to start over, reset, or clear everything?'),
    literacy: score('How much AI and hardware expertise do the words in speaker_said show?', [
      'Newcomer: everyday words only, no technical terms',
      'Casual user: knows product or model names',
      'Builder: uses terms like VRAM, fine-tuning, API, or parameters',
      'Practitioner: talks about quantization, context length, or inference engines',
      'Expert: talks about KV cache precision, tensor parallelism, kernels, or offload splits',
    ]),
  };
  if (current.recipes.length) {
    q.recipe = choice(`Which of the options on screen does the speaker pick?${SCOPE}`, {
      ...Object.fromEntries(
        current.recipes.map(({ kind, placement: p }) => [
          kind,
          `${TAG[kind].toLowerCase()}: the ${p.artifact.bits}-bit one (${p.artifact.q}), ${placementWord(p.fit)}`,
        ]),
      ),
      none: 'No option picked',
    });
  }
  if (has('options') || current.recipes.length) {
    q.context = choice(`How much context (conversation memory) does the speaker want?${SCOPE}`, {
      ctx_32k: '32K tokens, short conversations, or the default',
      ctx_128k: '128K tokens, long documents',
      ctx_256k: '256K or 262K tokens, the maximum',
      none: 'Not mentioned',
    });
  }
  if (vm.sections.some((s) => s.key === 'h-miss')) {
    q.wayout = choice(`Which way out does the speaker pick?${SCOPE}`, {
      different_model: 'A different, smaller model that fits',
      more_gpus: 'Buy more graphics cards',
      ram_server: 'A server with lots of RAM',
      server_rack: 'A server rack or datacenter GPUs',
      hosted_api: 'Use a hosted API or the cloud',
      none: 'None picked',
    });
  }
  return q;
}

const CTX_TOKENS = { ctx_32k: 32768, ctx_128k: 131072, ctx_256k: 262144 };

function applyAnswers(answers, partial) {
  const take = partial ? 0.8 : 0.6;
  const hintMin = partial ? 0.5 : 0.35;
  const nYes = partial ? 0.85 : 0.7;
  const read = (name) => {
    const a = answers[name];
    if (a?.type !== 'choice' || a.choice === 'none') return null;
    return { value: a.choice, p: a.probabilities?.[a.choice] ?? 0 };
  };
  const pick = (name) => {
    const r = read(name);
    return r && r.p >= take ? r.value : null;
  };
  const hint = (name) => {
    const r = read(name);
    return r && r.p >= hintMin && r.p < take ? r.value : null;
  };
  const yes = (name) => (answers[name]?.noul ?? 0) >= nYes;

  if (!partial && yes('reset')) return dispatch('reset');

  const actions = [];
  let note = null;
  const family = pick('family');
  if (family === 'qwen' && !state.family) actions.push('set:family:qwen');
  if (family === 'other_model' && !partial) note = 'Only Qwen models are loaded in this demo.';
  const hosting = pick('hosting');
  if (hosting && hosting !== state.hosting) actions.push(`set:hosting:${hosting}`);
  const hardware = pick('hardware');
  if ((hardware === 'desktop5090' || hardware === 'm5max') && hardware !== state.hw)
    actions.push(`set:hw:${hardware}`);
  if (hardware === 'other' && !partial)
    note = 'Only an RTX 5090 desktop and an M5 Max MacBook Pro are in this demo.';
  const ram = pick('ram');
  if (ram && ram !== 'ram_other') actions.push(`set:ram:${ram.slice(4)}`);
  const model = pick('model');
  if (model) actions.push(`set:model:${model === 'newest' ? newestKey : model}`);
  if (yes('headroom') && !state.reserve) actions.push('toggle:reserve');
  const recipe = pick('recipe');
  const recipeHit = recipe && current.recipes.find((r) => r.kind === recipe);
  if (recipeHit) actions.push(`set:recipe:${recipeHit.placement.artifact.q}`);
  const ctx = pick('context');
  if (ctx) actions.push(`set:ctx:${CTX_TOKENS[ctx]}`);
  const usage = pick('usage');
  if (usage && usage !== state.usage) actions.push(`set:usage:${usage}`);
  const wayout = pick('wayout');
  if (wayout && !model) actions.push(`set:wayout:${wayout}`);

  if (!partial && answers.literacy?.type === 'score')
    state.literacy = 0.5 * state.literacy + 0.5 * answers.literacy.score;

  for (const a of actions) dispatch(a);
  const hints = {};
  const hm = hint('model');
  if (hm) hints.model = hm === 'newest' ? newestKey : hm;
  const hh = hint('hardware');
  if (hh === 'desktop5090' || hh === 'm5max') hints.hw = hh;
  const hr = hint('recipe');
  if (hr) hints.recipe = hr;
  const hc = hint('context');
  if (hc) hints.ctx = CTX_TOKENS[hc];
  state.hints = { ...state.hints, ...hints };
  if (note) state.note = note;
  render();
}

// ---------- turn controller ----------
let seq = 0;
let appliedSeq = 0;
let partialInFlight = false;
let pendingPartial = null;
let lastPartialSent = '';
let jevEnabled = false;

async function decide(text, partial) {
  const id = ++seq;
  const body = {
    state: {
      speaker_said: text,
      options_on_screen: onScreenLabels(current.vm),
      already_decided: current.vm.left.map((p) => p.label),
    },
    questions: buildQuestions(),
  };
  const res = await fetch('/api/decide', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = await res.json();
  if (!res.ok)
    throw new Error(
      `${data.error}${data.detail ? `: ${JSON.stringify(data.detail).slice(0, 300)}` : ''}`,
    );
  if (id < appliedSeq) return; // a newer answer already landed
  appliedSeq = id;
  showJev(data, text, partial);
  applyAnswers(data.answers ?? {}, partial);
}

async function onPartial(text) {
  transcript.partial = text;
  view.setTranscript(transcript.committed, text);
  keywordHints(text);
  if (!jevEnabled || text.trim().split(/\s+/).length < 3 || text === lastPartialSent) return;
  if (partialInFlight) {
    pendingPartial = text;
    return;
  }
  partialInFlight = true;
  lastPartialSent = text;
  try {
    await decide(text, true);
  } catch (error) {
    showError(error.message);
  } finally {
    partialInFlight = false;
    if (
      pendingPartial &&
      pendingPartial !== lastPartialSent &&
      transcript.partial === pendingPartial
    ) {
      const next = pendingPartial;
      pendingPartial = null;
      onPartial(next);
    } else {
      pendingPartial = null;
    }
  }
}

async function onCommitted(text) {
  const said = text.trim();
  transcript.partial = '';
  pendingPartial = null;
  if (!said) return view.setTranscript(transcript.committed, '');
  transcript.committed = said;
  view.setTranscript(said, '');
  if (!jevEnabled)
    return showError('Jev is disabled: add TYPESAFE_API_KEY to .env and restart the demo server.');
  try {
    await decide(said, false);
  } catch (error) {
    showError(error.message);
  }
}

// Instant, model-free highlights while words are still arriving.
function keywordHints(text) {
  const t = text.toLowerCase();
  const hints = { ...state.hints };
  if (/\bqwen/.test(t) && !state.family && !state.model) {
    state.family = 'qwen';
  }
  if (/5090/.test(t)) hints.hw = 'desktop5090';
  if (/\bmac(book)?\b|\bm5\b/.test(t)) hints.hw = 'm5max';
  if (/\b35\s?b\b|agent\s?world/.test(t)) hints.model = 'q35b';
  if (/\bcoder\b/.test(t)) hints.model = 'qcoder';
  if (/\b80\s?b\b/.test(t)) hints.model = 'qnext';
  if (/2\.4\s?t|trillion/.test(t)) hints.model = 'q24t';
  state.hints = hints;
  render();
}

// ---------- page wiring ----------
const transcript = { committed: '', partial: '' };
const $ = (id) => document.getElementById(id);
const view = createView($('stage'), {
  onAction: (action) => dispatch(action),
  tipLines: (key) => {
    const m = MODELS.find((mm) => mm.key === key);
    if (!m) return null;
    const smallest = Math.min(...m.artifacts.map((a) => a.gb));
    return [
      m.id,
      `Created ${m.created} · ${m.params} parameters`,
      ...m.notes,
      `Smallest file: ${gb(smallest)} GB`,
      `Licence: ${m.licence}`,
      'Intelligence Index: pending AA snapshot',
    ];
  },
});

function render() {
  current = derive();
  view.update(current.vm);
}

function showError(message) {
  $('error').textContent = message;
}

function showJev(data, text, partial) {
  $('jev-status').textContent =
    `Jev ${data.model ?? ''} · ${data.ms ?? '?'} ms (round trip via local server)`;
  const lines = Object.entries(data.answers ?? {}).map(([name, a]) => {
    if (a.type === 'choice')
      return `${name.padEnd(9)} ${a.choice} (${((a.probabilities?.[a.choice] ?? 0) * 100).toFixed(0)}%)`;
    if (a.type === 'noul') return `${name.padEnd(9)} yes ${(a.noul * 100).toFixed(0)}%`;
    if (a.type === 'score')
      return `${name.padEnd(9)} ${a.score.toFixed(2)} / ${Object.keys(a.legend ?? {}).length - 1}`;
    return `${name.padEnd(9)} ${JSON.stringify(a)}`;
  });
  $('jev-log').textContent = `${partial ? 'partial' : 'final'}: "${text}"\n${lines.join('\n')}`;
}

let stt = null;
const micBtn = $('mic');
const micDot = $('mic-dot');

function setMicStatus(status) {
  $('mic-status').textContent =
    { listening: 'Listening', connecting: 'Connecting…', stopped: 'Mic off' }[status] ?? status;
  micDot.classList.toggle('live', status === 'listening');
  if (status === 'stopped') {
    stt = null;
    micBtn.textContent = 'Start talking';
    micBtn.setAttribute('aria-pressed', 'false');
  }
}

micBtn.addEventListener('click', async () => {
  showError('');
  if (stt) {
    stt.stop();
    return;
  }
  micBtn.textContent = 'Stop';
  micBtn.setAttribute('aria-pressed', 'true');
  setMicStatus('connecting');
  try {
    stt = await startStt({ onPartial, onCommitted, onStatus: setMicStatus, onError: showError });
  } catch (error) {
    showError(error.message);
    setMicStatus('stopped');
  }
});

$('type-form').addEventListener('submit', (event) => {
  event.preventDefault();
  const input = $('type-input');
  const text = input.value;
  input.value = '';
  showError('');
  onCommitted(text);
});
$('reset').addEventListener('click', () => {
  transcript.committed = '';
  view.setTranscript('', '');
  dispatch('reset');
});

const config = await fetch('/api/config').then((r) => r.json());
jevEnabled = config.jev;
if (!config.stt) {
  micBtn.disabled = true;
  $('mic-status').textContent = 'Mic disabled: add ELEVENLABS_API_KEY to .env and restart';
}
$('jev-status').textContent = config.jev
  ? `Jev ready (${config.jevModel})`
  : 'Jev disabled: add TYPESAFE_API_KEY to .env and restart (clicks still work)';
render();
