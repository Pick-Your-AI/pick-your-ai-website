// Regression checks for reproducible findings from the PR review: unknown cache sizes, engine and
// session limits, offload-aware version choice, workloads, routes, hearing, the turn engine and the
// page lifecycles (microphone, push to talk, checked writes, long replies). No network, microphone
// or paid service: everything runs on the catalog and synthetic stand-ins.
//   node demo/voice-builder/review.check.mjs
import assert from 'node:assert/strict';
import { capacityOf, solve } from './capacity.js';
import { kvCacheGb } from './estimator.js';
import { deriveContext } from './providers.js';
import { engineOutcomes } from './canonical.js';
import { loadOf } from './load.js';
import { applyTurn, initialState } from './engine.js';
import { clean, learnCorrection, mergeDictionaries } from './hearing.js';
import { createMic, createPushToTalk, postJson } from './lifecycle.js';
import { splitSpeech, TTS_MAX_CHARS } from './tts.js';
import { startStt } from './stt.js';
import catalog from './catalog.json' with { type: 'json' };

let failed = 0;
async function check(name, fn) {
  try {
    await fn();
    console.log(`ok   ${name}`);
  } catch (error) {
    failed += 1;
    console.log(`FAIL ${name}\n     ${error.message}`);
  }
}
const set = (values) =>
  applyTurn(
    initialState(),
    Object.entries(values).map(([slot, value]) => ({ type: 'set', slot, value })),
  ).state;

await check('MLA cache: one compressed latent plus the RoPE key per layer and token', () => {
  const model = { kv: { layers: 61, mla: { kvLoraRank: 512, ropeHeadDim: 64 } } };
  const perTokenBytes = 61 * (512 + 64) * catalog.assumptions.kvBytesPerElement;
  assert.ok(Math.abs(kvCacheGb(model, 1000) - (perTokenBytes * 1000) / 1e9) < 1e-12);
  const q24t = catalog.models.find((m) => m.id === 'q24t');
  assert.ok(kvCacheGb(q24t, 32768) > 0, 'q24t cache size now known from its config.json');
});

await check('unknown cache size: no fit, no speed, for one session too', () => {
  const r = capacityOf({
    modelId: 'dsflash',
    hwId: 'rtxproserver',
    recipe: 'UD-Q2_K_XL',
    engineId: 'llamacpp',
    contextTokens: 262144,
  });
  assert.equal(r.fits, false);
  assert.equal(r.reasonCode, 'kv_unknown');
  assert.equal(r.perStreamTps, null);
  const c = deriveContext({ model: 'dsflash', hw: 'studiom5u' });
  assert.notEqual(c.fit, 'unified');
  assert.ok(!c.chosen || !c.chosen.usable);
  assert.equal(
    solve({ modelId: 'dsflash', contextTokens: 32768, concurrency: 1 }).reasonCode,
    'kv_unknown',
  );
});

await check('engine compatibility reads the contract rules (pass/fail/unknown)', () => {
  const vllm = catalog.engines.find((e) => e.id === 'vllm');
  const cuda = catalog.hardware.find((h) => h.id === 'desktop5090');
  assert.ok(engineOutcomes(vllm, 'safetensors', cuda).every((o) => o.outcome === 'pass'));
  assert.ok(engineOutcomes(vllm, 'nonsense', cuda).some((o) => o.outcome === 'fail'));
  assert.ok(engineOutcomes({ id: 'x' }, 'gguf', cuda).some((o) => o.outcome === 'unknown'));
});

await check('version chosen for an engine that cannot offload stays in GPU memory', () => {
  const r = capacityOf({ modelId: 'q35b', hwId: 'desktop5090', ram: 64, engineId: 'vllm' });
  assert.notEqual(r.reasonCode, 'no_offload');
});

