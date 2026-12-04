// Voice builder demo: live mic → ElevenLabs realtime STT → hearing (echo + dictionary) → Jev → slot
// engine → build figure, option rail and voice band + spoken reply. Speech and clicks produce the same engine actions. Every turn is
// recorded (raw and cleaned transcript, Jev answers, what the UI did) so wrong turns can be corrected
// by demonstration and replayed by eval.mjs.
import { SLOT, hearingTerms, phrases } from './domain.js';
import { CATALOG, coverage } from './providers.js';
import { capacityOf } from './capacity.js';
import {
  NB,
  createSpeedometer,
  fmtTokens,
  fmtTps,
  mixGauge,
  neededText,
  roomText,
} from './gauge.js';
import { createCapacityMap } from './capacity-map.js';
import { createCompare } from './compare.js';
import {
  applyTurn,
  openBuild,
  shareOf,
  buildContext,
  context,
  initialState,
  interpret,
  narrate,
  parseAction,
  viewModel,
  visibleOptions,
} from './engine.js';
import { clean, keyterms } from './hearing.js';
import { levelOf, startStt } from './stt.js';
import { createVoice } from './tts.js';
import { createBench, partDescriptions } from './bench.js';
import { createRail } from './rail.js';
import { createOrb } from './orb.js';
import { installTips, paintIcons, setIcon } from './icons.js';
import { createMic, createPushToTalk, postJson } from './lifecycle.js';
import { createLivePrices } from './live-prices.js';
import { createTour } from './tour.js';
import { createLab, peakHtml } from './lab.js';
import * as estimator from './estimator.js';
import { gpuChoiceOf } from './providers.js';
import { qualityLines } from './quality.js';

const $ = (id) => document.getElementById(id);
// Icon buttons draw their icons from icons.js; one tooltip serves all of them.
paintIcons();
installTips();
// Live rental and colocation prices land after the first render and re-render the rail.
const livePrices = createLivePrices({ onUpdate: () => render() });
// One recording file per conversation: a new id on page load and after every "start over".
const newSession = () => new Date().toISOString().replace(/[:.]/g, '-');
let session = newSession();

// The profile (e.g. "read the options out loud") is about the person, so it survives reloads.
const PROFILE_KEY = 'voice-builder.profile';
let state = {
  ...initialState(),
  profile: { ...initialState().profile, ...JSON.parse(localStorage.getItem(PROFILE_KEY) ?? '{}') },
};
let vm = viewModel(state);
// A warning or note from the last turn ("Server builds are not in this demo yet") is shown for a
// few seconds, fading in and out (rail.css uses --note-life), then the options are back on their own.
let note = null;
const NOTE_MS = 7000;
let noteTimer = null;
document.documentElement.style.setProperty('--note-life', `${NOTE_MS}ms`);
function showNote(text) {
  note = text;
  clearTimeout(noteTimer);
  if (text)
    noteTimer = setTimeout(() => {
      note = null;
      render();
    }, NOTE_MS);
}
let turnNo = 0;
// Bumped by every change to the conversation that does not come from the turn being interpreted
// (a click, start over, undo, a correction): an interpretation that started before it is stale.
let revision = 0;
let lastTurn = null; // { turn, before }
let lastReply = '';
let correcting = null; // { turn } while the user demonstrates what should have happened
let config = { stt: false, tts: false, jev: false };
let dictionary = { keyterms: [], replacements: [] };
// A reply (or the rest of one) not spoken because the assistant was told to be quiet; "go on" says it.
let unheard = '';
// While the guided tour plays, its replies are shown but not spoken unless the visitor opted in.
let tourQuiet = false;

// ---------- timings ----------
// Per spoken turn, in performance.now() ms: when speech was heard (first and last partial
// transcript), the final transcript, the Jev round trips, local work, and the reply starting to
// play. Shown under the Jev line and recorded as a `timing` line next to the turn.
// `voice`: the last microphone chunk above the voice level (stt.js); `last`: the last partial.
const speech = { first: null, last: null, voice: null };
let spoken = null; // promise of the reply's playback timings, set by reply()

function timeTurn(t, calls, turn) {
  const sum = (k) => calls.reduce((a, c) => a + c[k], 0);
  const jev = sum('ms');
  const out = {
    kind: t.kind,
    // The end of speech is the last loud microphone chunk; without it, the last partial transcript,
    // which arrives 0.7–1.2 s after the words were said (so the gaps below read too short).
    endOfSpeech: t.voiceLast != null ? 'mic level' : t.heardLast != null ? 'last partial' : null,
    speechMs: t.heardFirst != null ? t.heardLast - t.heardFirst : null,
    finalTranscript: t.heardLast != null ? t.final - t.heardLast : null,
    partialLag: t.voiceLast != null && t.partialLast != null ? t.partialLast - t.voiceLast : null,
    queued: t.start - t.final,
    jev,
    jevUpstream: sum('upstream'),
    jevCalls: calls.length,
    local: t.done - t.start - jev,
  };
  const playing = spoken ?? Promise.resolve(null);
  spoken = null;
  playing.then((v) => {
    if (v)
      Object.assign(out, {
        ttsFirstByte: v.firstByte,
        ttsDownloaded: v.downloaded,
        ttsStreamed: v.streamed,
        voice: v.playing,
      });
    out.total = (v ? v.at : t.done) - (t.heardLast ?? t.final);
    for (const [k, x] of Object.entries(out)) if (typeof x === 'number') out[k] = Math.round(x);
    const parts = [
      out.finalTranscript != null && `final transcript ${out.finalTranscript}`,
      `Jev ${out.jev} (${out.jevUpstream} at TypeSafe${out.jevCalls > 1 ? `, ${out.jevCalls} calls` : ''})`,
      `local ${out.local}`,
      v &&
        `voice ${out.voice} (${v.streamed ? `streamed, first byte ${out.ttsFirstByte}` : `mp3 ready ${out.ttsDownloaded}`})`,
    ].filter(Boolean);
    $('latency').textContent =
      `Last turn: ${out.total} ms from ${t.heardLast != null ? 'end of speech' : 'sending'} to ${v ? 'voice' : 'reply'} · ${parts.join(' · ')} (ms)`;
    record({ type: 'timing', turn, ...out });
  });
}

// ---------- recording ----------
// Everything that shapes how the next utterance is read, so eval.mjs can replay it exactly:
// a pending "did you mean …?" decides whether "Yes." confirms something.
const snap = (s) => ({
  values: s.values,
  focus: s.focus,
  inspect: s.inspect,
  compare: s.compare,
  pending: s.pending,
  notes: s.notes,
  offTopic: s.offTopic,
  stalled: s.stalled,
  told: s.told,
  assumed: s.assumed,
  profile: s.profile,
  muted: s.muted,
  literacy: s.literacy,
  detailOverride: s.detailOverride,
  past: s.past,
  pastAssumed: s.pastAssumed,
  pastDeclined: s.pastDeclined,
  declined: s.declined,
  dep: s.dep ?? 0,
});

/** Append one record to the session file; resolves true once the server stored it. */
function record(entry) {
  return postJson('/api/trace', { session, at: new Date().toISOString(), ...entry }).then(
    () => true,
    (error) => {
      showError(`Could not save the recording: ${error.message}`);
      return false;
    },
  );
}

