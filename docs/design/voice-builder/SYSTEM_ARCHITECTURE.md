# Voice builder: system architecture

How the local voice demo (`demo/voice-builder/`) is put together: which parts run where, which external services it calls, what data leaves the machine, and where state lives. For the slot engine's internals (schema, conditions, estimator, scaling limits) see [PICKER_ARCHITECTURE.md](PICKER_ARCHITECTURE.md); for conversation behaviour see [INTERACTION_MODEL.md](INTERACTION_MODEL.md); for where catalog facts come from see [DATA_SOURCES.md](DATA_SOURCES.md).

**Scope.** This is a local demo, not part of the production site. Nothing under `demo/` is built into `dist/`, and the static production host is unaffected. The demo needs a small Node server only because the speech and interpretation services require API keys.

## 1. Systems at a glance

![Voice builder system architecture: browser, local server, local disk, external services and offline data sources, with numbered flows](system-architecture.svg)

| Zone                | Runs                                         | Owns                                                                                                                 |
| ------------------- | -------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| Browser             | All conversation logic, as static ES modules | Turn loop, Jev questions, state, narration, the build figure, option rail and voice band, audio capture and playback |
| Local server        | `server.mjs` (Node), `127.0.0.1:5180` only   | Static files, the API keys, three proxied calls, writing recordings and the dictionary                               |
| Local disk          | Files next to the demo                       | `.env` (keys), `dictionary.json`, `sessions/*.jsonl` recordings                                                      |
| External (internet) | ElevenLabs, TypeSafe, Tailscale              | Speech to text, interpretation, text to speech, tailnet HTTPS                                                        |
| Offline sources     | Not called at runtime                        | Facts curated into `catalog.json` (Hugging Face, vendor spec pages, engine documentation)                            |

## 2. One spoken turn

![One spoken turn: speak, hear, clean, ask, interpret, resolve, apply, answer](turn-pipeline.svg)

1. **Speak.** `mic-worklet.js` (an AudioWorklet) downsamples the microphone to 16 kHz PCM16. The browser's echo cancellation and noise suppression are on; push-to-talk (hold Space) sends silence unless the key is held.
2. **Hear.** `stt.js` streams the audio to ElevenLabs realtime speech to text (`scribe_v2_realtime`) over a WebSocket opened with a single-use token. Recognizer hints (`keyterms`) come from the dictionary and the catalog. Partial transcripts arrive while the user talks; voice activity detection commits a segment after 0.7 s of silence.
3. **Clean.** `hearing.js` drops what the microphone picked up from the assistant's own voice (echo), filler, and applies "heard → meant" replacements.
4. **Ask.** `engine.js` builds one Jev request: the utterance, the labels on screen and the decided steps, plus about 30 multiple-choice questions generated from `schema.json` and the options in `catalog.json`. Requests over the token budget are routed first: a small Jev call picks the relevant steps, then the full request asks only about those.
5. **Interpret.** The request goes through `POST /api/decide` to TypeSafe Jev (`/v1/systemone`), which returns a probability for every option of every question.
6. **Resolve.** Thresholds and generic conflict rules turn the answers into actions (`set`, `inspect`, `compare`, `clarify`, `list`, `voice`, …). Unsure readings become "Did you mean …?" instead of a guess.
7. **Apply.** `applyTurn` sets values, runs side effects (e.g. hardware implies on-premise hosting), derives the version from a precision preference, invalidates steps that no longer apply and keeps an undo history.
8. **Answer.** `narrate` composes the reply from `phrasebook.json` templates (no generated text). The build figure (`bench.js`) adds or moves parts, the option rail (`rail.js`) shows the next question's options, the voice band (`orb.js`) shows the reply, and `tts.js` speaks it through `POST /api/tts`.

Partial transcripts run steps 3–6 as a preview only: matching options are highlighted, nothing changes. Clicks skip steps 1–6, because a tile in the rail or a bay of the figure is already an action (`set:…`, `focus:…`).

## 3. Browser modules

