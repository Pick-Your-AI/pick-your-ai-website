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

  function playedWords() {
    const words = speaking.split(/\s+/);
    const progress =
      audio.duration > 0 && Number.isFinite(audio.duration)
        ? audio.currentTime / audio.duration
        : 1;
    return Math.ceil(progress * words.length);
  }

  function played() {
    return speaking.split(/\s+/).slice(0, playedWords()).join(' ');
  }

  function release() {
    if (url) URL.revokeObjectURL(url);
    url = null;
  }

  function finish(text) {
    if (text) recent = { text, until: performance.now() + ECHO_TAIL_MS };
    speaking = '';
    onState('idle');
  }

  // What a stop() cut off, from the start of the sentence being spoken: "go on" resumes there.
  let unplayed = '';

  function rest() {
    const words = speaking.split(/\s+/);
    let from = audio.paused ? 0 : Math.max(0, playedWords() - 1);
    while (from > 0 && !/[.!?]$/.test(words[from - 1])) from -= 1;
    return words.slice(from).join(' ');
  }

  function stop() {
    controller?.abort();
    controller = null;
    const heardSoFar = speaking && !audio.paused ? played() : '';
    if (speaking) unplayed = rest();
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
    unplayed = '';
    if (!text) return;
    controller = new AbortController();
    speaking = text;
    onState('thinking');
    // Timings in ms from the request: response headers, whole mp3 downloaded, audio playing; `at`
    // is the performance.now() when playback started.
    const t0 = performance.now();
    try {
      const res = await fetch('/api/tts', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ text }),
        signal: controller.signal,
      });
      const firstByte = performance.now() - t0;
      if (!res.ok)
        throw new Error((await res.json()).error ?? `Text to speech failed (${res.status})`);
      const blob = await res.blob();
      const downloaded = performance.now() - t0;
      url = URL.createObjectURL(blob);
      audio.src = url;
      await audio.play();
      onState('speaking');
      const at = performance.now();
      return { firstByte, downloaded, playing: at - t0, at };
    } catch (error) {
      if (error.name === 'AbortError') return null;
      speaking = '';
      onState('idle');
      throw error;
    }
  }

  function echoSources() {
    const out = [];
    if (speaking && !audio.paused)
      out.push({
        text: speaking,
        from: Math.max(0, playedWords() - LATENCY_WORDS),
        window: LATENCY_WORDS + 4,
      });
    if (performance.now() < recent.until && recent.text) {
      const n = recent.text.split(/\s+/).length;
      out.push({
        text: recent.text,
        from: Math.max(0, n - LATENCY_WORDS - 4),
        window: LATENCY_WORDS + 4,
      });
    }
    return out;
  }

  return { say, stop, echoSources, unplayed: () => unplayed };
}