await check('fastest preference: the quickest usable version, whatever its tag', () => {
  const s = set({ model: 'q35b', hw: 'desktop5090', ram: 64, precision: 'fastest' });
  assert.ok(deriveContext(s.values).chosen, 'a version was derived');
  assert.equal(s.values.recipe, 'UD-Q3_K_XL');
});

await check('reserved memory: suggested setups and the mix honour it', () => {
  const s = solve({ modelId: 'q35b', contextTokens: 32768, concurrency: 1, reserve: true });
  for (const x of s.slice(0, 10)) {
    const r = capacityOf({
      modelId: 'q35b',
      hwId: x.hwId,
      ram: x.ram,
      count: x.count,
      recipe: x.recipe,
      engineId: x.engineId,
      contextTokens: 32768,
      reserve: true,
    });
    assert.ok(r.fits, `${x.hwId} ${x.recipe} ${x.engineId}`);
  }
  const deps = [
    { modelId: 'q35b', recipe: 'oQ4', engineId: 'mlx', contextTokens: 32768, users: 2 },
    { modelId: 'mistral24', recipe: '8bit', engineId: 'mlx', contextTokens: 32768, users: 2 },
  ];
  const a = loadOf({ hwId: 'minim5pro', deployments: deps, findMaxUsers: false });
  const b = loadOf({ hwId: 'minim5pro', deployments: deps, findMaxUsers: false, reserve: true });
  assert.equal(b.machine.poolGb, a.machine.poolGb - catalog.assumptions.reserveGb);
});

await check('engine session limit: a one-at-a-time engine is not offered for 4 sessions', () => {
  const s = set({ model: 'q36', hw: 'm5max', recipe: '4bit', concurrency: 4, engine: 'lmstudio' });
  assert.notEqual(s.values.engine, 'lmstudio');
});

await check('load model: queued streams share one slot; replicas carry real users', () => {
  const one = {
    modelId: 'q36',
    recipe: '4bit',
    engineId: 'lmstudio',
    contextTokens: 32768,
    profile: { id: 'chat', promptTokens: 0, outputTokens: 500, thinkSeconds: 0 },
  };
  const a = loadOf({ hwId: 'm5max', deployments: [{ ...one, users: 1 }], findMaxUsers: false });
  const b = loadOf({ hwId: 'm5max', deployments: [{ ...one, users: 100 }], findMaxUsers: false });
  assert.ok(b.deployments[0].aggregateTps < a.deployments[0].aggregateTps * 1.05);
  const mlx = { ...one, engineId: 'mlx', contextTokens: 1024, users: 1 };
  const r = loadOf({ hwId: 'm5max', count: 8, deployments: [mlx], findMaxUsers: false });
  assert.ok(
    Math.abs(r.deployments[0].aggregateTps - r.deployments[0].perStreamTps.p50) /
      r.deployments[0].aggregateTps <
      0.1,
  );
  const big = {
    modelId: 'llama70',
    recipe: 'BF16',
    engineId: 'ollama',
    contextTokens: 32768,
    users: 1,
  };
  const small = {
    modelId: 'q9',
    recipe: 'Q4_K_M',
    engineId: 'ollama',
    contextTokens: 32768,
    users: 1,
  };
  assert.equal(
    loadOf({ hwId: 'minim5pro', deployments: [big, small], findMaxUsers: false }).fit,
    'no',
  );
});

await check('Phi-4 gets a context it can read', () => {
  const s = set({ model: 'phi4', hw: 'desktop5090', ram: 64, precision: 'best', ctx: 16384 });
  assert.equal(Number(s.values.ctx), 16384);
});

await check(
  "switching family drops the other family's model; a named model keeps its family",
  () => {
    let s = set({ model: 'q35b', hw: 'desktop5090', ram: 64 });
    const r = applyTurn(s, [{ type: 'set', slot: 'family', value: 'llama' }]);
    assert.equal(r.state.values.model, undefined);
    s = applyTurn(s, [
      { type: 'set', slot: 'family', value: 'llama' },
      { type: 'set', slot: 'model', value: 'llama70' },
    ]).state;
    assert.equal(s.values.model, 'llama70');
  },
);

