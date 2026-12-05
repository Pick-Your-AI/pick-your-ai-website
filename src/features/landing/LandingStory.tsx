/*
 * The home page's opening: a pinned stage holding a live block of polished marble (marble.ts).
 * Scrolling takes it apart into a cloud of Gaussian points and puts it back together (timeline.ts);
 * dragging across it (or pressing Strike) chisels it. The renderer and the marble textures load
 * right after the first frame, and draw in a worker where the browser allows (scene-host.ts); until the scene
 * draws, and wherever WebGL2 is missing, a still of the same block stands in.
 *
 * All copy stays in the document in reading order. The canvas and the still are decorative and
 * hidden from assistive technology; the Strike button does everything the pointer does.
 */
import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { Link, useNavigate } from 'react-router';
import { useBuilder } from '../../app/builder-context';
import { Icon } from '../../components/icon';
import stillLarge from '../../assets/landing/block-1920.avif';
import stillSmall from '../../assets/landing/block-960.avif';
import stillPortrait from '../../assets/landing/block-portrait.avif';
import wrapUrl from '../../assets/landing/marble-wrap.webp';
import topUrl from '../../assets/landing/marble-top.webp';
import {
  CHAPTER_WINDOWS,
  cloudAt,
  STORY_LENGTH,
  chapterRestPoint,
  smoothstep,
  storyFrame,
  wordReveal,
  type StoryFrame,
} from './timeline';
import type { StageState } from './stage';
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
  const strikeRef = useRef<() => void>(() => undefined);
  const flowRef = useRef<(paused: boolean) => void>(() => undefined);
  // The veins flow until paused (WCAG 2.2.2); nothing flows, and there is no control, under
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
    let drag: { x: number; y: number; t: number } | null = null;
    let dpr = 1;

    const q = <T extends HTMLElement>(sel: string) => stage.querySelector<T>(sel)!;
    const hero = q('.story-hero');
    const cue = q('.story-cue');
    const carving = Array.from(
      stage.querySelectorAll<HTMLElement>('.story-hint > span, .story-strike'),
    );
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
    // The stage opens on the cloud and brings the marble in behind it (stage.ts); carving waits
    // until the stone is whole.
    let stoneReady = false;
    const stageState = (f: StoryFrame, u: number): StageState => ({
      stone: f.scene,
      cloud: cloudAt(u),
    });
    const apply = (f: StoryFrame) => {
      frame = f;
      setStyle(hero, f.hero.opacity, f.hero.blur, f.hero.y);
      hero.style.pointerEvents = f.hero.opacity > 0.5 ? '' : 'none';
      cue.style.opacity = f.cue.toFixed(3);
      // The carving hint belongs to the whole block: hidden while it is apart (Pause stays).
      const whole = stoneReady && (frame.scene.dissolve < 0.02 || frame.scene.reform > 1.04);
      for (const el of carving) {
        el.style.opacity = whole ? '1' : '0';
        el.style.visibility = whole ? '' : 'hidden';
      }
      f.chapters.forEach((c, i) => {
        const chapter = chapters[i];
        if (!chapter) return;
        setStyle(chapter.el, c.opacity, c.blur, c.y);
        chapter.el.style.pointerEvents = i === f.active ? '' : 'none';
        if (c.opacity <= 0.002) return;
        chapter.words.forEach((w, j) => {
          const r = reduced ? (c.enter > 0 ? 1 : 0) : wordReveal(c.enter, j, chapter.words.length);
          const moving = !reduced && r < 0.995;
          // (The same text-shadow blur as setStyle: no CSS filter anywhere on the copy.)
          w.style.opacity = r.toFixed(3);
          w.classList.toggle('story-soft', moving);
          if (moving) w.style.setProperty('--story-blur', px((1 - r) * 14));
          else w.style.removeProperty('--story-blur');
          w.style.transform = moving ? `translate3d(0, ${(1 - r) * 0.32}em, 0)` : '';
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
      apply(storyFrame(shown, reduced));
      markHeader();
      // The stage draws itself (scene-host.ts); it only needs to know where the story is.
      scene?.setState(stageState(frame, shown));
      if (shown !== target) raf = requestAnimationFrame(tick);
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
      else if (e.target.closest('.story-hero, .story-hint > .story-strike') && f.hero.opacity < 0.9)
        scrollToU(0);
    };

    // -- the chisel -------------------------------------------------------------------------------
    const local = (e: PointerEvent) => {
      const rect = canvas.getBoundingClientRect();
      return [e.clientX - rect.left, e.clientY - rect.top] as const;
    };
    const carved = (ok: boolean) => {
      if (ok) stage.dataset.carved = 'true';
      return ok;
    };
    const onDown = (e: PointerEvent) => {
      if (!scene || e.button !== 0) return;
      const [x, y] = local(e);
      // Capture at once (a drag can start on stone); the strike itself is answered asynchronously.
      canvas.setPointerCapture(e.pointerId);
      drag = { x, y, t: performance.now() };
      void scene.strikeAt(x, y).then(carved);
    };
    let hovering = false;
    const onMove = (e: PointerEvent) => {
      if (!scene) return;
      const [x, y] = local(e);
      scene.pointer(x, y, true);
      if (e.pointerType === 'mouse' && !hovering) {
        hovering = true;
        void scene.hover(x, y).then((over) => {
          hovering = false;
          canvas.style.cursor = over ? 'crosshair' : '';
        });
      }
      if (!drag) return;
      const now = performance.now();
      // A stroke is a row of strikes, one per ~20 px and no faster than ~22 a second.
      if (Math.hypot(x - drag.x, y - drag.y) < 20 || now - drag.t < 45) return;
      void scene.strikeAt(x, y).then(carved);
      drag = { x, y, t: now };
    };
    const onUp = () => {
      drag = null;
    };
    const onLeave = () => {
      scene?.pointer(0, 0, false);
    };
    strikeRef.current = () => {
      void scene?.strikeSomewhere().then(carved);
    };

    const onResize = () => {
      measure();
      wake();
    };
    // The veins flow while not paused, not reduced, and the story is on screen.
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
        const strike = stage.querySelector<HTMLElement>('.story-strike');
        const target = strike && strike.style.visibility !== 'hidden' ? strike : stage;
        if (target === stage) stage.tabIndex = -1;
        target.focus({ preventScroll: true });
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
        // Split out on purpose: the renderer and the marble load after first paint.
        const { startScene } = await import('./scene-host');
        dpr = Math.min(window.devicePixelRatio || 1, 1.75);
        const u = scrollU();
        const host = await startScene({
          canvas,
          faces: [wrapUrl, topUrl],
          reduced,
          size: [stageW, stageH, dpr],
          state: stageState(storyFrame(u, reduced), u),
          onStone: (ok) => {
            if (!ok || disposed) return; // no marble: the cloud stays, without carving
            stoneReady = true;
            stage.dataset.scene = 'ready';
            apply(storyFrame(scrollU(), reduced));
          },
        });
        if (disposed) {
          host.dispose();
          return;
        }
        scene = host;
        // The cloud is up: the canvas fades in over the studio.
        stage.dataset.scene = 'cloud';
        setReady(true);
        syncFlow();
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
    // After the page's first paint: creating the WebGL context wakes the GPU process, and doing that
    // while the copy is still being painted delayed that paint (and froze the first frames) in a
    // cold browser. Everything heavy after that runs in a worker.
    let bootTimer = 0;
    let bootFrame = 0;
    let painted: PerformanceObserver | null = null;
    const startBoot = () => {
      painted?.disconnect();
      painted = null;
      if (bootFrame || disposed) return;
      bootFrame = requestAnimationFrame(() => {
        bootTimer = window.setTimeout(() => void boot(), 0);
      });
    };
    if (
      typeof PerformanceObserver !== 'undefined' &&
      PerformanceObserver.supportedEntryTypes?.includes('paint')
    ) {
      painted = new PerformanceObserver((list) => {
        if (list.getEntriesByName('first-contentful-paint').length) startBoot();
      });
      painted.observe({ type: 'paint', buffered: true });
      bootTimer = window.setTimeout(startBoot, 1500); // in case a paint entry never comes
    } else startBoot();

    window.addEventListener('scroll', wake, { passive: true });
    window.addEventListener('resize', onResize);
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('pointerdown', onPointerDownAny, true);
    story.addEventListener('focusin', onFocusIn);
    canvas.addEventListener('pointerdown', onDown);
    canvas.addEventListener('pointermove', onMove);
    canvas.addEventListener('pointerup', onUp);
    canvas.addEventListener('pointercancel', onUp);
    canvas.addEventListener('pointerleave', onLeave);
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
      painted?.disconnect();
      window.removeEventListener('scroll', wake);
      window.removeEventListener('resize', onResize);
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('pointerdown', onPointerDownAny, true);
      story.removeEventListener('focusin', onFocusIn);
      canvas.removeEventListener('pointerdown', onDown);
      canvas.removeEventListener('pointermove', onMove);
      canvas.removeEventListener('pointerup', onUp);
      canvas.removeEventListener('pointercancel', onUp);
      canvas.removeEventListener('pointerleave', onLeave);
      reducedQuery.removeEventListener('change', onReduced);
      visibility.disconnect();
      chromeSize.disconnect();
      delete root.dataset.story;
      scene?.dispose();
      strikeRef.current = () => undefined;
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
        {/* Only where the scene cannot run: a still of its first frame (upright screens framed apart). */}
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

        <div className="story-hint" hidden={!ready}>
          {/* One of these shows: pointer or touch, and a shorter line on narrow screens. */}
          <span className="story-hint-drag">
            <span className="story-hint-long">Drag across the stone to carve it.</span>
            <span className="story-hint-short">Drag to carve.</span>
          </span>
          <span className="story-hint-tap">
            <span className="story-hint-long">Tap the stone to carve it.</span>
            <span className="story-hint-short">Tap to carve.</span>
          </span>
          <button className="story-strike" type="button" onClick={() => strikeRef.current()}>
            Strike
          </button>
          {still ? null : (
            <button
              className="story-pause"
              type="button"
              aria-label={paused ? "Play the marble's motion" : "Pause the marble's motion"}
              onClick={() => {
                flowRef.current(!paused);
                setPaused(!paused);
              }}
            >
              {paused ? 'Play' : 'Pause'}
            </button>
          )}
        </div>

        <div className="story-cue" aria-hidden="true">
          <span>Scroll</span>
          <i />
        </div>
      </div>
    </section>
  );
}
