// Voice builder demo: live mic → ElevenLabs realtime STT → Jev → slot engine → SVG view + spoken reply.
// Speech and clicks produce the same engine actions. Every turn is recorded (what was said, what Jev
// answered, what the UI did) so wrong turns can be corrected by demonstration and replayed by eval.mjs.
import {
  applyTurn,
  context,
  initialState,
  jevRequest,
  narrate,
  parseAction,
  resolveAnswers,
  viewModel,
  visibleOptions,
} from './engine.js';
import { SLOT } from './slots.js';
import { startStt } from './stt.js';
import { createVoice } from './tts.js';
import { createView } from './view.js';

const $ = (id) => document.getElementById(id);
const session = new Date().toISOString().replace(/[:.]/g, '-');

let state = initialState();
let vm = viewModel(state);
let note = null;
let turnNo = 0;
let lastTurn = null; // { turn, before }
let lastReply = '';
let correcting = null; // { turn } while the user demonstrates what should have happened
let config = { stt: false, tts: false, jev: false };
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

function showJev(data, text, partial) {
  $('jev-status').textContent = `Jev ${data.model ?? ''} · ${data.ms ?? '?'} ms`;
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

const transcript = { committed: '', partial: '' };

function onPartial(text) {
  if (!text.trim()) return;
  const echo = voice.isEcho(text);
  if (echo === true) return;
  if (echo === false) voice.stop(); // barge-in: clearly the user talking (too short to tell: keep talking)
  transcript.partial = text;
  view.setTranscript(transcript.committed, text);
  lexicalHints(text);
  if (config.jev && text.trim().split(/\s+/).length >= 3) runPartial(text);
}

function onFinal(text, kind) {
  const said = text.trim();
  transcript.partial = '';
  if (!said || (kind === 'speech' && voice.isEcho(said)))
    return view.setTranscript(transcript.committed, '');
  transcript.committed = said;
  view.setTranscript(said, '');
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
      if (carried) state = before; // re-apply partial actions inside this turn so it is recorded whole
      commit(
        { kind, text: said },
        [...(carried?.actions ?? []), ...actions],
        { model: data.model, ms: data.ms, answers: data.answers },
        before,
      );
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
    reply('There is nothing to correct yet.');
    return;
  }
  correcting = { turn: lastTurn.turn };
  record({ type: 'flag', turn: lastTurn.turn, via, said: said ?? null });
  state = { ...lastTurn.before, literacy: state.literacy, hints: {} };
  note = null;
  render();
  $('correction').hidden = false;
  $('correction-turn').textContent = String(lastTurn.turn);
  reply(
    'Sorry about that. I put things back. Show me what should have happened, by voice or by clicking, then press Save correction.',
  );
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
    reply('Thanks, I saved the correction.');
  }
  correcting = null;
  $('correction-note').value = '';
  $('correction').hidden = true;
}

// ---------- controls ----------
let stt = null;
const micBtn = $('mic');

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
