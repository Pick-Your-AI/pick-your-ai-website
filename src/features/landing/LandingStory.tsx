/*
 * The home page's opening: a pinned stage holding a live cloud of mint light (cloud.ts). Scrolling
 * blows it wide, takes it apart into seven layers and puts it back together (timeline.ts); the
 * pointer parts it. The renderer loads right after the first frame and draws in a worker where the
 * browser allows (scene-host.ts); wherever WebGL2 is missing, a still of the cloud stands in.
 *
 * All copy stays in the document in reading order. The canvas and the still are decorative and
 * hidden from assistive technology.
 */
import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { Link, useNavigate } from 'react-router';
import { useBuilder } from '../../app/builder-context';
import { Icon } from '../../components/icon';
import stillLarge from '../../assets/landing/cloud-1920.avif';
import stillSmall from '../../assets/landing/cloud-960.avif';
import stillPortrait from '../../assets/landing/cloud-portrait.avif';
import {
  CHAPTER_WINDOWS,
  STORY_LENGTH,
  chapterRestPoint,
  smoothstep,
  storyFrame,
  wordReveal,
  type StoryFrame,
} from './timeline';
import type { SceneState } from './cloud';
import type { SceneHost } from './scene-host';
import './landing.css';

const HERO_WORDS = ['Find', 'AI', 'that', 'fits', 'you.'];

interface Chapter {
  eyebrow: string;
  title: string;
  body: string;
}

const CHAPTERS: Chapter[] = [
  {
    eyebrow: '01 · Everything',
    title: "There's a lot of AI.",
    body: 'Models, apps, agents, chips, clouds, and more every week. It is hard to know where to begin.',
  },
  {
    eyebrow: '02 · Apart',
    title: 'We take it apart.',
    body: 'Every part, what it needs, and what it works with, across seven layers: from what you need to how it runs.',
  },
  {
    eyebrow: '03 · Together',
    title: 'You put it back together.',
    body: 'Choose the parts that fit you. Each choice is checked against the others, and anything not yet known is marked unknown, never assumed to fit.',
  },
  {
    eyebrow: '04 · Your turn',
    title: 'Start with what you need.',
    body: 'Begin from a blank build or a starter, and see what fits at every layer.',
  },
];

function Words({ text }: { text: string }) {
  return (
    <>
      {text.split(' ').map((word, i, all) => (
        <span key={i} className="story-w" style={{ '--i': i } as CSSProperties}>
          {word}
          {i < all.length - 1 ? ' ' : ''}
        </span>
      ))}
    </>
  );
}

const px = (n: number) => `${n.toFixed(2)}px`;