// ---------- view: build figure (centre), option rail (right), voice band (bottom) ----------
// A part picked in the rail flies from its tile into the figure: `arrivals` carries the tile's rect
// to the next render.
let arrivals = null;
let optionCache = { state: null, lists: new Map() };
const rail = createRail($('rail'), {
  onAction: (action, fromRect) => onClick(action, fromRect),
  // Overview: one tile per decided part; selecting one moves the figure to that part.
  onOverview: () => {
    overviewOpen = true;
    rail.showOverview(partDescriptions(buildContext(state)));
  },
  onOverviewClose: () => {
    overviewOpen = false;
    bench.focusPart(null);
  },
  onFocusPart: (slot) => bench.focusPart(slot),
  tipLines: (tip) => {
    const [slotId, value] = tip.split(':');
    const slot = SLOT(slotId);
    if (!slot?.facts) return null;
    const lines = slot
      .facts(context(state), value)
      .map(([k, v], i) => (i === 0 ? v : `${k}: ${v}`));
    // A model's measured quality (quality.js: benchmark scores with their sources, or none found).
    return slotId === 'model' ? [...lines, ...qualityLines(value)] : lines;
  },
  // An option's own fields (speed, fit, measured run) for the rail's per-row badges: each step's
  // options listed once per state, as the rail asks for every row.
  optionItem: (slotId, value) => {
    if (optionCache.state !== state) optionCache = { state, lists: new Map() };
    let list = optionCache.lists.get(slotId);
    if (!list) {
      const slot = SLOT(slotId);
      list = slot?.kind === 'choice' ? slot.options(context(state)) : [];
      optionCache.lists.set(slotId, list);
    }
    return list.find((o) => String(o.value) === String(value))?.item ?? null;
  },
});
const bench = createBench($('bench'), { onAction: (action) => onClick(action) });

// Speedometer (always, once a model and a machine are known) and the capacity map (on demand):
// both read capacity.js with the decided values; everything shown there is an estimate.
const speedo = createSpeedometer($('speedo'));
const capmap = createCapacityMap($('capmap'), {
  // A cell picked on the map sets the context, and the session count where that step has the value.
  onPick: ({ contextTokens, concurrency }) => {
    const actions = parseAction(state, `set:ctx:${contextTokens}`);
    const sessions = SLOT('concurrency');
    if (sessions?.options(context(state)).some((o) => Number(o.value) === concurrency))
      actions.push(...parseAction(state, `set:concurrency:${concurrency}`));
    commit({ kind: 'click', action: `pick:${contextTokens}:${concurrency}` }, actions, null);
  },
});
// Comparison view: your build beside builds made from click actions ("set:hw:m5max") applied
// to it through the pure engine: no turn, no Jev, no voice, and the history stays where it is.
// It takes the whole screen above the dock: the figure flies into its first column and the
// options and speedometer move aside (made inert) until it closes.
// "Switch to this build" commits the same actions as a click turn.
const clickActions = (actions) => actions.flatMap((a) => parseAction(state, a));
const compare = createCompare($('compare'), {
  current: () => buildContext(state),
  build: (actions) => buildContext(applyTurn(state, clickActions(actions)).state),
  onSwitch: (actions) => {
    compare.close();
    if (actions.length === 1) onClick(actions[0]);
    else commit({ kind: 'click', action: actions.join(' ') }, clickActions(actions), null);
  },
  // A choice made in your own column (its RAM size): a click turn, the view stays open.
  onCommit: (actions) =>
    commit({ kind: 'click', action: actions.join(' ') }, clickActions(actions), null),
  figure: $('bench'),
  aside: [$('rail'), document.querySelector('.stage .gauges'), $('notes-box')],
  dock: document.querySelector('.dock'),
});
// The view replaces the page: the capacity map and the overview close as it opens. `candidate`:
// a shortlist option's key ("cmpc:<key>"); otherwise click actions that make a variant build.
function openCompare(actions, candidate = null) {
  $('capmap').hidden = true;
  lab.close();
  syncMapToggle();
  syncAvoid();
  if (overviewOpen) {
    rail.showOverview(null);
    overviewOpen = false;
    bench.focusPart(null);
  }
  if (candidate) compare.addCandidate(candidate);
  else compare.add(actions);
}
/**
 * What the rail's route panels need from the build: the candidates of the route (or a mixed
 * list), those listed apart or left out, the chosen one, the market and the stated use; for teams,
 * regulated data, on-prem and hybrid also the requirements, data class, evidence, load, facility
 * and legs. null when there is none of these.
 */
const routeView = (c) =>
  c.shortlist?.length ||
  c.notConfirmed?.length ||
  c.excluded?.length ||
  c.legs?.length ||
  c.load ||
  c.facility ||
  c.evidence
    ? {
        route: c.route ?? null,
        market: c.market ?? null,
        scenario: c.scenario ?? null,
        shortlist: livePrices.decorate(c.shortlist ?? []),
        notConfirmed: livePrices.decorate(c.notConfirmed ?? []),
        // A record without words of its own says why through its code (phrasebook excluded.*).
        excluded: (c.excluded ?? []).map((e) =>
          e.why || !e.whyCode ? e : { ...e, why: phrases.say(`excluded.${e.whyCode}`) },
        ),
        candidate: c.candidate ?? null,
        device: c.values?.device ?? null,
        info: c.shortlistInfo ?? null,
        org: c.org ?? null,
        requirements: c.requirements ?? [],
        dataClass: c.dataClass ?? null,
        evidence: c.evidence ?? null,
        license: c.license ?? null,
        load: c.load ?? null,
        facility: livePrices.facility(c.facility ?? null),
        legs: c.legs ?? [],
        hybridTotal: c.hybridTotal ?? null,
        values: { nodesSpare: c.values?.nodesSpare ?? null },
      }
    : null;
function capacityBase(values) {
  if (!values.model || !values.hw) return null;
  return {
    modelId: values.model,
    recipe: values.recipe ?? null,
    hwId: values.hw,
    ram: values.ram ?? null,
    count: values.count != null ? Number(values.count) : 1,
    engineId: values.engine ?? null,
    reserve: Boolean(values.reserve),
    kvCache: values.kv ?? null,
    ...gpuChoiceOf(values),
  };
}
/**
 * What the speedometer shows for a state: the model in view (with several on the machine, as the
 * load model sees it), its capacity result and the gauge's label. The what-if preview passes its
 * own state; everything else passes the build.
 */
