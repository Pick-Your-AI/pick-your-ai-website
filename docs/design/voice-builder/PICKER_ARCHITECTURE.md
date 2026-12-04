# Agentic picker: data model and architecture (working proposal)

Status: proposal derived from the local voice demo (`demo/voice-builder`). Companion to [SYSTEM_ARCHITECTURE.md](SYSTEM_ARCHITECTURE.md) (systems, services and data flows), [INTERACTION_MODEL.md](INTERACTION_MODEL.md) (how talk becomes decisions), [DATA_SOURCES.md](DATA_SOURCES.md) (where facts and estimates come from) and [CONTRACT_PROPOSAL_DRAFT.md](CONTRACT_PROPOSAL_DRAFT.md). Contract terms below are the canonical ones from `contracts/v1`; nothing here changes the contract.

## 1. What the demo covers now

Counted by `coverage()` in `providers.js` over `catalog.json` (sources checked 2026-12-02). A build is model × version (file) × machine × RAM size (machines with separate RAM) × context × engine, counting only engine/format/backend combinations that exist.

| Dimension        |  Count | Notes                                                            |
| ---------------- | -----: | ---------------------------------------------------------------- |
| Model families   |      7 | Qwen, OpenAI (gpt-oss), Gemma, Llama, Mistral, Phi, DeepSeek     |
| Models           |     20 | 8 B to 2.4 T total parameters; dense and mixture-of-experts      |
| Versions (files) |    116 | 54 GGUF, 37 MLX, 25 safetensors, sizes from the Hugging Face API |
| Machines         |      9 | 4 GPU desktops/workstations, 3 Macs, 2 unified-memory mini PCs   |
| Engines          |      5 | llama.cpp, Ollama, MLX, vLLM, LM Studio                          |
| Builds           | 24,169 | that some engine can run                                         |
| Builds that fit  | 14,510 | estimates (memory formula, DATA_SOURCES.md §5)                   |

Speech decisions on top of a build (usage, purpose, precision preference, keep-memory-free) multiply this further without adding catalog data.

**The key property:** the number of builds grows as a product of the dimensions, but the conversation only ever deals with a sum. Jev is asked one question per decision with that decision's options (here 7 + 2 + 20 + 9 + 5 + … ≈ 90 options in ~30 questions, about 9.3k tokens per request), never with the build space. The build space is searched by the estimator and rules, in code, in milliseconds.

## 2. Data model

```mermaid
erDiagram
  FAMILY ||--o{ MODEL : groups
  MODEL ||--|{ ARTIFACT : "is published as"
  ARTIFACT }o--|| FORMAT : "has"
  ENGINE ||--|{ RUNTIME : "offers"
  RUNTIME }o--o{ FORMAT : "loads"
  RUNTIME }o--o{ BACKEND : "on"
  MACHINE }o--|{ BACKEND : "provides"
  MACHINE ||--o{ RAM_OPTION : "may take"
  BUILD }o--|| ARTIFACT : uses
  BUILD }o--|| MACHINE : "runs on"
  BUILD }o--|| ENGINE : "runs with"
  BUILD }o--|| CONTEXT_POLICY : "with"
  BUILD ||--o{ ESTIMATE : "is evaluated by"
```

