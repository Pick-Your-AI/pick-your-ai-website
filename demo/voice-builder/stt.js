// Live microphone → ElevenLabs realtime speech to text (Scribe), using a single-use token from the
// local server so the API key never reaches the browser.
// Protocol: wss://api.elevenlabs.io/v1/speech-to-text/realtime, input_audio_chunk messages in,
// partial_transcript / committed_transcript out. VAD commits a segment after a short silence.
//
// Noise handling, in order:
//   browser: echo cancellation, noise suppression, auto gain (getUserMedia constraints)
//   ElevenLabs: filter_background_audio (VAD tuned to ignore nearby conversations and ambient noise),
//               min_speech_duration_ms (ignore short blips), keyterms (bias toward our vocabulary)
//   push to talk: setGate(false) sends silence, so nothing reaches the recognizer unless the key is held
const SAMPLE_RATE = 16000;
const VAD = {
  vad_silence_threshold_secs: '0.7',
  min_speech_duration_ms: '250',
};

function toBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000)
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

const VOICE_LEVEL = 0.01; // RMS of a 16-bit chunk, about -40 dBFS
function rms(buffer) {
  const s = new Int16Array(buffer);
  let e = 0;
  for (const v of s) e += (v / 32768) ** 2;
  return Math.sqrt(e / Math.max(1, s.length));
}

// An RMS (0..1 of full scale) as a 0..1 loudness for animation: -50 dBFS → 0, -8 dBFS → 1.
export function levelOf(value) {
  if (!(value > 0)) return 0;
  return Math.min(1, Math.max(0, (20 * Math.log10(value) + 50) / 42));
}

/**
 * Start listening: microphone, a single-use token, the realtime socket and the audio graph.
 * Resolves with { setGate, stop } once all are up. Whatever was acquired is released exactly once,
 * however it ends: a startup step failing (permission, token, socket, worklet), the socket closing,
 * or stop().
 */
export async function startStt({
  onPartial,
  onCommitted,
  onStatus,
  onError,
  keyterms = [],
  gated = false,
  onVoice = () => {}, // called with performance.now() for each chunk above the voice level
  onLevel = () => {}, // called with the RMS (0..1) of each 100 ms chunk, 0 while gated
}) {
  let stream = null;
  let ws = null;
  let ctx = null;
  let ready = false;
  let ended = false; // stop() was called or the socket closed: nothing more is sent or reported
  let open = !gated;
  let released = false;
  const release = () => {
    if (released) return;
    released = true;
    ready = false;
    if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING))
      ws.close();
    stream?.getTracks().forEach((t) => t.stop());
    if (ctx && ctx.state !== 'closed') ctx.close().catch(() => {});
    onLevel(0);
  };

  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        channelCount: 1,
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
    });
    const tokenRes = await fetch('/api/stt-token', { method: 'POST' });
    const token = await tokenRes.json().catch(() => ({}));
    if (!tokenRes.ok || !token.token)
      throw new Error(token.error || `Token request failed (${tokenRes.status})`);

    const params = new URLSearchParams({
      model_id: token.model,
      token: token.token,
      audio_format: 'pcm_16000',
      commit_strategy: 'vad',
      language_code: 'en',
      filter_background_audio: 'true',
      ...VAD,
    });
    for (const term of keyterms) params.append('keyterms', term); // repeated query parameter
    ws = new WebSocket(`wss://api.elevenlabs.io/v1/speech-to-text/realtime?${params}`);
    // Handlers before any wait: the session can start while the audio graph below still loads.
    ws.onopen = () => onStatus('connecting');
    ws.onmessage = (event) => {
      if (ended) return;
      const msg = JSON.parse(event.data);
      if (msg.message_type === 'session_started') {
        ready = true;
        onStatus(open ? 'listening' : 'gated');
      } else if (msg.message_type === 'partial_transcript') {
        onPartial(msg.text ?? '');
      } else if (msg.message_type === 'committed_transcript') {
        onCommitted(msg.text ?? '');
      } else if (/error/i.test(msg.message_type ?? '')) {
        onError(`${msg.message_type}: ${msg.error ?? msg.message ?? 'unknown error'}`);
      }
    };
    ws.onerror = () => onError('Speech-to-text connection error');
    ws.onclose = (event) => {
      const unexpected = !ended;
      ended = true;
      release();
      if (unexpected)
        onError(
          `Speech-to-text connection closed (${event.code}${event.reason ? `: ${event.reason}` : ''})`,
        );
      onStatus('stopped');
    };

    ctx = new AudioContext();
    await ctx.audioWorklet.addModule('mic-worklet.js');
    if (ended) throw new Error('Speech-to-text connection closed while the microphone started');
    const source = ctx.createMediaStreamSource(stream);
    const worklet = new AudioWorkletNode(ctx, 'pcm16-downsampler');
    const mute = ctx.createGain();
    mute.gain.value = 0; // keep the graph pulled without playing the mic back
    source.connect(worklet).connect(mute).connect(ctx.destination);
    worklet.port.onmessage = (event) => {
      const level = open ? rms(event.data) : 0;
      onLevel(level);
      if (!ready || ws.readyState !== WebSocket.OPEN) return;
      // While the push-to-talk gate is closed, send silence so VAD still commits the last segment.
      const pcm = open ? event.data : new ArrayBuffer(event.data.byteLength);
      // Timing only: the last chunk above -40 dBFS marks the end of speech far better than the last
      // partial transcript, which arrives 0.7–1.2 s after the words were said.
      if (level > VOICE_LEVEL) onVoice(performance.now());
      ws.send(
        JSON.stringify({
          message_type: 'input_audio_chunk',
          audio_base_64: toBase64(pcm),
          commit: false,
          sample_rate: SAMPLE_RATE,
        }),
      );
    };
  } catch (error) {
    ended = true;
    release();
    throw error;
  }

  return {
    setGate(next) {
      open = next;
      if (ready) onStatus(open ? 'listening' : 'gated');
    },
    stop() {
      ended = true;
      release();
    },
  };
}