function gaugeOf(s) {
  const c = context(s);
  const base = capacityBase(c.values);
  const current = {
    // Unanswered: the context the build is sized for (a phone's own default, else the catalog's).
    contextTokens: Number(
      c.values.ctx ?? c.opts?.contextTokens ?? CATALOG.assumptions.defaultContextTokens,
    ),
    concurrency: Number(c.values.concurrency ?? 1),
  };
  const mix = base ? mixGauge(c) : null;
  const label = base
    ? [
        base.count > 1 ? `${base.count}${NB}×${NB}${c.hw?.short}` : c.hw?.short,
        c.engine?.name,
        `${Math.round(current.contextTokens / 1024)}K${NB}×${NB}${current.concurrency}`,
      ]
        .filter(Boolean)
        .join(`${NB}· `)
    : '';
  const result = mix ? mix.result : base ? capacityOf({ ...base, ...current }) : null;
  return { c, base, current, mix, result, label: mix ? mix.label : label };
}
function renderGauges(s = preview?.state ?? state) {
  // The model in view: with several on the machine, the one the conversation is about.
  const { c, base, current, mix, result, label } = gaugeOf(s);
  speedo.update(result, { label, concurrency: mix ? null : current.concurrency, ttft: c.ttft });
  $('capmap-toggle').hidden = !base;
  $('speedo').hidden = !base;
  $('lab-tools').hidden = !c.values.model && !Object.keys(state.values ?? {}).length;
  for (const b of document.querySelectorAll('#lab-tools [data-need-build]')) b.hidden = !base;
  // A what-if is on the gauge: say so beside it, never let it pass for the build.
  $('speedo').dataset.preview = String(Boolean(preview));
  $('whatif-badge').hidden = !preview;
  if (!base) {
    $('capmap').hidden = true;
    syncMapToggle();
  } else if (!$('capmap').hidden) {
    // Rows are the session counts the conversation offers, so a picked cell is always a valid choice.
    // With several models it maps the one in view, alone on the machine (its name heads the map).
    const sessions = SLOT('concurrency')?.options(c) ?? [];
    // Columns likewise: the context lengths the context step offers for this model.
    const contexts = (SLOT('ctx')?.options(c) ?? []).filter((o) => !o.disabled);
    // Several models or users: the map's row is the streams busy at once at the percentile
    // (load.js), not one session per user.
    const busy = mix?.result.busyStreams;
    capmap.update(
      base,
      busy != null
        ? {
            ...current,
            concurrency: Math.max(1, busy),
            users: mix.result.users,
            percentile: mix.result.percentile,
          }
        : current,
      {
        concurrencies: sessions.map((o) => Number(o.value)),
        contexts: contexts.map((o) => Number(o.value)),
      },
    );
  }
  syncAvoid();
  syncLab();
}
// Panels that need room push the figure out of the way (it moves and turns to stay whole).
let avoiding = '';
let overviewOpen = false;
function syncAvoid(force = false) {
  const panels = [$('capmap'), $('lab')].filter((p) => !p.hidden);
  const key = panels.map((p) => p.id).join(' ');
  if (key === avoiding && !force) return;
  avoiding = key;
  requestAnimationFrame(() => bench.avoid(panels.map((p) => p.getBoundingClientRect())));
}
addEventListener('resize', () => avoiding && syncAvoid(true), { passive: true });
// Phones and tablets: the option rail keeps to the room between what stands above it and the
// reply band pinned to the bottom, so its options scroll inside it (under their question, which
// stays put) instead of passing under the band (QA 44). Wide screens size it in CSS.
const band = document.querySelector('.bottom');
function fitRail() {
  const top = $('rail').getBoundingClientRect().top + scrollY;
  const room = Math.round(innerHeight - band.offsetHeight - top - 8);
  $('rail').style.setProperty('--rail-room', `${Math.max(180, room)}px`);
}
const railRoom = new ResizeObserver(fitRail);
railRoom.observe(band);
railRoom.observe($('bench'));
addEventListener('resize', fitRail, { passive: true });
function syncMapToggle() {
  const open = !$('capmap').hidden;
  const label = open ? 'Hide capacity map' : 'What can it handle?';
  $('capmap-toggle').setAttribute('aria-expanded', String(open));
  $('capmap-toggle').setAttribute('aria-label', label);
  $('capmap-toggle').dataset.tip = label;
}
$('capmap-toggle').addEventListener('click', () => {
  $('capmap').hidden = !$('capmap').hidden;
  if (!$('capmap').hidden) lab.close();
  syncMapToggle();
  renderGauges();
  syncAvoid();
});

// ---------- the lab: physics, what if, run it, share (lab.js) ----------
// A what-if preview: slider moves applied to the build through the pure engine and shown on the
// speedometer and the capacity map only: no turn, no voice, the history stays. Apply commits them
// as one click turn; any other turn, closing the panel or "Back to my build" drops them.
let preview = null; // { moves: Map(control key → action), state }
const USER_STOPS = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000];
// The what-if controls in the panel's order (a moved slider keeps its place).
const WHATIF_ORDER = ['ctx', 'users', 'concurrency', 'recipe', 'kv', 'count', 'split', 'link'];
/**
 * The what-if sliders: built from the build itself, so a stop the preview cannot hold (a context
 * that leaves no version fitting) never takes its slider, or the focus on it, away (QA 53). Each
 * moved slider stands at its preview stop; a control only the preview offers (more GPUs: the
 * split and the link) joins them.
 */
function whatifControls() {
  const own = controlsOf(state);
  if (!preview) return own;
  const keys = new Set(own.map((x) => x.key));
  return [...own, ...controlsOf(preview.state).filter((x) => !keys.has(x.key))]
    .sort((a, b) => WHATIF_ORDER.indexOf(a.key) - WHATIF_ORDER.indexOf(b.key))
    .map((ctl) => {
      const action = preview.moves.get(ctl.key);
      const at = action ? ctl.stops.findIndex((x) => x.action === action) : -1;
      return at < 0 ? ctl : { ...ctl, at };
    });
}
function controlsOf(s) {
  const c = context(s);
  if (!c.values.model || !c.values.hw) return [];
  const opts = (id) => {
    const slot = SLOT(id);
    return slot?.relevant(c) ? slot.options(c).filter((o) => !o.disabled) : [];
  };
  // An unanswered step shows what the estimate assumes for it (1 machine, the engine's default
  // cache), never the first option as if it were chosen.
  const fallbackOf = (slotId, stops) =>
    ({
      ctx: [CATALOG.assumptions.defaultContextTokens],
      users: [1],
      concurrency: [1, '1 at once'],
      count: [1, c.hw?.countUnit === 'gpu' ? '1 GPU' : '1 machine'],
      recipe: [c.chosen?.key, c.chosen ? `${c.chosen.key} (now)` : 'not chosen'],
      kv: [stops.find((x) => /default/i.test(x.label))?.value],
      // Several GPUs: the engine's default split and the host's first slot layout that seats them.
      split: [c.gpuOptions?.splits.find((x) => x.isDefault)?.id],
      link: [c.gpuOptions?.links.find((x) => x.current && x.available)?.id],
    })[slotId] ?? [];
  const control = (key, label, slotId, stops) => {
    if (!stops.length) return null;
    const [fallback, fallbackLabel] = fallbackOf(slotId, stops);
    const cur = c.values[slotId] ?? fallback;
    let at = stops.findIndex((x) => String(x.value) === String(cur ?? ''));
    if (at < 0) {
      stops = [
        { value: cur, label: fallbackLabel ?? `${cur ?? 'not set'} (now)`, action: null },
        ...stops,
      ];
      at = 0;
    }
    return { key, label, slot: slotId, stops, at, moved: Boolean(preview?.moves.has(key)) };
  };
  const plain = (o) => String(o.label ?? o.value).split(' · ')[0];
  const users = SLOT('users')?.relevant(c)
    ? control(
        'users',
        'Users of this model',
        'users',
        USER_STOPS.map((n) => ({
          value: n,
          label: `${n} user${n === 1 ? '' : 's'}`,
          action: `set:users:${n}`,
        })),
      )
    : null;
  return [
    control(
      'ctx',
      'Context per conversation',
      'ctx',
      opts('ctx').map((o) => ({
        value: o.value,
        label: `${fmtTokens(Number(o.value))} tokens`,
        action: `set:ctx:${o.value}`,
      })),
    ),
    users ??
      control(
        'concurrency',
        'Sessions at once',
        'concurrency',
        opts('concurrency').map((o) => ({
          value: o.value,
          label: `${o.value} at once`,
          action: `set:concurrency:${o.value}`,
        })),
      ),
    control(
      'recipe',
      'Version (quantization)',
      'recipe',
      opts('recipe').map((o) => ({
        value: o.value,
        label: plain(o),
        action: `set:recipe:${o.value}`,
      })),
    ),
    control(
      'kv',
      'KV cache precision',
      'kv',
      opts('kv').map((o) => ({ value: o.value, label: plain(o), action: `set:kv:${o.value}` })),
    ),
    control(
      'count',
      c.hw?.countUnit === 'gpu' ? 'GPUs in the machine' : 'Machines',
      'count',
      opts('count').map((o) => ({
        value: o.value,
        // The count the count step suggests (QA 47), marked as it is there.
        label: `${plain(o)}${o.recommended ? ' (suggested)' : ''}`,
        action: `set:count:${o.value}`,
      })),
    ),
    control(
      'split',
      'Multi-GPU split',
      'split',
      opts('split').map((o) => ({
        value: o.value,
        label: `${plain(o)}${o.item?.isDefault ? ' (default)' : ''}`,
        action: `set:split:${o.value}`,
      })),
    ),
    control(
      'link',
      'Link between the GPUs',
      'link',
      opts('link').map((o) => ({ value: o.value, label: plain(o), action: `set:link:${o.value}` })),
    ),
  ].filter(Boolean);
}
function previewMove(key, index) {
  const ctl = whatifControls().find((x) => x.key === key);
  const stop = ctl?.stops[index];
  if (!stop) return;
  const moves = new Map(preview?.moves ?? []);
  // Back to the build's own value: that slider is no longer a move.
  const own = controlsOf(state).find((x) => x.key === key);
  const home = own?.stops[own.at];
  if (stop.action && !(home && String(home.value) === String(stop.value)))
    moves.set(key, stop.action);
  else moves.delete(key);
  preview = moves.size
    ? { moves, state: applyTurn(state, clickActions([...moves.values()])).state }
    : null;
  renderGauges();
}
function endPreview(apply) {
  if (!preview) return;
  const actions = [...preview.moves.values()];
  preview = null;
  if (apply) commit({ kind: 'click', action: actions.join(' ') }, clickActions(actions), null);
  else renderGauges();
}
/** The preview against the build, in words: speed, memory and fit, before → after. */
function effectText() {
  if (!preview) return null;
  const a = gaugeOf(state).result;
  const b = gaugeOf(preview.state).result;
  if (!a || !b) return null;
  const speed = (r) =>
    r.fits && r.perStreamTps != null
      ? `${fmtTps(r.perStreamTps)} tok/s per stream`
      : r.fits
        ? 'speed unknown'
        : "doesn't fit";
  // What each needs, not a placement clamped at what is available (QA 54).
  const mem = (r) => neededText(r.memory) ?? '? GB';
  const room = roomText(b.memory);
  return `What if: ${speed(a)} → ${speed(b)} · memory ${mem(a)} → ${mem(b)}${room ? ` (${room})` : ''} (estimates; not applied yet).`;
}
/**
 * Several GPUs in one machine: how the engines split the model (tensor or layer) and over which
 * link, each with its speed for this build. The estimator's own options when it offers them
 * (multiGpuOptions), else one row per engine that splits (the split follows the engine).
 */