| Demo entity                   | Contract kind (tier)                                                                                     | Fields the demo needs                                                                                                      |
| ----------------------------- | -------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| purpose                       | `workload` (T0)                                                                                          | workload type                                                                                                              |
| hosting                       | `deployment_mode` (T0)                                                                                   | mode (on-premise only in the demo)                                                                                         |
| family                        | grouping over `model` / `model_provider` (T1)                                                            | display name, spoken name                                                                                                  |
| model                         | `model` (T1)                                                                                             | total and active parameters, context window, KV-cache shape (full-attention layers, KV heads, head size), licence, sources |
| version (artifact)            | not a kind yet: `model_formats` on `model` + a selection                                                 | format, nominal bits, file size, repository — proposal: a first-class artifact record (§6)                                 |
| context                       | `context_policy` (T1)                                                                                    | requested context tokens                                                                                                   |
| machine: GPU / unified memory | `accelerator` (T2)                                                                                       | memory size, memory bandwidth, backends, GPU-usable share of unified memory, the card's PCIe interface, NVLink if any      |
| machine: host, system RAM     | `compute_profile` (T2); board, CPU, DIMMs: proposed `motherboard`, `cpu`, `memory_module` (internal #45) | RAM size (a selection on desktops); host from the reference builds: channels, MT/s per DIMM population, PCIe slot wiring   |
| engine                        | `inference_engine` (T2)                                                                                  | runtimes (format × backend), API, chat UI, RAM offload support                                                             |
| usage (chat app / API)        | `deployment_target` / `integration` (T6 / T4)                                                            | target type                                                                                                                |
| fit and speed                 | `ResourceEstimate` evaluated by the ruleset (pass / fail / unknown)                                      | memory placement, upper-bound tokens per second, confidence "estimated"                                                    |

Lessons the wider catalog forced into the model:

- **Compatibility is a relation, not a product, and the contract decides first.** Whether an engine can run a file on a machine is evaluated from the research contract's own rules (`rule.engine.model.format`, `rule.engine.accelerator.backend` in `contracts/v1/baseline/core-ruleset.json`, read as data by `canonical.js`) with the contract's outcomes pass / fail / unknown / skipped; only an all-pass counts, unknown never does. The catalog's runtime relation can only narrow that: LM Studio runs GGUF on CUDA, Metal and Vulkan, but MLX only on Metal, which the contract cannot express yet (proposal: §6 item 2). Offload support and the sessions an engine serves at once (`concurrency.max`, `batching`) narrow it further per placement.
- **A version is identified by more than its quantization name.** `BF16` exists as GGUF and as safetensors for the same model, and gpt-oss has three different "4-bit" files. Versions get a stable key (quantization name, plus format when needed) and a display name that adds the variant only when two versions would otherwise read the same.
- **Parameter counts from names are not enough.** Several models differ from their names (Qwen3.5-122B weighs 125.1 B; a "Flash" model is 180 B with 6 B active). Total and active parameters are separate fields with a source.
- **The KV cache does not follow one formula.** Standard and grouped-query attention store 2 × layers × KV heads × head size per token; hybrid models count only their full-attention layers; multi-head latent attention (`kv.mla`) stores one compressed latent plus the RoPE key, (kv_lora_rank + qk_rope_head_dim) × layers per token (DeepSeek-V2, [arXiv:2405.04434](https://arxiv.org/abs/2405.04434) §2.1). Each `kv` record cites the model's `config.json` and a check date. Where a cache cannot be derived (DeepSeek V4.1 Flash: per-layer compressed sparse attention with cross-layer sharing), `kv` stays null and every fit and speed for that model is **unknown**: weights alone can only prove a miss.
- **Unified memory needs a per-machine GPU share** where the vendor documents one (AMD: up to 96 of 128 GB); elsewhere an assumption, shown as such.

## 3. Decision graph

Each decision is a slot in `schema.json`. Its conditions use the contract's rule-expression format, so the same evaluator can run them:

| Slot                        | Relevant when                                                                                                                                                           | Options come from                                                                            | Answered by                                                                                                                     |
| --------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| needs, device               | the needs path: no family yet, and a newcomer, a request for a suggestion, or a stuck conversation                                                                      | catalog `needs` (→ purpose, card tags), `devices` (→ a machine, RAM)                         | the speaker; device stays open until a machine is set or a hosted route is chosen; phone / not sure with a need → the app route |
| route                       | always asked; on screen once "from my code" or a route was said                                                                                                         | the five routes (`assistant_app`, `model_api`, `hosted_weights`, `rented_gpu`, `own_device`) | the speaker, if chosen (not compared or only mentioned); a phone with a need; naming an app                                     |
| scenario                    | per route: seats and people at once (hosted routes), requests a day and tokens in/out (API, hosted model), hours a month (rental), market, spending, where words may go | lists with a `range` (the number said is kept)                                               | the speaker; one number of people is seats or simultaneous use (typed question)                                                 |
| plan, API, provider, rental | its route is chosen (provider and rental once an open model is chosen)                                                                                                  | `offers.js` through `providers.js` (all candidates; 2–3 shortlisted)                         | the speaker; nothing is chosen for them                                                                                         |
| family, model               | always (model once a family or model is said); also on the hosted-model and rental routes                                                                               | catalog families, models (newest first; display filtered by family)                          | the speaker; aliases "the newest", "the newest that fits"                                                                       |
| hardware, RAM               | always on the own-computer route (or no route); RAM when the machine has separate RAM                                                                                   | catalog machines, RAM sizes                                                                  | the speaker                                                                                                                     |
| precision, purpose          | always on the own-computer route (preferences)                                                                                                                          | lists + bit widths found in the catalog                                                      | the speaker                                                                                                                     |
| way out                     | the model fits nowhere on this machine                                                                                                                                  | computed alternatives                                                                        | the speaker                                                                                                                     |
| version                     | model and machine known, something fits                                                                                                                                 | placements of every file (fit, speed, engines)                                               | the speaker, or derived from precision                                                                                          |
| engine                      | a version is chosen                                                                                                                                                     | engines with a runtime for that file here                                                    | the speaker, or derived when only one fits                                                                                      |
| context, usage              | a version is chosen                                                                                                                                                     | catalog contexts (capped by the model), usage list (capped by the engine)                    | the speaker                                                                                                                     |

**Routes** ([AUDIENCES.md](AUDIENCES.md) §2). Steps declare the routes they belong to; on another route their answers are parked, not dropped, and no route keeps the local path as it was. A route's candidates share one shape (`c.shortlist`, `c.candidate`: title, worded cost at the stated scenario or "unknown" with the reason, facts each with source, date and status, privacy, official start link, `affiliate: null`, whether it is already paid for). The shortlist has 2–3 entries, ordered by what is already paid for, confirmed before not confirmed, monthly cost, then title; never one pick and never a brand order. A rented GPU is sized from the open model (8-bit version + cache at the busiest moment + engine overhead, `catalog.json` assumptions) and priced as a partial total with storage and data transfer named; an endpoint carries its operator's terms, not the model publisher's.

The order on screen is not fixed: the open questions are recomputed after every turn, and any static slot can be answered early ("I have a 5090 with 64 GB, I want the Qwen coder at full precision").

**Several models on one machine.** The model's steps (family, model, version, precision, engine, context, usage, purpose) plus `users` and `profile` (usage profile: chat, code completion, coding agent, documents, batch) form a repeatable group (`schema.json` `groups`, at most 4 members); the machine's steps are shared. Each member is a contract deployment on the same compute profile; the load model (`load.js`, [LOAD_MODEL.md](LOAD_MODEL.md)) evaluates the mix: fits / swaps / doesn't fit, per-model tok/s at busy times (p95), memory as weights, reserved cache and busy cache, and the binding limit. `users` is a number step (`range` 1–1,000: Jev picks the nearest listed number, the number said is kept); `profile` is asked only once a mix exists.

## 4. Runtime architecture

```mermaid
flowchart LR
  subgraph data [Data, versioned]
    cat[Catalog snapshot + provenance]
    sch[Decision schema]
    ph[Phrasebook]
    dict[Dictionary + glossary]
  end
  subgraph eval [Evaluation, deterministic]
    prov[Providers: placements, compatibility, estimates]
    rules[Rule expressions]
  end
  subgraph talk [Conversation]
    hear[Hearing: echo, dictionary]
    jev[Jev: per-slot questions]
    res[Resolution rules]
  end
  ui[Planner + view]
  say[Narration]
  rec[Recordings + replay eval]
  cat --> prov
  sch --> rules
  rules --> prov
  hear --> jev --> res --> state[(Build state)]
  prov --> state
  state --> ui
  state --> say
  ph --> say
  dict --> hear
  state --> rec
```

- **Catalog**: a snapshot with sources per record (here a JSON file; in the product the research catalog). Adding a model, machine or engine is a data change.
- **Evaluation**: pure functions from (state, catalog) to placements, compatibility and estimates. Engine compatibility already runs through the contract rules (`canonical.js`); the product evaluator and `ResourceEstimate` plug in here too; unknown stays unknown.
- **Conversation**: Jev classifies each utterance against the current decision schema; generic resolution rules turn answers into actions; the hearing layer cleans speech before that.
- **Planner and narration**: the open questions that fit on screen, and replies composed from phrase templates (seeded variants, never generated text).
- **Recorder and evaluator**: every turn is recorded; corrections become regression cases.

## 5. Scaling limits and how they are handled

| Limit                                                                 | Where it bites                                                                             | Handling                                                                                                                                                                                      |
| --------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Jev: 64k tokens per request, 32k per question, 255 options per choice | the model slot with hundreds of models; "tell me more / compare" over every visible option | per-slot candidate filtering by word overlap (`budget.maxOptionsPerQuestion`); two-pass routing above `budget.requestTokens`; the visible-option questions are the largest today (47 options) |
| Screen: one right column                                              | 20 models, 10 machines, 7 families                                                         | grids and chips wrap; the model grid shows 8 (filtered by family) and names the rest                                                                                                          |
| Estimator coverage                                                    | KV-cache shapes, unified-memory shares, engine overheads                                   | optional fields; missing data gives "unknown" or an explicit assumption                                                                                                                       |
| Combinatorics                                                         | builds grow as a product                                                                   | never enumerated in the conversation; computed on demand per decision (`placements`) or in bulk (`coverage()`)                                                                                |

## 5b. Recommendations

Two layers, both driven by catalog facts and the evaluator, never by phrases:

- **Per step:** `recommend` rules on a slot pick one option with a reason (engine: RAM offload → an engine that supports it; chat app wanted → an easy-setup app; MLX version → an Apple-silicon engine; API serving → a high-throughput server; else a general engine). The rule format is the contract's expression format over context and the option's catalog record.
- **Whole builds:** `bundles` searches every (model, version) that fits and runs on the stated machine, filtered by what was said (family, purpose via model-card `goodFor`, context), and returns one build per objective: quality (largest model × precision with at least `minUsableTps`, an assumption), speed (highest estimated tokens per second) and lightest (least memory), each a different model when possible.

In the product, objectives become evaluator rankings (DATA_SOURCES.md §4: precision first; per-task quality is shown, not ranked) and `minUsableTps` becomes a measured or user-set floor.

## 5c. Capacity model (`capacity.js`)

Answers "how many sessions, how fast, at what cost" for a build and "which builds meet this requirement". It reuses the estimator's placement and speed formulas, so the bench readout and `capacityOf` at one session are the same number. Facts, sources and assumptions: [DATA_SOURCES.md §8](DATA_SOURCES.md#8-capacity-model-data).

- **Memory per machine:** weights + overhead + sessions × KV cache at the context (`placeArtifact` with `sessions`). `maxConcurrency = ⌊(pool [+ free RAM if the engine offloads] − weights − overhead) ÷ KV per session⌋` × machines, then the engine's limit: engines without batching (LM Studio's MLX runtime) serve one session at a time. Engine parallel settings are configurable without a fixed maximum, so the model uses the memory limit and reports the engine's default and setting (`engineDefaultParallel`, `engineSetting`).
- **Decode step at B sessions:** bytes = weights read + B × KV of the tokens each session holds, timed by placement ([LOAD_MODEL.md §2](LOAD_MODEL.md#where-the-bytes-live-placement-formulas)): in GPU or unified memory at bandwidth × the engine's measured `decodeEfficiency` (vLLM 0.8, llama.cpp family and MLX 0.7); the system-RAM part at the host's populated channels × MT/s × 8 bytes (catalog `hosts`, from the hardware reference builds) plus a measured fixed cost per CPU layer and PCIe hand-overs, as whole layers or, where the engine can (llama.cpp, LM Studio), as MoE experts. Dense weights are read once per step; a mixture-of-experts model reads its shared part plus the experts touched by the batch, `E × (1 − (1 − k/E)^B)` of `E` experts with `k` routed per token (uniform routing, assumption), and adds the engine's measured fixed cost per step (`moeStepMs`). Per-stream = steps/s, aggregate = B × steps/s, capped by compute `2 × active parameters × B` FLOPs per step against the vendor's dense FP16/BF16 tensor rate × `computeUtilisation`; `bound` says which limit applied (`bandwidth`, `compute`, `host` for system RAM, `link` for PCIe/NVLink; no vendor rate → `computeKnown: false`). Before an engine is chosen, the fastest engine for the file and machine is assumed. Calibration: [LOAD_MODEL.md §7](LOAD_MODEL.md#7-calibration-against-measurements).
- **Speed by depth:** a conversation starts short and fills its window, and every token read at depth re-reads the whole cache, so speed is given at three depths (`speed`: `shortContextTokens` = 1,024 tokens of cache, half and all of the window). `perStreamTps` (the speedometer, rail and narration headline) is the start; the full window is the low end ("about 27 tok/s, dropping to about 13 when a 256K conversation is full", est.). Usable sessions, `solve` and the capacity map's cells use the full window, the slowest point of every column.
- **KV-cache precision (`kvCache`, slot `kv`):** one of the engine's documented options (catalog `engines[].kvCache`: llama.cpp `-ctk/-ctv q8_0|q4_0`, Ollama `OLLAMA_KV_CACHE_TYPE`, mlx-lm `--kv-bits` with its first 5,000 tokens kept 16-bit and batching off, vLLM `--kv-cache-dtype fp8`), with bytes per element from the engines' block layouts; memory and speed both use it. Unanswered = 16-bit. `kvSuggestion` marks the 8-bit option when it makes the build fit (at all, without system RAM, or with the asked sessions) or the full-window speed `kvSuggestGain` (15%) faster, with the engine docs' quality words; the `kv` options carry it as `recommended`, and a consequence line says it once.
- **Version default:** with no version chosen, `bestOf` takes the largest of `defaultMaxBits` (8) or fewer that stays in GPU or unified memory (the smallest of those when all spill), and says what it trades (`recipeBecause` / `bestWhy`: `full` = a 16-bit version also fits but reads twice the bytes for little quality; `offload` = a larger one would spill to system RAM). This is why Ollama no longer gets the 55.6 GB BF16 Qwen3.8-27B on a 128 GB Mac (Ollama runs safetensors as well as GGUF, so "largest that fits" used to pick BF16).
- **Speculative decoding:** `speculative` lists a model's MTP layers or its makers' draft models (config.json, model cards) and whether the engine documents a matching method; a speed-up range is shown only where a permitted source measured that model on that engine (Qwen3.8-27B, llama.cpp MTP: 1.6–2.3× on an RTX 4090, llm-speed, CC BY 4.0). Never folded into the headline.
- **Scale-out (`count`):** per machine kind (`scaleOut.unit`). `gpu`: GPUs in one desktop/workstation (≤ `desktopMaxGpus` / `workstationMaxGpus`), split by the engine: tensor parallel (vLLM) divides each GPU's reads and compute by the GPUs but adds two all-reduces per block over the slowest PCIe link (or NVLink), and runs several copies side by side when that is faster and they fit (`plan`); a layer split (llama.cpp, Ollama, LM Studio) adds memory, not speed; MLX uses one GPU. The links come from the host's slot wiring (x16, x8/x8, an M.2-shared x4 or a chipset x4 slot) and the card's interface. `machine`: identical machines each holding a copy (Macs, mini PCs, the 8-GPU server); sessions spread evenly, so concurrency, aggregate speed, power and price scale linearly.
- **Power and cost:** rated maximum per machine (GPU TGP × GPUs + platform assumption, chip TDP + platform assumption, or the vendor's whole-system maximum) × machines; × `electricityUsdPerKwh` → USD/hour; ÷ aggregate tokens/hour → USD per million tokens. Price = vendor list price × units, or null when not public.
- **`solve`:** every hardware × version × engine × RAM size, with the smallest count (GPUs in one machine, or machines up to `maxCount`) whose sessions fit and keep per-stream speed ≥ `minUsableTps`; sorted by known price, then electricity, unknown prices last. An empty answer carries `reasonCode` (`too_big`, `too_many`, `too_slow`, …), a sentence and the closest build.
- **Time to first token:** `ttftSeconds` for one prompt of the chat profile's length (`promptTokens`, default 1,155) on an idle machine, from `prefillSeconds` (compute at `prefillUtilisation` plus the placement's link time); null where the vendor states no tensor rate.
- **The derivation (`terms`):** every result with a speed carries the terms behind it for the gauge's derivation panel: GPU bandwidth, seconds on GPU memory / compute / system RAM / links, bytes read per step (weights, KV at the class's `kvReadFactor`, KV tokens), the engine's efficiency and per-layer costs (`layerUs`, `moeLayerUs`, `blocks`), sessions served against the slots, the GPU path and plan, and the calibration `stratum` (`class`, `engine` or `assumption`) with its `confidence`.
- **System RAM not chosen yet:** a machine with configurable RAM is estimated without it while the build stays in GPU memory (`ramUnknown: true`; sessions that would spill are not counted, so `maxConcurrency` is a lower bound); only a placement that needs RAM fails with `ram_unknown`.
- **Multi-GPU choices:** `split` (`tensor` | `layer`, where the engine's catalog `multiGpu.splits` offers it) and `link` (`nvlink`, `pcie` or a host slot wiring) override the defaults; `multiGpuOptions(hwId, count, engineId)` lists both with settings, sources and availability. `suggestedCountOf` gives the smallest count that serves the stated sessions at `minUsableTps` for a whole conversation.
- **Rented GPUs:** `rentalSpeedOf` puts a model's version on N rented GPUs of one kind (catalog `rentalGpus`: published memory bandwidth per card with source, date and confidence; a card the catalog has as a machine uses that machine and its class calibration) through the same decode formula, the fastest engine that runs the file. Several GPUs count as one pool without link costs (`rentalSpeedNote`), so their confidence is low.
- **Peak queueing:** `peakLoadOf` treats a stated peak as that many requests at once: replicas serve up to their usable sessions, the rest wait for a slot in arrival order, one reply (time to first token + the chat reply at the per-session speed) per wave (`peakQueueNote`). It returns `pQueued`, `replySeconds` and `p95ReplySeconds`.
- **Not modelled:** speculative speed-ups beyond the one measured range, compute cost of attention over a quantized cache, prefix caching, network between machines, KV-head replication under tensor parallelism, CPU compute rates. All numbers are estimates (`estimate: true`, assumption keys and host notes listed) until calibrated against measurements.
- **Several models at once:** `load.js` builds on these formulas for mixes of models, each with its own users (streams per user from a usage profile, models taking turns on bandwidth, prompt reading, engine memory allocation, swapping, max users): [LOAD_MODEL.md](LOAD_MODEL.md).
- **Next to other models:** the second model's version, engine and context lists count the memory the first holds (`fitNextTo`, `fitWithOthers`), and a model in a mix that does not fit or cannot be estimated shows no speed. Each model keeps its own KV-cache choice. "Limit" names only a limit that binds at the stated load; what would stop more users is reported apart (e.g. memory at about 121 users).

## 5d. Teams, regulated data, servers and hybrids (phase 3)

`providers.js` adds these on top of the route shortlists. The data comes from `offers.js` (`teamPlansFor`, `complianceFor`, `onpremFor`, `facilityCost`, `checklistFor`, `impliedRequirements`).

- **Team plans:** these replace personal plans when an organisation, several seats, a requirement or a data class is stated. Candidates are split into three groups by the vendor's own statements: `c.shortlist` (2–3 confirmed, one per product), `c.notConfirmed` (with the `unresolved` requirement keys) and `c.excluded` (each with its reason). APIs and providers are split the same way once a hard requirement applies. Seats are billed in `license`; the peak is a separate `load` row that a vendor-run service carries.
- **Evidence:** `c.evidence` is a list, never a verdict:
  - `met`: requirements the vendor states, with source and date;
  - `missing`: each with a reason (`not_offered`, `not_confirmed`, `signature` for an agreement that is available but not signed, `no_record` for rented machines, `own_controls` for servers the buyer runs);
  - `checklist`: the buyer's questions for the data class.
- **Servers:** `own_server` is the local build serving others. `buy_or_colo` sizes each system from `onpremFor`:
  - with a catalog twin (`catalogHw`), the node count comes from `capacityOf`: the peak ÷ the sessions one node serves at a usable speed, plus `nodesSpare`;
  - without a twin it comes from memory alone and is listed as not confirmed.
  - `load.atTarget` and `load.withNodeDown` both come from `capacityOf` on N and N−1 replicas, each with `tps`, `ttftSeconds`, `pQueued`, `replySeconds` and `p95ReplySeconds` (`peakLoadOf`).
  - a unified-memory system (Mac Studio) counts only the GPU's share of its memory (its catalog twin's, else `unifiedGpuShare`), as the estimator does everywhere else; one whose share is below the need is excluded with that reason.
  - `facility` is `facilityCost` at the stated or assumed tariff (residential only for "just me"), PUE (default 1.52) and state, with colocation shown as a market reference.
- **Hybrid:** `legs` holds each leg as `route.dataClass.share`. A leg's candidate comes from its route's own logic (the own build, or the first of that route's shortlist, marked as an example), with traffic scaled to its share. `hybridTotal` adds the known leg costs and names the unknown ones (partial). `fallback` is always false. The step stays open until the shares add up to 100.

## 6. Proposed next steps toward the product

1. **Artifact as a record.** Promote "version" to a catalog record (format, bits, size, repository, licence, source) referenced by builds; propose it on research issue #40 rather than editing `contracts/v1`.
2. **Engine runtimes in the contract.** Express `inference_engine` compatibility as runtimes (formats × backends, offload support) instead of independent lists.
3. **Estimates as `ResourceEstimate`.** Emit the demo's memory placement and speed ceiling as contract estimates with assumptions listed, so the evaluator reports pass / fail / unknown.
4. **Catalog from research data.** Generate `catalog.json` from the research catalog plus a Hugging Face snapshot instead of hand curation; keep per-record sources.
5. **Measured speeds.** Replace the bandwidth ceiling with measurements where they exist (LocalScore, issue #61) and keep the ceiling as the fallback, labelled.
6. **Cloud and multi-GPU.** The "way out" options are placeholders today; they are the next decisions to model (hosting platforms, device counts).
