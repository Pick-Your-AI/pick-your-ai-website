/// <reference lib="webworker" />
/*
 * The stage's worker: owns the OffscreenCanvas, the WebGL2 context and the draw loop (scene-host.ts
 * explains why). The cloud comes up first; the marble is prepared behind it (stage.ts).
 */
import { Stage } from './stage';
import { SceneLoop, loadFaces, type HostMessage, type WorkerMessage } from './scene-host';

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
    case 'strikeAt':
      post({ type: 'reply', id: m.id, value: loop.strikeAt(m.x, m.y) });
      break;
    case 'strikeSomewhere':
      post({ type: 'reply', id: m.id, value: loop.strikeSomewhere() });
      break;
    case 'hover':
      post({ type: 'reply', id: m.id, value: loop.hover(m.x, m.y) });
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
  // The marble's textures download while the cloud starts.
  const faces = loadFaces(m.faces).then(([wrap, top]) => ({ wrap, top }));
  faces.catch(() => undefined); // a failed download surfaces through addStone, below
  let ready: SceneLoop;
  try {
    const stage = await Stage.create(m.canvas, m.state, m.reduced);
    ready = loop = new SceneLoop(stage, raf, caf, () => post({ type: 'stone' }));
    loop.resize(...m.size);
    for (const q of queued.splice(0)) handle(q);
    post({ type: 'ready' });
  } catch (error) {
    post({ type: 'failed', error: error instanceof Error ? error.message : String(error) });
    return;
  }
  try {
    await ready.addStone(faces);
  } catch (error) {
    post({ type: 'stone-failed', error: error instanceof Error ? error.message : String(error) });
  }
};
