// Talk back: ElevenLabs text to speech through the local server (/api/tts), one utterance at a time.
// stop() cuts the voice immediately (barge-in). echoSources() says what the microphone may be hearing
// from the speakers right now, anchored at the current playback position, for hearing.js to drop.
// Ask it once when a speech segment starts: if nothing is playing then, the segment is not echo.
//
// Playback streams: where MediaSource takes mp3 (Chrome, Edge, Firefox) the audio starts with the
// first bytes while the rest downloads. Elsewhere (Safari, iOS), or when streaming fails before the
// audio starts, the whole mp3 is downloaded and then played.
const ECHO_TAIL_MS = 500; // a segment that starts this soon after playback ended may still be echo
const LATENCY_WORDS = 8; // the recognizer reports words some time after they were played
const MP3_BYTES_PER_SECOND = 64000 / 8; // server.mjs asks ElevenLabs for mp3_44100_64
const STREAMING = Boolean(globalThis.MediaSource?.isTypeSupported?.('audio/mpeg'));
const STREAM_START_MS = 2500; // no sound by then: fall back to the downloaded file

const timeout = (ms, message) =>
  new Promise((_, reject) => setTimeout(() => reject(new Error(message)), ms));

export function createVoice({ onState }) {
  const audio = new Audio();
  let controller = null;
  let speaking = '';
  let bytes = 0; // mp3 bytes received for the current utterance
  let recent = { text: '', until: 0 };
  let url = null;

  // While streaming, the element does not know the duration yet: estimate it from the bytes so far.
  function playedWords() {
    const words = speaking.split(/\s+/);
    const duration =
      audio.duration > 0 && Number.isFinite(audio.duration)
        ? audio.duration
        : bytes / MP3_BYTES_PER_SECOND;
    const progress = duration > 0 ? Math.min(1, audio.currentTime / duration) : 1;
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

  /** Plays `stream` through MediaSource; resolves once audio plays, the rest keeps streaming in. */
  async function playStreaming(stream) {
    const source = new MediaSource();
    url = URL.createObjectURL(source);
    audio.src = url;
    await Promise.race([
      new Promise((resolve) => source.addEventListener('sourceopen', resolve, { once: true })),
      timeout(STREAM_START_MS, 'MediaSource did not open'),
    ]);
    const buffer = source.addSourceBuffer('audio/mpeg');
    buffer.mode = 'sequence';
    const append = (chunk) =>
      new Promise((resolve, reject) => {
        const done = () => {
          buffer.removeEventListener('error', fail);
          resolve();
        };
        const fail = () => {
          buffer.removeEventListener('updateend', done);
          reject(new Error('Could not stream the speech'));
        };
        buffer.addEventListener('updateend', done, { once: true });
        buffer.addEventListener('error', fail, { once: true });
        buffer.appendBuffer(chunk);
      });
    const reader = stream.getReader();
    const pumped = (async () => {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        bytes += value.byteLength;
        await append(value);
      }
      if (source.readyState === 'open') source.endOfStream();
    })();
    const playing = audio.play();
    try {
      // Whichever comes first: sound, a streaming failure, or nothing for too long.
      await Promise.race([
        playing,
        pumped.then(() => playing),
        timeout(STREAM_START_MS, 'Streaming speech did not start'),
      ]);
    } catch (error) {
      playing.catch(() => {});
      pumped.catch(() => {});
      reader.cancel().catch(() => {});
      throw error;
    }
    // After the start, a broken or stopped stream just ends playback where the data ends.
    pumped.catch(() => {
      if (source.readyState === 'open') source.endOfStream();
    });
  }

  async function say(text) {
    stop();
    unplayed = '';
    if (!text) return null;
    const ctl = new AbortController();
    controller = ctl;
    speaking = text;
    bytes = 0;
    onState('thinking');
    // Timings in ms from the request: response headers, (when not streamed) the whole mp3
    // downloaded, audio playing; `at` is the performance.now() when playback started.
    const t0 = performance.now();
    const started = (timings) => {
      onState('speaking');
      const at = performance.now();
      return { ...timings, playing: at - t0, at };
    };
    try {
      const res = await fetch('/api/tts', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ text }),
        signal: ctl.signal,
      });
      const firstByte = performance.now() - t0;
      if (!res.ok)
        throw new Error((await res.json()).error ?? `Text to speech failed (${res.status})`);
      let body = res.body;
      if (STREAMING && body) {
        const [live, spare] = body.tee(); // `spare` keeps every byte for the fallback
        try {
          await playStreaming(live);
          spare.cancel().catch(() => {});
          return started({ firstByte, streamed: true });
        } catch (error) {
          if (ctl.signal.aborted) throw error;
          audio.pause();
          release();
          bytes = 0;
          body = spare;
        }
      }
      const blob = await new Response(body).blob();
      const downloaded = performance.now() - t0;
      bytes = blob.size;
      url = URL.createObjectURL(blob);
      audio.src = url;
      await audio.play();
      return started({ firstByte, downloaded, streamed: false });
    } catch (error) {
      if (error.name === 'AbortError' || ctl.signal.aborted) return null;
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

  return { say, stop, echoSources, unplayed: () => unplayed, streaming: STREAMING };
}
