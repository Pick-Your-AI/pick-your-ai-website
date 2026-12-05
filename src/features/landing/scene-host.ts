/*
 * Runs the stage (stage.ts: the opening cloud, then the marble) off the main thread where the
 * browser allows it: the canvas is handed to a worker (OffscreenCanvas), which creates the WebGL2
 * context, compiles the shaders, bakes the fields and draws, so none of that blocks scrolling,
 * typing or the page's first seconds. Elsewhere the same loop runs on the main thread.
 * LandingStory talks to either through SceneHost.
 */
import type { MarbleTextures } from './marble';
import type { Stage, StageState } from './stage';

export interface SceneHost {
  setState(state: StageState): void;
  resize(cssW: number, cssH: number, dpr: number): void;
  /** Strike the stone under a pixel; resolves to whether any stone was there. */
  strikeAt(x: number, y: number): Promise<boolean>;
  /** Strike somewhere on the visible stone (the keyboard's way). */
  strikeSomewhere(): Promise<boolean>;
  /** Is there stone under this pixel (for the cursor)? */
  hover(x: number, y: number): Promise<boolean>;
  /** The pointer over the stage (CSS px), or gone (on = false): the cloud parts round it. */
  pointer(x: number, y: number, on: boolean): void;
  /** Reduced motion switched on or off. */
  setReduced(reduced: boolean): void;
  /** The marble's veins flow (not paused, on screen) or hold still. */
  setFlow(on: boolean): void;
  dispose(): void;
}

/** The draw loop, the same in a worker and on the main thread. Frames are drawn on demand. */
export class SceneLoop {
  private raf = 0;
  private last = 0;
  private slow = 0;
  private drawn = 0;
  private w = 1;
  private h = 1;
  private dpr = 1;

  private stoneTold = false;

  constructor(
    private scene: Stage,
    private schedule: (cb: (now: number) => void) => number,
    private cancel: (id: number) => void,
    /** Called once, when the stone is whole and can be carved. */
    private onStone: () => void = () => undefined,
  ) {}

  setState(state: StageState) {
    if (this.scene.setState(state)) this.wake();
  }
  resize(w: number, h: number, dpr: number) {
    this.w = w;
    this.h = h;
    this.dpr = dpr;
    this.scene.resize(w, h, dpr);
    this.wake();
  }
  strikeAt(x: number, y: number): boolean {
    const p = this.scene.pick(x, y, this.w, this.h);
    const ok = !!p && this.scene.strike(p);
    if (ok) this.wake();
    return ok;
  }
  strikeSomewhere(): boolean {
    // A few tries to land on stone that is still there, mostly towards the middle.
    for (let i = 0; i < 12; i++) {
      const r = () => (Math.random() + Math.random() - 1) * 0.8;
      const p = this.scene.aimPoint(r(), r() * 1.1, this.w, this.h);
      if (p && this.scene.strike(p)) {
        this.wake();
        return true;
      }
    }
    return false;
  }
  hover(x: number, y: number): boolean {
    return !!this.scene.pick(x, y, this.w, this.h);
  }
  pointer(x: number, y: number, on: boolean) {
    this.scene.pointer(x, y, on, this.w, this.h);
    this.wake();
  }
  setReduced(reduced: boolean) {
    this.scene.setReduced(reduced);
    this.wake();
  }
  setFlow(on: boolean) {
    this.scene.setFlow(on);
    this.wake();
  }
  /** Bring in the marble behind the cloud (stage.ts); resolves once it is on screen. */
  async addStone(textures: Promise<MarbleTextures>) {
    await this.scene.addStone(textures);
    this.wake();
  }
  wake() {
    if (this.raf) return;
    this.last = 0;
    this.raf = this.schedule(this.frame);
  }
  private frame = (now: number) => {
    this.raf = 0;
    // Real elapsed time (capped for a tab that was hidden): rest comes on time even at low fps.
    const dt = this.last ? Math.min(1, (now - this.last) / 1000) : 1 / 60;
    this.last = now;
    const moving = this.scene.step(dt);
    if (!this.stoneTold && this.scene.stoneReady) {
      this.stoneTold = true;
      this.onStone();
    }
    const changed = this.scene.takeDirty();
    const flowing = this.scene.flowing;
    // Flow alone is slow: 30 frames a second are plenty and spare the battery. Anything else
    // (scroll, strikes, the cloud's motion) draws every frame.
    if (!moving && !changed && flowing && now - this.drawn < this.scene.flowInterval) {
      this.raf = this.schedule(this.frame);
      return;
    }
    this.drawn = now;
    const t0 = performance.now();
    this.scene.render();
    // Back off resolution on a device that cannot keep up; never below 1.
    if (performance.now() - t0 > 24) this.slow++;
    else this.slow = Math.max(0, this.slow - 1);
    if (this.slow > 8) {
      this.slow = 0;
      // First give up supersampling, then resolution (never below 1).
      if (!this.scene.dropSupersampling(this.w, this.h, this.dpr) && this.dpr > 1) {
        this.dpr = Math.max(1, this.dpr - 0.25);
        this.scene.resize(this.w, this.h, this.dpr);
      }
    }
    if (moving || flowing) this.raf = this.schedule(this.frame);
  };
  dispose() {
    this.cancel(this.raf);
    this.scene.dispose();
  }
}