function multiOf(g) {
  const r = g.base ? capacityOf({ ...g.base, ...g.current }) : null;
  if (!r || (r.gpus ?? 1) < 2) return null;
  const pathWord = (p) =>
    p?.kind === 'nvlink' ? 'NVLink' : p?.kind === 'staged' ? 'PCIe, staged through RAM' : 'PCIe';
  const links = (r.links ?? []).map((l) => `PCIe ${l.gen}.0 ×${l.lanes}`);
  const linkText = links.length
    ? `${[...new Set(links)].join(', ')}${r.terms?.gpuPath ? ` (path: ${pathWord(r.terms.gpuPath)})` : ''}`
    : 'link speed unknown';
  const rows = [];
  const opts = estimator.multiGpuOptions?.(g.base.hwId, g.base.count, g.base.engineId);
  if (opts) {
    for (const sp of opts.splits ?? [])
      for (const ln of opts.links ?? []) {
        if (!sp.supported || !ln.available) {
          rows.push({
            label: `${sp.label} · ${ln.label}`,
            tps: null,
            why: sp.supported
              ? phrases.say(`link.why.${ln.why}`, { item: { ...ln, card: g.c.hw?.short } })
              : `${sp.label}: not offered by this engine`,
            source: sp.source,
          });
          continue;
        }
        const x = capacityOf({ ...g.base, ...g.current, split: sp.id, link: ln.id });
        rows.push({
          label: `${sp.label} · ${ln.label}`,
          tps: x.fits ? x.perStreamTps : null,
          why: x.fits
            ? `limited by ${x.bound ?? '?'}${x.terms?.linkSeconds ? `; links ${(x.terms.linkSeconds * 1000).toFixed(2)} ms per token` : ''}`
            : x.reason,
          // The link the build runs on: the one chosen, else the host's first that seats them.
          current:
            x.split === r.split &&
            ln.id === (g.base.link ?? opts.links.find((l) => l.current && l.available)?.id),
          source: sp.source,
        });
      }
  } else
    for (const e of CATALOG.engines ?? []) {
      if (!e.multiGpu?.split) continue;
      const x = capacityOf({ ...g.base, ...g.current, engineId: e.id });
      if (x.reasonCode === 'engine_incompatible' || x.reasonCode === 'multi_gpu_unsupported')
        continue;
      rows.push({
        label: `${e.multiGpu.split === 'tensor' ? 'Tensor split' : 'Layer split'} (${e.name})`,
        tps: x.fits ? x.perStreamTps : null,
        why: x.fits
          ? `limited by ${x.bound ?? '?'}${x.terms?.linkSeconds ? `; links ${(x.terms.linkSeconds * 1000).toFixed(2)} ms per token` : ''}`
          : x.reason,
        current: e.id === g.base.engineId,
        source: e.multiGpu.source,
      });
    }
  return {
    title: `${r.gpus} GPUs in one machine: split and link`,
    rows,
    note: `Link: ${linkText}. A tensor split reads 1/${r.gpus} of the weights per GPU but adds two all-reduces per layer; a layer split runs the GPUs one after another, so one stream is no faster than one GPU.`,
  };
}
const SHARE_KEY = 'b';
const toB64 = (s) =>
  btoa(String.fromCharCode(...new TextEncoder().encode(s)))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
const fromB64 = (s) =>
  new TextDecoder().decode(
    Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (ch) => ch.charCodeAt(0)),
  );
