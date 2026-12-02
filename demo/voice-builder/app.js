// Voice builder demo: live mic → ElevenLabs realtime STT → hearing (echo + dictionary) → Jev → slot
// engine → SVG view + spoken reply. Speech and clicks produce the same engine actions. Every turn is
// recorded (raw and cleaned transcript, Jev answers, what the UI did) so wrong turns can be corrected
// by demonstration and replayed by eval.mjs.
import { SLOT, hearingTerms, phrases } from './domain.js';
import {
  applyTurn,
  context,
  initialState,
  interpret,
  narrate,
  parseAction,
  viewModel,
  visibleOptions,
} from './engine.js';
import { clean, keyterms } from './hearing.js';
import { startStt } from './stt.js';
import { createVoice } from './tts.js';
import { createView } from './view.js';

const $ = (id) => document.getElementById(id);
// One recording file per conversation: a new id on page load and after every "start over".
const newSession = () => new Date().toISOString().replace(/[:.]/g, '-');
let session = newSession();

let state = initialState();
let vm = viewModel(state);
let note = null;
let turnNo = 0;
let lastTurn = null; // { turn, before }
let lastReply = '';
let misses = 0; // consecutive addressed turns that changed nothing
let correcting = null; // { turn } while the user demonstrates what should have happened
let config = { stt: false, tts: false, jev: false };
let dictionary = { keyterms: [], replacements: [] };
let voiceOn = true;

// ---------- recording ----------
const snap = (s) => ({
  values: s.values,
  focus: s.focus,
  inspect: s.inspect,
  compare: s.compare,
  literacy: s.literacy,
  detailOverride: s.detailOverride,
  past: s.past,
});

function record(entry) {
  fetch('/api/trace', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ session, at: new Date().toISOString(), ...entry }),
  }).catch((error) => showError(`Could not save the recording: ${error.message}`));
}

// ---------- view ----------
const view = createView($('stage'), {
  onAction: (action) => onClick(action),
  tipLines: (tip) => {
    const [slotId, value] = tip.split(':');
    const slot = SLOT(slotId);
    if (!slot?.facts) return null;
    return slot.facts(context(state), value).map(([k, v], i) => (i === 0 ? v : `${k}: ${v}`));
  },
});

function render() {
  vm = viewModel(state);
  view.update({ ...vm, note });
}

function showError(message) {
  $('error').textContent = message;
}

function showHeard(message) {
  $('heard').textContent = message;
}

// ---------- voice ----------
const voice = createVoice({
  onState: (s) =>
    ($('voice-status').textContent = {
      idle: '',
      thinking: 'Voice: preparing…',
      speaking: 'Voice: speaking',
    }[s]),
});

function reply(text) {
  $('reply').textContent = text;
  if (config.tts && voiceOn && text) voice.say(text).catch((error) => showError(error.message));
}

// ---------- turns ----------
function commit(input, actions, jev, before = state) {
  const { state: next, events } = applyTurn(state, actions);
  if (events.some((e) => e.type === 'flag')) return startCorrection('voice', input.text);
  const replayOnly = events.length > 0 && events.every((e) => e.type === 'repeat');
  state = next;
  note =
    events
      .filter((e) => e.type === 'note')
      .map((e) => e.text)
      .join(' ') || null;
  render();
  const text = replayOnly ? lastReply : narrate(before, state, events);
  if (!replayOnly) lastReply = text;
  reply(text);
  turnNo += 1;
  record({
    type: 'turn',
    turn: turnNo,
    input,
    before: snap(before),
    jev,
    actions,
    events,
    after: snap(state),
    reply: text,
    correcting: correcting?.turn ?? null,
  });
  lastTurn = { turn: turnNo, before };
  if (events.some((e) => e.type === 'reset')) {
    session = newSession();
    turnNo = 0;
    lastTurn = null;
    showSession();
  }
}

