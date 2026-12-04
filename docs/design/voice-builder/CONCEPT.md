# Voice builder concept ("AI-native Pick Your AI")

Status: **concept, not started.** Decisions so far are in [Decisions](#decisions-2026-12-01); they override earlier sections where they conflict. Nothing here changes the research contract, the ops-owned files, or the static-hosting rule yet.

## 1. Goal

An interactive "PCPartPicker for AI" that you can talk to. The user speaks, and while they speak the screen updates: a constantly evolving grid of cute, rounded SVG "parts" (models, GPUs, engines, hosting, data…). Every part can be clicked, hovered, and combined. Speech and clicks do the same thing.

Inspiration: a voice-ordering demo (coffee shop) in which speech turns into small edits to an order ("make that one iced", "get rid of the latte"). Each drink is a picture chosen from a few settings, with a row of setting icons underneath.

| Coffee demo                        | Pick Your AI                                                                                  |
| ---------------------------------- | --------------------------------------------------------------------------------------------- |
| Order                              | `BuildSnapshot`                                                                               |
| Drink                              | Selection (one of the 29 contract component kinds)                                            |
| Size / shots / milk / iced         | Selection `settings` + catalog `spec` (`device_count`, `vram_gb`, precision, deployment mode) |
| "add / make that one / get rid of" | Existing build operations: Add / Replace / Configure / Remove                                 |
| _(nothing)_                        | **Compatibility result per card: pass / fail / unknown.** This is our advantage.              |

## 2. Storyboard

![Storyboard: four frames of a spoken session](storyboard.svg)

Animated version of the local-hardware scenario (§11, DATA_SOURCES.md §6–6b): open [storyboard.html](storyboard.html) in a browser. It plays a transcript and updates the screen as the words arrive; Prev / Play / Next and stage buttons control it, model cards show their facts on hover or focus, and `storyboard.html#stage=3` opens a given stage directly.

Example session:

1. _"I want to run the new Qwen model at home."_ Qwen model cards appear on the right. Hovering a card slides in a tooltip of facts (release date, size, license, and per-task quality scores from licensed sources: Epoch AI, LMArena, vendor claims labelled). "At home" is recorded as a dashed, unconfirmed on-prem hint.
2. _"The reason why I want to use this model is for post-training our proprietary company data."_ The model, the post-training workload and proprietary data move left. The right shows _Where will it run?_ with two interactive SVGs: cloud and on-premise.
3. _"On-premise."_ (or a click). GPU candidates appear with fit results, plus the next open topics: training method, quantization, engine.
4. The user picks GPUs, an engine, and a quantization. Once no open questions remain, the build is complete, with the evaluator's results.

Card names in the storyboard are placeholders. No Qwen model records exist in the catalog yet.

## 3. Screen model

- **Left: decided.** Every card is a real contract selection. Things that were only implied ("at home") stay dashed until confirmed.
- **Right: open.** Suggestions and questions, **computed by code from the contract, not invented by a model**:
  - component kinds the current selections need but do not have yet (`baseline/core-dependency-graph.json` + activation rules);
  - every `unknown` from the compatibility evaluator.
- **Done** means: no required kind is missing and no unknown is left that the user can resolve. The list is finite, so the conversation ends.
- **Everything is interactive.** Saying "on-premise" and clicking the On-premise card produce the same build operation.

## 4. Pipeline: one spoken turn

```mermaid
sequenceDiagram
  participant Mic
  participant STT as Speech-to-text (in browser)
  participant Ctl as Turn controller
  participant Px as /decide proxy
  participant Jev
  participant UI
  Mic->>STT: audio frames
  STT-->>Ctl: partial words
  Ctl->>UI: highlight cards whose names match (no model)
  STT-->>Ctl: end of phrase
  Ctl->>Px: conversation state + typed questions
  Px->>Jev: same + API key
  Jev-->>Px: answers + probabilities
  Px-->>Ctl: answers
  Ctl->>UI: confident answers go to the build, unsure ones become suggestions
```

Two speeds:

- **While words arrive:** the transcript is matched against catalog names and aliases. Instant, no model.
- **At the end of each phrase:** one request to Jev. TypeSafe's docs say "most calls complete in about 100 ms", and adding more questions "barely changes the response time".

Speech-to-text runs **in the browser** (e.g. Moonshine via WebAssembly/WebGPU), so audio never leaves the device.

The voice output is the same operation the builder already uses (`BuilderProvider.apply`), so saving, history, re-checking and the evaluator are reused unchanged. Planned as a new lazy-loaded route (working name `/talk`).

## 5. Decision model: Jev (TypeSafe)

Jev is TypeSafe's "System One" decision model. It takes a state (text, JSON, images) plus typed questions and returns typed answers with probabilities. It **picks from options we supply; it never writes prose.** So every word on screen comes from the catalog, the contract, or a sourced dataset (see DATA_SOURCES.md). This fits the no-fabrication rule.

Question types: Choice (one option, up to 255 options), Score (5 levels), Noul (yes/no probability), Box (image region; not used here).

Questions asked in every turn, in one request:

| Question                                  | Type            | Options come from                                                    | What it drives                     |
| ----------------------------------------- | --------------- | -------------------------------------------------------------------- | ---------------------------------- |
| What is the user doing?                   | Choice          | add / answer an open question / replace / remove / ask about / other | Which build operation runs         |
| Which kind of component?                  | Choice          | The 29 contract kinds, plus none                                     | Which grid appears                 |
| Which item?                               | Choice          | ≤255 catalog items, pre-filtered by name match                       | The card                           |
| Answer to each open card                  | Choice per card | That card's options + "not answered"                                 | Cards moving right → left          |
| Workload                                  | Choice          | Contract `workload_type` values                                      | Opens the post-training kinds (T5) |
| Is the user correcting an earlier choice? | Noul            | —                                                                    | Replace vs add                     |
| AI literacy                               | Score           | Rubric in §6                                                         | Detail level                       |

Confidence rule: high → apply to the build; middling → dashed "did you mean…" on the right; low → ignore. Thresholds to be tuned.

## 6. AI-literacy scale

Inferred from the words the user uses. Re-asked every turn and smoothed.

| Level          | What we hear                       | How the UI adapts                                                    |
| -------------- | ---------------------------------- | -------------------------------------------------------------------- |
| 1 Curious      | "AI that runs at home"             | Plain words, pictures, two-way questions, ready-made starting builds |
| 2 User         | Model names, "cloud"               | Model families, simple tradeoffs                                     |
| 3 Builder      | "post-training", "VRAM", "API"     | Specs on hover, GPU fit checks                                       |
| 4 Practitioner | "LoRA", "4-bit", "vLLM", "context" | Quantization, engines, speed                                         |
| 5 Expert       | "FP8 KV cache", "tensor parallel"  | All open questions, raw contract fields                              |

Rules:

- Changes **only presentation and question order**. Compatibility results never depend on it.
- Goes down when the user asks "what's that?". The user can override it ("more detail" / "simpler").
- Never shown as a judgement of the user; on screen it is "detail".

## 7. Picture system: composed layers, not pre-drawn permutations

Pre-drawing every combination does not scale. One GPU card is already ~17 GPU records × 4 device counts × local/cloud × 3 results ≈ 400 variants, and whole builds multiply across 29 kinds. Instead, a small set of drawn parts is combined by code:

1. **Base shape per kind** (~29 drawings): rounded GPU card, console-like engine, model as a game cartridge, cloud, server…
2. **Item details from catalog data, by fixed rules:** fan count, memory chips scaled by `vram_gb`, form factor (consumer / blower / SXM), vendor accent colour. New catalog items get a picture automatically.
3. **Settings as changes:** `device_count` stacks the card, quantization squishes the cartridge, cloud vs local places it on a cloud or a desk.
4. **Connections as slots:** the cartridge plugs into the engine, the engine sits on the GPU, from the dependency-graph edges.
5. **Result layer:** check / cross / dashed "?" **with text**, never colour alone (WCAG 2.2 AA). Unknown stays visibly unknown.

Parts compile at build time into one SVG sprite; composing is a few `<use>` references (well under a frame). A build-time test generates **every** combination of the allowed values and checks that each renders. That is what "every possibility is accounted for" means.

Style: rounded 3 px strokes, toy-like proportions, limited palette, true-to-life outlines (fan count, slot width, connectors). **No vendor logos.** Transitions via CSS on layers; respects `prefers-reduced-motion`.

## 8. Data sources

| Need          | Source                                                                                  | Status                                                                                                                                                                                                                                                                    |
| ------------- | --------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Components    | `Pick-Your-AI/pick-your-ai-research/catalog/proposals/` (~126 files)                    | Unreviewed proposals. Includes GPUs (RTX 5060 → RTX PRO 6000, A100, L40S), llama.cpp / vLLM / TGI, hosting, embeddings, vector DBs. Only two generative models (GPT-5.4, Sonnet 5.5, both API-only); **no Qwen or other open-weight models**, no release dates for "new". |
| Compatibility | Contract ruleset + graph, existing evaluator                                            | Ready                                                                                                                                                                                                                                                                     |
| Hover facts   | Epoch AI benchmarks and Capabilities Index (CC BY), LMArena (CC BY), vendor model cards | Built-time snapshot with credits (DATA_SOURCES.md §5c). Artificial Analysis is not used: its data terms bar use in a selection product without written consent.                                                                                                           |

Anything shown from proposals is labelled "unreviewed research proposal". Missing data shows as unknown.

## 9. Constraints and conflicts with current rules

| Issue                            | Why                                                                              | Options                                                                                                                                                                              |
| -------------------------------- | -------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Jev needs a secret API key       | No browser-safe key type found in TypeSafe docs; secrets cannot go in the client | Same-origin PHP proxy on GoDaddy (keeps `connect-src 'self'`, breaks "static only"); separate edge function (needs CSP change); TypeSafe-provided public/limited key via partnership |
| In-browser STT needs WebAssembly | CSP `script-src 'self'` blocks Wasm compile                                      | Add `'wasm-unsafe-eval'` (ops change); self-host model weights (tens of MB)                                                                                                          |
| Browser support                  | WebGPU/Wasm performance varies                                                   | Typed input is always available as a fallback                                                                                                                                        |
| Ops ownership                    | `public/.htaccess` and deploy are owned by operations                            | Request through ops; do not edit directly                                                                                                                                            |

## 10. Proposed first deliverable

A **clickable prototype** in the real UI before any speech or Jev wiring:

- typed / scripted transcript stands in for the microphone;
- pre-recorded Jev answers;
- the real dependency graph and evaluator decide the open questions;
- a first set of ~6 base drawings (model, GPU, engine, cloud, server, data) with the layer system and the exhaustive render test.

This tests the grid, the left/right split, the picture system and the literacy behaviour with the team while the proxy and CSP decisions go to operations.

## 11. Scenario: "a model that fits my local hardware"

> "I need a model that can fit my local hardware" + CPU, GPU, RAM (spoken, typed, or partly detected).

- **Left:** a picture of the user's PC with those components inside the case (CPU in the socket, RAM sticks, GPU in the slot). The case composes from the same layer system as §7.
- **Right:** "recipes" that run on that machine. A recipe is one card: **model + quantization/format + inference engine + placement (GPU only / GPU+RAM offload / CPU / unified memory) + context length**. Each card shows utilization bars for VRAM, RAM and CPU.
- **Intent changes the answer.** "I still want to use the computer while it runs" adds a headroom reservation, so the list shifts to a smaller model, a lower-bit quantization, or a different engine/offload split.

Data sources, joins, the formula estimator and a worked example: [DATA_SOURCES.md](DATA_SOURCES.md). Contract gaps as a draft proposal for research: [CONTRACT_PROPOSAL_DRAFT.md](CONTRACT_PROPOSAL_DRAFT.md).

### Why this is hard: the dimensions behind one card

| Dimension             | Examples of the nuance                                                                                                                                                                                             |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Model                 | Dense vs mixture-of-experts (total vs active parameters), architecture support per engine, context length, KV-cache size per token                                                                                 |
| Format / quantization | FP16, FP8, AWQ, GPTQ, GGUF Q2–Q8, MLX 4/8-bit; each engine supports only some; quality loss differs per model                                                                                                      |
| Inference engine      | Some offload layers to system RAM (VRAM + RAM); some need specific GPU architectures or kernels; some are built for Apple silicon / unified memory; some are wrappers around others                                |
| Hardware              | GPU vendor and architecture generation, VRAM per device (not pooled by default), memory bandwidth (drives speed), system RAM, CPU cores and instruction sets, unified memory on Apple machines, multi-GPU topology |
| Placement             | How many layers on GPU vs RAM; per-device peak, not cluster sum                                                                                                                                                    |
| Workload              | Context length, concurrency, latency target, background headroom for other apps                                                                                                                                    |
| Outcome               | Fits / does not fit / unknown, expected speed, quality trade-off — each with its evidence                                                                                                                          |

Rough scale `[estimate]`: a few hundred models × ~10 formats × ~10 engines × several context sizes × several concurrency levels is already hundreds of thousands of candidate recipes **per machine**, before continuous knobs like offload split. Hardware configurations multiply that again.

### How the UI stays simple

```mermaid
flowchart LR
  hw[Hardware + intent] --> hard[Hard filters: engine supports arch, format, backend]
  hard --> est[Capacity estimator: VRAM, RAM, CPU, speed]
  est --> rank[Rank by goal: quality, speed, headroom]
  rank --> front[Best few recipes, not all]
  front --> ui[Cards with utilization bars]
```

- **The complexity lives in the solver, not the screen.** The UI shows only the best few recipes for the user's stated goal (best quality, fastest, most headroom). Everything else is one hover or "show more" away.
- **One card = one recipe.** The user compares 3–5 complete answers, not five separate dropdowns.
- **Detail level (§6) controls depth.** Level 1 sees "Runs well · leaves room for your other apps". Level 5 sees layer split, KV-cache precision and per-device peak.
- **Each bar shows where its number comes from:** measured, estimated, or unknown. Unknown is never drawn as fitting.

### What the contract already says, and what is missing

Already there:

- `accelerator.vram_gb`, `backends`, `precisions`; `inference_engine.backends`, `model_formats`, `supported_precisions`; `compute_profile.cpu_cores`, `ram_gb`; selection settings `precision`, `quantization`, `kv_cache_precision`.
- Rules `rule.vram.estimate.fit` and `rule.vram.per.device.fit` compare selected VRAM with `inference.estimated_required_vram_gb` / per-device peak.
- Policy (`docs/PRICING_AND_GATES.md`, `docs/DEPENDENCIES.md`): a parameter count or weights-only lower bound is **not** enough to call something runnable; fit needs a calibrated, version-pinned resource estimate, otherwise it is `unknown`.

Missing (needs proposals through research issue #40, not local edits):

- GPU architecture / generation, memory bandwidth, unified memory.
- Engine capabilities: RAM offload, required GPU architectures, Apple-silicon kernels.
- Model facts needed for estimation: total and active parameters, layer/KV-head counts, available formats per model.
- Machine-level description for a home PC (today `compute_profile` is cloud-shaped: `hosting_ref`, `region`).
- A headroom / "leave room for other apps" input to the estimator.

**Consequence:** with today's data almost every local recipe would honestly show `unknown`. The capacity estimator and its evidence are the real bottleneck for this scenario, not the UI.

### Hardware detection in the browser

Browsers expose only coarse hints (CPU thread count, rounded/capped device memory in Chromium, partial GPU adapter info via WebGPU). The user must still confirm by voice, typing, or picking parts; detection only pre-fills.

## Decisions (2026-12-01)

| #   | Topic             | Decision                                                                                                                                                                                                                                                                                                                           | Still open                                                                                                                 |
| --- | ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| 1   | Jev key / proxy   | Preferred: separate edge function. Same-origin PHP proxy acceptable if easier and agreed with operations.                                                                                                                                                                                                                          | Not raised with operations yet; first make the demo work **locally** (local proxy).                                        |
| 2   | Speech-to-text    | Cloud streaming STT, likely **ElevenLabs** (startup credits available). Replaces the in-browser Moonshine plan in §4 and the Wasm CSP item in §9.                                                                                                                                                                                  | Needs a short-lived token from the proxy so the key stays server-side; CSP `connect-src` for the STT origin once deployed. |
| 3   | Demo data         | Research proposals + add Qwen / open-weight model records through the research repo.                                                                                                                                                                                                                                               | Which Qwen models; release dates for "new".                                                                                |
| 4   | Art               | **Demo: extremely simple.** Rounded cards with the existing icon sprite (`src/components/icon.tsx`: `cpu`, `server`, `cloud`, `brain`, `database`…) plus text; no new artwork. The photo → cute image → SVG pipeline (candidate `baidu/Unlimited-SVG`) and the layered composition of §7 are deferred until the idea is validated. | —                                                                                                                          |
| 5   | First deliverable | Clickable prototype **plus live microphone** (not only a scripted transcript). Runs locally.                                                                                                                                                                                                                                       | —                                                                                                                          |
| 6   | Literacy          | Visible as a neutral "detail" control the user can change. Inferred quickly from speech.                                                                                                                                                                                                                                           | Optional later: a realtime voice agent that talks back.                                                                    |
| 7   | Fit numbers       | (a) formula estimator now, emitted as `ResourceEstimate` with confidence `estimated` (fit stays `unknown` and the card says "estimate, not verified"); (c) contract proposal kept as a **local draft** for now.                                                                                                                    | When and where to send the proposal to research.                                                                           |
| 8   | Ranking           | Three cards: best quality (highest precision that fits), fastest, most headroom. Model quality is shown per task and never folded into a rank (DATA_SOURCES.md §4).                                                                                                                                                                | —                                                                                                                          |
| 9   | Demo machines     | Desktop: RTX 5090, 16-core Ryzen 9 9950X-class CPU, 64 GB DDR5. Mac: MacBook Pro M5 Max, 40-core GPU, 128 GB, 614 GB/s.                                                                                                                                                                                                            | —                                                                                                                          |
| 10  | Prototype         | **Not started.** Design and data work first.                                                                                                                                                                                                                                                                                       | —                                                                                                                          |
| 11  | Quality scores    | Epoch AI (own runs + Capabilities Index) and LMArena, both CC BY, plus vendor claims labelled; build-time dated snapshot with credits. Artificial Analysis not used (terms).                                                                                                                                                       | Written consent from Artificial Analysis, if ever wanted.                                                                  |

## 13. Local live demo

`demo/voice-builder/` runs the local-hardware scenario with a live microphone. It is a local tool only: not part of the site build, not deployed.

1. Put `ELEVENLABS_API_KEY` and `TYPESAFE_API_KEY` in the repository's `.env` (gitignored; variable names are listed in `.env.example`).
2. `npm run demo:voice`, then open http://127.0.0.1:5180 in Chrome or Edge and allow the microphone.
3. Press **Start talking**, or type into the box. Every card and every decided pill is also clickable. The assistant answers out loud (ElevenLabs text to speech); talking over it stops the voice. In a noisy room, tick **Push to talk** and hold Space while speaking.
4. Say as much as you like at once ("I've got a 5090 desktop with 64 GB and want the Qwen coder in full precision with 128K context"): every stated fact or preference is filled in and the reply says what is still open. Navigate by voice: "go back", "actually make it the Mac", "show me the models again", "tell me more about the 4-bit one", "compare the 4-bit and the 8-bit", "what is quantization?", "simpler" / "more detail", "start over".
5. When it mishears a word, add it under **Dictionary** ("heard" → "meant"). When it gets something wrong, press **That's wrong** (or say so), show what should have happened, and save. `npm run demo:voice:eval` replays all recorded turns against the current data and code.

How it works:

- `server.mjs` (Node, no dependencies) serves the page on 127.0.0.1 and keeps both keys server-side: `/api/stt-token` mints a single-use ElevenLabs realtime token; `/api/tts` streams ElevenLabs speech (voice and model from `ELEVENLABS_VOICE_ID` / `ELEVENLABS_TTS_MODEL`); `/api/decide` forwards Jev questions to `POST https://api.typesafe.ai/v1/systemone`; `/api/trace` appends turns to `demo/voice-builder/sessions/` (gitignored, one file per conversation, never served); `/api/dictionary` reads and extends `dictionary.json`. Cross-origin POSTs are refused.
- `mic-worklet.js` + `stt.js`: microphone → 16 kHz PCM16 → ElevenLabs realtime speech to text with background-audio filtering, a minimum speech length and recognizer hints from the dictionary. Model from `ELEVENLABS_STT_MODEL`. `hearing.js` removes the assistant's own voice and applies the dictionary.
- Domain as data: `catalog.json` (models, hardware, assumptions), `schema.json` (decisions, conditions, layout, prompts), `phrasebook.json` (every sentence, with variants), `dictionary.json` (hints, corrections, glossary). Generic code: `domain.js`, `engine.js`, `template.js`, `expressions.js`; numbers from `providers.js` + `estimator.js` (the formula of DATA_SOURCES.md §5). See [INTERACTION_MODEL.md](INTERACTION_MODEL.md).
- The "Last Jev answers" panel shows every typed answer with its probability, the round-trip time and the request size.
- Scale and data model: the catalog covers 20 models, 116 downloadable versions, 9 machines and 5 engines (24,169 runnable builds, 14,510 that fit by estimate); recipe cards show an upper-bound tokens-per-second estimate. See [PICKER_ARCHITECTURE.md](PICKER_ARCHITECTURE.md).

## 12. Future idea: a spec sheet for everything

Every item (graphics cards, motherboards, AI models, engines, server racks…) gets a clean, consistent "spec sheet" page in a blueprint style: views or a diagram on the left, a specifications table with an icon per row on the right, key features along the bottom.

Rules so it stays honest and scalable:

- **One template per kind**, filled from catalog fields. A model sheet shows parameters, active parameters, attention layout, context, artifacts and sizes; a GPU sheet shows architecture, VRAM, bandwidth, power, connectors; a rack shows nodes, GPUs, power, cooling.
- **Every row cites its source and date** (catalog `provenance`); missing fields show as unknown, never filled in.
- **Drawings are generic outlines**, not vendor artwork. **No vendor logos or trademarks** unless rights are confirmed.
- Diagrams (block diagram, layer diagram) are generated from data, never hand-invented numbers.
- Deferred with the art pipeline; not part of the first demo.
