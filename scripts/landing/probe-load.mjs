#!/usr/bin/env node
/* global window, document, requestAnimationFrame, MutationObserver, HTMLCanvasElement -- used inside page.evaluate / addInitScript, which run in the page */
/*
 * Measures how the home page's opening loads: when the cloud and the whole stone arrive, and
 * whether anything freezes on the way (main-thread rAF gaps and compositor frame gaps, from a CDP
 * screencast). Compare a run against `--no-webgl` (the same page without the scene) to tell the
 * scene's cost from the browser's own cold start.
 *
 *   npm run build && npx vite preview --port 4173 --strictPort
 *   node scripts/landing/probe-load.mjs                       # cold browser, 1440x900
 *   node scripts/landing/probe-load.mjs --warm                # second visit (shader caches warm)
 *   node scripts/landing/probe-load.mjs --size 390x844        # phone (DPR 3, touch)
 *   node scripts/landing/probe-load.mjs --no-webgl            # baseline without the scene
 *   node scripts/landing/probe-load.mjs --shots out/load      # also save frames along the way
 *   node scripts/landing/probe-load.mjs --scroll 2.6          # scroll mid-story 250 ms in
 *
 * Screenshots stall the compositor while they are taken, so frame gaps are only meaningful
 * without `--shots`. Prints one JSON line: times are milliseconds from navigation.
 */
import { mkdirSync } from 'node:fs';
import { chromium } from '@playwright/test';

const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const option = (name, fallback) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};

const url = option('--url', 'http://127.0.0.1:4173/');
const [width, height] = option('--size', '1440x900').split('x').map(Number);
const shotsDir = option('--shots', '');
const scrollU = Number(option('--scroll', 'NaN'));
const phone = width < 500;
// A real GPU by default (the scene's look and timing depend on it); `--software` for SwiftShader.
const gpuArgs = flag('--software')
  ? ['--enable-unsafe-swiftshader']
  : [
      '--enable-gpu',
      '--ignore-gpu-blocklist',
      ...(process.platform === 'win32' ? ['--use-angle=d3d11'] : []),
    ];

const browser = await chromium.launch({ args: gpuArgs });
const page = await browser.newPage({
  viewport: { width, height },
  deviceScaleFactor: phone ? 3 : 1,
  isMobile: phone,
  hasTouch: phone,
});
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));

await page.addInitScript(() => {
  const w = /** @type {any} */ (window);
  w.__gaps = [];
  w.__marks = {};
  let last = performance.now();
  const tick = (t) => {
    if (t - last > 50) w.__gaps.push([Math.round(last), Math.round(t - last)]);
    last = t;
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
  new MutationObserver(() => {
    const s = document.querySelector('.story-stage')?.getAttribute('data-scene');
    if (s && !w.__marks[s]) w.__marks[s] = Math.round(performance.now());
  }).observe(document, { subtree: true, attributes: true, attributeFilter: ['data-scene'] });
});
if (flag('--no-webgl')) {
  await page.addInitScript(() => {
    Reflect.deleteProperty(window, 'OffscreenCanvas');
    const getContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (type, ...rest) {
      return type === 'webgl2' ? null : getContext.call(this, type, ...rest);
    };
  });
}

if (flag('--warm')) {
  await page.goto(url);
  await page.waitForTimeout(5000);
  await page.goto('about:blank');
}

const cdp = await page.context().newCDPSession(page);
const frames = [];
cdp.on('Page.screencastFrame', (f) => {
  frames.push(f.metadata.timestamp);
  cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => {});
});
await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 20, everyNthFrame: 1 });

const navAt = Date.now() / 1000;
await page.goto(url);
const t0 = Date.now();
if (Number.isFinite(scrollU)) {
  await page.waitForTimeout(250);
  await page.evaluate((y) => window.scrollTo(0, y), scrollU * height);
}
if (shotsDir) {
  mkdirSync(shotsDir, { recursive: true });
  for (const t of [300, 800, 1300, 1800, 2400, 3200, 4500]) {
    await page.waitForTimeout(Math.max(0, t - (Date.now() - t0)));
    const scene = await page.locator('.story-stage').getAttribute('data-scene');
    await page.screenshot({ path: `${shotsDir}/${width}x${height}-${t}-${scene}.png` });
  }
} else {
  await page.waitForTimeout(5000);
}
await cdp.send('Page.stopScreencast');

const { gaps, marks } = await page.evaluate(() => {
  const w = /** @type {any} */ (window);
  return { gaps: w.__gaps, marks: w.__marks };
});
const compositorGaps = [];
for (let i = 1; i < frames.length; i++) {
  const gap = (frames[i] - frames[i - 1]) * 1000;
  if (gap > 60) compositorGaps.push([Math.round((frames[i - 1] - navAt) * 1000), Math.round(gap)]);
}
console.log(
  JSON.stringify({
    size: `${width}x${height}`,
    warm: flag('--warm'),
    webgl: !flag('--no-webgl'),
    // When data-scene first took each value: cloud = canvas up, ready = stone whole.
    marks,
    // [at, length] in ms: main-thread frames longer than 50 ms.
    mainThreadGaps: gaps,
    // [at, length] in ms: no new compositor frame for over 60 ms.
    compositorGaps: shotsDir ? 'n/a with --shots' : compositorGaps,
    errors,
  }),
);
await browser.close();
