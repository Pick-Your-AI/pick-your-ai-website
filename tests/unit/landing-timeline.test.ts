import { describe, expect, it } from 'vitest';
import {
  BLOCK_HALF,
  SPLAT_FLOATS,
  breakTime,
  generateSplats,
  returnTime,
} from '../../src/features/landing/splat-gen';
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
const whole = (u: number) => {
  const s = sceneAt(u);
  return s.dissolve === 0 || s.reform >= 1.05;
};

describe('landing story timeline', () => {
  it('opens on the whole block, with the hero fully shown', () => {
    const f = storyFrame(0, false);
    expect(whole(0)).toBe(true);
    expect(f.hero.opacity).toBe(1);
    expect(f.hero.blur).toBe(0);
    expect(f.active).toBe(-1);
  });

  it('takes the block apart and puts it back, never backwards, and ends whole', () => {
    let prev = sceneAt(0);
    for (const u of samples()) {
      const s = sceneAt(u);
      expect(s.dissolve, `u=${u}`).toBeGreaterThanOrEqual(prev.dissolve);
      expect(s.reform, `u=${u}`).toBeGreaterThanOrEqual(prev.reform);
      // It never starts coming back before it has come apart.
      if (s.reform > 0) expect(s.dissolve, `u=${u}`).toBe(1.05);
      prev = s;
    }
    expect(whole(STORY_LENGTH)).toBe(true);
  });

  it('moves the scene and the hero continuously with scroll', () => {
    let prev = storyFrame(0, false);
    for (const u of samples(0.001).slice(1)) {
      const f = storyFrame(u, false);
      for (const k of ['dissolve', 'orbit', 'reform', 'yaw', 'distance'] as const)
        expect(Math.abs(f.scene[k] - prev.scene[k]), `${k} at u=${u}`).toBeLessThan(0.01);
      expect(Math.abs(f.hero.opacity - prev.hero.opacity), `hero at u=${u}`).toBeLessThan(0.01);
      prev = f;
    }
  });

  it('shows each chapter over its part of the story', () => {
    const at = (i: number) => sceneAt(chapterRestPoint(i));
    // 1: coming apart. 2: apart. 3: coming back together. 4: whole again.
    expect(at(0).dissolve).toBeGreaterThan(0);
    expect(at(0).dissolve).toBeLessThan(1.05);
    expect(at(1).dissolve).toBe(1.05);
    expect(at(1).reform).toBe(0);
    expect(at(2).reform).toBeGreaterThan(0);
    expect(at(2).reform).toBeLessThan(1.05);
    expect(at(3).reform).toBe(1.05);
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
        states.add(`${f.scene.dissolve}/${f.scene.reform}`);
      }
      expect([...states]).toEqual(['0/0', '1.05/0', '1.05/1.05']);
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

describe('the block as splats', () => {
  const data = generateSplats();
  const count = data.length / SPLAT_FLOATS;
  const [hx, hy, hz] = BLOCK_HALF;

  it('is deterministic, and dense enough to read as stone', () => {
    expect(generateSplats()).toEqual(data);
    expect(count).toBeGreaterThan(50_000);
  });

  it('puts every splat on a visible face of the block, facing out', () => {
    for (let i = 0; i < count; i += 97) {
      const [x, y, z, nx, ny, nz] = data.subarray(i * SPLAT_FLOATS, i * SPLAT_FLOATS + 6);
      expect(Math.abs(x!)).toBeLessThanOrEqual(hx + 1e-4);
      expect(y!).toBeGreaterThanOrEqual(0);
      expect(y!).toBeLessThanOrEqual(2 * hy + 1e-4);
      expect(Math.abs(z!)).toBeLessThanOrEqual(hz + 1e-4);
      // On the face its normal points out of.
      if (nx) expect(x! * nx).toBeCloseTo(hx, 4);
      if (ny) expect(y!).toBeCloseTo(2 * hy, 4);
      if (nz) expect(z! * nz).toBeCloseTo(hz, 4);
      expect(Math.hypot(nx!, ny!, nz!)).toBeCloseTo(1, 5);
    }
  });

  it('breaks the top away first and brings the bottom back first', () => {
    const avg = (f: (x: number, y: number, z: number) => number, y: number) => {
      let s = 0;
      for (let i = 0; i < 200; i++)
        s += f(((i * 37) % 300) / 100 - 1.5, y, ((i * 53) % 260) / 100 - 1.3);
      return s / 200;
    };
    expect(avg(breakTime, 3.9)).toBeLessThan(avg(breakTime, 0.1));
    expect(avg(returnTime, 0.1)).toBeLessThan(avg(returnTime, 3.9));
    for (const y of [0, 1, 2, 3, 4]) {
      expect(breakTime(0.3, y, -0.2)).toBeGreaterThanOrEqual(0);
      expect(breakTime(0.3, y, -0.2)).toBeLessThanOrEqual(1);
      expect(returnTime(0.3, y, -0.2)).toBeGreaterThanOrEqual(0);
      expect(returnTime(0.3, y, -0.2)).toBeLessThanOrEqual(1);
    }
  });
});