function shareView() {
  const { values, assumed, declined, dep } = shareOf(state);
  const count = Object.keys(values).length;
  if (!count) return null;
  const url = `${location.origin}${location.pathname}#${SHARE_KEY}=${toB64(JSON.stringify({ v: 1, values, assumed, declined, dep }))}`;
  const g = gaugeOf(state);
  const r = g.result;
  const round = (x, d = 1) =>
    x == null || !Number.isFinite(x) ? null : Math.round(x * 10 ** d) / 10 ** d;
  const json = JSON.stringify(
    {
      format: 'pickyour.ai voice builder build',
      version: 1,
      exported: new Date().toISOString(),
      link: url,
      values,
      assumed,
      declined,
      estimate: r
        ? {
            basis:
              'estimate (est.) from the demo formulas (capacity.js, estimator.js); not a measurement',
            label: g.label,
            fits: r.fits,
            perStreamTokensPerSecond: round(r.perStreamTps),
            aggregateTokensPerSecond: round(r.aggregateTps),
            // Load-model scope of the aggregate: percentile, busy streams and the
            // busy-conditional rate (0 there means idle at that percentile, not no capacity).
            percentile: r.percentile ?? null,
            busyStreams: r.busyStreams ?? null,
            aggregateTokensPerSecondWhenBusy: round(r.aggregateTpsBusy),
            memoryUsedGb: round(r.memory?.usedGb),
            memoryCapacityGb: round(r.memory?.capacityGb),
            limitedBy: r.bound ?? null,
            reason: r.fits ? null : (r.reason ?? null),
            measured: r.measured
              ? {
                  tokensPerSecond: r.measured.tps,
                  match: r.measured.match,
                  differs: r.measured.differs ?? [],
                  source: r.measured.url,
                  date: r.measured.date ?? null,
                }
              : null,
          }
        : null,
    },
    null,
    2,
  );
  return { url, json, count };
}
function downloadJson() {
  const s = shareView();
  if (!s) return;
  const url = URL.createObjectURL(new Blob([s.json], { type: 'application/json' }));
  const a = Object.assign(document.createElement('a'), {
    href: url,
    download: 'pickyour-ai-build.json',
  });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
/** A build from a shared link: its values through the engine's own checks, as a new turn. */
function openShared() {
  const m = new RegExp(`^#${SHARE_KEY}=([\\w-]+)$`).exec(location.hash);
  if (!m) return false;
  // `history` in this module is the undo history; the browser's is window.history.
  window.history.replaceState(null, '', location.pathname + location.search);
  let data;
  try {
    data = JSON.parse(fromB64(m[1]));
  } catch {
    showError('That build link is damaged: starting with an empty build.');
    return false;
  }
  const next = openBuild(state, data);
  if (!next) return false;
  state = next;
  return true;
}
function labView() {
  const s = preview?.state ?? state;
  const g = gaugeOf(s);
  const alone = g.base ? capacityOf({ ...g.base, ...g.current }) : null;
  return {
    label: g.mix ? `${g.c.model?.name ?? 'This model'} alone on the machine` : g.label,
    r: alone,
    values: g.c.values,
    whatif: {
      controls: whatifControls(),
      moved: Boolean(preview),
      effect: effectText(),
      multi: multiOf(g),
    },
    share: shareView(),
  };
}
const lab = createLab($('lab'), {
  onPreview: previewMove,
  onApply: () => endPreview(true),
  onReset: () => endPreview(false),
  onJson: downloadJson,
  onClose: () => {
    endPreview(false);
    syncLabTools();
    syncAvoid();
  },
});
function syncLab() {
  if (lab.mode) lab.update(labView());
  syncLabTools();
}
function syncLabTools() {
  for (const b of document.querySelectorAll('#lab-tools [data-lab]'))
    b.setAttribute('aria-expanded', String(lab.mode === b.dataset.lab));
}
function openLab(mode) {
  if (lab.mode === mode) return lab.close();
  if (lab.mode) lab.close();
  $('capmap').hidden = true;
  syncMapToggle();
  lab.open(mode, labView());
  syncLabTools();
  syncAvoid();
}
$('lab-tools').addEventListener('click', (e) => {
  const b = e.target.closest('[data-lab]');
  if (b) openLab(b.dataset.lab);
});
// The dial itself opens the physics too (the button under it is the keyboard's way).
$('speedo').addEventListener('click', (e) => {
  if (!e.target.closest('a, button') && e.target.closest('.spd')) openLab('physics');
});

// Peak load on the bench: teams and several users, at the stated peak and with one node down.
const peakEl = Object.assign(document.createElement('aside'), { className: 'bench-peak' });
peakEl.setAttribute('aria-label', 'Peak load');
peakEl.hidden = true;
$('bench').append(peakEl);
const CHAT = CATALOG.usageProfiles.find((u) => u.id === 'chat');
function peakView(c) {
  if (c.load && !c.load.vendorRun && c.load.atTarget) {
    const row = (x) =>
      x && {
        tps: x.tps,
        ttft: x.ttftSeconds ?? (x.ttftMs != null ? x.ttftMs / 1000 : null),
        pWait: x.pQueued ?? null,
        waitText:
          x.pQueued == null && x.capacityStreams != null && x.peakStreams != null
            ? `${Math.max(0, x.peakStreams - x.capacityStreams)} of ${x.peakStreams}`
            : null,
        fits: x.fits,
        outputTokens: CHAT.outputTokens,
      };
    return {
      title: `${c.load.peakStreams} at once on ${c.load.nodes} node${c.load.nodes === 1 ? '' : 's'}${c.load.spare ? ' (one spare)' : ''}`,
      peak: row(c.load.atTarget),
      down: row(c.load.withNodeDown),
      note: `Waits: requests beyond what the nodes serve at a usable speed. Reply: time to first token + a ${CHAT.outputTokens}-token reply (chat average, Azure trace).`,
    };
  }
  const d = c.deployments?.find((m) => m.focused);
  const res = d?.result;
  if (!c.mix || !res || !(Number(d.users) > 1)) return null;
  const out = d.profile?.outputTokens ?? CHAT.outputTokens;
  const row = (x) =>
    x && {
      tps: x.perStreamTps?.pq ?? null,
      ttft: x.ttftSeconds ?? null,
      pWait: x.pQueued ?? null,
      outputTokens: out,
    };
  const machines = c.mix.machine?.machines ?? 1;
  let down;
  if (machines > 1 && c.values.count != null) {
    const fewer = buildContext(
      applyTurn(state, parseAction(state, `set:count:${Number(c.values.count) - 1}`)).state,
    );
    down = row(fewer.deployments?.find((m) => m.focused)?.result) ?? null;
  }
  return {
    title: `${d.name}: ${d.users} users, ${d.profile?.label ?? 'chat'}; ${res.streams?.p95 ?? '?'} stream${res.streams?.p95 === 1 ? '' : 's'} at busy moments${machines > 1 ? ` across ${machines} machines (${res.streams?.perMachine?.p95 ?? '?'} on the busiest)` : ''}${res.slots ? ` for ${res.slots} slot${res.slots === 1 ? '' : 's'}${machines > 1 ? ' per machine' : ''}` : ''}`,
    peak: row(res),
    down,
    note: `Busy moments: the 95th percentile of streams (load.js). Waits: the chance a request queues for a free slot. Reply: time to first token + a ${out}-token reply.${machines > 1 ? '' : ' One machine: no node to lose.'}`,
  };
}
function renderPeak(c) {
  const p = peakView(c);
  peakEl.hidden = !p;
  peakEl.innerHTML = p ? peakHtml(p) : '';
}
// Calm mode hides the typing box and tool buttons; remembered across reloads.
function setCalm(on, moveFocus) {
  document.querySelector('.shell').classList.toggle('calm', on);
  localStorage.setItem('vb.calm', on ? '1' : '');
  if (moveFocus) $(on ? 'calm-exit' : 'calm').focus();
}
setCalm(localStorage.getItem('vb.calm') === '1', false);
$('calm').addEventListener('click', () => setCalm(true, true));
$('calm-exit').addEventListener('click', () => setCalm(false, true));
// Theme: dark or light paper. The <head> script applied it before first paint (the stored choice,
// else the system's); without a stored choice it keeps following the system. Only colours
// change: nothing is re-rendered and no turn re-runs (the orb's canvas watches data-theme).
const themeButton = $('theme');
function setTheme(theme) {
  document.documentElement.dataset.theme = theme;
  themeButton.setAttribute('aria-pressed', String(theme === 'light'));
  setIcon(themeButton, theme === 'light' ? 'sun' : 'moon');
}
setTheme(document.documentElement.dataset.theme === 'light' ? 'light' : 'dark');
themeButton.addEventListener('click', () => {
  const next = document.documentElement.dataset.theme === 'light' ? 'dark' : 'light';
  localStorage.setItem('vb.theme', next);
  setTheme(next);
});
matchMedia('(prefers-color-scheme: light)').addEventListener('change', (e) => {
  if (!localStorage.getItem('vb.theme')) setTheme(e.matches ? 'light' : 'dark');
});
let micRaw = 0;
const orb = createOrb($('orb'), {
  micLevel: () => levelOf(micRaw),
  voiceLevel: () => voice.level(),
});

// The band's mode: the voice speaking or preparing, Jev thinking, the mic listening, else idle.
const mode = { voice: 'idle', jev: false, mic: false };
function syncMode() {
  orb.setMode(
    mode.voice === 'speaking'
      ? 'speaking'
      : mode.jev || mode.voice === 'thinking'
        ? 'thinking'
        : mode.mic
          ? 'listening'
          : 'idle',
  );
}

function render() {
  vm = viewModel(state);
  const c = buildContext(state);
  rail.update({ ...vm, note, routes: routeView(c) });
  if (overviewOpen) rail.showOverview(partDescriptions(c));
  bench.update(c, arrivals ? { from: arrivals } : undefined);
  arrivals = null;
  renderGauges();
  compare.update();
  renderPeak(c);
  $('notes').replaceChildren(
    ...(state.notes ?? []).map((n) =>
      Object.assign(document.createElement('li'), { textContent: n }),
    ),
  );
  $('notes-box').hidden = !state.notes?.length;
}

function showError(message) {
  $('error').textContent = message;
}

function showHeard(message) {
  $('heard').textContent = message;
}

// ---------- voice ----------
const voice = createVoice({
  onError: (error) => showError(error.message),
  onState: (s) => {
    $('voice-status').textContent = {
      idle: '',
      thinking: 'Voice: preparing…',
      speaking: 'Voice: speaking',
    }[s];
    mode.voice = s;
    syncMode();
  },
});

function syncVoiceButton() {
  const button = $('voice-toggle');
  button.setAttribute('aria-pressed', String(!state.muted));
  button.dataset.tip = state.muted ? 'Voice off' : 'Voice on';
  setIcon(button, state.muted ? 'voice-off' : 'voice-on');
}

function reply(text, { quietTurn = false } = {}) {
  orb.setReply(text);
  syncVoiceButton();
  if (!config.tts || !text || tourQuiet) return;
  if (state.muted) {
    if (!quietTurn) unheard = text; // "Okay, I'll be quiet" itself is not worth saying later
    return;
  }
  spoken = voice.say(text).catch((error) => {
    showError(error.message);
    return null;
  });
}

// ---------- turns ----------
function commit(input, actions, jev, before = state) {
  revision += 1;
  // A what-if never outlives a turn: the new build is what the gauge shows.
  preview = null;
  const { state: next, events } = applyTurn(state, actions);
  if (events.some((e) => e.type === 'flag')) return startCorrection('voice', input.text);
  const replayOnly = events.length > 0 && events.every((e) => e.type === 'repeat');
  state = next;
  if (correcting) {
    correcting.steps += 1;
    syncCorrection();
  }
  // "Stop.": cut the voice now and keep what was not heard yet for "go on".
  const voiceEvent = events.find((e) => e.type === 'voice');
  if (voiceEvent && !voiceEvent.on) {
    voice.stop();
    unheard = voice.unplayed() || unheard;
  }
  localStorage.setItem(PROFILE_KEY, JSON.stringify(state.profile ?? {}));
  showNote(
    events
      .filter((e) => e.type === 'note')
      .map((e) => e.text)
      .join(' ') || null,
  );
  render();
  // A confirmed mishearing ("chatter up" → "Chat app"): pre-fill the dictionary form, the user decides.
  const learned = events.find((e) => e.type === 'learn');
  if (learned) {
    $('dictionary-heard').value = learned.heard.replace(/[.,!?]+$/, '');
    $('dictionary-meant').value = learned.label;
    showHeard(
      phrases.say('app.learn', { heard: $('dictionary-heard').value, meant: learned.label }),
    );
  }
  let text;
  if (replayOnly) text = lastReply;
  else if (!events.length && input.kind === 'click')
    text = ''; // e.g. "Close": nothing to say
  else text = narrate(before, state, events, { seed: `${session}:${turnNo + 1}` });
  // "Go on": what was missed (it already ends with the open question). Anything else said in the
  // same breath gets its own, fresh reply instead.
  if (voiceEvent?.on) {
    if (unheard && events.every((e) => e.type === 'voice'))
      text = `${phrases.say('reply.voice.on')} ${unheard}`;
    unheard = '';
  }
  if (!replayOnly && text) lastReply = text;
  reply(text, { quietTurn: voiceEvent?.on === false });
  pushFrame(input.text ?? '', text);
  turnNo += 1;
  const after = snap(state);
  record({
    type: 'turn',
    turn: turnNo,
    input,
    before: snap(before),
    jev,
    actions,
    events,
    after,
    reply: text,
    correcting: correcting?.turn ?? null,
  });
  lastTurn = { turn: turnNo, before };
  // Correcting: starting over drops the correction; an answer that changes the build re-answers
  // the corrected turn, so it is saved as the correction and the mode ends (QA 51).
  if (correcting && events.some((e) => e.type === 'reset')) endCorrection(false);
  else if (correcting && JSON.stringify(after) !== JSON.stringify(snap(before)))
    endCorrection(true, { shown: text });
  if (events.some((e) => e.type === 'reset')) {
    session = newSession();
    turnNo = 0;
    lastTurn = null;
    showSession();
  }
}

function onClick(action, fromRect) {
  showError('');
  const [verb, slot] = action.split(':');
  // "compare:hw:m5max": show that build beside yours; nothing is committed.
  if (verb === 'compare') return openCompare([`set:${action.slice(verb.length + 1)}`]);
  // "cmpc:<key>": a shortlist option beside your build or your choice; nothing is committed.
  if (verb === 'cmpc') return openCompare([], action.slice(verb.length + 1));
  if (verb === 'set' && fromRect) arrivals = { [slot]: fromRect };
  commit({ kind: 'click', action }, parseAction(state, action), null);
}

async function decide(body) {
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
  return data;
}

function showJev(data, text, partial, request, routed) {
  $('jev-status').textContent =
    `Jev ${data.model ?? ''} · ${data.ms ?? '?'} ms · ~${request.tokens} tokens${routed ? ` · routed to ${routed.join(', ')}` : ''}`;
  const lines = Object.entries(data.answers ?? {})
    .filter(([, a]) =>
      a.type === 'choice' ? a.choice !== 'none' : a.type === 'noul' ? a.noul >= 0.3 : true,
    )
    .map(([name, a]) => {
      if (a.type === 'choice')
        return `${name.padEnd(22)} ${a.choice} (${Math.round((a.probabilities?.[a.choice] ?? 0) * 100)}%)`;
      if (a.type === 'noul') return `${name.padEnd(22)} yes ${Math.round(a.noul * 100)}%`;
      return `${name.padEnd(22)} ${a.score?.toFixed(2)}`;
    });
  $('jev-log').textContent = `${partial ? 'partial' : 'final'}: "${text}"\n${lines.join('\n')}`;
}

// ---------- hearing ----------
// Echo sources are taken once, when a speech segment starts: if the assistant was not talking then
// (or had stopped more than half a second earlier), nothing in the segment is treated as echo.
let segmentSources = null;
const transcript = { committed: '', partial: '' };

function hear(raw, kind) {
  if (kind !== 'speech') return { ...clean(raw, { dictionary }), raw, echoSources: [] };
  segmentSources ??= voice.echoSources();
  return {
    ...clean(raw, { echoSources: segmentSources, dictionary }),
    raw,
    echoSources: segmentSources,
  };
}

// Partial transcripts only preview: confident readings highlight options while you speak. Only
// the final transcript changes the build, read once by the full rules (asking is not choosing).
// A partial reading that returns after its utterance has ended is dropped.
let utterance = 0;
let partialBusy = false;
let partialNext = null;
let finalQueue = Promise.resolve();

async function runPartial(text) {
  if (partialBusy) {
    partialNext = text;
    return;
  }
  partialBusy = true;
  const current = utterance;
  const rev = revision;
  try {
    const { actions, hints, addressed, data, request, routed } = await interpret(
      state,
      text,
      vm,
      decide,
      { partial: true },
    );
    if (current !== utterance || rev !== revision) return;
    showJev(data, text, true, request, routed);
    if (!addressed) return;
    const preview = Object.fromEntries(
      actions
        .filter((a) => a.type === 'set' && a.value !== undefined)
        .map((a) => [a.slot, a.value]),
    );
    state = { ...state, hints: { ...state.hints, ...hints, ...preview } };
    render();
  } catch (error) {
    showError(error.message);
  } finally {
    partialBusy = false;
    const next = partialNext;
    partialNext = null;
    if (next && next === transcript.partial && current === utterance) runPartial(next);
  }
}

// Instant highlight with no model: a word that names exactly one visible option.
function lexicalHints(text) {
  const heard = new Set(text.toLowerCase().split(/[^a-z0-9.]+/));
  const options = visibleOptions(state, vm);
  const tokensOf = (o) =>
    o.label
      .toLowerCase()
      .split(/[^a-z0-9.]+/)
      .filter((t) => t.length >= 4 || /\d/.test(t));
  const counts = new Map();
  for (const o of options)
    for (const t of new Set(tokensOf(o))) counts.set(t, (counts.get(t) ?? 0) + 1);
  const hints = {};
  for (const o of options)
    if (tokensOf(o).some((t) => counts.get(t) === 1 && heard.has(t))) hints[o.slot] = o.value;
  if (Object.keys(hints).length) {
    state = { ...state, hints: { ...state.hints, ...hints } };
    render();
  }
}

function onPartial(raw) {
  if (!raw.trim()) return;
  const heard = hear(raw, 'speech');
  if (!heard.text) return; // only our own voice (or filler) so far: no barge-in
  const now = performance.now();
  speech.first ??= now;
  speech.last = now;
  if (heard.text.split(/\s+/).length >= 2) voice.stop(); // barge-in: the user is talking
  transcript.partial = heard.text;
  orb.setTranscript(transcript.committed, heard.text);
  lexicalHints(heard.text);
  if (config.jev && heard.text.split(/\s+/).length >= 3) runPartial(heard.text);
}

function onFinal(raw, kind) {
  const heardLast = speech.voice ?? speech.last;
  const t = {
    kind,
    heardFirst: speech.first,
    heardLast,
    voiceLast: speech.voice,
    partialLast: speech.last,
    final: performance.now(),
  };
  speech.first = speech.last = speech.voice = null;
  transcript.partial = '';
  utterance += 1;
  if (!raw.trim()) return;
  const heard = hear(raw, kind);
  segmentSources = null;
  const input = {
    kind,
    text: heard.text,
    raw,
    echo: heard.echo || null,
    replaced: heard.replaced,
    echoSources: heard.echoSources,
  };
  if (!heard.text) {
    showHeard(`Ignored (my own voice): "${raw}"`);
    record({ type: 'ignored', reason: 'echo', input, before: snap(state) });
    return orb.setTranscript(transcript.committed, '');
  }
  transcript.committed = heard.text;
  orb.setTranscript(heard.text, '');
  showHeard(heard.echo || heard.replaced.length ? `Heard "${raw}" → "${heard.text}"` : '');
  finalQueue = finalQueue.then(async () => {
    if (!config.jev)
      return showError(
        'Jev is disabled: add TYPESAFE_API_KEY to .env and restart the demo server.',
      );
    try {
      t.start = performance.now();
      const rev = revision;
      mode.jev = true;
      syncMode();
      const calls = [];
      const timedDecide = async (body) => {
        const sent = performance.now();
        const data = await decide(body);
        calls.push({ ms: performance.now() - sent, upstream: data.ms ?? 0 });
        return data;
      };
      const { actions, hints, addressed, data, request, routed } = await interpret(
        state,
        heard.text,
        vm,
        timedDecide,
      );
      mode.jev = false;
      syncMode();
      if (rev !== revision) {
        // The build changed while Jev read this (a click, start over, undo): its answer was read
        // against a conversation that is gone, so it is dropped rather than applied to the new one.
        showHeard(`Not applied: "${heard.text}" (the build changed while I was reading it)`);
        record({ type: 'discarded', reason: 'state changed', input, before: snap(state) });
        return;
      }
      showJev(data, heard.text, false, request, routed);
      const jev = {
        model: data.model,
        ms: data.ms,
        answers: data.answers,
        tokens: request.tokens,
        routed,
      };
      if (!addressed) {
        // Side talk, greetings, filler: stay silent rather than "Sorry, I didn't catch that".
        state = { ...state, hints: {} };
        render();
        showHeard(`Not for me: "${heard.text}"`);
        record({ type: 'ignored', reason: 'not addressed', input, jev, before: snap(state) });
        return;
      }
      const turnBefore = turnNo;
      spoken = null;
      commit(input, actions, jev);
      state = { ...state, hints };
      render();
      t.done = performance.now();
      if (turnNo > turnBefore) timeTurn(t, calls, turnNo);
    } catch (error) {
      mode.jev = false;
      syncMode();
      showError(error.message);
    }
  });
}

// ---------- corrections ----------
function startCorrection(via, said) {
  if (!lastTurn) {
    reply(phrases.say('reply.nothing_to_correct'));
    return;
  }
  correcting = { turn: lastTurn.turn, steps: 0 };
  revision += 1;
  record({ type: 'flag', turn: lastTurn.turn, via, said: said ?? null });
  state = { ...lastTurn.before, literacy: state.literacy, hints: {} };
  showNote(null);
  render();
  $('correction').hidden = false;
  $('correction-turn').textContent = String(lastTurn.turn);
  syncCorrection();
  reply(phrases.say('reply.flag'));
}
/** The banner counts what was shown since "That's wrong", so a correction left unsaved stands out. */
function syncCorrection() {
  if (!correcting) return;
  $('correction-steps').textContent = correcting.steps
    ? ` ${correcting.steps} change${correcting.steps === 1 ? '' : 's'} shown so far: Done correcting saves them; Esc cancels.`
    : ' Esc cancels.';
  $('correction').dataset.steps = String(correcting.steps);
}

/**
 * Save (or drop) the correction and leave correction mode. `shown`: the reply to the answer that
 * re-answered the corrected turn; the saved correction is confirmed after it on screen, not
 * spoken over it.
 */
async function endCorrection(save, { shown = null } = {}) {
  const current = correcting;
  if (!current || current.saving) return;
  if (save) {
    const button = $('correction-save');
    button.disabled = true;
    current.saving = true;
    const saved = await record({
      type: 'correction',
      turn: current.turn,
      expected: snap(state),
      note: $('correction-note').value.trim() || null,
    });
    current.saving = false;
    button.disabled = false;
    // Only a stored correction is acknowledged; otherwise the form, its note and the turn stay
    // so it can be saved again (record() showed why it failed).
    if (!saved || correcting !== current) return;
    const thanks = phrases.say('reply.correction_saved');
    if (shown == null) reply(thanks);
    else orb.setReply(shown ? `${shown} ${thanks}` : thanks);
  }
  correcting = null;
  $('correction-note').value = '';
  $('correction').hidden = true;
}

// ---------- dictionary ----------
const derivedTerms = () => hearingTerms();

function renderDictionary() {
  const list = $('dictionary-list');
  list.replaceChildren(
    ...dictionary.replacements.map((r) => {
      const li = document.createElement('li');
      li.textContent = `${r.heard.join(', ')} → ${r.meant}`;
      return li;
    }),
  );
  $('dictionary-terms').textContent =
    `Recognizer hints (${keyterms(dictionary, derivedTerms()).length}/50): ${keyterms(dictionary, derivedTerms()).join(', ')}`;
}

$('dictionary-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const heard = $('dictionary-heard').value;
  const meant = $('dictionary-meant').value;
  let data;
  try {
    data = await postJson('/api/dictionary', { heard, meant });
  } catch (error) {
    return showError(error.message);
  }
  dictionary = data;
  $('dictionary-heard').value = '';
  $('dictionary-meant').value = '';
  renderDictionary();
  showHeard(
    `Saved on this computer (dictionary.local.json). Corrections apply now; recognizer hints apply the next time you press Start talking.`,
  );
});

