// Local-only server for the voice builder demo.
// Serves the page and keeps API keys on this machine: the browser asks this server for a
// single-use ElevenLabs realtime token and sends Jev questions through /api/decide.
// Run: npm run demo:voice   (keys in the repository's gitignored .env)
import { createServer } from 'node:http';
import { appendFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { Readable } from 'node:stream';
import { dirname, extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '../..');
try {
  process.loadEnvFile(join(repoRoot, '.env'));
} catch (error) {
  if (error.code !== 'ENOENT') throw error;
}

const HOST = '127.0.0.1';
const PORT = Number(process.env.VOICE_DEMO_PORT || 5180);
const ELEVENLABS_API_KEY = process.env.ELEVENLABS_API_KEY || '';
const TYPESAFE_API_KEY = process.env.TYPESAFE_API_KEY || '';
const STT_MODEL = process.env.ELEVENLABS_STT_MODEL || 'scribe_v2_realtime';
const JEV_MODEL = process.env.JEV_MODEL || 'jev-latest';
const MAX_BODY_BYTES = 1_000_000;
// "River" (ElevenLabs premade voice: relaxed, neutral, informative). Override in .env.
const VOICE_ID = process.env.ELEVENLABS_VOICE_ID || 'SAz9YHcvj6GT2YYXdXww';
const TTS_MODEL = process.env.ELEVENLABS_TTS_MODEL || 'eleven_flash_v2_5';
const SESSIONS_DIR = join(here, 'sessions');
const DICTIONARY_FILE = join(here, 'dictionary.json');

const CONTENT_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  // catalog.json, schema.json, phrasebook.json are imported as JSON modules by the browser.
  '.json': 'application/json; charset=utf-8',
};

function send(res, status, body, type = 'application/json; charset=utf-8') {
  res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store' });
  res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
}

function httpError(status, message) {
  return Object.assign(new Error(message), { status });
}

async function readJson(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) throw httpError(413, 'Request body too large');
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw httpError(400, 'Request body is not valid JSON');
  }
}

// Browsers send Origin on POST; refuse other sites driving this local proxy. Behind an HTTPS
// proxy on the same machine (`tailscale serve`), the page's host arrives as X-Forwarded-Host.
function isSameOrigin(req) {
  const origin = req.headers.origin;
  if (!origin) return true;
  const hosts = [req.headers.host, req.headers['x-forwarded-host']].filter(Boolean);
  try {
    return hosts.includes(new URL(origin).host);
  } catch {
    return false;
  }
}

async function createSttToken(res) {
  if (!ELEVENLABS_API_KEY) return send(res, 503, { error: 'ELEVENLABS_API_KEY is empty in .env' });
  const upstream = await fetch('https://api.elevenlabs.io/v1/single-use-token/realtime_scribe', {
    method: 'POST',
    headers: { 'xi-api-key': ELEVENLABS_API_KEY },
  });
  const body = await upstream.json().catch(() => ({}));
  if (!upstream.ok) {
    return send(res, 502, {
      error: `ElevenLabs token request failed (${upstream.status})`,
      detail: body,
    });
  }
  send(res, 200, { token: body.token, model: STT_MODEL });
}

async function decide(req, res) {
  if (!TYPESAFE_API_KEY) return send(res, 503, { error: 'TYPESAFE_API_KEY is empty in .env' });
  const { state, questions } = await readJson(req);
  if (state === undefined || !questions || typeof questions !== 'object') {
    throw httpError(400, 'Expected { state, questions }');
  }
  const started = performance.now();
  const upstream = await fetch('https://api.typesafe.ai/v1/systemone', {
    method: 'POST',
    headers: { authorization: `Bearer ${TYPESAFE_API_KEY}`, 'content-type': 'application/json' },
    body: JSON.stringify({ model: JEV_MODEL, state, questions }),
  });
  const body = await upstream.json().catch(() => ({}));
  const ms = Math.round(performance.now() - started);
  if (!upstream.ok)
    return send(res, 502, { error: `Jev request failed (${upstream.status})`, detail: body, ms });
  send(res, 200, { ...body, ms });
}

async function speak(req, res) {
  if (!ELEVENLABS_API_KEY) return send(res, 503, { error: 'ELEVENLABS_API_KEY is empty in .env' });
  const { text } = await readJson(req);
  if (typeof text !== 'string' || !text.trim() || text.length > 1000) {
    throw httpError(400, 'Expected { text } with 1 to 1000 characters');
  }
  const upstream = await fetch(
    `https://api.elevenlabs.io/v1/text-to-speech/${VOICE_ID}/stream?output_format=mp3_44100_64`,
    {
      method: 'POST',
      headers: { 'xi-api-key': ELEVENLABS_API_KEY, 'content-type': 'application/json' },
      body: JSON.stringify({ text, model_id: TTS_MODEL }),
    },
  );
  if (!upstream.ok) {
    const detail = (await upstream.text()).slice(0, 500);
    return send(res, 502, {
      error: `ElevenLabs text to speech failed (${upstream.status})`,
      detail,
    });
  }
  res.writeHead(200, { 'content-type': 'audio/mpeg', 'cache-control': 'no-store' });
  Readable.fromWeb(upstream.body).pipe(res);
}

