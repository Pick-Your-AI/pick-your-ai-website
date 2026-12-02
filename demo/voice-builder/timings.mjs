// Latency report from the recorded sessions: per stage of a spoken turn (the `timing` lines the
// page records since timings were added) and Jev's own time at TypeSafe (every recorded turn).
//   npm run demo:voice:timings [-- --session <id>]
import { readFile, readdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const SESSIONS = join(dirname(fileURLToPath(import.meta.url)), 'sessions');
const args = process.argv.slice(2);
const only = args.includes('--session') ? args[args.indexOf('--session') + 1] : null;

const STAGES = [
  ['speechMs', 'speaking (first partial → end of speech)'],
  ['finalTranscript', 'end of speech → final transcript'],
  ['partialLag', 'end of speech → last partial'],
  ['queued', 'waiting for the previous turn'],
  ['jev', 'Jev round trip (browser)'],
  ['jevUpstream', 'Jev at TypeSafe'],
  ['local', 'local work (engine, render)'],
  ['ttsFirstByte', 'text to speech: first byte'],
  ['ttsDownloaded', 'text to speech: mp3 downloaded'],
  ['voice', 'text to speech: playing'],
  ['total', 'end to end'],
];

const timings = [];
const jevUpstream = [];
for (const file of (await readdir(SESSIONS)).filter((f) => f.endsWith('.jsonl'))) {
  if (file === 'review-labels.jsonl' || (only && !file.startsWith(only))) continue;
  for (const line of (await readFile(join(SESSIONS, file), 'utf8')).split('\n')) {
    if (!line.trim()) continue;
    const entry = JSON.parse(line);
    if (entry.type === 'timing') timings.push(entry);
    else if (entry.jev?.ms != null) jevUpstream.push(entry.jev.ms);
  }
}

const quantile = (xs, q) => xs[Math.min(xs.length - 1, Math.floor(q * xs.length))];
function row(label, values) {
  const xs = values.filter((x) => typeof x === 'number').sort((a, b) => a - b);
  if (!xs.length) return null;
  const cells = [xs.length, quantile(xs, 0.5), quantile(xs, 0.9), xs.at(-1)];
  return `${label.padEnd(36)} ${cells.map((c) => String(c).padStart(7)).join('')}`;
}

console.log(
  `${'stage (ms)'.padEnd(36)} ${['n', 'p50', 'p90', 'max'].map((h) => h.padStart(7)).join('')}`,
);
const spoken = timings.filter((t) => t.kind === 'speech');
for (const [key, label] of STAGES) {
  const line = row(
    label,
    spoken.map((t) => t[key]),
  );
  if (line) console.log(line);
}
const typed = timings.filter((t) => t.kind !== 'speech');
if (typed.length)
  console.log(
    row(
      'typed: send → reply/voice',
      typed.map((t) => t.total),
    ),
  );
console.log(row('Jev at TypeSafe (all recorded turns)', jevUpstream));
if (!timings.length)
  console.log(
    '\nNo timing lines yet: they are recorded for turns spoken after timings were added.',
  );
