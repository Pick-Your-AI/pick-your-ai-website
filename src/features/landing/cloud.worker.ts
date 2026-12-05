/// <reference lib="webworker" />
/*
 * The cloud scene's worker: owns the OffscreenCanvas, the WebGL2 context and the draw loop
 * (scene-host.ts explains why).
 */
import { CloudScene } from './cloud';
import { SceneLoop, type HostMessage, type WorkerMessage } from './scene-host';

const post = (m: WorkerMessage) => self.postMessage(m);
const raf = (cb: (now: number) => void): number =>
  typeof self.requestAnimationFrame === 'function'
    ? self.requestAnimationFrame(cb)
    : (setTimeout(() => cb(performance.now()), 16) as unknown as number);
const caf = (id: number) =>
  typeof self.cancelAnimationFrame === 'function'
    ? self.cancelAnimationFrame(id)
    : clearTimeout(id);

let loop: SceneLoop | null = null;
const queued: HostMessage[] = [];

function handle(m: HostMessage) {
  if (!loop) return;
  switch (m.type) {
    case 'state':
      loop.setState(m.state);
      break;
    case 'resize':
      loop.resize(...m.size);
      break;
    case 'pointer':
      loop.pointer(m.x, m.y, m.on);
      break;
    case 'reduced':
      loop.setReduced(m.reduced);
      break;
    case 'flow':
      loop.setFlow(m.on);
      break;
  }
}

self.onmessage = async (e: MessageEvent<HostMessage>) => {
  const m = e.data;
  if (m.type !== 'init') {
    if (loop) handle(m);
    else queued.push(m);
    return;
  }
  try {
    const scene = await CloudScene.create(m.canvas, m.reduced);
    loop = new SceneLoop(scene, raf, caf);
    scene.setState(m.state);
    loop.resize(...m.size);
    for (const q of queued.splice(0)) handle(q);
    post({ type: 'ready' });
  } catch (error) {
    post({ type: 'failed', error: error instanceof Error ? error.message : String(error) });
  }
};