| Module                                           | Role                                                                                                                                                                                                                                                            |
| ------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `index.html`                                     | One dark playground: build figure, option rail, voice band, input row, diagnostics drawer                                                                                                                                                                       |
| `app.js`                                         | Turn loop: partial previews, final turns, recording, dictionary form, voice state ("stop" / "go on")                                                                                                                                                            |
| `mic-worklet.js`, `stt.js`                       | Audio capture and the realtime speech-to-text client; one idempotent release of microphone, socket and audio context on every failure, close or stop                                                                                                            |
| `lifecycle.js`                                   | The talk button's single capture (Stop also cancels a start in progress), the push-to-talk gate (closed on release anywhere and on window blur), and checked writes (`postJson`: non-2xx throws)                                                                |
| `canonical.js`                                   | Evaluates the research contract's engine rules from `contracts/v1/baseline/core-ruleset.json` (served read-only by `server.mjs`) with pass / fail / unknown outcomes                                                                                            |
| `hearing.js`                                     | Transcript clean-up, echo filter, dictionary replacements, recognizer keyterms, merging the learned dictionary over the reviewed seed                                                                                                                           |
| `engine.js`                                      | Jev request building, answer resolution, `applyTurn`, `narrate`, `viewModel`                                                                                                                                                                                    |
| `domain.js`, `expressions.js`, `template.js`     | Slots from `schema.json`; conditions in the contract's rule-expression format; templated wording                                                                                                                                                                |
| `providers.js`, `estimator.js`                   | Options from `catalog.json`; fit, memory placement and tokens-per-second estimates; suggested builds; route candidates (`c.shortlist`, `c.candidate`) from `offers.js`                                                                                          |
| `offers.js`, `offers/*.json`                     | Dated shopping records for the non-local routes: US assistant-app plans, API price sheets, open-model endpoints, GPU rentals; each number with its source and check date                                                                                        |
| `bench.js`, `bench/build.js`, `bench/iso-kit.js` | Isometric build figure: parts per decided step, clickable bays (`focus:<slot>`), parts fly in from the rail, hover captions with the memory split                                                                                                               |
| `rail.js`                                        | Option rail: the open question's options as drawn tiles, details on demand, Remove/Close for a revisited step                                                                                                                                                   |
| `orb.js`                                         | Voice band: reply and live transcript over a rainbow glow that follows the mic (listening) and the reply audio (speaking)                                                                                                                                       |
| `metrics.js`                                     | How many open questions the screen planner shows at once                                                                                                                                                                                                        |
| `capacity.js`                                    | Capacity model: sessions that fit, per-session and total tok/s by context and concurrency, scale-out, power, electricity, list price; `solve()` for requirements                                                                                                |
| `load.js`                                        | Multi-model load model: several models with their own users on one machine (or replicas): streams p50/p95/p99, shared-bandwidth tok/s, memory, swapping, max users ([LOAD_MODEL.md](LOAD_MODEL.md))                                                             |
| `gauge.js`, `capacity-map.js`                    | Speedometer (per-session tok/s, total, memory) and the capacity map (context × sessions, cells banded by tok/s, memory limit)                                                                                                                                   |
| `lab.js`                                         | Beside the speedometer: how the speed is worked out (term by term, with sources and the measured run), what-if sliders that preview on the gauge and map until applied, untested launch commands, a link and JSON of the build; the peak-load card on the bench |
| `datasheet.js`                                   | Printable build data sheet (A4, Letter, square): views, specifications marked est./source, block diagram, key features, sources and assumptions                                                                                                                 |
| `tts.js`                                         | Plays replies, stops on barge-in, remembers what was cut off for "go on"                                                                                                                                                                                        |
| `schema.json`, `phrasebook.json`, `catalog.json` | The domain as data: steps and rules, all wording, the catalog with sources                                                                                                                                                                                      |

The engine is generic: changing the domain means editing the JSON files, not the code.

**Several models on one machine.** `group.js` makes a group of slots repeatable (`schema.json` `groups`): member 0 keeps the plain slot ids, member k stores `model@1`, `users@1`, …, and `state.dep` names the member the conversation is about. The engine works on that member's projection, so every rule is the same for one model or several; history frames, undo and recordings keep the whole map. `providers.js` derives `c.members` always and, once there is a mix (more than one model, or users stated), `c.deployments` (one entry per model: `key` `d0`…, `index`, `model`, `chosen`, `engine`, `contextTokens`, `users`, `profile`, `result`, `resident`) and `c.mix` (the `load.js` result, memoised per input). `engine.context()` is the member in view; `engine.buildContext()` is member 0 with every member listed, which the figure, overview and comparison read.