// ---------- controls ----------
const micBtn = $('mic');
const pushToTalk = () => $('ptt').checked;

function setMicStatus(status) {
  $('mic-status').textContent =
    {
      listening: 'Listening',
      gated: 'Hold Space to talk',
      connecting: 'Connecting…',
      stopped: 'Mic off',
    }[status] ?? status;
  mode.mic = status === 'listening';
  syncMode();
  syncMicButton(status !== 'stopped');
}
/** The talk button: a mic and "Start talking" ("Talk" on phones), or "Stop" while it listens. */
function syncMicButton(on) {
  micBtn.setAttribute('aria-pressed', String(on));
  micBtn.innerHTML = on
    ? '<span>Stop</span>'
    : '<span class="mic-long">Start talking</span><span class="mic-short">Talk</span>';
  setIcon(micBtn, on ? 'mic-off' : 'mic');
}

// One capture at a time: "Stop" also cancels one that is still starting (lifecycle.js).
const mic = createMic({ start: startStt, onStatus: setMicStatus, onError: showError });
micBtn.addEventListener('click', () => {
  showError('');
  mic.toggle({
    onPartial,
    onCommitted: (t) => onFinal(t, 'speech'),
    keyterms: keyterms(dictionary, derivedTerms()),
    gated: pushToTalk(),
    onVoice: (at) => (speech.voice = at),
    onLevel: (rms) => (micRaw = rms),
  });
});

