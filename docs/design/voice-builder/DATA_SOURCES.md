# Voice builder: data sources, joins and the local-fit estimator

Status: **concept.** Companion to [CONCEPT.md](CONCEPT.md) §11 ("a model that fits my local hardware"). Facts below were checked on 2026-12-01 against the linked sources; anything not checked is marked `[assumption]` or `[estimate]`.

Goal: work out which sources exist, what each one actually provides, what can be joined, and from that what we can show the user in a few words per card.

## 1. Sources and what each provides

| Source                                                            | Provides                                                                                                                                                                                                                                                                                                                                                                               | Access                                                 | Limits / caveats                                                                                                                                               |
| ----------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Research catalog** (`pick-your-ai-research/catalog/proposals/`) | Contract-shaped records: GPUs (incl. RTX 5090: `vram_gb: 32`, `backends: [cuda]`, `precisions`, rated power, compute capability 12.0 in provenance notes), engines (llama.cpp, vLLM, TGI), hosting, storage, embeddings                                                                                                                                                                | Git                                                    | Unreviewed proposals. No open-weight generative models, no Apple hardware, no memory bandwidth or GPU architecture field.                                      |
| **Contract** (`contracts/v1`)                                     | Kinds, rules (`rule.vram.estimate.fit`, `rule.vram.per.device.fit`), `ResourceEstimate` schema with `estimator_id`, `confidence` (`verified` / `calibrated` / `estimated` / `unverified`) and metrics `inference.estimated_required_vram_gb`, `…_peak_per_device_vram_gb`, `…_tokens_per_second`                                                                                       | Vendored                                               | No system-RAM, unified-memory, CPU or headroom metrics (see [CONTRACT_PROPOSAL_DRAFT.md](CONTRACT_PROPOSAL_DRAFT.md)).                                         |
| **Hugging Face Hub API**                                          | Per model: `createdAt`, license, `base_model`, exact parameter count by dtype (`safetensors.total`), `config.json` (architecture class, layers, KV heads, head dim, experts, attention layout, max context). Per derivative: every quantized repo via `filter=base_model:quantized:<id>`, file list **with exact sizes** (`?blobs=true`), GGUF metadata (architecture, context length) | Public REST, no key for public repos                   | Active parameters for MoE are not a field; must be derived from config per architecture. Third-party quant repos vary in quality.                              |
| **HF hardware settings**                                          | User's saved hardware (`sku`, `mem`, `num`) via `GET /api/users/{name}/overview` or OAuth `hardwareItems` claim                                                                                                                                                                                                                                                                        | Public / OAuth                                         | Only if the user saved it and made it public or signs in. HF's own "Hardware compatibility" panel is UI-only (no documented API).                              |
| **Artificial Analysis**                                           | Free tier: Intelligence / Coding / Agentic indices, six capability indexes, median API performance, pricing                                                                                                                                                                                                                                                                            | API key, 100 requests / 24 h, **attribution required** | Free tier excludes parameters, context window, licensing. Measures models, not local quantized artifacts. Redistribution beyond display needs contact with AA. |
| **Engine docs**                                                   | llama.cpp: backends (CPU, Metal, CUDA, ROCm, Vulkan, SYCL…), feature matrix, layer offload and MoE expert offload to RAM (`--n-cpu-moe`). vLLM: supported model architectures, quantization × GPU-generation table, compute-capability minimums, SM120 kernels; on Apple via the community **vllm-metal** plugin (MLX backend, also loads GGUF). MLX / mlx-lm: Apple silicon only      | Docs / repos                                           | Matrices change per release; must be pinned to an engine version.                                                                                              |
| **Hardware vendors**                                              | Apple tech specs: M5 Max 32-core GPU / 36 GB / 460 GB/s; 40-core GPU / 48, 64 or 128 GB / 614 GB/s. NVIDIA: RTX 5090 32 GB GDDR7; 1,792 GB/s (secondary sources; confirm on NVIDIA page)                                                                                                                                                                                               | Web pages                                              | Advertised, not free/allocatable memory.                                                                                                                       |
| **Measurements**                                                  | LocalScore (Mozilla Builders): prompt speed, generation speed, time-to-first-token per hardware × model, llama.cpp-based, public results. llama.cpp community benchmark threads. Research issue #61 measurement matrix                                                                                                                                                                 | Web / repo                                             | Few model × quant × engine combinations; mostly llama.cpp; need pinning.                                                                                       |
| **Third-party fit estimators**                                    | llmfit, ModelFit, Local AI Planner (being validated in research #61)                                                                                                                                                                                                                                                                                                                   | Repos / sites                                          | Use for cross-checking, not as truth.                                                                                                                          |

## 2. How the sources join

```mermaid
flowchart LR
  aa[Artificial Analysis model] -- curated name map --> m[Model: HF repo id]
  m -- base_model:quantized --> a[Artifact: GGUF / MLX / FP8 / AWQ repo + file sizes]
  m -- config.architectures --> arch[Architecture class]
  arch -- supported-models lists --> e[Engine version]
  a -- format --> e
  e -- backend + compute capability / Apple --> h[Hardware: catalog accelerator / Mac]
  h -- bandwidth, memory --> est[Estimator]
  a --> est
  m --> est
  ls[LocalScore / measurements] -. calibration .-> est
  est --> r[Recipe card]
```

Join keys:

- **Model ↔ artifacts:** HF `base_model` relation (exact, machine-readable).
- **Model ↔ engine support:** `config.json` `architectures[0]` (e.g. `Qwen3_5MoeForConditionalGeneration`) against vLLM's supported-models list; GGUF `architecture` (e.g. `qwen35moe`) against llama.cpp.
- **Artifact ↔ engine:** file format (GGUF → llama.cpp, Ollama, LM Studio, vllm-metal; MLX → mlx-lm, vllm-metal; FP8 / NVFP4 / AWQ safetensors → vLLM / SGLang on CUDA).
- **Engine ↔ hardware:** backend list + minimum compute capability / Apple-only.
- **Model ↔ Artificial Analysis:** **no shared id.** Needs a curated mapping table, reviewed like any other evidence. This is the weakest join.

## 3. What the user sees (succinct card)

One card = one recipe: model + artifact (quantization) + engine + placement + context.

| Field   | Content                                                                                                               | Source                                                                                                                                    |
| ------- | --------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| Title   | "Qwen … · 4-bit · llama.cpp"                                                                                          | HF + engine                                                                                                                               |
| Fit     | "Likely fits — estimate, not verified" / "Doesn't fit" / "Unknown"                                                    | Evaluator on `ResourceEstimate` (confidence `estimated` stays `unknown` under the default `calibrated` policy; the card says so in words) |
| Bars    | GPU or unified memory, system RAM, CPU — each with a headroom line and a "estimate / measured" tag                    | Estimator                                                                                                                                 |
| Speed   | Detail 1–2: "fast / OK / slow". Detail 3+: ceiling tokens/s labelled estimate; measured value when a benchmark exists | Estimator / LocalScore                                                                                                                    |
| Quality | AA Intelligence Index of the base model (attributed) + "4-bit: some quality loss, size unknown for this model"        | AA + generic quant note                                                                                                                   |
| Why     | One line: "Experts offloaded to RAM", "Uses Apple MLX kernels", "Needs CUDA 12.0-class GPU"                           | Join path                                                                                                                                 |

## 4. Ranking (decided): three cards

- **Best quality:** highest AA index, then highest bits per weight, that fits with the standard headroom.
- **Fastest:** highest estimated decode speed among recipes whose quality is at least **80% of the best-quality card's AA index** (tunable). Without a floor a tiny model always wins.
- **Most headroom:** smallest total footprint (most free GPU/unified memory, RAM, CPU) at or above the same floor.

## 5. Formula estimator (option a, now)

Emits contract `ResourceEstimate` records with `estimator_id: "pyai-formula"`, a version, `confidence: "estimated"`, and every assumption listed. The evaluator therefore keeps fit as `unknown` by default; the UI shows the estimate as an estimate.

**Memory**

`total = weights + kv_cache + overhead`

- **weights** = actual artifact file size from HF (not parameters × bits).
- **kv_cache** = `2 × full_attention_layers × kv_heads × head_dim × context × bytes_per_element × concurrent_sequences`. Linear-attention / state-space layers add a small fixed state; sliding-window layers cap at the window. Hybrid models make naive formulas badly wrong.
- **overhead** = engine-specific `[assumption, to calibrate]`. Note vLLM pre-allocates a configured fraction of GPU memory (default 0.9), so its "utilization" is a setting, not the model size.

**Placement**

- GPU only if `total ≤ VRAM − headroom`.
- Otherwise, for engines that support it: offload layers or MoE experts to system RAM; RAM bar gets the remainder; speed drops.
- Apple: one unified pool; GPU-usable share is limited by macOS `[assumption: default limit to be sourced]`; OS + apps headroom comes out of the same pool.

**Speed (ceiling only)**

`decode tokens/s ≤ effective_bandwidth / bytes_read_per_token`, where bytes per token ≈ active weights (MoE: active share) + KV read. Shown as a ceiling or a relative word until calibrated against LocalScore / #61 measurements.

As implemented in the demo (`estimator.js`): active bytes = artifact file size × active ÷ total parameters; the share placed in system RAM is read at `systemRamBandwidthGBs` (DDR5-5600 dual channel, 89.6 GB/s, assumption), the rest at the machine's vendor-stated memory bandwidth; the result is multiplied by `decodeEfficiency` (0.6, assumption). KV-cache reads are ignored, so the figure is an upper bound for short conversations and is labelled "up to … est." everywhere.

**Headroom ("I still want to use my computer")**

A reservation of GPU/unified memory, RAM and CPU threads; default values are product assumptions, shown and adjustable.

## 6. Worked example `[estimate]`

Model `Qwen/Qwen-AgentWorld-35B-A3B` (HF, created 2026-06-22, Apache-2.0, 34.66 B parameters, MoE 256 experts / 8 active, 40 layers of which 10 full attention, 2 KV heads, head dim 256, max context 262,144). 74 quantized derivatives on HF; `unsloth/…-GGUF` file sizes: Q3_K_XL 16.8 GB, Q4_K_M 22.13 GB, Q6_K 29.3 GB, Q8_0 36.9 GB, BF16 69.37 GB.

KV cache, FP16, one sequence: 2 × 10 × 2 × 256 × 2 B = 20 KiB per token → 32K context ≈ 0.67 GB; full 262K ≈ 5.4 GB. Overhead assumed 1 GB.

| Artifact | Total @32K | RTX 5090 (32 GB)      | + "keep using my PC" (reserve 4 GB) `[assumption]` | M5 Max 128 GB                              |
| -------- | ---------- | --------------------- | -------------------------------------------------- | ------------------------------------------ |
| Q4_K_M   | ≈ 23.8 GB  | GPU only              | GPU only                                           | fits                                       |
| Q6_K     | ≈ 31.0 GB  | GPU only, ~1 GB spare | offload ~3 GB experts to RAM                       | fits                                       |
| Q8_0     | ≈ 38.6 GB  | offload ~7 GB to RAM  | offload ~11 GB to RAM                              | fits                                       |
| BF16     | ≈ 71.0 GB  | mostly RAM, slow      | mostly RAM, slow                                   | fits `[subject to macOS GPU memory limit]` |

### 6b. "The new Qwen model at home" when it does not fit `[estimate]`

Flow: "the new Qwen model" → the latest Qwen models are pulled from HF (newest first) → user says "I have an RTX 5090 and 64 GB RAM" → the newest, `Qwen/Qwen3.8-2.4T-A95B` (created 2026-08-08, 2.45 T parameters, licence "other"), is marked **doesn't fit**, with the reason and the ways out.

Artifact sizes from HF (weights only, before cache and overhead):

| Artifact                          | Size     |
| --------------------------------- | -------- |
| BF16 (`Qwen/…`)                   | 4,892 GB |
| FP8 (`Qwen/…-FP8`)                | 2,496 GB |
| NVFP4 (`nvidia/…-NVFP4`)          | 1,444 GB |
| GGUF UD-IQ4_XS (`unsloth/…-GGUF`) | 1,311 GB |
| GGUF UD-IQ2_XXS                   | 657 GB   |
| GGUF UD-Q1_0 (smallest)           | 397 GB   |

The desktop has 32 GB VRAM + 64 GB RAM = 96 GB in total. Even the smallest 1-bit file is about 4× that. A weights-only size is a **lower bound**: it cannot prove a fit, but when it already exceeds the machine it does prove a miss, so "doesn't fit" here is solid, not an estimate.

What the right-hand side offers:

| Way out                                           | What it takes (weights only, lower bound)                                                                                                                                     |
| ------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A different model                                 | Newest Qwen that fits, e.g. `Qwen-AgentWorld-35B-A3B` (§6) — the default suggestion                                                                                           |
| More RTX 5090s                                    | ≥ 13 for the 1-bit file, ≥ 46 for NVFP4; a desktop holds a few at most, so this means several machines                                                                        |
| Lots of system RAM (CPU + RAM offload of experts) | A server board with ≥ 512 GB RAM for the 1-bit file, ≥ 768 GB for 2-bit; very slow, heavy quality loss                                                                        |
| Server rack                                       | NVFP4 needs Blackwell-class GPUs: ≥ 16 × RTX PRO 6000 (96 GB) = two 8-GPU servers; FP8 on 80 GB GPUs needs ≥ 32 (four 8-GPU nodes) and native FP8 support (not Ampere / A100) |
| Hosted API / cloud                                | Use a provider that serves the model, if any does; licence "other" must be checked                                                                                            |

Each way out is a card the user can pick or ask about. Picking "server rack" switches the left side from the desktop to a rack and re-opens the hosting, power and cost questions.

## 7. Demo machines (decided)

| Machine               | Known                                                                                                                                  | Open                                               |
| --------------------- | -------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------- |
| Desktop with RTX 5090 | 32 GB GDDR7, CUDA, compute capability 12.0 (catalog provenance), ~1,792 GB/s; 16-core CPU (Ryzen 9 9950X class), 64 GB DDR5 system RAM | Exact CPU SKU and RAM speed (affect offload speed) |
| MacBook Pro M5 Max    | 18-core CPU, 40-core GPU, 128 GB unified memory, 614 GB/s (Apple tech specs)                                                           | macOS GPU-usable memory limit                      |

Neither machine description fits today's contract cleanly: `compute_profile` requires `hosting_ref` and `region`, and Apple unified memory has no field. See the contract proposal draft.