**Routes.** `schema.json` `route` (app, model API, hosted open model, rented GPU, own computer) parks the local steps on the other routes (`routes` on a slot); `domain.js` derives nothing from parked answers and keeps them for a switch back. `providers.js` turns `offers.js` records into candidates (2–3 per route, brand-neutral order, cost at the stated scenario, sources per number, `affiliate: null`) and `domain.js` adds their words from the phrasebook (cost, where the words go, why). Views read `c.route`, `c.market`, `c.scenario`, `c.shortlist`, `c.candidate` and `c.routeTops`; no offer data leaves the browser, and no vendor is called at runtime.

## 4. Local server (`server.mjs`)

Listens on `127.0.0.1:5180` only (`npm run demo:voice`). Reads keys from `.env` at start.

| Endpoint               | Purpose                                                          | Upstream                                                     |
| ---------------------- | ---------------------------------------------------------------- | ------------------------------------------------------------ |
| `GET /`                | Static files of `demo/voice-builder/`                            | —                                                            |
| `GET /api/config`      | Which services have keys, and the model names                    | —                                                            |
| `GET /api/dictionary`  | Keyterms and "heard → meant" replacements                        | `dictionary.json`                                            |
| `POST /api/stt-token`  | Single-use token for the speech-to-text WebSocket                | ElevenLabs `/v1/single-use-token/realtime_scribe`            |
| `POST /api/decide`     | Forwards `{ state, questions }` to Jev, adds the round-trip time | TypeSafe `/v1/systemone` (`JEV_MODEL`, default `jev-latest`) |
| `POST /api/tts`        | Text (1–1000 characters) to streamed mp3                         | ElevenLabs `/v1/text-to-speech/{voice}/stream` (Flash v2.5)  |
| `POST /api/trace`      | Appends one JSON line per turn or correction                     | `sessions/<session>.jsonl`                                   |
| `POST /api/dictionary` | Adds a "heard → meant" pair from the page                        | `dictionary.local.json` (gitignored; the seed is read-only)  |

Every POST passes a same-origin check: the `Origin` header must match `Host`, or `X-Forwarded-Host` when the page comes through `tailscale serve`. Other sites cannot drive the proxy from a visitor's browser.

## 5. External services

| Service                         | Used for                                | Called by           | Auth                             | Data sent                                                 |
| ------------------------------- | --------------------------------------- | ------------------- | -------------------------------- | --------------------------------------------------------- |
| ElevenLabs realtime STT         | Live transcripts                        | Browser (WebSocket) | Single-use token from the server | Microphone audio (16 kHz PCM16), keyterms                 |
| ElevenLabs single-use token API | Minting that token                      | Server              | `ELEVENLABS_API_KEY`             | —                                                         |
| ElevenLabs text to speech       | Speaking replies                        | Server              | `ELEVENLABS_API_KEY`             | Reply text                                                |
| TypeSafe Jev                    | Interpreting each utterance             | Server, `eval.mjs`  | `TYPESAFE_API_KEY`               | Utterance, labels on screen, decided steps, the questions |
| Tailscale (`tailscale serve`)   | HTTPS access from phones on the tailnet | —                   | Tailnet membership               | Proxies the whole page; not exposed to the internet       |

Tailnet access is optional: `tailscale serve --bg --https=5180 http://127.0.0.1:5180` exposes it, `tailscale serve --https=5180 off` removes it.

## 6. Data and storage

| Data                     | Where                                            | In git | Notes                                                                                                  |
| ------------------------ | ------------------------------------------------ | ------ | ------------------------------------------------------------------------------------------------------ |
| API keys                 | `.env` (repo root)                               | No     | `.env.example` lists the names with empty values                                                       |
| Catalog, schema, wording | `catalog.json`, `schema.json`, `phrasebook.json` | Yes    | Imported by the browser as JSON modules                                                                |
| Route offers             | `offers/*.json` (via `offers.js`)                | Yes    | Demo-only snapshots (US), field-level sources and check dates                                          |
| Dictionary (seed)        | `dictionary.json`                                | Yes    | Reviewed shared seed, read-only for the server; entries are promoted into it by a reviewed manual edit |
| Dictionary (learned)     | `dictionary.local.json`                          | No     | "Heard → meant" pairs saved on this machine (may hold personal speech); merged over the seed when read |
| Session recordings       | `sessions/*.jsonl`                               | No     | Speech transcripts, Jev answers, before/after state per turn                                           |
| Review labels            | `sessions/review-labels.jsonl`                   | No     | Expected outcomes for replay evaluation                                                                |
| Listener profile         | Browser `localStorage`                           | —      | Only "read the options aloud"; nothing else is kept between visits                                     |

