// Local-only server for the voice builder demo.
// Serves the page and keeps API keys on this machine: the browser asks this server for a
// single-use ElevenLabs realtime token and sends Jev questions through /api/decide.
// Run: npm run demo:voice   (keys in the repository's gitignored .env)
import { createServer } from 'node:http';
import { appendFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { dirname, extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { learnCorrection, mergeDictionaries } from './hearing.js';
import { TTS_MAX_CHARS } from './tts.js';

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
// The dictionary: the reviewed seed is tracked in git and only read here; what the page learns
// goes to a gitignored local file (corrections may hold personal speech). Promoting an entry into
// the seed is a reviewed edit of dictionary.json by hand.
const DICTIONARY_FILE = join(here, 'dictionary.json');
const LOCAL_DICTIONARY_FILE =
  process.env.VOICE_DICTIONARY_LOCAL || join(here, 'dictionary.local.json');
// The research contract's baseline rules (canonical.js reads them as a JSON module).
const CONTRACT_BASELINE = join(repoRoot, 'contracts', 'v1', 'baseline');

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
  // Jev accepts a gzip body: about a sixth of the bytes on the way up.
  const payload = gzipSync(JSON.stringify({ model: JEV_MODEL, state, questions }));
  const started = performance.now();
  const upstream = await fetch('https://api.typesafe.ai/v1/systemone', {
    method: 'POST',
    headers: {
      authorization: `Bearer ${TYPESAFE_API_KEY}`,
      'content-type': 'application/json',
      'content-encoding': 'gzip',
    },
    body: payload,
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
  if (typeof text !== 'string' || !text.trim() || text.length > TTS_MAX_CHARS) {
    throw httpError(400, `Expected { text } with 1 to ${TTS_MAX_CHARS} characters`);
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
  // The upstream can fail after the headers were sent: end this response, keep the server up.
  await pipeline(Readable.fromWeb(upstream.body), res).catch((error) => {
    console.warn(`Text to speech stream ended early: ${error.message}`);
  });
}

async function readJsonFile(file, fallback) {
  try {
    return JSON.parse(await readFile(file, 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') return fallback;
    throw error;
  }
}

/** The dictionary in use: the tracked seed with this machine's learned entries on top. */
async function readDictionary() {
  const seed = JSON.parse(await readFile(DICTIONARY_FILE, 'utf8'));
  return mergeDictionaries(seed, await readJsonFile(LOCAL_DICTIONARY_FILE, null));
}

async function addToDictionary(req, res) {
  const { heard, meant } = await readJson(req);
  const trim = (s) => (typeof s === 'string' ? s.trim() : '');
  const h = trim(heard).toLowerCase();
  const m = trim(meant);
  if (!m || m.length > 40 || h.length > 40)
    throw httpError(400, 'Expected { meant, heard? } of at most 40 characters');
  const local = learnCorrection(
    await readJsonFile(LOCAL_DICTIONARY_FILE, { keyterms: [], replacements: [] }),
    { heard: h, meant: m },
  );
  await writeFile(LOCAL_DICTIONARY_FILE, `${JSON.stringify(local, null, 2)}\n`);
  send(res, 200, await readDictionary());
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
  // canonical.js imports ../../contracts/v1/baseline/*.json: served read-only from the repository.
  const contract = normalize(join(repoRoot, relative));
  const isContract = contract.startsWith(CONTRACT_BASELINE + sep);
  const file = isContract ? contract : normalize(join(here, relative));
  const type = CONTENT_TYPES[extname(file)];
  // Recordings and learned corrections stay private to the machine: never served.
  if (
    !(isContract || file.startsWith(here + sep)) ||
    file.startsWith(SESSIONS_DIR) ||
    file === LOCAL_DICTIONARY_FILE ||
    !type
  )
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