export type HostMessage =
  | {
      type: 'init';
      canvas: OffscreenCanvas;
      faces: [string, string];
      reduced: boolean;
      size: [number, number, number];
      state: StageState;
    }
  | { type: 'state'; state: StageState }
  | { type: 'resize'; size: [number, number, number] }
  | { type: 'strikeAt'; id: number; x: number; y: number }
  | { type: 'strikeSomewhere'; id: number }
  | { type: 'hover'; id: number; x: number; y: number }
  | { type: 'pointer'; x: number; y: number; on: boolean }
  | { type: 'reduced'; reduced: boolean }
  | { type: 'flow'; on: boolean };

export type WorkerMessage =
  /** The cloud is up (the stone follows: 'stone' once it is whole, or 'stone-failed'). */
  | { type: 'ready' }
  | { type: 'stone' }
  | { type: 'stone-failed'; error: string }
  | { type: 'failed'; error: string }
  | { type: 'reply'; id: number; value: boolean };

async function loadBitmap(url: string): Promise<ImageBitmap> {
  const res = await fetch(url);
  return createImageBitmap(await res.blob());
}
function loadImage(src: string): Promise<HTMLImageElement> {
  const img = new Image();
  img.decoding = 'async';
  img.src = src;
  return img.decode().then(() => img);
}

/**
 * Can this browser hand a canvas to a worker? Not probed with a WebGL context: creating one on the
 * main thread costs what the worker is there to avoid. A worker that then cannot get WebGL2 (a
 * browser with OffscreenCanvas but no WebGL in it) reports failure, and the still stays.
 */
const canOffscreen = () =>
  typeof Worker !== 'undefined' &&
  typeof OffscreenCanvas !== 'undefined' &&
  'transferControlToOffscreen' in HTMLCanvasElement.prototype;

class WorkerHost implements SceneHost {
  private next = 1;
  private pending = new Map<number, (v: boolean) => void>();
  constructor(
    private worker: Worker,
    onStone: (ok: boolean) => void,
  ) {
    worker.addEventListener('message', (e: MessageEvent<WorkerMessage>) => {
      const m = e.data;
      if (m.type === 'stone') onStone(true);
      else if (m.type === 'stone-failed') onStone(false);
      if (m.type !== 'reply') return;
      this.pending.get(m.id)?.(m.value);
      this.pending.delete(m.id);
    });
  }
  private ask(msg: { type: 'strikeAt' | 'strikeSomewhere' | 'hover'; x?: number; y?: number }) {
    const id = this.next++;
    return new Promise<boolean>((resolve) => {
      this.pending.set(id, resolve);
      this.worker.postMessage({ ...msg, id });
    });
  }
  setState(state: StageState) {
    this.worker.postMessage({ type: 'state', state } satisfies HostMessage);
  }
  resize(w: number, h: number, dpr: number) {
    this.worker.postMessage({ type: 'resize', size: [w, h, dpr] } satisfies HostMessage);
  }
  strikeAt(x: number, y: number) {
    return this.ask({ type: 'strikeAt', x, y });
  }
  strikeSomewhere() {
    return this.ask({ type: 'strikeSomewhere' });
  }
  hover(x: number, y: number) {
    return this.ask({ type: 'hover', x, y });
  }
  pointer(x: number, y: number, on: boolean) {
    this.worker.postMessage({ type: 'pointer', x, y, on } satisfies HostMessage);
  }
  setReduced(reduced: boolean) {
    this.worker.postMessage({ type: 'reduced', reduced } satisfies HostMessage);
  }
  setFlow(on: boolean) {
    this.worker.postMessage({ type: 'flow', on } satisfies HostMessage);
  }
  dispose() {
    this.worker.terminate();
    for (const resolve of this.pending.values()) resolve(false);
    this.pending.clear();
  }
}

