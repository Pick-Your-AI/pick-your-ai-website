// Talk back: ElevenLabs text to speech through the local server (/api/tts), one utterance at a time.
// stop() cuts the voice immediately (barge-in). isEcho() tells whether the microphone is probably
// hearing the assistant's own voice, so it is not treated as the user talking.
const words = (s) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter(Boolean);
const trigrams = (w) => w.slice(2).map((_, i) => `${w[i]} ${w[i + 1]} ${w[i + 2]}`);

const ECHO_TAIL_MS = 2500; // the mic transcript of our own voice can arrive after playback ends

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

  function finish() {
    if (speaking) recent = { text: speaking, until: performance.now() + ECHO_TAIL_MS };
    speaking = '';
    onState('idle');
  }

  function stop() {
    controller?.abort();
    controller = null;
    audio.pause();
    release();
    if (speaking) finish();
  }

  audio.addEventListener('ended', () => {
    release();
    finish();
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

  return { say, stop, isEcho };
}
