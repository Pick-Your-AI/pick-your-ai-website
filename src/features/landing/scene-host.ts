/*
 * Runs the cloud scene off the main thread where the browser allows it: the canvas is handed to a
 * worker (OffscreenCanvas), which creates the WebGL2 context, compiles the shaders, seeds the points
 * and draws, so none of that blocks scrolling, typing or the page's first seconds. Elsewhere the
 * same loop runs on the main thread. LandingStory talks to either through SceneHost.
 */
import type { CloudScene, SceneState } from './cloud';

export interface SceneHost {
  setState(state: SceneState): void;
  resize(cssW: number, cssH: number, dpr: number): void;
  /** The pointer over the stage (CSS px), or gone (on = false): the cloud parts round it. */
  pointer(x: number, y: number, on: boolean): void;
  /** Reduced motion switched on or off. */
  setReduced(reduced: boolean): void;
  /** The cloud flows (not paused, on screen) or holds still. */
  setFlow(on: boolean): void;
  dispose(): void;
}

/**
 * The draw loop, the same in a worker and on the main thread. Frames are drawn on demand. On the
 * main thread it is the host itself.
 */
export class SceneLoop implements SceneHost {
  private raf = 0;
  private last = 0;
  private slow = 0;
  private drawn = 0;
  private w = 1;
  private h = 1;
  private dpr = 1;

  constructor(
    private scene: CloudScene,
    private schedule: (cb: (now: number) => void) => number,
    private cancel: (id: number) => void,
  ) {}

  setState(state: SceneState) {
    if (this.scene.setState(state)) this.wake();
  }
  resize(w: number, h: number, dpr: number) {
    this.w = w;
    this.h = h;
    this.dpr = dpr;
    this.scene.resize(w, h, dpr);
    this.wake();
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
    const changed = this.scene.takeDirty();
    const flowing = this.scene.flowing;
    // Flow alone is slow: 30 frames a second are plenty and spare the battery. Anything else
    // (scroll, the flock's swing, the pointer) draws every frame.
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
    if (this.slow > 8 && this.dpr > 1) {
      this.slow = 0;
      this.dpr = Math.max(1, this.dpr - 0.25);
      this.scene.resize(this.w, this.h, this.dpr);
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
      reduced: boolean;
      size: [number, number, number];
      state: SceneState;
    }
  | { type: 'state'; state: SceneState }
  | { type: 'resize'; size: [number, number, number] }
  | { type: 'pointer'; x: number; y: number; on: boolean }
  | { type: 'reduced'; reduced: boolean }
  | { type: 'flow'; on: boolean };

export type WorkerMessage = { type: 'ready' } | { type: 'failed'; error: string };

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
  constructor(private worker: Worker) {}
  setState(state: SceneState) {
    this.worker.postMessage({ type: 'state', state } satisfies HostMessage);
  }
  resize(w: number, h: number, dpr: number) {
    this.worker.postMessage({ type: 'resize', size: [w, h, dpr] } satisfies HostMessage);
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
  }
}

/** Starts the scene on `canvas`; rejects if WebGL2 is unavailable or the shaders fail. */
export async function startScene(opts: {
  canvas: HTMLCanvasElement;
  reduced: boolean;
  size: [number, number, number];
  state: SceneState;
}): Promise<SceneHost> {
  if (canOffscreen()) {
    const worker = new Worker(new URL('./cloud.worker.ts', import.meta.url), { type: 'module' });
    const offscreen = opts.canvas.transferControlToOffscreen();
    // The executor form: Promise.withResolvers is not in the ES2023 library this app targets.
    await new Promise<void>((resolve, reject) => {
      const onMessage = (e: MessageEvent<WorkerMessage>) => {
        if (e.data.type === 'ready') resolve();
        else reject(new Error(e.data.error));
        worker.removeEventListener('message', onMessage);
      };
      worker.addEventListener('message', onMessage);
      worker.addEventListener('error', (e) => reject(new Error(e.message)));
      worker.postMessage(
        {
          type: 'init',
          canvas: offscreen,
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
    return new WorkerHost(worker);
  }
  // Split out on purpose: the renderer stays out of the page's chunks, and only browsers that
  // cannot run it in a worker load it here.
  const { CloudScene } = await import('./cloud');
  const scene = await CloudScene.create(opts.canvas, opts.reduced);
  const loop = new SceneLoop(
    scene,
    (cb) => requestAnimationFrame(cb),
    (id) => cancelAnimationFrame(id),
  );
  scene.setState(opts.state);
  loop.resize(...opts.size);
  return loop;
}