export default function LandingStory() {
  const navigate = useNavigate();
  const { startNew } = useBuilder();
  const storyRef = useRef<HTMLElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const flowRef = useRef<(paused: boolean) => void>(() => undefined);
  // The cloud flows until paused (WCAG 2.2.2); nothing flows, and there is no control, under
  // reduced motion.
  const [paused, setPaused] = useState(false);
  const [still, setStill] = useState(
    () =>
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches,
  );
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);

  const start = () => {
    // A blank build: a starter is always an explicit choice (see /templates).
    startNew();
    void navigate('/builder');
  };

  useEffect(() => {
    const story = storyRef.current;
    const stage = stageRef.current;
    const canvas = canvasRef.current;
    if (!story || !stage || !canvas) return;

    const reducedQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
    let reduced = reducedQuery.matches;
    let scene: SceneHost | null = null;
    let disposed = false;
    let raf = 0;
    let last = performance.now();
    let shown = -1;
    let top = 0;
    let stageW = 1;
    let stageH = 1;
    let keyboard = false;
    let dpr = 1;

    const q = <T extends HTMLElement>(sel: string) => stage.querySelector<T>(sel)!;
    const hero = q('.story-hero');
    const cue = q('.story-cue');
    const chapters = Array.from(stage.querySelectorAll<HTMLElement>('.story-chapter')).map(
      (el) => ({
        el,
        words: Array.from(el.querySelectorAll<HTMLElement>('h2 .story-w')),
        rest: Array.from(el.querySelectorAll<HTMLElement>('.story-eyebrow, p, .story-actions')),
      }),
    );
    const root = document.documentElement;
    const banner = document.querySelector<HTMLElement>('.demo-banner');
    const header = document.querySelector<HTMLElement>('.site-header');

    const scrollU = () => (window.scrollY - top) / stageH;

    const measure = () => {
      // Pull the stage up under the banner and header so the studio runs to the top edge.
      const chrome = (banner?.offsetHeight ?? 0) + (header?.offsetHeight ?? 0);
      story.style.setProperty('--story-pull', `${chrome}px`);
      stageW = Math.max(1, stage.clientWidth);
      stageH = Math.max(1, stage.clientHeight);
      top = story.getBoundingClientRect().top + window.scrollY;
      scene?.resize(stageW, stageH, dpr);
    };
    // While the stage is behind the header, the header turns into a veil (see landing.css).
    const markHeader = () => {
      const over = story.getBoundingClientRect().bottom > (header?.offsetHeight ?? 0);
      const state = over ? (scrollU() > 0.12 ? 'moving' : '') : null;
      if ((root.dataset.story ?? null) !== state) {
        if (state === null) delete root.dataset.story;
        else root.dataset.story = state;
      }
    };

    // Opacity only: copy that is out of view stays in the accessibility tree and keeps its
    // controls focusable, so keyboard focus can bring its chapter in (onFocusIn).
    const setStyle = (el: HTMLElement, opacity: number, blur: number, y: number) => {
      el.style.opacity = opacity.toFixed(3);
      el.style.transform = y ? `translate3d(0, ${px(y)}, 0)` : '';
      // A text-shadow blur, not a CSS filter: a filter turns the copy into its own GPU layer, and
      // creating that at the first scroll stalled phones for ~140 ms, twice.
      const soft = blur > 0.05;
      el.classList.toggle('story-soft', soft);
      if (soft) el.style.setProperty('--story-blur', px(blur * 1.4));
      else el.style.removeProperty('--story-blur');
    };

    let frame: StoryFrame = storyFrame(scrollU(), reduced);
    // Arrival: once the scene can draw, the cloud bursts out of a seed of light at its heart (about
    // 2.4 s, under the 5 s WCAG 2.2.2 allows). Skipped under reduced motion and mid-story.
    let introStart = -1;
    let intro = 1;
    const INTRO_MS = 2400;
    // Eased in and out: the seed glows while the canvas fades in, bursts, then settles.
    const arriving = (s: SceneState): SceneState =>
      intro >= 1 ? s : { ...s, burst: intro * intro * (3 - 2 * intro) };
    const apply = (f: StoryFrame) => {
      frame = { ...f, scene: arriving(f.scene) };
      setStyle(hero, f.hero.opacity, f.hero.blur, f.hero.y);
      hero.style.pointerEvents = f.hero.opacity > 0.5 ? '' : 'none';
      cue.style.opacity = f.cue.toFixed(3);
      f.chapters.forEach((c, i) => {
        const chapter = chapters[i];
        if (!chapter) return;
        setStyle(chapter.el, c.opacity, c.blur, c.y);
        chapter.el.style.pointerEvents = i === f.active ? '' : 'none';
        if (c.opacity <= 0.002) return;
        chapter.words.forEach((w, j) => {
          const r = reduced ? (c.enter > 0 ? 1 : 0) : wordReveal(c.enter, j, chapter.words.length);
          w.style.opacity = r.toFixed(3);
          w.style.filter = !reduced && r < 0.995 ? `blur(${px((1 - r) * 10)})` : '';
          w.style.transform = !reduced && r < 0.995 ? `translate3d(0, ${(1 - r) * 0.32}em, 0)` : '';
        });
        const body = reduced ? (c.enter > 0 ? 1 : 0) : smoothstep(0.35, 1, c.enter);
        for (const el of chapter.rest) {
          el.style.opacity = body.toFixed(3);
          el.style.transform =
            !reduced && body < 0.995 ? `translate3d(0, ${px((1 - body) * 10)}, 0)` : '';
        }
      });
    };

    const tick = (now: number) => {
      raf = 0;
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      const target = scrollU();
      if (shown < 0 || reduced) shown = target;
      else {
        shown += (target - shown) * (1 - Math.exp(-dt / 0.11));
        if (Math.abs(target - shown) < 1e-4) shown = target;
      }
      if (introStart >= 0 && intro < 1) intro = Math.min(1, (now - introStart) / INTRO_MS);
      apply(storyFrame(shown, reduced));
      markHeader();
      // The scene draws itself (scene-host.ts); it only needs to know where the story is.
      scene?.setState(frame.scene);
      if (shown !== target || intro < 1) raf = requestAnimationFrame(tick);
    };
    const wake = () => {
      if (raf || disposed) return;
      last = performance.now();
      raf = requestAnimationFrame(tick);
    };

    const scrollToU = (u: number) =>
      window.scrollTo({ top: top + u * stageH, behavior: reduced ? 'instant' : 'smooth' });
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Tab') keyboard = true;
    };
    const onPointerDownAny = () => {
      keyboard = false;
    };
    // Keyboard focus on a control in a chapter that is not on screen brings that chapter in.
    const onFocusIn = (e: FocusEvent) => {
      if (!keyboard || !(e.target instanceof HTMLElement)) return;
      if (!e.target.matches('a, button')) return;
      const chapter = e.target.closest<HTMLElement>('.story-chapter');
      const index = chapter ? chapters.findIndex((c) => c.el === chapter) : -1;
      const f = storyFrame(scrollU(), reduced);
      if (chapter && f.active !== index) scrollToU(chapterRestPoint(index));
      // (Pause works from anywhere in the story: focusing it moves nothing.)
      else if (e.target.closest('.story-hero') && f.hero.opacity < 0.9) scrollToU(0);
    };

    // A hand in the cloud: the points part round the pointer (or a finger) and brighten.
    const onMove = (e: PointerEvent) => {
      const rect = canvas.getBoundingClientRect();
      scene?.pointer(e.clientX - rect.left, e.clientY - rect.top, true);
    };
    const onLeave = () => {
      scene?.pointer(0, 0, false);
    };

    const onResize = () => {
      measure();
      wake();
    };
    // The cloud flows while not paused, not reduced, and the story is on screen.
    let flowPaused = false;
    let onScreen = true;
    const syncFlow = () => scene?.setFlow(!flowPaused && !reduced && onScreen);
    flowRef.current = (p) => {
      flowPaused = p;
      syncFlow();
    };
    const onReduced = () => {
      reduced = reducedQuery.matches;
      // The Pause button goes away under reduced motion: keep keyboard focus in the story.
      if (reduced && document.activeElement?.classList.contains('story-pause')) {
        stage.tabIndex = -1;
        stage.focus({ preventScroll: true });
      }
      setStill(reduced);
      scene?.setReduced(reduced);
      syncFlow();
      wake();
    };
    // The pull follows the banner and header (they reflow with fonts, zoom and width).
    const chromeSize = new ResizeObserver(() => onResize());
    for (const el of [banner, header]) if (el) chromeSize.observe(el);
    const visibility = new IntersectionObserver(([entry]) => {
      onScreen = !!entry?.isIntersecting;
      syncFlow();
      if (onScreen) wake();
    });

    const boot = async () => {
      try {
        // Split out on purpose: the renderer loads after first paint.
        const { startScene } = await import('./scene-host');
        dpr = Math.min(window.devicePixelRatio || 1, 1.75);
        if (!reduced && scrollU() < 0.05) {
          intro = 0; // the scene's first frame is the seed of light
          apply(storyFrame(scrollU(), reduced));
        }
        const host = await startScene({
          canvas,
          reduced,
          size: [stageW, stageH, dpr],
          state: arriving(storyFrame(scrollU(), reduced).scene),
        });
        if (disposed) {
          host.dispose();
          return;
        }
        scene = host;
        stage.dataset.scene = 'ready';
        setReady(true);
        syncFlow();
        if (intro < 1) introStart = performance.now();
        wake();
      } catch (error) {
        scene = null;
        stage.dataset.scene = 'failed';
        setFailed(true);
        if (import.meta.env.DEV) console.warn('Landing scene unavailable:', error);
      }
    };

    measure();
    apply(storyFrame(scrollU(), reduced));
    markHeader();
    // Right after the first frame (not at idle): the scene's heavy work runs in a worker.
    let bootTimer = 0;
    const bootFrame = requestAnimationFrame(() => {
      bootTimer = window.setTimeout(() => void boot(), 0);
    });

    window.addEventListener('scroll', wake, { passive: true });
    window.addEventListener('resize', onResize);
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('pointerdown', onPointerDownAny, true);
    story.addEventListener('focusin', onFocusIn);
    canvas.addEventListener('pointermove', onMove);
    canvas.addEventListener('pointerleave', onLeave);
    canvas.addEventListener('pointercancel', onLeave);
    reducedQuery.addEventListener('change', onReduced);
    visibility.observe(story);
    void document.fonts?.ready.then(() => {
      measure();
      wake();
    });

    return () => {
      disposed = true;
      cancelAnimationFrame(raf);
      cancelAnimationFrame(bootFrame);
      clearTimeout(bootTimer);
      window.removeEventListener('scroll', wake);
      window.removeEventListener('resize', onResize);
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('pointerdown', onPointerDownAny, true);
      story.removeEventListener('focusin', onFocusIn);
      canvas.removeEventListener('pointermove', onMove);
      canvas.removeEventListener('pointerleave', onLeave);
      canvas.removeEventListener('pointercancel', onLeave);
      reducedQuery.removeEventListener('change', onReduced);
      visibility.disconnect();
      chromeSize.disconnect();
      delete root.dataset.story;
      scene?.dispose();
      flowRef.current = () => undefined;
    };
  }, []);

  return (
    <section
      ref={storyRef}
      className="story"
      aria-labelledby="home-title"
      style={{ '--story-span': STORY_LENGTH + 1 } as CSSProperties}
    >
      <div ref={stageRef} className="story-stage" data-scene="loading">
        {/* Only where the scene cannot run: a still of the cloud (upright screens framed apart). */}
        {failed ? (
          <picture>
            <source media="(max-aspect-ratio: 4/5)" srcSet={stillPortrait} />
            <img
              className="story-still"
              src={stillLarge}
              srcSet={`${stillSmall} 960w, ${stillLarge} 1920w`}
              sizes="100vw"
              width={1920}
              height={1080}
              alt=""
              decoding="async"
            />
          </picture>
        ) : null}
        <canvas ref={canvasRef} className="story-canvas" aria-hidden="true" />
        <div className="story-scrim" aria-hidden="true" />

        <div className="story-hero">
          <h1 id="home-title" className="story-title">
            {HERO_WORDS.map((w, i) => (
              <span key={w} className="story-w" style={{ '--i': i } as CSSProperties}>
                {w}
                {i < HERO_WORDS.length - 1 ? ' ' : ''}
              </span>
            ))}
          </h1>
          <p className="story-lede">
            AI moves faster than anyone can follow. Discover what&apos;s out there, see how it fits,
            build what&apos;s right.
          </p>
          <div className="story-actions">
            <button className="btn btn-primary story-cta" type="button" onClick={start}>
              Start building <Icon name="arrow-right" />
            </button>
            <Link className="btn story-ghost" to="/templates">
              Browse starter builds
            </Link>
          </div>
        </div>

        {CHAPTERS.map((chapter, i) => (
          <div
            key={chapter.title}
            className="story-chapter"
            data-window={CHAPTER_WINDOWS[i]?.join(' ')}
          >
            <p className="story-eyebrow">{chapter.eyebrow}</p>
            <h2>
              <Words text={chapter.title} />
            </h2>
            <p>{chapter.body}</p>
            {i === CHAPTERS.length - 1 ? (
              <div className="story-actions">
                <button className="btn btn-primary story-cta" type="button" onClick={start}>
                  Start building <Icon name="arrow-right" />
                </button>
                <Link className="btn story-ghost" to="/catalog">
                  Explore the catalog
                </Link>
              </div>
            ) : null}
          </div>
        ))}

        {ready && !still ? (
          <button
            className="story-pause"
            type="button"
            aria-label={paused ? "Play the cloud's motion" : "Pause the cloud's motion"}
            onClick={() => {
              flowRef.current(!paused);
              setPaused(!paused);
            }}
          >
            {paused ? 'Play' : 'Pause'}
          </button>
        ) : null}

        <div className="story-cue" aria-hidden="true">
          <span>Scroll</span>
          <i />
        </div>
      </div>
    </section>
  );
}
