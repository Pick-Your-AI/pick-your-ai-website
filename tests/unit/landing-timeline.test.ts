import { describe, expect, it } from 'vitest';
import { SHELL_HALF, SPLAT_FLOATS, generateSplats } from '../../src/features/landing/splat-gen';
import {
  CHAPTER_WINDOWS,
  STORY_LENGTH,
  chapterRestPoint,
  sceneAt,
  storyFrame,
  wordReveal,
} from '../../src/features/landing/timeline';

const samples = (step = 0.01) =>
  Array.from({ length: Math.round(STORY_LENGTH / step) + 1 }, (_, i) => i * step);

describe('landing story timeline', () => {
  it('opens on the cloud, out and gathered, with the hero fully shown', () => {
    const f = storyFrame(0, false);
    expect(f.scene).toMatchObject({ burst: 1, spread: 0, layers: 0, gather: 0 });
    expect(f.hero.opacity).toBe(1);
    expect(f.hero.blur).toBe(0);
    expect(f.active).toBe(-1);
  });

  it('blows the cloud wide, takes it apart and puts it back, never backwards', () => {
    let prev = sceneAt(0);
    for (const u of samples()) {
      const s = sceneAt(u);
      for (const k of ['spread', 'orbit', 'layers', 'gather'] as const)
        expect(s[k], `${k} at u=${u}`).toBeGreaterThanOrEqual(prev[k]);
      // It never comes back together before it has been taken apart.
      if (s.gather > 0) expect(s.layers, `u=${u}`).toBe(1);
      prev = s;
    }
    expect(sceneAt(STORY_LENGTH).gather).toBe(1);
  });

  it('moves the scene and the hero continuously with scroll', () => {
    let prev = storyFrame(0, false);
    for (const u of samples(0.001).slice(1)) {
      const f = storyFrame(u, false);
      for (const k of [
        'spread',
        'orbit',
        'layers',
        'gather',
        'yaw',
        'distance',
        'eyeY',
        'targetY',
      ] as const)
        expect(Math.abs(f.scene[k] - prev.scene[k]), `${k} at u=${u}`).toBeLessThan(0.01);
      expect(Math.abs(f.hero.opacity - prev.hero.opacity), `hero at u=${u}`).toBeLessThan(0.01);
      prev = f;
    }
  });

  it('shows each chapter over its part of the story', () => {
    const at = (i: number) => sceneAt(chapterRestPoint(i));
    // 1: wide. 2: in seven layers. 3: coming back together. 4: whole again.
    expect(at(0).spread).toBeGreaterThan(0.8);
    expect(at(0).layers).toBe(0);
    expect(at(1).layers).toBe(1);
    expect(at(1).gather).toBe(0);
    expect(at(2).gather).toBeGreaterThan(0);
    expect(at(2).gather).toBeLessThan(1);
    expect(at(3).gather).toBe(1);
  });

  it('never shows two chapters at once and never shows the hero over a chapter', () => {
    for (const u of samples()) {
      const f = storyFrame(u, false);
      const visible = f.chapters.filter((c) => c.opacity > 0.01).length;
      expect(visible, `u=${u}`).toBeLessThanOrEqual(1);
      if (visible) expect(f.hero.opacity, `u=${u}`).toBe(0);
    }
  });

  it("lands keyboard focus where the chapter's copy is fully shown", () => {
    CHAPTER_WINDOWS.forEach((_, i) => {
      const f = storyFrame(chapterRestPoint(i), false);
      expect(f.active).toBe(i);
      expect(f.chapters[i]!.enter).toBe(1);
      expect(f.chapters[i]!.opacity).toBe(1);
    });
  });

  it('keeps the last chapter and its calls to action on screen to the end of the story', () => {
    const last = storyFrame(STORY_LENGTH, false);
    expect(last.active).toBe(CHAPTER_WINDOWS.length - 1);
    expect(last.chapters.at(-1)!.opacity).toBe(1);
  });

  it('reveals a heading word by word and finishes every word', () => {
    expect(wordReveal(0, 0, 5)).toBe(0);
    expect(wordReveal(0.3, 0, 5)).toBeGreaterThan(wordReveal(0.3, 4, 5));
    for (let i = 0; i < 5; i++) expect(wordReveal(1, i, 5)).toBe(1);
  });

  describe('reduced motion', () => {
    it('cuts between three still states and never blurs text', () => {
      const states = new Set<string>();
      for (const u of samples()) {
        const f = storyFrame(u, true);
        expect(f.hero.blur).toBe(0);
        for (const c of f.chapters) {
          expect(c.blur).toBe(0);
          expect([0, 1]).toContain(c.opacity);
        }
        states.add(`${f.scene.spread}/${f.scene.layers}/${f.scene.gather}`);
      }
      expect([...states]).toEqual(['0/0/0', '1/1/0', '1/1/1']);
    });

    it('always has copy on screen: the hero, then one chapter after another', () => {
      for (const u of samples()) {
        const f = storyFrame(u, true);
        const shown = f.chapters.filter((c) => c.opacity === 1).length + f.hero.opacity;
        expect(shown, `u=${u}`).toBe(1);
      }
    });

    it('tells the same story in the same order', () => {
      CHAPTER_WINDOWS.forEach((_, i) =>
        expect(storyFrame(chapterRestPoint(i), true).active).toBe(i),
      );
    });
  });
});

describe("the cloud's points", () => {
  const data = generateSplats();
  const count = data.length / SPLAT_FLOATS;
  const [hx, hy, hz] = SHELL_HALF;

  it('are deterministic, and dense enough to read as a cloud', () => {
    expect(generateSplats()).toEqual(data);
    expect(count).toBeGreaterThan(50_000);
  });

  it('are seeded on the shell that gives the flock its body, each facing out', () => {
    for (let i = 0; i < count; i += 97) {
      const [x, y, z, nx, ny, nz, seed] = data.subarray(i * SPLAT_FLOATS, (i + 1) * SPLAT_FLOATS);
      expect(Math.abs(x!)).toBeLessThanOrEqual(hx + 1e-4);
      expect(y!).toBeGreaterThanOrEqual(0);
      expect(y!).toBeLessThanOrEqual(2 * hy + 1e-4);
      expect(Math.abs(z!)).toBeLessThanOrEqual(hz + 1e-4);
      // On the face its normal points out of.
      if (nx) expect(x! * nx).toBeCloseTo(hx, 4);
      if (ny) expect(y!).toBeCloseTo(2 * hy, 4);
      if (nz) expect(z! * nz).toBeCloseTo(hz, 4);
      expect(Math.hypot(nx!, ny!, nz!)).toBeCloseTo(1, 5);
      expect(seed!).toBeGreaterThanOrEqual(0);
      expect(seed!).toBeLessThan(1);
    }
  });
});