function onClick(action) {
  showError('');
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

// Partial transcripts may apply very confident answers early; the final turn records them together.
let pending = null; // { before, actions } accumulated from partials of the current utterance
let partialBusy = false;
let partialNext = null;
let finalQueue = Promise.resolve();

async function runPartial(text) {
  if (partialBusy) {
    partialNext = text;
    return;
  }
  partialBusy = true;
  try {
    const request = jevRequest(state, text, vm);
    const data = await decide(request.body);
    showJev(data, text, true);
    const { actions, hints } = resolveAnswers(state, data.answers ?? {}, request, true);
    if (actions.length) {
      pending ??= { before: state, actions: [] };
      pending.actions.push(...actions);
      state = applyTurn(state, actions).state;
    }
    state = { ...state, hints: { ...state.hints, ...hints } };
    render();
  } catch (error) {
    showError(error.message);
  } finally {
    partialBusy = false;
    const next = partialNext;
    partialNext = null;
    if (next && next === transcript.partial) runPartial(next);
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
  if (heard.text.split(/\s+/).length >= 2) voice.stop(); // barge-in: the user is talking
  transcript.partial = heard.text;
  view.setTranscript(transcript.committed, heard.text);
  lexicalHints(heard.text);
  if (config.jev && heard.text.split(/\s+/).length >= 3) runPartial(heard.text);
}

function onFinal(raw, kind) {
  transcript.partial = '';
  if (!said || (kind === 'speech' && voice.isEcho(said)))
    return view.setTranscript(transcript.committed, '');
  }
  transcript.committed = heard.text;
  view.setTranscript(heard.text, '');
  showHeard(heard.echo || heard.replaced.length ? `Heard "${raw}" → "${heard.text}"` : '');
  finalQueue = finalQueue.then(async () => {
    if (!config.jev)
      return showError(
        'Jev is disabled: add TYPESAFE_API_KEY to .env and restart the demo server.',
      );
    const carried = pending;
    pending = null;
    try {
      const request = jevRequest(state, said, vm);
      const data = await decide(request.body);
      showJev(data, said, false);
      const { actions, hints } = resolveAnswers(state, data.answers ?? {}, request, false);
      const before = carried?.before ?? state;
      if (!addressed && !carried) {
        // Side talk, greetings, filler: stay silent rather than "Sorry, I didn't catch that".
        showHeard(`Not for me: "${heard.text}"`);
        record({ type: 'ignored', reason: 'not addressed', input, jev, before: snap(state) });
        return;
      }
      if (carried) state = before; // re-apply partial actions inside this turn so it is recorded whole
      commit(input, [...(carried?.actions ?? []), ...actions], jev, before);
      state = { ...state, hints };
      render();
    } catch (error) {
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
  correcting = { turn: lastTurn.turn };
  record({ type: 'flag', turn: lastTurn.turn, via, said: said ?? null });
  state = { ...lastTurn.before, literacy: state.literacy, hints: {} };
  note = null;
  render();
  $('correction').hidden = false;
  $('correction-turn').textContent = String(lastTurn.turn);
  reply(phrases.say('reply.flag'));
}

function endCorrection(save) {
  if (!correcting) return;
  if (save) {
    record({
      type: 'correction',
      turn: correcting.turn,
      expected: snap(state),
      note: $('correction-note').value.trim() || null,
    });
    reply(phrases.say('reply.correction_saved'));
  }
  correcting = null;
  $('correction-note').value = '';
  $('correction').hidden = true;
}

// ---------- controls ----------
let stt = null;
const micBtn = $('mic');
const pushToTalk = () => $('ptt').checked;

function setMicStatus(status) {
  $('mic-status').textContent =
    { listening: 'Listening', connecting: 'Connecting…', stopped: 'Mic off' }[status] ?? status;
  $('mic-dot').classList.toggle('live', status === 'listening');
  if (status === 'stopped') {
    stt = null;
    micBtn.textContent = 'Start talking';
    micBtn.setAttribute('aria-pressed', 'false');
  }
}

micBtn.addEventListener('click', async () => {
  showError('');
  if (stt) return stt.stop();
  micBtn.textContent = 'Stop';
  micBtn.setAttribute('aria-pressed', 'true');
  setMicStatus('connecting');
  try {
    stt = await startStt({
      onPartial,
      onCommitted: (t) => onFinal(t, 'speech'),
      onStatus: setMicStatus,
      onError: showError,
      keyterms: keyterms(dictionary, derivedTerms()),
      gated: pushToTalk(),
    });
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
  onFinal(text, 'typed');
});

$('voice-toggle').addEventListener('click', () => {
  voiceOn = !voiceOn;
  if (!voiceOn) voice.stop();
  $('voice-toggle').setAttribute('aria-pressed', String(voiceOn));
  $('voice-toggle').textContent = voiceOn ? 'Voice on' : 'Voice off';
});
$('undo').addEventListener('click', () => onClick('undo'));
$('reset').addEventListener('click', () => {
  transcript.committed = '';
  view.setTranscript('', '');
  onClick('reset');
});
$('less-detail').addEventListener('click', () => onClick('detail:-1'));
$('more-detail').addEventListener('click', () => onClick('detail:1'));
$('flag').addEventListener('click', () => startCorrection('button'));
$('correction-save').addEventListener('click', () => endCorrection(true));
$('correction-cancel').addEventListener('click', () => endCorrection(false));

config = await fetch('/api/config').then((r) => r.json());
if (!config.stt) {
  micBtn.disabled = true;
  $('mic-status').textContent = 'Mic disabled: add ELEVENLABS_API_KEY to .env and restart';
}
$('jev-status').textContent = config.jev
  ? `Jev ready (${config.jevModel})`
  : 'Jev disabled: add TYPESAFE_API_KEY to .env and restart (clicks still work)';
$('session').textContent = `Recording this session to demo/voice-builder/sessions/${session}.jsonl`;
render();
