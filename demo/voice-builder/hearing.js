// Hearing layer: turns a raw speech transcript into what the user meant to say to the assistant.
//   1. Echo: drop runs of the assistant's own recent words that the microphone picked up from the
//      speakers ("Okay. The four-bit version. That" while it was saying exactly that).
//   2. Dictionary: replace words the recognizer keeps mishearing ("coin models" → "Qwen models").
// Pure functions, shared by the browser (app.js) and the replay evaluator (eval.mjs).

const WORD = /[\p{L}\p{N}_.'’]+/gu;
const NUMBERS = {
  zero: '0',
  one: '1',
  two: '2',
  three: '3',
  four: '4',
  five: '5',
  six: '6',
  seven: '7',
  eight: '8',
  nine: '9',
  ten: '10',
};
const FILLER = new Set([
  'uh',
  'um',
  'er',
  'ah',
  'oh',
  'the',
  'a',
  'an',
  'that',
  'okay',
  'ok',
  'so',
  'and',
  'i',
  'it',
]);
const GARBLE = 2; // unrecognizable words tolerated inside an echoed run
const ECHO_AFTER_SPEECH = 3; // matched words needed for an echo that follows the speaker's words

// Normalized form used for echo matching: lower case, number words as digits, plural "s" dropped
// (the recognizer often hears "model" for "models").
const norm = (w) => {
  const x = w.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
  if (NUMBERS[x]) return NUMBERS[x];
  return x.length > 3 && x.endsWith('s') && !x.endsWith('ss') ? x.slice(0, -1) : x;
};
const wordsOf = (text) => text.match(WORD) ?? [];

/**
 * Remove a leading echo. Echo is what the speakers played, so it shows up at the start of a
 * transcript segment and follows the spoken text in order from where playback was when the segment
 * began. `sources` are { text, from, window }: the assistant's utterance, the word index playback had
 * reached when this segment started (minus recognizer latency), and how far from there the echo may
 * begin. Pass [] when nothing was playing: an answer given after the voice stopped is never echo,
 * even when it repeats the question's words ("MacBook Pro").
 * Returns the remaining text ('' when nothing meaningful is left) and the echoed part.
 */
export function stripEcho(text, sources) {
  const heard = wordsOf(text);
  if (!sources.length || !heard.length) return { text, echo: '' };
  const h = heard.map(norm);
  let span = null; // heard words [start, end) are echo
  for (const source of sources) {
    const spoken = wordsOf(source.text).map(norm);
    const from = source.from ?? 0;
    const window = source.window ?? 3;
    // The echo must start within the first few heard words and near the playback position.
    for (let start = 0; start < Math.min(3, h.length); start++) {
      const k0 = spoken.indexOf(h[start], from);
      if (k0 === -1 || k0 - from > window) continue;
      let i = start + 1;
      let k = k0 + 1;
      let end = start + 1;
      let garbled = 0;
      while (i < h.length && garbled <= GARBLE) {
        const next = spoken.indexOf(h[i], k);
        if (next !== -1 && next - k <= GARBLE) {
          k = next + 1;
          i += 1;
          end = i;
          garbled = 0;
        } else {
          i += 1;
          garbled += 1;
        }
      }
      // One matching word is echo only at the very start and where playback started ("Okay").
      // After the speaker's own words, a short match is them quoting the assistant ("Why
      // llama.cpp?"), so it takes a longer run.
      const run = end - start;
      const echo = start === 0 ? run >= 2 || k0 === from : run >= ECHO_AFTER_SPEECH;
      if (echo && (!span || end > span.end)) span = { start, end };
      break;
    }
  }
  if (!span) return meaningfulOnly(text, heard);
  // Words before the echo (the user starting to talk over the voice) are kept.
  const rest = [...heard.slice(0, span.start), ...heard.slice(span.end)];
  return {
    ...meaningfulOnly(rest.join(' '), rest),
    echo: heard.slice(span.start, span.end).join(' '),
  };
}

function meaningfulOnly(text, words) {
  // A number is an answer on its own ("4" for "How many machines?"), however short.
  const meaningful = words.some(
    (w) => !FILLER.has(norm(w)) && (norm(w).length >= 2 || /^\p{N}+$/u.test(norm(w))),
  );
  return { text: meaningful ? text : '', echo: '' };
}

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Apply "heard → meant" replacements (whole words, case-insensitive, longest first). */
export function applyDictionary(text, dictionary) {
  const pairs = (dictionary?.replacements ?? [])
    .flatMap((r) => r.heard.map((h) => [h, r.meant]))
    .sort((a, b) => b[0].length - a[0].length);
  const replaced = [];
  let out = text;
  for (const [heard, meant] of pairs) {
    // A word may be glued to a version number ("Quen3Coder" → "Qwen3Coder"), so digits may follow.
    const re = new RegExp(`(?<![\\p{L}\\p{N}])${escapeRe(heard)}(?![\\p{L}])`, 'giu');
    out = out.replace(re, (m) => {
      replaced.push({ from: m, to: meant });
      return meant;
    });
  }
  return { text: out, replaced };
}

export function clean(raw, { echoSources = [], dictionary = null } = {}) {
  const { text: noEcho, echo } = stripEcho(raw, echoSources);
  const { text, replaced } = applyDictionary(noEcho, dictionary);
  return { text: text.trim(), echo, replaced };
}

/** Recognizer hints (ElevenLabs keyterms: at most 50, each at most 20 characters). */
export function keyterms(dictionary, derived) {
  const all = [
    ...(dictionary?.keyterms ?? []),
    ...(dictionary?.replacements ?? []).map((r) => r.meant),
    ...derived,
  ];
  const seen = new Set();
  return all
    .map((t) => t.trim())
    .filter((t) => t && t.length <= 20 && !seen.has(t.toLowerCase()) && seen.add(t.toLowerCase()))
    .slice(0, 50);
}

// The dictionary in use is the reviewed, tracked seed (dictionary.json) plus what this machine
// learned (dictionary.local.json, gitignored: corrections may hold personal speech). Learning only
// ever writes the local part; moving an entry into the seed is a reviewed edit by hand.
const EMPTY = { keyterms: [], replacements: [] };

/** Add a confirmed "heard → meant" pair (and `meant` as a recognizer hint) to a dictionary. */
export function learnCorrection(dictionary, { heard, meant }) {
  const out = {
    ...EMPTY,
    ...dictionary,
    keyterms: [...(dictionary?.keyterms ?? [])],
    replacements: (dictionary?.replacements ?? []).map((r) => ({ ...r, heard: [...r.heard] })),
  };
  const h = heard.toLowerCase();
  if (h && h !== meant.toLowerCase()) {
    for (const r of out.replacements)
      if (r.meant.toLowerCase() !== meant.toLowerCase()) r.heard = r.heard.filter((x) => x !== h);
    out.replacements = out.replacements.filter((r) => r.heard.length);
    const entry = out.replacements.find((r) => r.meant.toLowerCase() === meant.toLowerCase());
    if (entry) {
      if (!entry.heard.includes(h)) entry.heard.push(h);
    } else out.replacements.push({ heard: [h], meant });
  }
  if (meant.length <= 20 && !out.keyterms.some((k) => k.toLowerCase() === meant.toLowerCase()))
    out.keyterms.push(meant);
  return out;
}

/** The seed with the local entries learned on top of it (the seed's other fields kept). */
export function mergeDictionaries(seed, local) {
  let out = { ...EMPTY, ...seed };
  for (const r of local?.replacements ?? [])
    for (const heard of r.heard) out = learnCorrection(out, { heard, meant: r.meant });
  for (const meant of local?.keyterms ?? []) out = learnCorrection(out, { heard: '', meant });
  return out;
}
