// Talk back: ElevenLabs text to speech through the local server (/api/tts), one utterance at a time.
// stop() cuts the voice immediately (barge-in). echoSources() says what the microphone may be hearing
// from the speakers right now, anchored at the current playback position, for hearing.js to drop.
// Ask it once when a speech segment starts: if nothing is playing then, the segment is not echo.
const ECHO_TAIL_MS = 500; // a segment that starts this soon after playback ended may still be echo
const LATENCY_WORDS = 8; // the recognizer reports words some time after they were played

export function createVoice({ onState }) {
  const audio = new Audio();
  let controller = null;
  let speaking = '';
  let recent = { text: '', until: 0 };
  let url = null;

  function release() {
    if (url) URL.revokeObjectURL(url);
    url = null;
  }

  function finish(text) {
    if (text) recent = { text, until: performance.now() + ECHO_TAIL_MS };
    speaking = '';
    onState('idle');
  }

  function stop() {
    controller?.abort();
    controller = null;
    const heardSoFar = speaking && !audio.paused ? played() : '';
    audio.pause();
    release();
    if (speaking) finish(heardSoFar);
  }

  audio.addEventListener('ended', () => {
    const text = speaking;
    release();
    finish(text);
  });

  async function say(text) {
    stop();
    if (!text) return;
    controller = new AbortController();
    speaking = text;
    onState('thinking');
    try {
      const res = await fetch('/api/tts', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ text }),
        signal: controller.signal,
      });
      if (!res.ok)
        throw new Error((await res.json()).error ?? `Text to speech failed (${res.status})`);
      const blob = await res.blob();
      url = URL.createObjectURL(blob);
      audio.src = url;
      await audio.play();
      onState('speaking');
    } catch (error) {
      if (error.name === 'AbortError') return;
      speaking = '';
      onState('idle');
      throw error;
    }
  }

  // Echo = the transcript repeats long runs of what we are saying. Shared words alone are not echo:
  // people answer "What hardware?" with the option's own words ("an RTX 5090").
  // Returns null when too short to tell.
  function isEcho(heard) {
    const source = speaking || (performance.now() < recent.until ? recent.text : '');
    if (!source) return false;
    const h = trigrams(words(heard));
    if (h.length < 2) return null;
    const spoken = new Set(trigrams(words(source)));
    return h.filter((t) => spoken.has(t)).length / h.length >= 0.6;
  }

  return { say, stop, echoSources };
}
