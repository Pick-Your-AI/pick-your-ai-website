#!/usr/bin/env node
/* global document -- used inside page.evaluate / addInitScript, which run in the page */
/*
 * Re-captures the home page's fallback stills (src/assets/landing/block-*.avif: what visitors
 * without WebGL2 see) from the live scene, after a change to how the block looks.
 *
 *   npm run build && npx vite preview --port 4173 --strictPort
 *   node scripts/landing/capture-stills.mjs [--url http://127.0.0.1:4173/] [--out src/assets/landing]
 *
 * The scene is loaded under reduced motion (no opening cloud, no flow: the block whole, its veins
 * at rest), everything but the canvas is hidden, and the canvas is shot at 1920×1080 and 720×1280.
 * The 960-wide still is the 1920 one scaled down. Encoding to AVIF uses ffmpeg (libaom-av1) on the
 * PATH. Use a real GPU: emulated WebGL draws without supersampling. Check the results by eye, then
 * update the visual baselines (docs/TESTING.md), which show these stills.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from '@playwright/test';

const args = process.argv.slice(2);
const option = (name, fallback) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};
const url = option('--url', 'http://127.0.0.1:4173/');
const out = option('--out', 'src/assets/landing');
const work = join(out, '.stills-tmp');
mkdirSync(work, { recursive: true });

const browser = await chromium.launch({
  args: [
    '--enable-gpu',
    '--ignore-gpu-blocklist',
    ...(process.platform === 'win32' ? ['--use-angle=d3d11'] : []),
  ],
});

async function shoot(width, height, file) {
  const page = await browser.newPage({ viewport: { width, height }, reducedMotion: 'reduce' });
  await page.goto(url);
  await page
    .locator('.story-stage[data-scene="ready"]')
    .waitFor({ timeout: 30_000 })
    .catch(() => {
      throw new Error('the scene did not start (no WebGL2 in this browser?)');
    });
  await page.evaluate(() => {
    // Only the canvas: visibility is inherited, and a child may opt back in.
    document.body.style.visibility = 'hidden';
    const canvas = /** @type {HTMLCanvasElement} */ (document.querySelector('.story-canvas'));
    canvas.style.visibility = 'visible';
  });
  await page.waitForTimeout(500);
  await page.locator('.story-canvas').screenshot({ path: file });
  await page.close();
}

const avif = (src, dst, scale) =>
  execFileSync('ffmpeg', [
    '-y',
    '-loglevel',
    'error',
    '-i',
    src,
    ...(scale ? ['-vf', `scale=${scale}:flags=lanczos`] : []),
    '-c:v',
    'libaom-av1',
    '-still-picture',
    '1',
    '-crf',
    '30',
    '-pix_fmt',
    'yuv420p',
    dst,
  ]);

try {
  await shoot(1920, 1080, join(work, 'wide.png'));
  await shoot(720, 1280, join(work, 'portrait.png'));
  avif(join(work, 'wide.png'), join(out, 'block-1920.avif'));
  avif(join(work, 'wide.png'), join(out, 'block-960.avif'), '960:540');
  avif(join(work, 'portrait.png'), join(out, 'block-portrait.avif'));
  console.log(`wrote block-1920.avif, block-960.avif, block-portrait.avif to ${out}`);
} finally {
  await browser.close();
  rmSync(work, { recursive: true, force: true });
}