// Push to talk: hold Space (outside text fields) to open the microphone; the release closes it
// wherever focus went, and so does leaving the window.
const typing = (e) =>
  e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement;
const ptt = createPushToTalk({
  enabled: pushToTalk,
  handle: mic.handle,
  onOpen: () => voice.stop(),
});
$('ptt').addEventListener('change', () => ptt.reset());
document.addEventListener('keydown', (e) => ptt.keydown(e, typing(e)) && e.preventDefault());
document.addEventListener('keyup', (e) => ptt.keyup(e) && e.preventDefault());
addEventListener('blur', () => ptt.blur());

$('type-form').addEventListener('submit', (event) => {
  event.preventDefault();
  const input = $('type-input');
  const text = input.value;
  input.value = '';
  showError('');
  onFinal(text, 'typed');
});

$('voice-toggle').addEventListener('click', () => {
  state = { ...state, muted: !state.muted };
  if (state.muted) {
    voice.stop();
    unheard = voice.unplayed() || unheard;
  }
  syncVoiceButton();
});
// ---------- history ----------
// Every committed turn leaves a frame: the state, what was said and the reply. ‹ Undo and Redo ›
// (also ← / → and Ctrl+Z / Ctrl+Shift+Z) step through the frames and put the screen and the reply
// text back as they were, without asking Jev or the voice again. A new turn taken from an earlier
// frame drops the frames after it.
const history = { frames: [], at: -1 };
function pushFrame(said, replyText) {
  history.frames = history.frames.slice(0, history.at + 1);
  history.frames.push({ state, said, reply: replyText });
  history.at = history.frames.length - 1;
  syncHistory();
}
function goTo(index) {
  if (index < 0 || index >= history.frames.length || index === history.at) return;
  voice.stop();
  history.at = index;
  revision += 1;
  const frame = history.frames[index];
  // The person's preferences (read options aloud, voice off) are not part of the build's history.
  state = { ...frame.state, profile: state.profile, muted: state.muted, hints: {} };
  showNote(null);
  render();
  orb.setReply(frame.reply);
  orb.setTranscript(frame.said, '');
  syncHistory();
  record({ type: 'history', at: index, of: history.frames.length });
}
function syncHistory() {
  $('undo').disabled = history.at <= 0;
  $('redo').disabled = history.at >= history.frames.length - 1;
  $('history-pos').textContent =
    history.frames.length > 1 ? `${history.at + 1} / ${history.frames.length}` : '';
}
$('undo').addEventListener('click', () => goTo(history.at - 1));
$('redo').addEventListener('click', () => goTo(history.at + 1));
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && correcting && !typing(e) && !e.defaultPrevented) {
    e.preventDefault();
    endCorrection(false);
    return;
  }
  if (typing(e) || e.altKey || e.metaKey) return;
  // Arrow keys only when nothing else on the page uses them (the option tiles and the map do).
  const free = e.target === document.body || e.target.closest?.('.history');
  const back =
    (e.key === 'ArrowLeft' && free && !e.ctrlKey) ||
    (e.ctrlKey && !e.shiftKey && e.key.toLowerCase() === 'z');
  const forward =
    (e.key === 'ArrowRight' && free && !e.ctrlKey) ||
    (e.ctrlKey && ((e.shiftKey && e.key.toLowerCase() === 'z') || e.key.toLowerCase() === 'y'));
  if (!back && !forward) return;
  e.preventDefault();
  goTo(history.at + (back ? -1 : 1));
});
$('reset').addEventListener('click', () => {
  transcript.committed = '';
  orb.setTranscript('', '');
  // Starting over ends a correction that was never saved: there is nothing left to correct.
  endCorrection(false);
  onClick('reset');
});
$('less-detail').addEventListener('click', () => onClick('detail:-1'));
$('more-detail').addEventListener('click', () => onClick('detail:1'));
$('flag').addEventListener('click', () => startCorrection('button'));
$('correction-save').addEventListener('click', () => endCorrection(true));
$('correction-cancel').addEventListener('click', () => endCorrection(false));

