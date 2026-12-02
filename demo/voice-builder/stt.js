// Live microphone → ElevenLabs realtime speech to text (Scribe), using a single-use token from the
// local server so the API key never reaches the browser.
// Protocol: wss://api.elevenlabs.io/v1/speech-to-text/realtime, input_audio_chunk messages in,
// partial_transcript / committed_transcript out. VAD commits a segment after a short silence.
const SAMPLE_RATE = 16000;

function toBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000)
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

export async function startStt({ onPartial, onCommitted, onStatus, onError }) {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: {
      channelCount: 1,
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
    },
  });
  const tokenRes = await fetch('/api/stt-token', { method: 'POST' });
  const token = await tokenRes.json();
  if (!tokenRes.ok) {
    stream.getTracks().forEach((t) => t.stop());
    throw new Error(token.error || `Token request failed (${tokenRes.status})`);
  }

  const params = new URLSearchParams({
    model_id: token.model,
    token: token.token,
    audio_format: 'pcm_16000',
    commit_strategy: 'vad',
    vad_silence_threshold_secs: '0.7',
    language_code: 'en',
  });
  const ws = new WebSocket(`wss://api.elevenlabs.io/v1/speech-to-text/realtime?${params}`);

  const ctx = new AudioContext();
  await ctx.audioWorklet.addModule('mic-worklet.js');
  const source = ctx.createMediaStreamSource(stream);
  const worklet = new AudioWorkletNode(ctx, 'pcm16-downsampler');
  const mute = ctx.createGain();
  mute.gain.value = 0; // keep the graph pulled without playing the mic back
  source.connect(worklet).connect(mute).connect(ctx.destination);

  let ready = false;
  let stopped = false;
  worklet.port.onmessage = (event) => {
    if (!ready || ws.readyState !== WebSocket.OPEN) return;
    ws.send(
      JSON.stringify({
        message_type: 'input_audio_chunk',
        audio_base_64: toBase64(event.data),
        commit: false,
        sample_rate: SAMPLE_RATE,
      }),
    );
  };

  ws.onopen = () => onStatus('connecting');
  ws.onmessage = (event) => {
    const msg = JSON.parse(event.data);
    if (msg.message_type === 'session_started') {
      ready = true;
      onStatus('listening');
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
    ready = false;
    if (!stopped)
      onError(
        `Speech-to-text connection closed (${event.code}${event.reason ? `: ${event.reason}` : ''})`,
      );
    onStatus('stopped');
  };

  return {
    stop() {
      stopped = true;
      ready = false;
      if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) ws.close();
      stream.getTracks().forEach((t) => t.stop());
      ctx.close();
    },
  };
}
