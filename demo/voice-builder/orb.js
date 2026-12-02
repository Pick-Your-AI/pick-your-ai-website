// Voice band: the agent's reply and the user's live transcript floating over soft rainbow swells.
// A canvas draws overlapping elliptical glows in rows, like ocean swells stacked toward the horizon,
// mixed with `screen` on the dark theme and `multiply` on the light one (<html data-theme>).
// Modes ease into each other:
//   idle       slow, calm drift, low glow
//   listening  the swells are pulled in and rise with the microphone; rings travel inward (received)
//   thinking   a gentle shimmer: hues turn, glows flicker softly, a glint sweeps across
//   speaking   faint rings ripple outward from behind the text with the voice's loudness
// Levels come from `micLevel()` / `voiceLevel()` (0..1) and are smoothed with attack/decay envelopes.
// Drawn only while on screen and the tab is visible. With reduced motion: one still frame per mode
// and a stepped, non-animated level meter; the mode is always written out as text.
//
// createOrb(root, { micLevel, voiceLevel }) → { setMode, setReply, setTranscript, destroy }

const MODES = ['idle', 'listening', 'thinking', 'speaking'];
const LABELS = { idle: '', listening: 'Listening', thinking: 'Thinking', speaking: 'Speaking' };
// Per mode: drift speed, glow, and how much of each mode's own motion applies.
const PARAMS = {
  idle: { speed: 0.3, glow: 0.62, pull: 0, shimmer: 0, push: 0 },
  listening: { speed: 0.55, glow: 0.8, pull: 1, shimmer: 0, push: 0 },
  thinking: { speed: 0.7, glow: 0.74, pull: 0, shimmer: 1, push: 0 },
  speaking: { speed: 0.5, glow: 0.8, pull: 0, shimmer: 0, push: 1 },
};
const KEYS = Object.keys(PARAMS.idle);
const MODE_TAU = 0.6; // s, mode cross-fade
const RES = 0.5; // canvas pixels per device pixel: the glows are soft, a coarse canvas is enough
const MAX_DPR = 1.5;
const MAX_RINGS = 8;
const METER_BARS = 5;
const METER_MS = 200;

// Rows of swells, far (high, small, faint) to near (low, wide, bright).
const ROWS = [
  { y: 0.42, rx: 0.2, ry: 0.34, alpha: 0.42, count: 5, speed: 0.7 },
  { y: 0.7, rx: 0.27, ry: 0.5, alpha: 0.5, count: 4, speed: 1 },
  { y: 1.02, rx: 0.36, ry: 0.72, alpha: 0.58, count: 3, speed: 1.35 },
];
// Palette: a muted teal-to-indigo band; colour and brightness rise with the voices, so it stays
// calm when nobody talks and still answers sound.
const HUE_FROM = 175;
const HUE_SPAN = 85;
const SAT = 36; // % at rest
const SAT_REACT = 32; // % added at full mic/voice level
// Per page theme: how the glows mix and how light they are. On dark paper they add light
// (`screen`); on light paper they tint it (`multiply`), darker where the voices are louder.
const THEMES = {
  dark: { wash: 'screen', rings: 'lighter', dim: 0.74, lights: [52, 48, 44], ring: 70 },
  light: { wash: 'multiply', rings: 'multiply', dim: 0.9, lights: [62, 58, 54], ring: 56 },
};
const themeOf = () => THEMES[document.documentElement.dataset.theme === 'light' ? 'light' : 'dark'];
// Triangle wave folding any t into 0..1, so a drifting hue sweeps back and forth inside the band.
const fold = (t) => 1 - Math.abs((((t % 2) + 2) % 2) - 1);

// Smooth pseudo-noise in about -1..1: incommensurate sines never repeat visibly.
const wave = (x) =>
  (Math.sin(x) + 0.6 * Math.sin(1.618 * x + 1.3) + 0.35 * Math.sin(2.718 * x + 4.1)) / 1.95;

// Seeded so the composition is the same on every load.
function makeBlobs() {
  let seed = 7;
  const rand = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
  const blobs = [];
  ROWS.forEach((row, r) => {
    for (let i = 0; i < row.count; i += 1) {
      const x0 = (i + 0.5) / row.count + (rand() - 0.5) * (0.5 / row.count);
      blobs.push({
        row,
        r,
        x0,
        hue: x0 + r * 0.07 + rand() * 0.08, // position in the palette band, left to right
        p1: rand() * 100,
        p2: rand() * 100,
        f1: 0.35 + rand() * 0.3,
        f2: 0.25 + rand() * 0.3,
      });
    }
  });
  return blobs;
}