class LocalHost implements SceneHost {
  constructor(private loop: SceneLoop) {}
  setState(state: StageState) {
    this.loop.setState(state);
  }
  resize(w: number, h: number, dpr: number) {
    this.loop.resize(w, h, dpr);
  }
  strikeAt(x: number, y: number) {
    return Promise.resolve(this.loop.strikeAt(x, y));
  }
  strikeSomewhere() {
    return Promise.resolve(this.loop.strikeSomewhere());
  }
  hover(x: number, y: number) {
    return Promise.resolve(this.loop.hover(x, y));
  }
  pointer(x: number, y: number, on: boolean) {
    this.loop.pointer(x, y, on);
  }
  setReduced(reduced: boolean) {
    this.loop.setReduced(reduced);
  }
  setFlow(on: boolean) {
    this.loop.setFlow(on);
  }
  dispose() {
    this.loop.dispose();
  }
}

/**
 * Starts the stage on `canvas`; resolves once the cloud is up, rejects if WebGL2 is unavailable or
 * its shaders fail. `onStone` reports the marble: true once it is whole and can be carved, false
 * if it could not be built (the cloud then stays).
 */
export async function startScene(opts: {
  canvas: HTMLCanvasElement;
  faces: [string, string];
  reduced: boolean;
  size: [number, number, number];
  state: StageState;
  onStone: (ok: boolean) => void;
}): Promise<SceneHost> {
  if (canOffscreen()) {
    const worker = new Worker(new URL('./stage.worker.ts', import.meta.url), { type: 'module' });
    const offscreen = opts.canvas.transferControlToOffscreen();
    await new Promise<void>((resolve, reject) => {
      const onMessage = (e: MessageEvent<WorkerMessage>) => {
        if (e.data.type === 'ready') resolve();
        else if (e.data.type === 'failed') reject(new Error(e.data.error));
        else return;
        worker.removeEventListener('message', onMessage);
      };
      worker.addEventListener('message', onMessage);
      worker.addEventListener('error', (e) => reject(new Error(e.message)));
      worker.postMessage(
        {
          type: 'init',
          canvas: offscreen,
          faces: opts.faces,
          reduced: opts.reduced,
          size: opts.size,
          state: opts.state,
        } satisfies HostMessage,
        [offscreen],
      );
    }).catch((error: unknown) => {
      worker.terminate();
      throw error;
    });
    return new WorkerHost(worker, opts.onStone);
  }
  const { Stage } = await import('./stage');
  const stage = await Stage.create(opts.canvas, opts.state, opts.reduced);
  const loop = new SceneLoop(
    stage,
    (cb) => requestAnimationFrame(cb),
    (id) => cancelAnimationFrame(id),
    () => opts.onStone(true),
  );
  loop.resize(...opts.size);
  const faces: Promise<MarbleTextures> = Promise.all(opts.faces.map(loadImage)).then(
    ([wrap, top]) => ({ wrap: wrap!, top: top! }),
  );
  loop.addStone(faces).catch(() => opts.onStone(false));
  return new LocalHost(loop);
}

/** For the worker: load the marble (the wrap, then the top) as bitmaps. */
export const loadFaces = (urls: [string, string]) =>
  Promise.all([loadBitmap(urls[0]), loadBitmap(urls[1])]);
