/*
 * What the canvas shows, in two acts sharing one WebGL2 context:
 *
 * 1. The cloud of mint light (cloud.ts). Its two small programs compile in a moment, so it is up
 *    almost at once: a seed of light that bursts into the drifting cloud.
 * 2. The marble (marble.ts). Its ray-marcher, textures and fields take a second or two; they are
 *    prepared behind the cloud (shaders compiled in the background, CPU work in slices), so the
 *    cloud never stops moving while the stone loads. Then the cloud hands over: it fades as the
 *    stone's own points gather and the block assembles out of them.
 *
 * Both follow the scroll story (timeline.ts) the whole time, so the hand-over can happen anywhere.
 * The draw loop (scene-host.ts) drives the stage as it would a single scene.
 */
import { CloudScene, type CloudState } from './cloud';
import { MarbleScene, type MarbleTextures, type SceneState, type Vec3 } from './marble';
import { generateSplats } from './splat-gen';

/** What the story asks of each act. */
export interface StageState {
  stone: SceneState;
  cloud: CloudState;
}

/** Seconds: the cloud's burst out of its seed, the cross-fade to the stone, the block assembling. */
const BURST = 1.3;
const HAND = 0.8;
const ASSEMBLE = 1.6;

const smooth = (t: number) => t * t * (3 - 2 * t);

export class Stage {
  private stone: MarbleScene | null = null;
  private size: [number, number, number] = [1, 1, 1];
  private flow = false;
  private burst: number;
  private hand = 0;
  private intro = 1;
  private dirty = false;

  /** Builds the stage with its cloud showing; call `addStone` to bring in the marble. */
  static async create(
    canvas: HTMLCanvasElement | OffscreenCanvas,
    state: StageState,
    reduced: boolean,
  ): Promise<Stage> {
    const gl = canvas.getContext('webgl2', {
      antialias: false,
      alpha: false,
    }) as WebGL2RenderingContext | null;
    if (!gl) throw new Error('WebGL2 unavailable');
    // The same seeds for both acts: the stone's points are the cloud's.
    const splats = generateSplats();
    const cloud = await CloudScene.create(gl, canvas, splats, reduced);
    return new Stage(gl, canvas, cloud, splats, state, reduced);
  }

  private constructor(
    private gl: WebGL2RenderingContext,
    private canvas: HTMLCanvasElement | OffscreenCanvas,
    private cloud: CloudScene | null,
    private splats: Float32Array,
    private state: StageState,
    private reduced: boolean,
  ) {
    this.burst = reduced ? 1 : 0;
    cloud?.setState(this.cloudState());
  }

  /**
   * Prepare the marble behind the cloud, then hand over. Resolves once the stone is on screen;
   * rejects if it cannot be built (the cloud then stays).
   */
  async addStone(textures: Promise<MarbleTextures>): Promise<void> {
    const stone = await MarbleScene.create(
      this.gl,
      this.canvas,
      textures,
      this.splats,
      this.reduced,
    );
    stone.resize(...this.size);
    stone.setFlow(this.flow);
    // At the top of the story the block assembles out of its points; further down it simply
    // appears in the state the story is at.
    this.intro = !this.reduced && this.state.stone.dissolve < 0.02 ? 0 : 1;
    stone.setState(this.stoneState());
    this.stone = stone;
    this.dirty = true;
  }

  /** Is the stone whole and ready to be carved (the hand-over and its assembly done)? */
  get stoneReady(): boolean {
    return !!this.stone && this.hand >= 1 && this.intro >= 1;
  }

  private cloudState(): CloudState {
    return { ...this.state.cloud, burst: smooth(Math.min(1, this.burst)) };
  }
  private stoneState(): SceneState {
    const s = this.state.stone;
    if (this.intro >= 1) return s;
    // Assembling: every point out, held close to the block, flying home bottom first, while the
    // camera eases in from the cloud's framing to the block's.
    const e = 1 - Math.pow(1 - this.intro, 3);
    const c = this.state.cloud;
    const k = smooth(this.intro);
    const mix = (a: number, b: number) => a + (b - a) * k;
    return {
      ...s,
      dissolve: 1.05,
      orbit: 0,
      reform: 1.05 * e,
      spread: 0.25,
      distance: mix(c.distance, s.distance),
      eyeY: mix(c.eyeY, s.eyeY),
      targetY: mix(c.targetY, s.targetY),
    };
  }

