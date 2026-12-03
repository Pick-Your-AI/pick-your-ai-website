// Page lifecycles that must not leak or lie: the talk button's microphone capture, the
// push-to-talk gate, and writes the page acknowledges to the user. Plain functions over injected
// callbacks, so they run (and are checked) without a browser, a microphone or a network.

/**
 * The talk button's capture: at most one at a time. toggle() starts one with `start(options)`
 * (stt.js startStt), or stops the current one, also while it is still starting: a start that
 * resolves after that is stopped at once. Status and errors of a capture that is no longer current
 * are ignored, so a late or stopped capture never resets a newer one.
 */
export function createMic({ start, onStatus, onError }) {
  let current = null; // { handle } from the click that started it until it stops
  function stop() {
    const c = current;
    if (!c) return;
    current = null;
    c.handle?.stop();
    onStatus('stopped');
  }
  async function toggle(options = {}) {
    if (current) return stop();
    const c = { handle: null };
    current = c;
    onStatus('connecting');
    try {
      const handle = await start({
        ...options,
        onStatus: (status) => {
          if (current !== c) return;
          if (status === 'stopped') current = null;
          onStatus(status);
        },
        onError: (message) => {
          if (current === c) onError(message);
        },
      });
      if (current !== c) return handle.stop(); // stopped (or failed) while it was starting
      c.handle = handle;
    } catch (error) {
      if (current !== c) return;
      current = null;
      onError(error.message);
      onStatus('stopped');
    }
  }
  return { toggle, stop, handle: () => current?.handle ?? null };
}

/**
 * Push to talk: holding Space opens the microphone gate. The release closes it wherever focus has
 * gone since (a text field, another window), and losing the window closes it too, so audio never
 * keeps flowing without the key held. keydown/keyup return true when they handled the key.
 */
export function createPushToTalk({ enabled, handle, onOpen = () => {} }) {
  let held = false; // this page opened the gate and has not seen the release yet
  const close = () => {
    if (!held) return false;
    held = false;
    if (enabled()) handle()?.setGate(false);
    return true;
  };
  return {
    keydown(e, typing) {
      if (e.code !== 'Space' || e.repeat || typing || !enabled() || !handle()) return false;
      held = true;
      onOpen();
      handle().setGate(true);
      return true;
    },
    keyup: (e) => e.code === 'Space' && close(),
    blur: close,
    /** Push to talk was switched on or off: the gate follows the switch, nothing is held. */
    reset() {
      held = false;
      handle()?.setGate(!enabled());
    },
  };
}

/** POST JSON and read the answer; a refused request (any non-2xx) throws with the server's reason. */
export async function postJson(url, body, { fetch: send = globalThis.fetch } = {}) {
  const res = await send(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? `${url} failed (${res.status})`);
  return data;
}