[config, dictionary] = await Promise.all([
  fetch('/api/config').then((r) => r.json()),
  fetch('/api/dictionary').then((r) => r.json()),
]);
renderDictionary();
if (!config.stt) {
  micBtn.disabled = true;
  $('mic-status').textContent = 'Mic disabled: add ELEVENLABS_API_KEY to .env and restart';
}
$('jev-status').textContent = config.jev
  ? `Jev ready (${config.jevModel})`
  : 'Jev disabled: add TYPESAFE_API_KEY to .env and restart (clicks still work)';
function showSession() {
  $('session').textContent =
    `Recording this conversation to demo/voice-builder/sessions/${session}.jsonl`;
}
showSession();
$('coverage').textContent = phrases.say('ui.coverage', coverage());
// A shared build link (#b=…): its decided values become the first frame of the history.
const shared = openShared();
render();
pushFrame('', shared ? 'Opened a shared build.' : '');
if (shared) orb.setReply('Opened a shared build. Every number is an estimate; change anything.');
// Guided tour (tour.js, "Take the tour" or ?tour=1): its steps click the real controls, or commit
// the same click action where a step has no control on screen.
createTour({
  act: (action) => onClick(action),
  quiet: (on) => {
    tourQuiet = on;
    if (on) voice.stop();
  },
  voice: () => Boolean(config.tts),
  values: () => buildContext(state).values,
});