await check(
  'routes: cached input priced at its own rate; over-limit and no-training filters',
  () => {
    const v = {
      route: 'hosted_weights',
      model: 'q36',
      requestsPerDay: 10000,
      inputTokens: 10000,
      outputTokens: 500,
      cachedShare: 0.9,
    };
    const all = deriveContext({ ...v, endpoint: 'coreweave:q36:hf' }).candidate;
    assert.equal(all.monthlyCost.amount, 258);
    assert.ok(all.monthlyCost.partial);
    assert.equal(
      deriveContext({ ...v, inputTokens: 1000000, endpoint: 'coreweave:q36:hf' }).candidate,
      null,
    );
    const nt = deriveContext({
      ...v,
      dataBoundary: 'no_training',
      endpoint: 'coreweave:q36:hf',
    }).candidate;
    assert.equal(nt.eligibility, 'not_confirmed');
  },
);

await check('annual plans: upfront bills every seat', () => {
  const c = deriveContext({ route: 'assistant_app', seats: 20, hostedPlan: 'claude-enterprise' });
  if (!c.candidate?.upfront) return; // plan not in this snapshot: nothing to compare
  assert.equal(c.candidate.upfront.amount, c.candidate.monthlyCost.amount * 12);
});

await check('hearing: a numeric answer survives the echo filter; dictionary learns locally', () => {
  const src = [{ text: 'How many machines would you like?', from: 0, window: 3 }];
  assert.equal(clean('four', { echoSources: src }).text, 'four');
  assert.equal(clean('4', { echoSources: src }).text, '4');
  const seed = { keyterms: ['Qwen'], replacements: [] };
  const frozen = JSON.stringify(seed);
  const local = learnCorrection(
    { keyterms: [], replacements: [] },
    { heard: 'chatter up', meant: 'Chat app' },
  );
  assert.equal(JSON.stringify(seed), frozen);
  assert.deepEqual(mergeDictionaries(seed, local).replacements, [
    { heard: ['chatter up'], meant: 'Chat app' },
  ]);
});

await check('hearing: a new correction replaces the old mapping of the same heard phrase', () => {
  let d = learnCorrection({ keyterms: [], replacements: [] }, { heard: 'lambda', meant: 'Llama' });
  d = learnCorrection(d, { heard: 'lambda', meant: 'LM Studio' });
  assert.deepEqual(d.replacements, [{ heard: ['lambda'], meant: 'LM Studio' }]);
});

await check('long replies are split into parts the server accepts', () => {
  const text = Array.from(
    { length: 40 },
    (_, i) => `Sentence number ${i} says something useful.`,
  ).join(' ');
  const parts = splitSpeech(text);
  assert.ok(parts.length > 1 && parts.every((p) => p.length <= TTS_MAX_CHARS));
  assert.equal(parts.join(' '), text);
});

await check('checked writes: non-2xx and network failures throw', async () => {
  const reply = (status) => async () => ({
    ok: status < 300,
    status,
    json: async () => ({ error: `e${status}` }),
  });
  assert.deepEqual(await postJson('/x', {}, { fetch: reply(200) }), { error: 'e200' });
  for (const s of [400, 413, 500]) await assert.rejects(postJson('/x', {}, { fetch: reply(s) }));
  await assert.rejects(
    postJson(
      '/x',
      {},
      {
        fetch: async () => {
          throw new Error('down');
        },
      },
    ),
  );
});

await check('mic: a second click while starting stops the late capture', async () => {
  let resolve;
  const handle = {
    stopped: 0,
    stop() {
      this.stopped += 1;
    },
  };
  const statuses = [];
  const mic = createMic({
    start: () => new Promise((r) => (resolve = r)),
    onStatus: (s) => statuses.push(s),
    onError: () => {},
  });
  const first = mic.toggle();
  mic.toggle();
  resolve(handle);
  await first;
  assert.equal(handle.stopped, 1);
  assert.equal(mic.handle(), null);
  assert.equal(statuses.at(-1), 'stopped');
});