// Attack/decay envelope: fast up, slow down.
function follow(value, target, dt, attack, decay) {
  const tau = target > value ? attack : decay;
  return value + (target - value) * (1 - Math.exp(-dt / tau));
}

const clampLevel = (fn) => {
  const v = Number(fn?.());
  return Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0;
};

export function createOrb(root, { micLevel = () => 0, voiceLevel = () => 0 } = {}) {
  root.classList.add('orb');
  root.dataset.mode = 'idle';
  root.innerHTML = `
    <canvas class="orb-canvas" aria-hidden="true"></canvas>
    <div class="orb-text" data-empty="true">
      <p class="orb-mode"><span class="orb-meter" aria-hidden="true" hidden>${'<i></i>'.repeat(METER_BARS)}</span><span class="orb-mode-label"></span></p>
      <p class="orb-reply" aria-live="polite"></p>
      <p class="orb-heard" hidden><span class="orb-sr">You said: </span><span class="orb-committed"></span> <span class="orb-partial"></span></p>
    </div>`;
  const canvas = root.querySelector('.orb-canvas');
  const ctx = canvas.getContext('2d', { alpha: true });
  const box = root.querySelector('.orb-text');
  const modeLabel = root.querySelector('.orb-mode-label');
  const meterEl = root.querySelector('.orb-meter');
  const bars = [...meterEl.children];
  const replyEl = root.querySelector('.orb-reply');
  const heardEl = root.querySelector('.orb-heard');
  const committedEl = root.querySelector('.orb-committed');
  const partialEl = root.querySelector('.orb-partial');

  const blobs = makeBlobs();
  const weights = { idle: 1, listening: 0, thinking: 0, speaking: 0 };
  const p = { ...PARAMS.idle };
  let mode = 'idle';
  let phase = 0; // drift clock, advances with the mode's speed
  let time = 0; // real seconds
  let last = 0;
  let frame = 0;
  let width = 0;
  let height = 0;
  let scale = 1;
  // Envelopes: `slow` is the body of the sound, `fast` follows syllables; rings start on onsets.
  const env = {
    mic: { slow: 0, fast: 0, since: 0 },
    voice: { slow: 0, fast: 0, since: 0 },
  };
  let rings = [];

  const reducedQuery = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)');
  let reduced = Boolean(reducedQuery?.matches);
  let onScreen = true;
  let meterTimer = 0;
  let theme = themeOf();

  // ---------- drawing ----------
  function resize() {
    const dpr = Math.min(globalThis.devicePixelRatio || 1, MAX_DPR);
    width = root.clientWidth;
    height = root.clientHeight;
    scale = dpr * RES;
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    if (reduced || !frame) draw();
  }

  function blend() {
    let total = 0;
    for (const m of MODES) total += weights[m];
    for (const k of KEYS) {
      let v = 0;
      for (const m of MODES) v += weights[m] * PARAMS[m][k];
      p[k] = v / (total || 1);
    }
  }

  function ellipse(x, y, rx, ry, stops) {
    ctx.setTransform(rx * scale, 0, 0, ry * scale, x * scale, y * scale);
    const g = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
    for (const [at, color] of stops) g.addColorStop(at, color);
    ctx.fillStyle = g;
    ctx.fillRect(-1, -1, 2, 2);
  }

  function draw() {
    const W = width;
    const H = height;
    if (!W || !H) return;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.globalCompositeOperation = theme.wash;
    const cx = W / 2;
    const mic = env.mic.slow * p.pull;
    const voice = env.voice.slow * p.push;
    const hueTurn = phase * 6 + p.shimmer * time * 24;
    for (let i = 0; i < blobs.length; i += 1) {
      const b = blobs[i];
      const { row } = b;
      const n1 = wave(phase * b.f1 + b.p1);
      const n2 = wave(phase * b.f2 + b.p2);
      // The swell travels across each row; rows move at their own pace, so they slide over each other.
      const swell = Math.sin(b.x0 * 8.2 - phase * row.speed * 1.6 + b.r * 2.1);
      let x = W * (b.x0 + 0.07 * n1);
      x = cx + (x - cx) * (1 - p.pull * (0.1 + 0.22 * mic) + 0.07 * voice);
      const lift = 0.55 + 0.45 * b.r; // near swells rise most
      const y =
        H * (row.y + 0.06 * swell + 0.04 * n2) -
        H * lift * (0.24 * mic + 0.07 * voice) -
        H * 0.03 * p.pull;
      const rx = W * row.rx * (1 + 0.14 * n2 + 0.1 * voice);
      const ry = H * row.ry * (1 + 0.55 * mic + 0.22 * voice + 0.06 * swell);
      const flicker = 1 + p.shimmer * 0.28 * Math.sin(time * 4.6 + i * 2.3);
      const lively = Math.min(1, mic + voice);
      const a = Math.min(
        0.75,
        theme.dim * row.alpha * p.glow * (1 + 1.1 * mic + 0.7 * voice) * flicker,
      );
      const h = HUE_FROM + HUE_SPAN * fold(b.hue + hueTurn / 360 + 0.04 * n1);
      const s = SAT + SAT_REACT * lively;
      const [l0, l1, l2] = theme.lights;
      ellipse(x, y, rx, ry, [
        [0, `hsla(${h},${s}%,${l0}%,${a})`],
        [0.45, `hsla(${h},${s}%,${l1}%,${a * 0.42})`],
        [1, `hsla(${h},${s}%,${l2}%,0)`],
      ]);
    }
    // Thinking: a soft glint sweeps along the water.
    if (p.shimmer > 0.01) {
      ctx.globalCompositeOperation = 'screen'; // a glint lightens on either paper
      const gx = cx + W * 0.36 * Math.sin(time * 1.3);
      const gh = HUE_FROM + HUE_SPAN * fold(time * 0.05);
      ellipse(gx, H * 0.6, W * 0.12, H * 0.32, [
        [0, `hsla(${gh},30%,78%,${0.16 * p.shimmer})`],
        [1, `hsla(${gh},30%,76%,0)`],
      ]);
    }
    // Rings: received (inward) while listening, let out (outward) while speaking.
    ctx.globalCompositeOperation = theme.rings;
    const cy = H * 0.6;
    for (const ring of rings) {
      const at = ring.r;
      const w = 0.07;
      const progress = ring.dir > 0 ? (at - 0.12) / 0.88 : (1 - at) / 0.92;
      const fade = Math.sin(Math.PI * Math.min(1, Math.max(0, progress)));
      const a = ring.strength * fade * (ring.dir > 0 ? 0.15 : 0.26 * (0.45 + 0.55 * progress));
      if (a < 0.004) continue;
      const color = (alpha) => `hsla(${ring.hue},40%,${theme.ring}%,${alpha})`;
      ellipse(cx, cy, W * 0.56, H * 0.9, [
        [Math.max(0, at - w), color(0)],
        [Math.min(1, Math.max(0, at)), color(a)],
        [Math.min(1, at + w), color(0)],
      ]);
    }
    ctx.globalCompositeOperation = 'source-over';
  }

  // ---------- motion ----------
  function listen(e, level, dt, dir) {
    e.fast = follow(e.fast, level, dt, 0.03, 0.14);
    e.slow = follow(e.slow, level, dt, 0.12, 0.6);
    e.since += dt;
    const weight = dir > 0 ? p.push : p.pull;
    if (weight < 0.3) return;
    // An onset (fast above slow) or a long steady sound sends a ring.
    const onset = e.fast - e.slow > 0.08 && e.since > 0.2;
    const steady = e.fast > 0.18 && e.since > 0.7;
    if ((onset || steady) && rings.length < MAX_RINGS) {
      e.since = 0;
      rings.push({
        dir,
        r: dir > 0 ? 0.12 : 1,
        strength: Math.min(1, 0.35 + e.fast) * weight,
        hue: HUE_FROM + HUE_SPAN * fold(time * 0.1 + (dir > 0 ? 0 : 0.5)),
      });
    }
  }

  function step(now) {
    frame = requestAnimationFrame(step);
    const dt = Math.min(0.1, last ? (now - last) / 1000 : 1 / 60);
    last = now;
    time += dt;
    for (const m of MODES)
      weights[m] = follow(weights[m], m === mode ? 1 : 0, dt, MODE_TAU, MODE_TAU);
    blend();
    phase += dt * p.speed;
    listen(env.mic, clampLevel(micLevel), dt, -1);
    listen(env.voice, clampLevel(voiceLevel), dt, 1);
    for (const ring of rings) ring.r += ring.dir * dt * (ring.dir > 0 ? 0.32 : 0.55);
    rings = rings.filter((ring) => (ring.dir > 0 ? ring.r < 1 : ring.r > 0.08));
    draw();
  }

  function running() {
    return onScreen && !document.hidden && !reduced;
  }

  function sync() {
    if (running()) {
      if (!frame) {
        last = 0;
        frame = requestAnimationFrame(step);
      }
    } else if (frame) {
      cancelAnimationFrame(frame);
      frame = 0;
    }
    syncMeter();
  }

  // Reduced motion: the mode's own still frame, no drift, no rings.
  function still() {
    for (const m of MODES) weights[m] = m === mode ? 1 : 0;
    blend();
    rings = [];
    env.mic.slow = env.voice.slow = 0;
    phase = 4;
    time = 0;
    draw();
  }

  // A stepped level meter for reduced motion, beside the mode label; updated a few times a second.
  function syncMeter() {
    const show =
      reduced && onScreen && !document.hidden && (mode === 'listening' || mode === 'speaking');
    meterEl.hidden = !show;
    if (show && !meterTimer) {
      meterTimer = setInterval(() => {
        const level = clampLevel(mode === 'speaking' ? voiceLevel : micLevel);
        const lit = Math.round(level * METER_BARS);
        bars.forEach((bar, i) => bar.classList.toggle('on', i < lit));
      }, METER_MS);
    } else if (!show && meterTimer) {
      clearInterval(meterTimer);
      meterTimer = 0;
    }
  }

  // ---------- text ----------
  function syncBox() {
    const empty = !replyEl.textContent && heardEl.hidden && !modeLabel.textContent;
    box.dataset.empty = String(empty);
    // A scrolled reply must be reachable by keyboard.
    if (box.scrollHeight > box.clientHeight + 1) box.tabIndex = 0;
    else box.removeAttribute('tabindex');
  }

  function setMode(next) {
    if (!MODES.includes(next) || next === mode) return;
    mode = next;
    root.dataset.mode = mode;
    modeLabel.textContent = LABELS[mode];
    if (reduced) still();
    syncMeter();
    syncBox();
  }

  function setReply(text) {
    const value = String(text ?? '').trim();
    if (value === replyEl.textContent) return;
    replyEl.textContent = value;
    replyEl.classList.remove('orb-in');
    if (value) {
      void replyEl.offsetWidth; // restart the fade-in
      replyEl.classList.add('orb-in');
    }
    syncBox();
  }

  function setTranscript(committed = '', partial = '') {
    committedEl.textContent = String(committed ?? '').trim();
    partialEl.textContent = String(partial ?? '').trim();
    heardEl.hidden = !committedEl.textContent && !partialEl.textContent;
    syncBox();
  }

  // ---------- lifecycle ----------
  const resizer = new ResizeObserver(() => {
    resize();
    syncBox();
  });
  resizer.observe(root);
  const seen = new IntersectionObserver((entries) => {
    onScreen = entries[entries.length - 1].isIntersecting;
    sync();
  });
  seen.observe(root);
  const onVisibility = () => sync();
  document.addEventListener('visibilitychange', onVisibility);
  const onReduced = () => {
    reduced = reducedQuery.matches;
    root.classList.toggle('orb-still', reduced);
    if (reduced) still();
    sync();
  };
  reducedQuery?.addEventListener?.('change', onReduced);
  // The page theme is read here, not per frame; a still frame is redrawn in the new colours.
  const themer = new MutationObserver(() => {
    theme = themeOf();
    if (!frame) draw();
  });
  themer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  root.classList.toggle('orb-still', reduced);
  resize();
  if (reduced) still();
  sync();

  function destroy() {
    cancelAnimationFrame(frame);
    frame = 0;
    clearInterval(meterTimer);
    resizer.disconnect();
    seen.disconnect();
    themer.disconnect();
    document.removeEventListener('visibilitychange', onVisibility);
    reducedQuery?.removeEventListener?.('change', onReduced);
    root.classList.remove('orb', 'orb-still');
    root.replaceChildren();
  }

  return { setMode, setReply, setTranscript, destroy };
}