## 7. Security and privacy

- Keys stay on the server. The browser never receives them; the only token it sees is single-use and only opens one speech-to-text session.
- The server binds to loopback; remote access goes through Tailscale, which keeps it inside the tailnet.
- Recordings contain what people said and are gitignored. They are the raw material for evaluation, so delete them before sharing a machine or a checkout.
- Audio goes to ElevenLabs and text to TypeSafe. Anyone demoing it should know that their speech leaves the machine.

## 8. Development tooling

- `npm run demo:voice` starts the server.
- `npm run demo:voice:eval` (`eval.mjs`) replays every recorded turn through the current hearing layer, engine and Jev, and scores the result against review labels or what the UI did. It calls Jev directly with the key from `.env`. Run it after changing `schema.json`, `phrasebook.json`, `catalog.json`, `engine.js`, `hearing.js` or `dictionary.json`.
- The repo's own checks (`format:check`, `lint`, `typecheck`, `test`, `build`, `test:e2e`) cover `demo/` only through formatting and linting; the production build ignores it.
- `npm run demo:voice:timings` (`timings.mjs`) prints p50/p90/max per stage of a spoken turn from the recordings.

## 9. Latency

Every spoken or typed turn records a `timing` line next to the turn, and the page shows the last turn under the Jev line ("Last turn: … ms from end of speech to voice · …"). The end of speech is the last microphone chunk above −40 dBFS (`stt.js`); the last partial transcript is not used for it, because it arrives 0.7–1.2 s after the words.

Measured on 2026-12-02 (local PC, home connection, Chrome). Speech to text: five sentences synthesised as 16 kHz PCM and streamed in real time with the demo's settings. The rest: typed turns in the live page, before and after streamed playback.

| Stage                                   | Measured        | Notes                                                                                |
| --------------------------------------- | --------------- | ------------------------------------------------------------------------------------ |
| End of speech → final transcript        | 1,093–1,357 ms  | 0.7 s of this is the silence the recognizer waits for (`vad_silence_threshold_secs`) |
| End of speech → last partial transcript | 736–1,158 ms    | why partials only preview                                                            |
| Jev, browser round trip                 | 245–283 ms      | mostly at TypeSafe; p50 159 ms, p90 242 ms over 100 earlier recorded turns           |
| Local work (engine, narration, render)  | 23–41 ms        |                                                                                      |
| Text to speech, streamed (Chrome)       | 240–303 ms      | plays from the first bytes (first byte after 224–278 ms)                             |
| Text to speech, whole file (Safari)     | 326–697 ms      | waits for the whole mp3; measured before streaming was added                         |
| **Typed: send → voice, streamed**       | **554–573 ms**  | was 607–995 ms with whole-file playback                                              |
| **Spoken: end of speech → voice** (sum) | **≈ 1.6–2.0 s** | final transcript + Jev + local + streamed speech                                     |

Playback streams through MediaSource where it takes mp3 (Chrome, Edge, Firefox). Safari and iOS, or a stream that fails or stays silent for 2.5 s before the sound starts, fall back to downloading the whole mp3 (a copy of the stream is kept for that). The largest remaining wait is the recognizer's silence wait: a shorter `vad_silence_threshold_secs` answers sooner but cuts people off mid-pause.

## 10. Known limits

- Speech that overlaps the assistant's own voice can be dropped as echo; headphones or push-to-talk avoid it.
- Fit, memory and speed are formula estimates (labelled "est."), and decode speed is a memory-bandwidth upper bound that reads high for mixture-of-experts models.
- Interpretation depends on a paid external service per utterance; offline use is not possible.
- Team, compliance, on-prem and facility records are a dated US snapshot (`offers/`). The demo words certifications and agreements as "vendor states" and never as approval. It never asks for records; a typed guard question (`conversation.guards`) answers pasted records with a line saying not to share them. Turns are still recorded locally, as with any utterance.
