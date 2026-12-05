/*
 * The landing story's choreography: one pure function from scroll position to everything the stage
 * shows. Scroll is measured in viewport heights from the top of the story (`u`); the stage stays
 * pinned for STORY_LENGTH of them. The picture is the live cloud of mint light (cloud.ts):
 *
 *   hero       the cloud, drifting                                      "Find AI that fits you."
 *   chapter 1  the cloud blows wide                                     "There's a lot of AI."
 *   chapter 2  its points sort into seven layers, each turning          "We take it apart."
 *   chapter 3  the layers close back into the cloud                     "You put it back together."
 *   chapter 4  the call to action beside the whole cloud
 *
 * The camera walks round the cloud the whole way. Reduced motion keeps the same order but cuts
 * between three still states: the cloud, the layers, the cloud again.
 */
import type { SceneState } from './cloud';

export const STORY_LENGTH = 6;

/** Scroll spans (in u) for the scene's movements. */
export const SPREAD: readonly [number, number] = [0.5, 1.4];
export const ORBIT: readonly [number, number] = [1.4, 3.5];
export const LAYERS: readonly [number, number] = [1.7, 2.5];
export const GATHER: readonly [number, number] = [3.3, 4.6];

/** Where each chapter's copy is readable, as [enter start, fully in, exit start, fully out] in u. */
export const CHAPTER_WINDOWS: readonly (readonly [number, number, number, number])[] = [
  [0.62, 0.85, 1.6, 1.85],
  [1.95, 2.2, 3.0, 3.25],
  [3.35, 3.6, 4.45, 4.7],
  [4.8, 5.05, STORY_LENGTH + 1, STORY_LENGTH + 1],
];

export interface TextState {
  /** 0 = invisible, 1 = fully shown. */
  opacity: number;
  blur: number;
  /** Vertical offset in px (negative = up). */
  y: number;
}

export interface ChapterState extends TextState {
  /** Entrance progress, 0 – 1: drives the word-by-word reveal. */
  enter: number;
}

export interface StoryFrame {
  scene: SceneState;
  hero: TextState;
  /** Scroll hint opacity. */
  cue: number;
  chapters: ChapterState[];
  /** Index of the chapter (or -1 for the hero) whose copy owns the stage right now. */
  active: number;
}

export const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);
export const smoothstep = (a: number, b: number, x: number) => {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
export const easeOutCubic = (t: number) => 1 - Math.pow(1 - clamp01(t), 3);

const span = (a: number, b: number, x: number) => clamp01((x - a) / (b - a));

const ease = (a: number, b: number, x: number) => {
  const t = span(a, b, x);
  return 0.5 - 0.5 * Math.cos(Math.PI * t);
};

/** The scene at scroll position u. */
export function sceneAt(u: number): SceneState {
  // The camera walks round the cloud.
  const walk = ease(0.3, 5.2, u);
  const spread = ease(SPREAD[0], SPREAD[1], u);
  const layers = ease(LAYERS[0], LAYERS[1], u);
  const gather = ease(GATHER[0], GATHER[1], u);
  const apart = spread * (1 - gather);
  const stacked = layers * (1 - gather);
  return {
    burst: 1,
    spread,
    orbit: ease(ORBIT[0], ORBIT[1], u),
    layers,
    gather,
    // A quarter turn: the story ends on the cloud's other side, as it began on this one.
    yaw: 0.62 + (Math.PI / 2) * walk,
    // Stepping back while it is wide, so it stays in frame, and looking down on the layers, so
    // each reads as a ring.
    distance: 15.0 + 1.6 * apart,
    eyeY: 1.85 + 0.5 * apart + 3.2 * stacked,
    targetY: 2.4 + 0.3 * apart + 0.3 * stacked,
  };
}

/** The scroll offset (in u) at which a chapter's copy is fully shown: where keyboard focus lands. */
export function chapterRestPoint(index: number): number {
  const w = CHAPTER_WINDOWS[index];
  if (!w) return 0;
  return Math.min((w[1] + w[2]) / 2, w[1] + 0.35);
}

/**
 * One word's share of a chapter heading's entrance: words resolve left to right, each out of a
 * blur, overlapping so the line reads as one gesture.
 */
export function wordReveal(enter: number, index: number, count: number): number {
  const lead = count > 1 ? index / (count - 1) : 0;
  return easeOutCubic(enter * 1.6 - lead * 0.6);
}

function chapterText(
  u: number,
  w: readonly [number, number, number, number],
  reduced: boolean,
  until: number,
): ChapterState {
  if (reduced) {
    // Shown from its window's start until the next chapter takes over: with no transitions to
    // cover the gaps between windows, the stage never goes blank.
    const on = u >= w[0] && u < until;
    return { enter: on ? 1 : 0, opacity: on ? 1 : 0, blur: 0, y: 0 };
  }
  const enter = span(w[0], w[1], u);
  const exit = smoothstep(w[2], w[3], u);
  // The copy only fades on the way out; on the way in its words do the work (wordReveal).
  return { enter, opacity: (enter > 0 ? 1 : 0) * (1 - exit), blur: exit * 6, y: -exit * 24 };
}

export function storyFrame(uRaw: number, reduced: boolean): StoryFrame {
  const u = Math.max(0, Math.min(STORY_LENGTH, uRaw));
  const chapters = CHAPTER_WINDOWS.map((w, i) =>
    chapterText(u, w, reduced, CHAPTER_WINDOWS[i + 1]?.[0] ?? w[3]),
  );
  let active = -1;
  chapters.forEach((c, i) => {
    if (c.enter > 0.5 && c.opacity > 0.5) active = i;
  });

  if (reduced) {
    // Three still states, each held while its chapters are on screen: the cloud, the layers (as
    // chapter 2 shows them), the cloud again.
    const at =
      u < CHAPTER_WINDOWS[1]![0]
        ? 0
        : u < CHAPTER_WINDOWS[2]![0]
          ? chapterRestPoint(1)
          : STORY_LENGTH;
    return {
      scene: sceneAt(at),
      hero: { opacity: u < CHAPTER_WINDOWS[0]![0] ? 1 : 0, blur: 0, y: 0 },
      cue: u < 0.1 ? 1 : 0,
      chapters,
      active,
    };
  }
  const heroOut = smoothstep(0.12, 0.6, u);
  return {
    scene: sceneAt(u),
    hero: { opacity: 1 - heroOut, blur: heroOut * 8, y: -heroOut * 32 },
    cue: 1 - smoothstep(0.02, 0.18, u),
    chapters,
    active,
  };
}