// The dictionary: recognizer hints (keyterms) and "heard → meant" corrections. Tracked in git so the
// team shares it; the page adds entries through POST /api/dictionary.
async function readDictionary() {
  return JSON.parse(await readFile(DICTIONARY_FILE, 'utf8'));
}

async function addToDictionary(req, res) {
  const { heard, meant } = await readJson(req);
  const trim = (s) => (typeof s === 'string' ? s.trim() : '');
  const h = trim(heard).toLowerCase();
  const m = trim(meant);
  if (!m || m.length > 40 || h.length > 40)
    throw httpError(400, 'Expected { meant, heard? } of at most 40 characters');
  const dictionary = await readDictionary();
  if (h && h !== m.toLowerCase()) {
    const entry = dictionary.replacements.find((r) => r.meant.toLowerCase() === m.toLowerCase());
    if (entry) {
      if (!entry.heard.includes(h)) entry.heard.push(h);
    } else dictionary.replacements.push({ heard: [h], meant: m });
  }
  if (m.length <= 20 && !dictionary.keyterms.some((k) => k.toLowerCase() === m.toLowerCase()))
    dictionary.keyterms.push(m);
  await writeFile(DICTIONARY_FILE, `${JSON.stringify(dictionary, null, 2)}\n`);
  send(res, 200, dictionary);
}

// One JSON line per turn or correction, in a gitignored folder (sessions/<session>.jsonl).
async function saveTrace(req, res) {
  const record = await readJson(req);
  if (!/^[\w-]{1,64}$/.test(record.session ?? '')) throw httpError(400, 'Invalid session id');
  await mkdir(SESSIONS_DIR, { recursive: true });
  const line = JSON.stringify({ ...record, savedAt: new Date().toISOString() });
  await appendFile(join(SESSIONS_DIR, `${record.session}.jsonl`), `${line}\n`);
  send(res, 200, { ok: true });
}

async function serveStatic(pathname, res) {
  const relative = pathname === '/' ? 'index.html' : decodeURIComponent(pathname.slice(1));
  const file = normalize(join(here, relative));
  const type = CONTENT_TYPES[extname(file)];
  // Recordings stay private to the machine: never served, even though eval reports are .json.
  if (!file.startsWith(here + sep) || file.startsWith(SESSIONS_DIR) || !type)
    return send(res, 404, 'Not found', 'text/plain; charset=utf-8');
  try {
    send(res, 200, await readFile(file), type);
  } catch {
    send(res, 404, 'Not found', 'text/plain; charset=utf-8');
  }
}

createServer(async (req, res) => {
  const { pathname } = new URL(req.url, 'http://localhost');
  try {
    if (req.method === 'GET' && pathname === '/api/dictionary')
      return send(res, 200, await readDictionary());
    if (req.method === 'GET' && pathname === '/api/config') {
      return send(res, 200, {
        stt: Boolean(ELEVENLABS_API_KEY),
        tts: Boolean(ELEVENLABS_API_KEY),
        jev: Boolean(TYPESAFE_API_KEY),
        sttModel: STT_MODEL,
        ttsModel: TTS_MODEL,
        jevModel: JEV_MODEL,
      });
    }
    if (req.method === 'POST' && pathname.startsWith('/api/')) {
      if (!isSameOrigin(req)) return send(res, 403, { error: 'Cross-origin request refused' });
      if (pathname === '/api/stt-token') return await createSttToken(res);
      if (pathname === '/api/decide') return await decide(req, res);
      if (pathname === '/api/tts') return await speak(req, res);
      if (pathname === '/api/trace') return await saveTrace(req, res);
      if (pathname === '/api/dictionary') return await addToDictionary(req, res);
      return send(res, 404, { error: 'Unknown endpoint' });
    }
    if (req.method === 'GET') return await serveStatic(pathname, res);
    send(res, 405, { error: 'Method not allowed' });
  } catch (error) {
    send(res, error.status || 500, { error: error.message });
  }
}).listen(PORT, HOST, () => {
  console.log(`Voice builder demo: http://${HOST}:${PORT}`);
  if (!ELEVENLABS_API_KEY)
    console.warn('  ELEVENLABS_API_KEY is empty in .env: live microphone disabled');
  if (!TYPESAFE_API_KEY)
    console.warn('  TYPESAFE_API_KEY is empty in .env: Jev decisions disabled');
});