await check('push to talk: release in a text field or leaving the window closes the gate', () => {
  const gates = [];
  const handle = { setGate: (g) => gates.push(g) };
  const ptt = createPushToTalk({ enabled: () => true, handle: () => handle });
  ptt.keydown({ code: 'Space' }, false);
  ptt.keyup({ code: 'Space' });
  ptt.keydown({ code: 'Space' }, false);
  ptt.blur();
  assert.deepEqual(gates, [true, false, true, false]);
});

// stt.js with synthetic browser parts: every startup failure releases what it acquired.
function stubs({ token = { ok: true }, worklet = null } = {}) {
  const log = { tracksStopped: 0, socketsClosed: 0, contextsClosed: 0, sockets: [] };
  globalThis.navigator ??= {};
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: {
      mediaDevices: {
        getUserMedia: async () => ({ getTracks: () => [{ stop: () => (log.tracksStopped += 1) }] }),
      },
    },
  });
  globalThis.fetch = async () => {
    if (token.reject) throw new Error('down');
    return {
      ok: token.ok,
      status: token.ok ? 200 : 503,
      json: async () =>
        token.badJson ? Promise.reject(new Error('json')) : { token: 't', model: 'm' },
    };
  };
  class WS {
    static OPEN = 1;
    static CONNECTING = 0;
    constructor() {
      this.readyState = 0;
      log.sockets.push(this);
    }
    close() {
      this.readyState = 3;
      log.socketsClosed += 1;
      this.onclose?.({ code: 1000, reason: '' });
    }
    send() {}
  }
  globalThis.WebSocket = WS;
  globalThis.AudioContext = class {
    state = 'running';
    audioWorklet = {
      addModule: async () => {
        if (worklet) await worklet(log);
      },
    };
    createMediaStreamSource() {
      return { connect: (n) => n };
    }
    createGain() {
      return { gain: {}, connect: (n) => n };
    }
    destination = {};
    async close() {
      this.state = 'closed';
      log.contextsClosed += 1;
    }
  };
  globalThis.AudioWorkletNode = class {
    port = {};
    connect(n) {
      return n;
    }
  };
  return log;
}
const sttOpts = () => ({ onPartial() {}, onCommitted() {}, onStatus() {}, onError() {} });

await check('stt: token, JSON and worklet failures release the microphone', async () => {
  for (const token of [{ reject: true }, { ok: true, badJson: true }, { ok: false }]) {
    const log = stubs({ token });
    await assert.rejects(startStt(sttOpts()));
    assert.equal(log.tracksStopped, 1, JSON.stringify(token));
  }
  const log = stubs({
    worklet: async () => {
      throw new Error('worklet');
    },
  });
  await assert.rejects(startStt(sttOpts()));
  assert.deepEqual([log.tracksStopped, log.socketsClosed, log.contextsClosed], [1, 1, 1]);
});

await check('stt: session_started during worklet load counts; socket close releases', async () => {
  const statuses = [];
  const log = stubs({
    worklet: async (l) => {
      l.sockets[0].readyState = 1;
      l.sockets[0].onmessage({ data: JSON.stringify({ message_type: 'session_started' }) });
    },
  });
  await startStt({ ...sttOpts(), onStatus: (s) => statuses.push(s) });
  assert.ok(statuses.includes('listening'));
  log.sockets[0].onclose({ code: 1006, reason: '' });
  assert.deepEqual([log.tracksStopped, log.contextsClosed], [1, 1]);
  assert.equal(statuses.at(-1), 'stopped');
});

console.log(failed ? `\n${failed} check(s) failed` : '\nall review checks passed');
process.exit(failed ? 1 : 0);