  setState(next: StageState): boolean {
    this.state = next;
    const a = this.cloud?.setState(this.cloudState()) ?? false;
    const b = this.stone?.setState(this.stoneState()) ?? false;
    return a || b;
  }

  resize(cssW: number, cssH: number, dpr: number) {
    this.size = [cssW, cssH, dpr];
    this.cloud?.resize(cssW, cssH, dpr);
    this.stone?.resize(cssW, cssH, dpr);
  }

  step(dt: number): boolean {
    let busy = false;
    const cloud = this.cloud;
    if (cloud) {
      if (this.burst < 1) {
        this.burst = Math.min(1, this.burst + dt / BURST);
        cloud.setState(this.cloudState());
        busy = true;
      }
      busy = cloud.step(dt) || busy;
    }
    const stone = this.stone;
    if (stone) {
      // The cloud gets its moment: the hand-over waits until it has (nearly) burst out.
      if (this.hand < 1 && this.burst >= 0.85) {
        this.hand = Math.min(1, this.hand + dt / (this.reduced ? HAND * 0.5 : HAND));
        if (this.hand >= 1 && cloud) {
          cloud.dispose();
          this.cloud = null;
        }
      }
      if (this.hand < 1) busy = true;
      if (this.intro < 1 && this.hand > 0) {
        this.intro = Math.min(1, this.intro + dt / ASSEMBLE);
        stone.setState(this.stoneState());
        busy = true;
      }
      busy = stone.step(dt) || busy;
    }
    return busy;
  }

  takeDirty(): boolean {
    const a = this.cloud?.takeDirty() ?? false;
    const b = this.stone?.takeDirty() ?? false;
    const d = this.dirty;
    this.dirty = false;
    return a || b || d;
  }

  get flowing(): boolean {
    return this.flow && !this.reduced;
  }
  get flowInterval(): number {
    return (this.stone ?? this.cloud)?.flowInterval ?? 31;
  }

  render() {
    const stone = this.stone;
    const showStone = !!stone && this.hand > 0;
    if (showStone) stone.render();
    if (this.cloud) this.cloud.render(showStone ? 1 - smooth(this.hand) : 1);
  }

  dropSupersampling(cssW: number, cssH: number, dpr: number): boolean {
    return this.stone?.dropSupersampling(cssW, cssH, dpr) ?? false;
  }

  /** The stone under a pixel, once it is there to carve. */
  pick(x: number, y: number, cssW: number, cssH: number): Vec3 | null {
    return this.stoneReady ? this.stone!.pick(x, y, cssW, cssH) : null;
  }
  aimPoint(ax: number, ay: number, cssW: number, cssH: number): Vec3 | null {
    return this.stoneReady ? this.stone!.aimPoint(ax, ay, cssW, cssH) : null;
  }
  strike(p: Vec3): boolean {
    return this.stoneReady && this.stone!.strike(p);
  }

  pointer(x: number, y: number, on: boolean, cssW: number, cssH: number) {
    if (this.reduced) return; // nothing parts under reduced motion, so nothing to redraw
    this.cloud?.pointer(x, y, on, cssW, cssH);
    this.stone?.pointer(x, y, on, cssW, cssH);
  }
  setReduced(reduced: boolean) {
    this.reduced = reduced;
    if (reduced) {
      this.burst = 1;
      this.intro = 1;
    }
    this.cloud?.setReduced(reduced);
    this.stone?.setReduced(reduced);
  }
  setFlow(on: boolean) {
    this.flow = on;
    this.cloud?.setFlow(on);
    this.stone?.setFlow(on);
  }

  dispose() {
    this.cloud?.dispose();
    this.stone?.dispose();
  }
}
