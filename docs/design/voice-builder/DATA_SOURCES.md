# Voice builder: data sources, joins and the local-fit estimator

Status: **concept.** Companion to [CONCEPT.md](CONCEPT.md) §11 ("a model that fits my local hardware"). Facts below were checked on 2026-12-01 against the linked sources; anything not checked is marked `[assumption]` or `[estimate]`.

Goal: work out which sources exist, what each one actually provides, what can be joined, and from that what we can show the user in a few words per card.

## 1. Sources and what each provides

| Source                                                            | Provides                                                                                                                                                                                                                                                                                                                                                                               | Access                                                 | Limits / caveats                                                                                                                       |
| ----------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------- |
| **Research catalog** (`pick-your-ai-research/catalog/proposals/`) | Contract-shaped records: GPUs (incl. RTX 5090: `vram_gb: 32`, `backends: [cuda]`, `precisions`, rated power, compute capability 12.0 in provenance notes), engines (llama.cpp, vLLM, TGI), hosting, storage, embeddings                                                                                                                                                                | Git                                                    | Unreviewed proposals. No open-weight generative models, no Apple hardware, no memory bandwidth or GPU architecture field.              |
| **Contract** (`contracts/v1`)                                     | Kinds, rules (`rule.vram.estimate.fit`, `rule.vram.per.device.fit`), `ResourceEstimate` schema with `estimator_id`, `confidence` (`verified` / `calibrated` / `estimated` / `unverified`) and metrics `inference.estimated_required_vram_gb`, `…_peak_per_device_vram_gb`, `…_tokens_per_second`                                                                                       | Vendored                                               | No system-RAM, unified-memory, CPU or headroom metrics (see [CONTRACT_PROPOSAL_DRAFT.md](CONTRACT_PROPOSAL_DRAFT.md)).                 |
| **Hugging Face Hub API**                                          | Per model: `createdAt`, license, `base_model`, exact parameter count by dtype (`safetensors.total`), `config.json` (architecture class, layers, KV heads, head dim, experts, attention layout, max context). Per derivative: every quantized repo via `filter=base_model:quantized:<id>`, file list **with exact sizes** (`?blobs=true`), GGUF metadata (architecture, context length) | Public REST, no key for public repos                   | Active parameters for MoE are not a field; must be derived from config per architecture. Third-party quant repos vary in quality.      |
| **HF hardware settings**                                          | User's saved hardware (`sku`, `mem`, `num`) via `GET /api/users/{name}/overview` or OAuth `hardwareItems` claim                                                                                                                                                                                                                                                                        | Public / OAuth                                         | Only if the user saved it and made it public or signs in. HF's own "Hardware compatibility" panel is UI-only (no documented API).      |
| **Artificial Analysis**                                           | Intelligence / Coding / Agentic indices, API performance, pricing                                                                                                                                                                                                                                                                                                                      | API key, 100 requests / 24 h, **attribution required** | **Not used.** Its Data Platform Terms (v1.1, 2026-08-19) bar tabular reuse and model-selection products without written consent (§5c). |
| **Quality benchmarks**                                            | Epoch AI's own runs and the Epoch Capabilities Index (CC-BY-4.0), LMArena's leaderboard dataset (CC-BY-4.0), the Aider leaderboard (Apache-2.0), vendor model cards (labelled vendor-reported); quantization studies (llama.cpp, mlx-lm, Kurtic et al. 2024) and quant publishers' cards                                                                                               | Data files / repos                                     | Per-task scores, never one blended score of ours (§5c).                                                                                |
| **Engine docs**                                                   | llama.cpp: backends (CPU, Metal, CUDA, ROCm, Vulkan, SYCL…), feature matrix, layer offload and MoE expert offload to RAM (`--n-cpu-moe`). vLLM: supported model architectures, quantization × GPU-generation table, compute-capability minimums, SM120 kernels; on Apple via the community **vllm-metal** plugin (MLX backend, also loads GGUF). MLX / mlx-lm: Apple silicon only      | Docs / repos                                           | Matrices change per release; must be pinned to an engine version.                                                                      |
| **Hardware vendors**                                              | Apple tech specs: M5 Max 32-core GPU / 36 GB / 460 GB/s; 40-core GPU / 48, 64 or 128 GB / 614 GB/s. NVIDIA: RTX 5090 32 GB GDDR7; 1,792 GB/s (secondary sources; confirm on NVIDIA page)                                                                                                                                                                                               | Web pages                                              | Advertised, not free/allocatable memory.                                                                                               |
| **Measurements**                                                  | LocalScore (Mozilla Builders): prompt speed, generation speed, time-to-first-token per hardware × model, llama.cpp-based, public results. llama.cpp community benchmark threads. Research issue #61 measurement matrix                                                                                                                                                                 | Web / repo                                             | Few model × quant × engine combinations; mostly llama.cpp; need pinning.                                                               |
| **Third-party fit estimators**                                    | llmfit, ModelFit, Local AI Planner (being validated in research #61)                                                                                                                                                                                                                                                                                                                   | Repos / sites                                          | Use for cross-checking, not as truth.                                                                                                  |

## 2. How the sources join

```mermaid
flowchart LR
  q[Epoch AI / LMArena / vendor card] -- curated id map --> m[Model: HF repo id]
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
- **Model ↔ quality sources:** **no shared id.** `quality.json` maps each Epoch, LMArena and vendor entry to a catalog id or an `offers/api.json` id, matching a dated snapshot only when its base name equals the API id (§5c). This is the weakest join.

## 3. What the user sees (succinct card)

One card = one recipe: model + artifact (quantization) + engine + placement + context.

| Field   | Content                                                                                                                                                                                                                                  | Source                                                                                                                                    |
| ------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| Title   | "Qwen … · 4-bit · llama.cpp"                                                                                                                                                                                                             | HF + engine                                                                                                                               |
| Fit     | "Likely fits — estimate, not verified" / "Doesn't fit" / "Unknown"                                                                                                                                                                       | Evaluator on `ResourceEstimate` (confidence `estimated` stays `unknown` under the default `calibrated` policy; the card says so in words) |
| Bars    | GPU or unified memory, system RAM, CPU — each with a headroom line and a "estimate / measured" tag                                                                                                                                       | Estimator                                                                                                                                 |
| Speed   | Detail 1–2: "fast / OK / slow". Detail 3+: ceiling tokens/s labelled estimate; measured value when a benchmark exists                                                                                                                    | Estimator / LocalScore                                                                                                                    |
| Quality | Per task (conversation, instructions, reasoning, coding, tools): the independent score with the vendor's own beside it, labelled; the Epoch Capabilities Index with its interval; "8-bit / 4-bit" from a general study, labelled as such | `quality.json` (§5c)                                                                                                                      |
| Why     | One line: "Experts offloaded to RAM", "Uses Apple MLX kernels", "Needs CUDA 12.0-class GPU"                                                                                                                                              | Join path                                                                                                                                 |

## 4. Ranking (decided): three cards

- **Best quality:** highest bits per weight that fits with the standard headroom. The model's own quality is shown per task (§5c) and never folded into a rank.
- **Fastest:** highest estimated decode speed among the versions that fit. A quality floor across models would need a licensed single score; the only one (Epoch Capabilities Index) is shown, not used to rank.
- **Most headroom:** smallest total footprint (most free GPU/unified memory, RAM, CPU).

## 5. Formula estimator (option a, now)

Emits contract `ResourceEstimate` records with `estimator_id: "pyai-formula"`, a version, `confidence: "estimated"`, and every assumption listed. The evaluator therefore keeps fit as `unknown` by default; the UI shows the estimate as an estimate.

**Memory**

`total = weights + kv_cache + overhead`

- **weights** = actual artifact file size from HF (not parameters × bits).
- **kv_cache** = `2 × full_attention_layers × kv_heads × head_dim × context × bytes_per_element × concurrent_sequences`. Linear-attention / state-space layers add a small fixed state; sliding-window layers cap at the window. Hybrid models make naive formulas badly wrong.
  - **Multi-head latent attention** (config.json has `kv_lora_rank` and `qk_rope_head_dim`): the cache holds one compressed latent plus the decoupled RoPE key per layer, `(kv_lora_rank + qk_rope_head_dim) × layers × context × bytes_per_element × concurrent_sequences` (DeepSeek-V2, [arXiv:2405.04434](https://arxiv.org/abs/2405.04434) §2.1 and Table 1). Catalog field `kv.mla: { kvLoraRank, ropeHeadDim }`.
  - Every `kv` record is read from the model's `config.json` at the catalog repo (`num_hidden_layers`, `num_key_value_heads`, `head_dim`, `layer_types` / `full_attention_interval`, MLA fields) and cites it with a check date. Qwen3.8-2.4T-A95B: 23 full-attention of 92 layers, 4 KV heads, head size 256 ([config.json](https://huggingface.co/Qwen/Qwen3.8-2.4T-A95B/blob/main/config.json), checked 2026-12-02).
  - **Unknown stays unknown.** DeepSeek V4.1 Flash's config has no `kv_lora_rank`; it uses per-layer compression ratios (`compress_ratios`), a 128-token sliding window, cross-layer KV sharing (`kv_source_layer_ids`) and a sparse indexer, and its card describes an FP4 cache: no published formula maps these fields to bytes per token ([config.json](https://huggingface.co/deepseek-ai/DeepSeek-V4.1-Flash-1017/blob/main/config.json), checked 2026-12-02). Its `kv` stays null, so its fit and speed are `unknown` (only a weights-only miss is reported), never a fit with a zero cache.
- **overhead** = engine-specific `[assumption, to calibrate]`. Note vLLM pre-allocates a configured fraction of GPU memory (default 0.9), so its "utilization" is a setting, not the model size.

**Placement**

- GPU only if `total ≤ VRAM − headroom`.
- Otherwise, for engines that support it: whole layers, or (llama.cpp, LM Studio) MoE experts, go to system RAM; RAM bar gets the remainder; speed drops by how many layers the CPU runs and the host's memory bandwidth.
- Unified memory (Apple, Strix Halo, DGX Spark): one pool counted once; the GPU-usable share is per machine where documented (AMD: 96 of 128 GB), else an assumption; OS + apps headroom comes out of the same pool; there is no separate RAM to offload to.

**Speed (ceiling only)**

`decode tokens/s ≤ effective_bandwidth / bytes_read_per_token`, where bytes per token ≈ active weights (MoE: active share) + KV read. Shown as a ceiling or a relative word until calibrated against LocalScore / #61 measurements.

As implemented in the demo (`estimator.js`): active bytes = artifact file size × active ÷ total parameters; each step also reads the KV cache every session holds, at the cache precision the engine runs (16-bit unless a quantized option is chosen). Bytes in GPU or unified memory are read at the machine's vendor-stated bandwidth × the engine's **measured** share (`decodeEfficiency` per engine: vLLM 0.8, llama.cpp / Ollama / LM Studio 0.7, MLX 0.7; 0.6 assumption only for an engine without one), and mixture-of-experts models add the engine's measured fixed cost per step (`moeStepMs`: vLLM 2.4 ms, llama.cpp family 1.7 ms, MLX 9.6 ms); see the table below and [LOAD_MODEL.md §7](LOAD_MODEL.md#7-calibration-against-measurements). Where the bytes live changes the time ([LOAD_MODEL.md §2](LOAD_MODEL.md#where-the-bytes-live-placement-formulas)): the system-RAM part is read at the host's populated channels × MT/s × 8 bytes for the chosen RAM size (§8 Hosts) × `hostDecodeEfficiency`, plus a measured 4.4 ms per layer the CPU runs and PCIe hand-overs; a layer split over GPUs gives no speed-up for one stream; tensor parallel divides each GPU's reads but adds two all-reduces per block over PCIe (lanes × GT/s) or NVLink. Before an engine is chosen the fastest engine that runs the file on that machine is assumed. Speed is given by depth: at a conversation's start (`shortContextTokens`, 1,024 tokens of cache; the headline), at half and at all of the context window (the low end). Qwen3.8-27B 4-bit MLX on an M5 Max: about 27 tokens/s at the start, 13 when a 256K conversation is full (16-bit cache: its 16 full-attention layers × 4 KV heads × 256 × 2 × 2 bytes = 65.5 KB per token, 17.2 GB at 256K, read every token), 17 with an 8-bit cache. Time to first token comes from `prefillSeconds` where the vendor states a tensor rate. It is still an estimate and is labelled "est." everywhere. Several sessions at once: §8 and PICKER_ARCHITECTURE.md §5c.

**KV-cache precision, speculative decoding (catalog `engines[].kvCache`, `engines[].speculative`, `models[].speculative`, checked 2026-12-03).** Cache options and their settings come from each engine's docs: [llama.cpp server README](https://github.com/ggml-org/llama.cpp/blob/master/tools/server/README.md) (`-ctk/-ctv`, default f16), [Ollama FAQ](https://docs.ollama.com/faq) (`OLLAMA_KV_CACHE_TYPE` f16/q8_0/q4_0, server-wide, and the quality words shown with the suggestion), [mlx-lm SERVER.md](https://github.com/ml-explore/mlx-lm/blob/main/mlx_lm/SERVER.md) (`--kv-bits`, first 5,000 tokens 16-bit, no batching), [vLLM quantized KV cache](https://github.com/vllm-project/vllm/blob/main/docs/features/quantization/quantized_kvcache.md) (`--kv-cache-dtype fp8`). Bytes per element: GGML q8_0 / q4_0 blocks are 34 / 18 bytes per 32 values ([ggml-common.h](https://github.com/ggml-org/llama.cpp/blob/master/ggml/src/ggml-common.h)); MLX groups of 64 with a 16-bit scale and bias ([mlx.core.quantize](https://ml-explore.github.io/mlx/build/html/python/_autosummary/mlx.core.quantize.html)); FP8 one byte. MTP layers: `mtp_num_hidden_layers` / `num_nextn_predict_layers` in each model's config.json (Qwen3.5/3.6/3.8 releases, DeepSeek V4.1 Flash); draft models: Google's Gemma 4 `-assistant` MTP drafters, Mistral Small 4 EAGLE head (their model cards). Engine methods: llama.cpp `--spec-type draft-mtp|draft-simple|draft-eagle3`, [vLLM MTP/EAGLE](https://github.com/vllm-project/vllm/blob/main/docs/features/speculative_decoding/mtp.md), mlx-lm `--draft-model`, [LM Studio draft models](https://lmstudio.ai/docs/app/advanced/speculative-decoding); Ollama documents none. The only measured speed-up with a usable licence: Qwen3.8-27B Q4_K_M, llama.cpp 0.8.0-dev build 12017, RTX 4090, MTP on vs off, 1.58–2.33× across llm-speed's chat-short, chat-long, agent-trace and concurrent-decode workloads (runs [r_9yhg3wvngab](https://llm-speed.com/r/r_9yhg3wvngab) and [r_do9h933nvme](https://llm-speed.com/r/r_do9h933nvme), 2026-10-31; Data from llm-speed (https://llm-speed.com/data), CC BY 4.0). Everywhere else speculative decoding is named without a number (vendor "up to" claims are not measurements).

**Headroom ("I still want to use my computer")**

A reservation of GPU/unified memory, RAM and CPU threads; default values are product assumptions, shown and adjustable.

### 5b. Measured overlay (`measured.json`)

`measured-import.mjs --from <benchmark store>` keeps measured decode rows that may be shown, matched to catalog hardware, model, version (exact quant name, else the nearest bits: shown as "near"), engine, cache-depth bucket and parallel sessions, one best row per combination (exact quant first, then controlled runs, then the newest), with the source's credit and the row's own link. 237 rows, 102 KB (store of 2026-12-03). Shown: llm-speed CSV release v2026-11-06 (CC BY 4.0), Spheron GPU benchmarks (CC BY 4.0), RigBase (CC BY 4.0, credited with the original link), tristanbes/m5-ultra-llm-bench (CC BY 4.0), MIT / Apache-2.0 / CC BY repositories (credited), and llama.cpp and MLX GitHub posts as facts with their link. Not shown: LocalScore (terms for its DB export not confirmed), repositories without a licence, llama.cpp thread #23313 (its posts forbid commercial use), RigBase rows that only relay a Reddit post, and llm-speed runs published after the CC BY release (API terms not confirmed). The rule is `publicRecord` in `measured.js`; `measured.check.mjs` checks it and every row's link and credit.

Phones are added with `--ondevice <research>/ondevice`, which makes 239 rows. The four phone rows are Gemma 4 E2B and E4B (LiteRT, 2.6 GB and 3.7 GB files) on a Galaxy S26 Ultra and an iPhone 17 Pro.

**Plausibility rules** (QA, 2026-12-03). Three kinds of record are dropped:

- One whose own link names another file format than its quant label, such as an `…-NVFP4-GGUF` repository filed as Q8_0. It showed 71.8 tok/s beside a Q8_0 build on an RTX 5090.
- A single stream faster than the memory bandwidth ÷ the file's active share allows, plus 25% for tables a decode step does not read.
- A llama-bench run with `dev: none`, which ran on the CPU only. One such run, from a CPU threading PR, showed 21.6 tok/s filed under an RTX PRO 6000.

A llama.cpp PR thread about another backend, such as a `vulkan:` PR on a CUDA card, keeps its row but names the backend. It does not count as the build's own engine, so it shows as "near".

- **Source:** Google's LiteRT-LM model cards on Hugging Face (litert-community, Apache-2.0 repositories), checked 2026-12-03.
- **Run:** GPU backend, a 1,024-token prompt, 256 generated tokens at a 2,048-token context, no speculative decoding.
- **What each row stores:** decode tok/s, and the time to first token for that prompt (`tt`, `tp`). `measuredFor` returns these as `ttftSeconds` and `ttftPromptTokens`.
- **No run date:** the cards give none, so none is stored.
- **Fit:** Apple publishes no iPhone RAM, so a version counts as fitting on an iPhone only where a row like these measured the same file there.

### 5c. Quality (`quality.json`, `quality.js`)

How good a model is, task by task, for the catalog's models and the hosted API models (`offers/api.json`), checked 2026-12-03. Only records cleared for public display are kept: 319 records, 122 KB.

- **Independent first:** Epoch AI's own runs with public logs (GPQA Diamond), then LMArena human preference (text arena overall, instruction following, coding: with 95% CI, votes and publish date; a relative scale that drifts), then an independent leaderboard (Aider polyglot).
- **Vendor beside it:** the vendor's own number from its model card or paper, labelled vendor-reported, with its method caveat. Vendor and independent numbers often differ (Llama 3.3 70B GPQA Diamond: 50.5 vendor, 47.4 Epoch), so both are shown.
- **Reasoning setting:** always shown. Scores swing with it (gpt-oss-20b GPQA Diamond in Epoch's runs: 60.8% at medium, 53.2% at low, 46.0% at high).
- **One number only through the index:** the Epoch Capabilities Index (composite of 50+ benchmarks) with its credible interval. No average of ours.
- **Missing stays missing:** "no benchmark found", with the reason where known (a world model with no comparable benchmark; vendor claims only; preview builds only). Epoch's score for the hosted Qwen3.8 Max is about a related build and is never shown as Qwen3.8-2.4T-A95B's.
- **Quantization:** the general ladder for the build's version, labelled "general study, not this model": llama.cpp's KL divergence per GGUF type on Llama 3 8B (MIT), mlx-lm's MMLU-Pro deltas per MLX bit width on Qwen3 4B and 30B-A3B (MIT), and Kurtic et al. 2024 for FP8 / INT8 / INT4 on Llama 3.1 (CC-BY-4.0). Where a quant publisher (Red Hat AI, NVIDIA) measured this model, its numbers show as publisher-measured, saying whether it was this very file. KL divergence is never turned into accuracy.
- **Left out:** Artificial Analysis (terms above); the SWE-bench leaderboard (CC-BY-NC-4.0, non-commercial; Epoch's own runs are used instead); other leaderboards compiled by Epoch (each keeps its own licence, not cleared); the Open LLM Leaderboard v2 (no licence stated, retired 2025-03-13); localbench's tables (the author asks for the link only, so only the link is shown).

**Credits** (shown with the scores): Benchmark data: Epoch AI, "Capabilities & benchmarking" and "Epoch Capabilities Index" ([epoch.ai/benchmarks](https://epoch.ai/benchmarks), [epoch.ai/eci](https://epoch.ai/eci), CC-BY-4.0); LMArena / arena.ai ([leaderboard dataset](https://huggingface.co/datasets/lmarena-ai/leaderboard-dataset), CC-BY-4.0); Aider ([polyglot leaderboard](https://aider.chat/docs/leaderboards/), Apache-2.0); vendor-reported numbers from each model card. Quantization: llama.cpp contributors ([perplexity README](https://github.com/ggml-org/llama.cpp/blob/master/tools/perplexity/README.md), MIT); Apple MLX maintainers ([mlx-lm BENCHMARKS.md](https://github.com/ml-explore/mlx-lm/blob/main/mlx_lm/BENCHMARKS.md), MIT); Kurtic et al. 2024 ([arXiv 2411.02355](https://arxiv.org/abs/2411.02355), CC-BY-4.0); Red Hat AI and NVIDIA model cards.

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

| Machine               | Known                                                                                                                                                                                                 | Open                                                      |
| --------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------- |
| Desktop with RTX 5090 | 32 GB GDDR7, CUDA, compute capability 12.0 (catalog provenance), ~1,792 GB/s, PCIe 5.0; host from the AM5 reference builds (Ryzen 9 9950X, 2 DDR5 channels: 5600 MT/s with two DIMMs, 3600 with four) | Actual board, DIMMs and BIOS settings of a user's machine |
| MacBook Pro M5 Max    | 18-core CPU, 40-core GPU, 128 GB unified memory, 614 GB/s (Apple tech specs)                                                                                                                          | macOS GPU-usable memory limit                             |

Neither machine description fits today's contract cleanly: `compute_profile` requires `hosting_ref` and `region`, and Apple unified memory has no field. See the contract proposal draft.

## 8. Capacity model data

Facts added for `capacity.js` (concurrency, scale-out, power, cost), checked on 2026-12-02. Every number in `catalog.json` carries its source URL; prices also carry their date. Formulas: [PICKER_ARCHITECTURE.md §5c](PICKER_ARCHITECTURE.md#5c-capacity-model-capacityjs).

### Machines

| Machine (`id`)                                                        | Dense FP16/BF16 tensor TFLOPS                                                                                                                   | Power used                                                                                     | List price (USD)                                                          | `count` means                                                                       |
| --------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| RTX 5090 desktop (`desktop5090`)                                      | 209.5 ([RTX Blackwell whitepaper][rtxwp], App. A, FP32 accumulate)                                                                              | 575 W TGP per card ([whitepaper][rtxwp]) + 150 W platform `[assumption]`                       | 1,999, card only, NVIDIA launch price 2025-01-06 ([newsroom][rtx50])      | GPUs, ≤ 2 `[assumption]`                                                            |
| RTX 4090 desktop (`desktop4090`)                                      | 165.2 ([whitepaper][rtxwp], 4090 column)                                                                                                        | 450 W TGP + 150 W `[assumption]`                                                               | 1,599, card only, launch price 2022-09-20 ([newsroom][rtx40])             | GPUs, ≤ 2 `[assumption]`                                                            |
| RTX 5080 desktop (`desktop5080`)                                      | 112.6 ([whitepaper][rtxwp])                                                                                                                     | 360 W TGP + 150 W `[assumption]`                                                               | 999, card only, launch price 2025-01-06 ([newsroom][rtx50])               | GPUs, ≤ 2 `[assumption]`                                                            |
| RTX PRO 6000 workstation (`pro6000`)                                  | 503.8 ([RTX PRO Blackwell whitepaper][prowp], Workstation Edition)                                                                              | 600 W board power ([datasheet][prods]) + 150 W `[assumption]`                                  | not public (sold through partners)                                        | GPUs, ≤ 4 `[assumption]`                                                            |
| RTX PRO Server, 8 × RTX PRO 6000 Server Edition (`rtxproserver`, new) | 500 per GPU `[assumption]`: NVIDIA states "1 PFLOP" ([specs][prose]) without saying sparse; its other RTX PRO 6000 figures double with sparsity | 600 W per GPU ([specs][prose]) × 8 + 1,500 W platform `[assumption]`                           | not public (built by partners, [RTX PRO Server][prosrv])                  | servers; 96 GB and 1,597 GB/s per GPU, 8 GPUs per server ([RTX PRO Server][prosrv]) |
| MacBook Pro M5 Max 128 GB (`m5max`)                                   | not published                                                                                                                                   | not published (Apple lists maximum power only for desktops) → electricity unknown              | 6,699: 14-inch, 18-core CPU / 40-core GPU, 128 GB, 2 TB ([store][mbp])    | machines                                                                            |
| Mac Studio M5 Ultra 512 GB (`studiom5u`)                              | not published                                                                                                                                   | 385 W maximum at the wall, 512 GB / 16 TB ([Apple 102027][studiopw], published 2026-09-21)     | 22,299: 36-core CPU / 80-core GPU, 512 GB, 1 TB ([store][studio])         | machines                                                                            |
| Mac mini M5 Pro 64 GB (`minim5pro`)                                   | not published                                                                                                                                   | 145 W maximum at the wall, 64 GB / 8 TB ([Apple 103253][minipw])                               | 2,699: 15-core CPU / 16-core GPU, 64 GB, 512 GB ([store][mini])           | machines                                                                            |
| Ryzen AI Max+ 395 mini PC (`strixhalo`)                               | not published                                                                                                                                   | 120 W, top of AMD's 45–120 W configurable TDP ([AMD][amd]) + 30 W platform `[assumption]`      | not public (several makers, no AMD price)                                 | machines                                                                            |
| DGX Spark (`dgxspark`)                                                | not published (FP4 only)                                                                                                                        | 240 W power-supply rating, an upper bound ([NVIDIA][spark])                                    | 6,950, NVIDIA Marketplace ([marketplace][sparkbuy])                       | machines                                                                            |
| MacBook Air M5 16 GB (`mbair5`, newcomer path)                        | not published                                                                                                                                   | not published; ships with a 40 W adapter (60 W max) ([Apple specs][air]) → electricity unknown | 1,299: 13-inch, 10-core CPU / 8-core GPU, 16 GB, 512 GB ([store][airbuy]) | machines                                                                            |
| Windows laptop 16 GB (`winlaptop16`, newcomer path)                   | no single figure                                                                                                                                | not modelled (varies by maker)                                                                 | not one price                                                             | machines                                                                            |

The two everyday machines exist for the newcomer path ([INTERACTION_MODEL.md](INTERACTION_MODEL.md#newcomer-path)). The MacBook Air figures are Apple's (16 GB unified memory, 153 GB/s, checked 2026-12-02). The Windows laptop is a stand-in, not a product: 16 GB `[assumption]`, about 90 GB/s from DDR5-5600 dual channel `[assumption]` (as `assumptions.systemRamBandwidthGBs`), half of memory usable by integrated graphics `[assumption]`, llama.cpp on Vulkan ([build docs][lcppbuild]). The `needs` tiles map to existing purposes and to `goodFor` tags already on the model cards; the `devices` list maps to these machines (gaming PC → the RTX 5080 desktop with 32 GB RAM `[assumption]`; phone and "not sure" → no machine).

Prices are list prices on the date checked (GeForce: NVIDIA's launch prices; street prices have risen since), never retailer or press figures. A desktop's price covers the graphics cards only. Unknown prices stay `null` and sort last in `solve`.

### Hosts (`catalog.hosts`) and model shapes

The placement formulas read the host of a dedicated-GPU machine: memory channels and MT/s for the installed DIMMs, and each GPU's PCIe link. These facts are copied from the hardware research's reference builds (`pc-build-data/reference-builds`, checked 2026-12-03), which cite the vendor's page or manual for each; only the facts the formulas read are kept.

| Host (`id`)                                                | Used by                          | Memory                                                                                                                                           | GPU links (one-way)                                                                                                 | Sources                                                                                                                                                                                                                                                                                                                                                                                                                     |
| ---------------------------------------------------------- | -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `am5-9950x` (builds b01–b03)                               | RTX 5090, 4090 and 5080 desktops | 2 channels; two DIMMs DDR5-5600 (89.6 GB/s) up to 96 GB, four DIMMs DDR5-3600 (57.6 GB/s) above `[assumption: which population a RAM size uses]` | one GPU PCIe 5.0 x16; two at x8/x8; `x8x4-m2` (M.2_2 populated); `x16-chipset-x4` (second card in the chipset slot) | [AMD Ryzen 9 9950X](https://www.amd.com/en/products/processors/desktops/ryzen/9000-series/amd-ryzen-9-9950x.html) (Connectivity); ASUS manuals [E27104](https://dlcdnets.asus.com/pub/ASUS/mb/SocketAM5/ROG_CROSSHAIR_X870E_HERO/E27104_ROG_CROSSHAIR_X870E_HERO_EM_V5_WEB.pdf) p.8, [E28680](https://dlcdnets.asus.com/pub/ASUS/mb/SocketAM5/ProArt_X870E-CREATOR_WIFI/E28680_ProArt_X870E-CREATOR_WIFI_EM_V2_WEB.pdf) p.8 |
| `wrx90-9985wx` (b05)                                       | RTX PRO 6000 workstation         | 8 channels DDR5-6400; one 64 GB RDIMM per channel, so 128 GB fills 2 channels (102.4 GB/s) `[assumption: the reference build's module]`          | four GPUs at PCIe 5.0 x16                                                                                           | [AMD 9985WX](https://www.amd.com/en/products/processors/workstations/ryzen-threadripper/9000-wx-series/amd-ryzen-threadripper-pro-9985wx.html); ASUS [E27563](https://dlcdnets.asus.com/pub/ASUS/mb/SocketsTR5/Pro_WS_WRX90E-SAGE_SE/E27563_Pro_WS_WRX90E-SAGE_SE_EM_V4_WEB.pdf) p.9, p.69                                                                                                                                  |
| `trx50-9970x` (b04)                                        | checks                           | 4 channels DDR5-6400                                                                                                                             | three at PCIe 5.0 x16, one at 4.0 x16                                                                               | [AMD 9970X](https://www.amd.com/en/products/processors/ryzen-threadripper/9000-series/amd-ryzen-threadripper-9970x.html); ASUS [E26245](https://dlcdnets.asus.com/pub/ASUS/mb/SocketsTR5/Pro_WS_TRX50-SAGE_WIFI_A/E26245_Pro_WS_TRX50-SAGE_WIFI_A_EM_WEB.pdf) p.67                                                                                                                                                          |
| `epyc9555-12ch`, `epyc9555-8ch`, `epyc9555-mz33` (b06–b08) | checks                           | 12 channels at 6400 (614.4 GB/s); 8 of 12 wired (409.6 GB/s); 12 channels at 5200 with one DIMM each, 4000 with two (384 GB/s)                   | MZ33-AR1 Slot_4 PCIe 5.0 x16                                                                                        | [Supermicro H14SSL-N](https://www.supermicro.com/en/products/motherboard/h14ssl-n); [ASRock TURIND8X manual](https://download.asrock.com/Manual/TURIND8X-2T500W.pdf) p.9; [Gigabyte MZ33-AR1 manual](https://download.gigabyte.com/FileList/Manual/server_manual_mz33ar1_e_v3.0.pdf) p.10, p.15                                                                                                                             |

- **Card interfaces (`gpuLink`):** RTX 5090 and 5080 PCIe Gen 5, RTX 4090 Gen 4 (NVIDIA spec tables; x16 is the edge connector, inferred), RTX PRO 6000 Workstation and Server Edition PCIe 5.0 x16 (NVIDIA datasheet and family page), checked 2026-12-03. A link runs at the lower generation and width of slot and card.
- **Not known:** no catalog card has NVLink; no host states peer-to-peer support (`p2p: null`), so direct transfers are assumed `[p2pNote]`; the 8-GPU server's board, CPUs, memory population and GPU switch topology are not public, so its GPUs run at the card's interface `[gpuLinkNote]` and it has no RAM offload. No CPU has a sourced sustained matrix rate.
- **Model shapes (`model.shape`):** blocks, hidden size, query heads and head size from each model's `config.json` (Llama 3.3 70B and Llama 4 Scout from ungated copies of the gated repositories), checked 2026-12-03. They size the hidden states that cross PCIe or NVLink and the attention FLOPs of a prompt.
- **Engine offload modes (`offloadModes`):** llama.cpp keeps whole layers (`-ngl`) or the MoE experts of the first N layers (`--n-cpu-moe`) in system RAM ([CLI README, pinned](https://github.com/ggml-org/llama.cpp/blob/8c447d583f5705723106cd989ea4c2e1019214f4/tools/cli/README.md)); LM Studio's "Force Model Expert Weights onto CPU" moves every expert ([0.3.23 changelog](https://lmstudio.ai/changelog/lmstudio-v0.3.23)); Ollama offloads layers only. vLLM's CPU offload is not modelled (`offload: false`).

### Engines

| Engine    | Batching (sessions decoded together)                                         | Default parallel sessions                                                           | Setting                                  | Multi-GPU in one machine                                                     |
| --------- | ---------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- | ---------------------------------------- | ---------------------------------------------------------------------------- |
| llama.cpp | continuous batching, on by default ([server README][lcpp])                   | 4 (`--parallel -1` = auto)                                                          | `--parallel N`, `--ctx-size N × context` | layer split by default ([README][lcpp]); `row` / experimental `tensor` exist |
| Ollama    | parallel requests ([FAQ][ollama])                                            | 1 (MLX on Metal: chosen from free memory)                                           | `OLLAMA_NUM_PARALLEL`                    | spread across GPUs when the model does not fit one ([FAQ][ollama])           |
| MLX       | batched decoding in `mlx_lm.server` ([server.py][mlx]); off with `--kv-bits` | 32                                                                                  | `--decode-concurrency N`                 | one Apple GPU; Macs scale as separate copies                                 |
| vLLM      | continuous batching                                                          | 256 sequences (GPUs < 70 GiB), 1,024 (larger, not A100) ([v0.29.0 source][vllmseq]) | `--max-num-seqs`                         | tensor parallel, `--tensor-parallel-size N` ([docs][vllmtp])                 |
| LM Studio | continuous batching on the llama.cpp engine; MLX "coming soon" ([docs][lms]) | 4                                                                                   | Max Concurrent Predictions               | GPU allocation controls since 0.3.14 ([blog][lmsgpu]); layer split           |

None of these has a fixed maximum; the model uses the memory limit and reports the default and the setting to change. LM Studio's MLX runtime is the one engine here without batching: one session at a time.

Decode calibration per engine (`decodeEfficiency`, `moeStepMs`, `calibration` with note, source and credit in `catalog.json`):

| Engine            | Share of peak bandwidth | MoE cost per step | Basis                                                                                                                                                                                |
| ----------------- | ----------------------- | ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| vLLM              | 0.8                     | 2.4 ms            | Spheron (CC BY 4.0), one RTX PRO 6000: Qwen3.8-27B BF16/FP8 at 1–128 concurrent requests; MoE single-stream rows (Qwen3.6-35B-A3B FP8, Gemma 4 26B-A4B) 2.2–2.6 ms over bandwidth    |
| llama.cpp         | 0.7                     | 1.7 ms            | llm-speed (CC BY 4.0): RTX 4090 Qwen3.8-27B Q4_K_M at 0–32K context (0.70–0.72); MoE rows on RTX 3090/4090/5090 1.2–3.6 ms (median). CUDA only, used on every backend `[assumption]` |
| Ollama, LM Studio | 0.7                     | 1.7 ms            | `[assumption]` llama.cpp's values (both run llama.cpp kernels); Ollama dense rows agree (0.58–0.75); one Ollama MoE row on an M5 Max suggests about 5.6 ms there                     |
| MLX               | 0.7                     | 9.6 ms            | llm-speed: mlx-lm Qwen2.5 7B/14B/32B 4-bit on M3 Ultra / M3 Pro (0.66–0.80, median 0.73); MoE cost from one row (Qwen3-Next-80B-A3B 4-bit, M3 Ultra) `[assumption]`                  |

SGLang is not in the catalog's engines; Spheron also measures it, so it can be calibrated the same way when it is added.

For several models on one machine (`load.js`, [LOAD_MODEL.md](LOAD_MODEL.md)) each engine also records how it allocates KV memory (`memory.kv`: slots for llama.cpp, Ollama and LM Studio; a reserved pool for vLLM; dynamic for MLX) and whether it swaps models in and out (`loading`: Ollama and LM Studio do; llama.cpp only in router mode; vLLM and MLX keep one model per process), each with its source. Usage profiles (`usageProfiles`) take request sizes from Azure's public LLM traces and GitHub Copilot's coding-agent traces (CC BY); think times are assumptions.

### Assumptions (`catalog.assumptions`)

| Key                                                                                                                       | Value              | Meaning                                                                                                                                                                       |
| ------------------------------------------------------------------------------------------------------------------------- | ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `shortContextTokens`                                                                                                      | 1,024              | KV tokens a conversation holds at its start: the headline speed; speeds are also given at half and all of the window (memory always reserves the full window)                 |
| `defaultMaxBits`                                                                                                          | 8                  | the suggested best-quality version is the largest of 8 bits or fewer that fits (16-bit reads twice the bytes; Qwen's FP8 card: "nearly identical"); full precision on request |
| `kvSuggestGain`                                                                                                           | 0.15               | an 8-bit KV cache is suggested when it makes the build fit or the full-window speed at least 15% faster                                                                       |
| `computeUtilisation`                                                                                                      | 0.4                | share of the vendor's peak dense FP16/BF16 tensor rate reached in batched decoding                                                                                            |
| `hostDecodeEfficiency`                                                                                                    | 0.6                | share of the host's peak DRAM bandwidth reached by CPU layers or experts; not calibrated                                                                                      |
| `hostStageMs`                                                                                                             | 4.4 ms             | fixed cost per decode step of each layer the CPU runs; median of five llama.cpp `--n-cpu-moe` runs (llm-speed, CC BY 4.0), 2.8–8.6 ms by host                                 |
| `pcieLatencyUs` / `nvlinkLatencyUs`                                                                                       | 15 / 10 µs         | latency floor of one all-reduce or one copy between devices; NVLink anchored to one Spheron run (4 × B300, CC BY 4.0), PCIe not checked                                       |
| `activationBytes` / `tpActivationBytes`                                                                                   | 4 / 2 bytes        | bytes per hidden-state value at a GPU↔CPU or layer-split boundary (FP32) and in a tensor-parallel all-reduce (FP16/BF16)                                                      |
| `prefillChunkTokens`                                                                                                      | 512                | prompt tokens per micro-batch when RAM-resident weights are copied to the GPU for prompt reading (llama.cpp `-ub` default)                                                    |
| `systemRamBandwidthGBs`                                                                                                   | 89.6 GB/s          | DDR5-5600 dual channel, only for a machine with system RAM but no host in the catalog                                                                                         |
| `p2pNote`, `gpuLinkNote`, `layerSplitNote`, `replicasNote`, `hostComputeNote`, `prefillOffloadNote`, `attentionFlopsNote` | text               | the placement formulas' assumptions ([LOAD_MODEL.md §2](LOAD_MODEL.md#where-the-bytes-live-placement-formulas))                                                               |
| `desktopMaxGpus` / `workstationMaxGpus`                                                                                   | 2 / 4              | GPUs one desktop / workstation takes                                                                                                                                          |
| `desktopPlatformW` / `miniPcPlatformW` / `serverPlatformW`                                                                | 150 / 30 / 1,500 W | power around the GPUs or chip                                                                                                                                                 |
| `electricityUsdPerKwh`                                                                                                    | 0.1805             | US residential average, 12 months to September 2026 ([EIA Electric Power Monthly, Table 5.3][eia], released 2026-11-24)                                                       |
| `fastTps`                                                                                                                 | 30                 | per-stream speed shown as "fast" (capacity map, speedometer)                                                                                                                  |
| `prefillUtilisation`                                                                                                      | 0.7                | share of the dense tensor rate reached while reading prompts (anchored to a Spheron vLLM measurement, [LOAD_MODEL.md §7](LOAD_MODEL.md#7-calibration-against-measurements))   |
| `modelLoadGBs`                                                                                                            | 2 GB/s             | speed of loading a model file when an engine swaps it in                                                                                                                      |
| `load…Note`                                                                                                               | text               | the load model's formula assumptions: independent users, models taking turns, prompt-reading share, slot sizing, no offload in a mix, idle↔max power                          |

Model facts used: the KV-cache shape (`kv`, §5), the model shape (`shape`, above) and, for mixture-of-experts models, routed experts per token and in total (`experts`, from each model's `config.json` / card, already in the model notes). Qwen3.8-2.4T has no recorded expert counts, so its batched speed is unknown.

### Worked requirement `[estimate]`

`solve({ modelId: 'qflash', concurrency: 512, contextTokens: 262144 })` — Qwen3.8 Flash-Next, 512 sessions of 256K at ≥ 10 tokens/s each. One session's cache at 256K is 6.4 GB (12 full-attention layers × 2 KV heads × 256 × 2 bytes × 2), so 512 sessions need about 3.3 TB of cache on top of the weights. No desktop, workstation or Mac reaches it within 8 machines (a Mac Studio M5 Ultra holds 42–47 such sessions, but with all of them running each gets about 4 tokens/s; it keeps 14–18 at ≥ 10 tokens/s). The catalog's answer is 5–6 RTX PRO Servers (40–48 GPUs) with vLLM, tensor parallel over each server's 8 GPUs: 5 servers with UD-Q2_K_XL (about 22 tokens/s each, 11,500 total, 31.5 kW, about $5.70/hour) or 6 with UD-Q4_K_XL, FP8 or Q8_0 (21–24 tokens/s each, 37.8 kW, about $6.80/hour); price not public.

## 9. Offers for the non-local routes

The `assistant_app`, `model_api`, `hosted_weights` and `rented_gpu` routes ([AUDIENCES.md §2](AUDIENCES.md#2-routes-are-answers-not-experience-levels)) read four snapshot files in `demo/voice-builder/offers/` through the pure functions in `offers.js`. These are demo-only shopping records, not contract types; nothing in `contracts/v1` changes. Market: US, USD, list prices before tax. Every number or policy row carries its source URL, the date it was checked and a status: `sourced`, `inferred` (derived or interpreted, and shown as such) or `unknown` (`null`, never 0 or "free"). A monthly cost with unknown parts is a known subtotal plus the named unknowns.

| File             | Contents (snapshot 2026-12-02)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | Sources                                                                                                                                                                              |
| ---------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `plans.json`     | 51 assistant-app plans from 10 vendors: free tiers and paid tiers of ChatGPT, Claude, Gemini / Google AI and Workspace, Microsoft Copilot / Microsoft 365, Perplexity, Mistral Vibe, Grok, Meta AI, DeepSeek, plus Apple Intelligence. Price and billing options, seat limits, entitlements, published limits, training default and opt-out, retention, other policies, official start link and an `affiliate` slot that is always `null`                                                                                                     | Vendor pricing, help-center and privacy pages                                                                                                                                        |
| `api.json`       | 46 closed-model API price sheets (OpenAI, Anthropic, Google, xAI, Mistral, DeepSeek, Amazon Nova, Cohere): uncached input, cached input, output, cache writes and storage, long-context band, batch, off-peak, intro price changes, context limit                                                                                                                                                                                                                                                                                             | Providers' API pricing and model pages; Amazon Nova from the AWS Price List API                                                                                                      |
| `endpoints.json` | 472 serverless endpoints for 112 open models (16 of them in `catalog.json`): price, quantization, context limit, retention policy where the provider publishes one, speed measured by the Hugging Face router, speed claimed by the provider                                                                                                                                                                                                                                                                                                  | Together, Fireworks, Groq, Cerebras, DeepInfra and Baseten pricing pages (72 rows); the Hugging Face router model list `router.huggingface.co/v1/models` (400 more rows, attributed) |
| `rentals.json`   | 776 GPU rental offers for 22 GPU types (snapshot 2026-12-03): 671 rows read through United Compute (`via: unitedcompute`: 48 clouds, on demand and spot, one GPU or a whole 2-, 4- or 8-GPU machine, cloud type, stock level, regions, the source's check time `checkedAt`) and 105 hand-checked rows (2026-12-02) for what United Compute does not list: reserved and committed-use, DWS Flex-start and serverless prices, and the clouds it does not track (CoreWeave, Together, Azure). Per-GPU or per-instance billing, GPUs per instance | [United Compute GPU price API][ucapi] (CC BY 4.0); Runpod (GraphQL API), Lambda, CoreWeave and Together pricing pages; Azure retail price API; Google Cloud pricing page             |

**How costs are computed.** Plans: the monthly-billing price, else the annual one marked `annualOnly`; × billable seats (the seat minimum applies), or one personal subscription per person. Sales-led plans have no price, so their cost is unknown; usage billed at API rates and required base licences are named unknowns. APIs: uncached input, cached input and output at their own rates (`tokens / 1,000,000 × rate`). A prompt above a model's long-context threshold pays the long-context rates for the whole request (OpenAI > 272K, xAI ≥ 200K, Claude Haiku 5.5 > 100K, Gemini 3.1 Pro > 200K). Batch, off-peak, priority and regional rates are listed but never applied. A cached share above 0 adds cache writes or storage as an unknown. Rentals: billed units (whole instances for per-instance prices and for per-GPU prices sold only as multi-GPU instances) × unit price × hours; reserved capacity bills all 730 hours a month; storage and data transfer are always named unknowns.

**Eligibility.** `plansFor` returns every plan as `eligible`, `not_confirmed` or `excluded` with the reasons. `device_only` excludes every hosted plan. `no_training` keeps plans that don't train by default or have a published opt-out (with "turn it off in settings"), excludes training without an opt-out, and leaves an unpublished default or opt-out as `not_confirmed`. A need such as reading files counts only with a sourced entitlement; general chat covers writing, everyday questions and learning as an inference.

**Rights exclusions.**

- **Vast.ai:** nothing is fetched from Vast.ai, and the Vast.ai rows of the research scrape stay dropped (its Terms prohibit automated retrieval to compile a database without written permission). Vast.ai marketplace offers appear only as United Compute rows (`via: unitedcompute`). For those we rely on United Compute's CC BY 4.0 licence, not on Vast.ai's terms.
- **OpenRouter:** nothing from its API is used. That covers the 352-endpoint snapshot, its quantization fields and its zero-data-retention list, so Together's and Baseten's retention stays unknown. The Hugging Face router snapshot in the research file was matched through OpenRouter ids, so it was replaced by a direct fetch of the HF router list (`hf-router-models.json`, same date).
- **AWS:** prices come only from the AWS Price List API files (`bedrock.json`, EC2 `index.json`), not the website.
- **Runpod:** prices come from its GraphQL API. Community-cloud values of exactly 0.50 look like placeholders and are dropped.
- **Also dropped:**
  - Cohere Model Vault: managed hosting, not compute the user operates.
  - Copilot Pro: discontinued.
  - Azure's ND H200 v5 spot price, which the API returns equal to on-demand.
  - A stale Spheron GH200 row.
  - Rows with no published price ("contact sales").
- **Each file records its exclusions** in its `excluded` header.
- **Spot-check:** 25 random values were re-fetched before import. 24 matched and 1 matched only in part. See `offers/SPOTCHECK.md`.

**Refresh.** Run `node demo/voice-builder/offers/import.mjs --from <research dir>`, then `npx prettier --write demo/voice-builder/offers`. Re-importing the same research files gives the same output and keeps the United Compute rows already in `rentals.json`. Then run `npm run demo:voice:prices` (below) and `node demo/voice-builder/offers.check.mjs`. Spot-check corrections are part of the importer, so a refresh keeps them until the research files change. Suggested cadence, from the research notes:

| Data                                                                                                                           | Cadence                    | How                                                                                                                                                                         |
| ------------------------------------------------------------------------------------------------------------------------------ | -------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Hugging Face router endpoints                                                                                                  | daily, automatic           | `GET https://router.huggingface.co/v1/models` (no key); flag price changes over 10% for review                                                                              |
| AWS EC2 / Bedrock, Azure GPU prices                                                                                            | weekly, automatic          | AWS Price List files `b0.p.awsstatic.com/pricing/2.0/meteredUnitMaps/{ec2,bedrock}/USD/current/…`; Azure Retail Prices API `prices.azure.com/api/retail/prices` (throttles) |
| Runpod GPU prices                                                                                                              | weekly, automatic          | `https://api.runpod.io/graphql`, `gpuTypes { securePrice communityPrice }`                                                                                                  |
| Closed-model API sheets                                                                                                        | weekly and on every launch | OpenAI, Anthropic, Gemini, Cohere and Fireworks serve Markdown versions of their docs                                                                                       |
| Assistant plans and privacy pages                                                                                              | weekly                     | manual review; several pricing pages render prices client-side                                                                                                              |
| Provider and GPU-cloud pricing pages (Together, Fireworks, Groq, Cerebras, DeepInfra, Baseten, Lambda, CoreWeave, Nebius, GCP) | weekly                     | HTML parsing; check row counts, layouts change                                                                                                                              |
| Spheron (marketplace)                                                                                                          | manual only                | no automated polling without permission (research note); shown as "from $X, as of date"                                                                                     |
| United Compute GPU offers, Watt & Rack, Coloprice                                                                              | daily, automatic           | `npm run demo:voice:prices`; the browser also reads United Compute and the colocation files live (below)                                                                    |
| Expiring prices                                                                                                                | on the date                | Gemini 3.8 / 3.6 Flash double on 2027-01-01; OpenAI Ultrafast on 2027-03-01; Microsoft and Workspace promotions                                                             |

Known gaps: Nebius Token Factory's price page needs a login, so Nebius endpoints come only through the HF router. Retention terms for Together, Baseten and Cerebras are not on their own pages. Context limits are missing for several Gemini and Nova models. Pricing pages that render prices in the browser left Perplexity Pro's monthly price, Workspace monthly prices and the xAI Teams price uncaptured.

### Live and keyless prices

Three sources need no account or key and send CORS headers, so `npm run demo:voice:prices` (`offers/refresh.mjs`) rebuilds their snapshots and the browser can read them live. All three are CC BY 4.0, so each value carries its credit. The pure normalisers live in `offers/sources.js` and are shared by the refresh script, the browser module `live-prices.js` and `offers.check.mjs`.

| Source                                   | What the demo uses                                                                                                                                                           | Credit shown                                           |
| ---------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------ |
| [United Compute][ucapi] `/api/v1/offers` | rented-GPU offers, checked by United Compute every 15 minutes                                                                                                                | "Data: United Compute (unitedcompute.ai), CC BY 4.0"   |
| [Watt & Rack][wattrack] retail JSON      | US operator rate cards that state kW; USD per kW-month = price / kW stated (Watt & Rack's derived figure). Operator cards stay the operators' and are cited by their own URL | "Watt & Rack (wattandrack.com), CC BY 4.0"             |
| [Coloprice][coloprice] index JSON        | US wholesale benchmarks per market, USD per kW-month for a 250–500 kW requirement (CBRE figures, cited with their report)                                                    | "Source: Coloprice — https://coloprice.com, CC BY 4.0" |

**Rentals from United Compute.** The refresh reads every offer of the United Compute GPU ids mapped to the demo's GPU types (`UC_GPU`). It keeps an offer only if it is a whole GPU: MIG slices and fractional or shared GPUs are dropped. It must also be fresh: `fresh: true` and checked within 2 hours of United Compute's `updated_at`; stale offers have no current price. Sold-out offers are dropped. A cloud that publishes no availability keeps its list price, labelled as such. Machine sizes are 1, 2, 4 or 8 GPUs, at on-demand or spot prices. Per demo GPU, cloud, cloud type, pricing and machine size the cheapest listing is kept. Then the 4 cheapest clouds per GPU, machine size, pricing and cloud type stay in the snapshot, so it remains a small static file; the live fetch sees them all. Hand-checked rows of a cloud United Compute tracks are superseded at on-demand and spot prices only.

**Colocation ranges.** `facilityCost(…, colo: true)` (through `coloLine`) gives the colocation line a sourced range per US state. Retail is the min–max USD per kW-month of the operator rate cards in that state's markets; `'US'` takes every US card. Wholesale is the benchmark of that state's markets; `'US'` takes the North America average. Below 250 kW the retail range applies, from 250 kW the wholesale one, and `amountRange` is that range × kW. The CBRE H2 2025 figure stays on the line as the cited market reference (`rate`). A state with no published card or benchmark keeps only the reference (status `reference`, `amountRange` null), never another state's price and never 0. The line's amount stays null and the colocation fee stays a named unknown: a range is not a quote. Retail cards are for racks of 2–8 kW, so a larger load says "expect a quote".

**In the browser** (`live-prices.js`, hooked in `app.js`): for each rented-GPU candidate read through United Compute, the page fetches that GPU's live offers. For a colocation facility it fetches the Watt & Rack and Coloprice files. It fetches only when online, with an 8-second timeout and a 15-minute cache (memory and `localStorage`); a failed fetch keeps the snapshot and retries after 2 minutes. Rendering never waits: cards first say "snapshot · 3 Dec 2026", and once the fetch lands they say "live · checked 14:05", with the source's own check time. When the price moved they add "now $X/GPU-h (snapshot $Y/GPU-h)", and "not offered now" when the offer is gone. A live colocation file states only a date, so it reads "live · updated 29 Oct 2026". Costs and rankings stay on the snapshot.

**Electricity (EIA) hook.** The EIA API v2 needs a key, which must not ship in the page, so it is not fetched yet. A future refresh reads it at build time from the environment variable `EIA_API_KEY` (`EIA_KEY_ENV` in `offers/sources.js`, with the retail-sales endpoint `EIA_RETAIL_SALES`) and writes only the prices to `facility.json`, never the key. Until then EIA Table 5.6.A stays hand-imported.

**Refresh script.** `npm run demo:voice:prices` rebuilds `rentals.json` and `colo.json` and writes them Prettier-formatted. The same source data gives byte-identical files. It prints a diff summary: rows added and removed, price changes (the largest first), re-checked rows and the offers dropped by reason. `-- --dry-run` writes nothing. A failed or stale source leaves its file untouched and exits non-zero.

### Teams, regulated data, on-prem and facilities (phase 3)

Five more snapshot files in `demo/voice-builder/offers/` serve the team, `own_server`, `buy_or_colo` and `hybrid` answers ([AUDIENCES.md §1 and Phase 3](AUDIENCES.md#phase-3--teams-on-prem-facilities-regulated-and-hybrid)). The same importer builds them from the `phase3/` folder of the research snapshot. Each file has the `{snapshot, market, rights}` header, and every fact is `{value, source, checked, status}`. A fourth status, `vendor_states`, marks BAAs and certifications: what the vendor says on its own pages, never a verdict. No file or function says "compliant", "approved" or "safe". The importer refuses to write those words, and the checks test for them.

| File              | Contents (snapshot 2026-12-02)                                                                                                                                                                                                                                                                                                                                                                              | Sources                                                                                                                                 |
| ----------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `team-admin.json` | 13 business-plan records joined by key to 18 plans in `plans.json`: seat minimum and maximum, SSO, SCIM, admin console, audit logs, retention controls, residency, training default, DPA, BAA, FedRAMP, certifications, trust center. For each of the 10 requirement keys, an outcome (`yes` / `no` / `not_confirmed`) with its note, plus plan-level overrides (e.g. Business Starter has no data regions) | Vendor pricing, help-center, privacy, legal and trust pages; FedRAMP from the GSA marketplace data file                                 |
| `compliance.json` | 21 records: 8 API vendors, 8 open-model hosts, Azure OpenAI/Foundry, Bedrock, Vertex/Agent Platform and 3 FedRAMP listings. Each has BAA, FedRAMP, residency, retention controls (zero retention), training default, DPA, certifications, the subject ids it answers for (`api.json` vendor ids, `endpoints.json` provider ids) and requirement outcomes                                                    | Vendor docs and terms; GSA FedRAMP marketplace data file (updated 2026-05-19, may lag the live site)                                    |
| `onprem.json`     | 13 systems from a Mac Studio to a GB300 NVL72: GPUs, accelerator memory, price or "quote required" (null), power (measured or rated maximum; PSU nameplate kept apart), rack units, cooling, and `catalogHw` where the system is a `catalog.json` machine (DGX Spark, the 8-GPU RTX PRO server)                                                                                                             | Apple, NVIDIA, Dell, Supermicro, Lenovo and HPE store and spec pages; prices "as of 2026-12-02, US online price"                        |
| `facility.json`   | EIA Table 5.6.A, September 2026 (released 2026-11-24): residential, commercial and industrial ¢/kWh for 50 states, DC and the US total; PUE 1.52; the colocation market reference ($196.25 per kW-month) and one published retail example                                                                                                                                                                   | [EIA][eia56a]; Uptime Institute Global Data Center Survey 2026 (one figure); CBRE North America Data Center Trends H2 2025 (one figure) |
| `colo.json`       | 11 US retail colocation rate cards with a stated kW (Watt & Rack, checked 2026-09-26 to 2026-10-29) and 11 US wholesale benchmarks (Coloprice index, updated 2026-10-01, H2 2025 – Q2 2026), each with its US states; US cards without a stated kW (18) and other countries are counted, not used. Built by `npm run demo:voice:prices`                                                                     | [Watt & Rack][wattrack], [Coloprice][coloprice] (both CC BY 4.0); operator rate cards and CBRE reports cited by their own URLs          |
| `checklists.json` | 37 buyer evidence questions in 5 domains (HIPAA, ABA Opinion 512, FedRAMP, GDPR Art. 28, FERPA/COPPA), each with why it matters, a source and the date checked                                                                                                                                                                                                                                              | HHS, americanbar.org, fedramp.gov, EUR-Lex, eCFR, studentprivacy.ed.gov, FTC                                                            |

**What the outcomes mean.** `yes`: the vendor states the feature or agreement is offered for that plan or service; conditions such as "needs a signed agreement" or "by approval" are in the note. `no`: the vendor states it is not offered, or the registry has no listing (FedRAMP). `not_confirmed`: unclear, inferred, contradicted between pages, or not published. A fact that does not exist for a subject (e.g. SSO for an API) is `not_confirmed`, never `no`. A `yes` is evidence to review, not coverage: whether an agreement is executed and covers the configuration is the first checklist question.

**Functions in `offers.js`.**

- `teamPlansFor({ seats, peak, requirements, dataClass })` evaluates the team and enterprise plans with admin records. It returns the `plansFor` shape plus `admin` facts, `meets`, the asked `requirements` with their sources, `seatRules`, a `license` row and `evidence`.
  - **Exclusions.** A `no` on an asked requirement excludes the plan, as do seats above the maximum or below the minimum. A `not_confirmed` lists the plan apart.
  - **Seat rules** come from `plans.json` first, then from the admin record. Unpublished minimums are null, never 0.
  - **Health data** adds the BAA as a requirement (`impliedRequirements`). Other data classes only add evidence items.
  - **Seats and load stay separate.** The licence is seats × price. `peak` is echoed for the load row and never changes the licence.
- `complianceFor({ subjectId, dataClass, requirements, kind })` returns facts, outcomes, `met`, `missing` (the data class's evidence items that are not `yes`) and `checklistIds` for a plan, API vendor, open-model provider or compliance record.
  - GPU rental clouds have no records. With `kind: 'rental'`, everything stays missing.
- `onpremFor({ gpusNeeded, memoryGb, budget, rackUnitsMax, powerKwMax })` returns every system with `fit` (`fits` / `not_confirmed` / `excluded`) and reasons.
  - A published value over a limit excludes the system.
  - A quote-required price, or unpublished power or rack units, leaves it `not_confirmed`.
- `facilityCost({ state, tariff, itKw, hoursPerMonth, pue, colo })` computes itKw × PUE × hours × the EIA average for the state and tariff. Two lines show the split: IT energy and PUE overhead.
  - **Assumptions** (PUE, tariff, price, hours) are labelled: `sourced`, `assumed` default, or `user` override.
  - **Tariff** defaults to commercial. Residential is labelled as home use only.
  - **Always unknown:** demand charges, time-of-use rates, network, and the room's power and cooling equipment. A known amount is therefore partial.
  - **Colocation** adds a colocation line with the published per-kW range for the state (retail rate cards, or the wholesale benchmark from 250 kW), the range × kW as `amountRange` and the CBRE figure as the cited reference. The line has no amount, and the colocation fee stays "quote required". A state with no published rate keeps only the reference (see "Colocation ranges" above).
  - **Unknown state, tariff, load or PUE** (below 1.0) gives an amount of null.
  - `facilityStates()` lists the picker's areas.
- `checklistFor(dataClass)` returns the evidence questions for `health`, `legal`, `public_sector`, `eu_personal` or `student`. It returns `[]` for `none`.

**Unit economics (`offers.js`).** These compare routes per million output tokens and over time. Every input is a fact row with a status (`sourced`, `assumed`, `user`, `estimated`, `derived`, `range` or `unknown`), and the user can edit the assumed ones. An unknown input leaves the figure unknown, or gives a known subtotal with the unknown named. It is never shown as 0.

- `costPerMtok({ kind, … })` returns the cost per million output tokens:
  - **`usage`** (API or endpoint): the list output price, plus the input each request sends, per output token. It needs the request size.
  - **`rental`:** the hourly rate × the hours billed ÷ the tokens served in those hours.
  - **`owned`:** the hardware written off over 3 years (an editable assumption, with no resale value), plus electricity, plus colocation for servers to buy. Colocation uses the published per-kW range, so the figure is a low–high band. The total is divided by the tokens served.
  - **Tokens served:** the stated demand, capped at what the machine makes in the powered or billed hours. Without a demand it is that full capacity, and the basis says so.
  - **`plan`:** n/a. A plan charges a flat price per seat, with usage limits instead of a price per token.
- `breakEven({ fixedMonthly, apiPerRequest, capacityRequestsPerDay })` returns the requests per day at which a fixed monthly cost (owning, or renting for the stated hours) beats paying an API per request. It also says whether that point is within the machine's capacity, and gives a `series` for a small chart.
- `ownershipCost({ years, capex, energyMonthly, coloMonthly, rentMonthly, apiMonthly })` returns the cash for owning, renting and the API over 1, 3 and 5 years.
  - Resale value, support contracts and staff time are always named as not included.
  - A rental counts only when it is sized for the same sessions.
- `economicsFor(cand, ctx)` applies these three functions to one shortlist candidate. The reference API is the cheapest API at this use (`routeTops.model_api`), and the result names it.

**Wording fixes in the snapshot** (QA sweep, 2026-12-03). `import.mjs` applies them again on every import (`TEXT_FIXES`, `planTitle`):

- No file names in buyer text.
- Plan titles without a doubled product word ("Microsoft 365 Copilot Business").
- xAI's company is named as its DPA page names it: "SpaceX Super Intelligence (SpaceXSI)". Checked on 2026-12-03 at spacexsi.com/legal/data-processing-addendum.
- Numbered zones from Chinese clouds read as "zone 16" (`regionWord`).
- Endpoint number formats are in capitals (FP4, BF16).

**Rights.**

- **US government sources** (EIA, HHS, ED, eCFR, FTC, GSA/FedRAMP) are cited with links. EIA is cited as "U.S. Energy Information Administration, Electric Power Monthly, Table 5.6.A".
- **Uptime and CBRE** are © all rights reserved, so only one figure each is stored. Not stored: the Uptime trend series, its search-summary figures (1.36, 1.45) and CBRE's second figure.
- **ABA Opinion 512:** the questions paraphrase it and link the official URL. The Internet Archive copy, used while americanbar.org was down, is kept only as `readVia`.
- **Vendor pages** are stored as facts and short quotes with links.
- **CC BY 4.0 data** (United Compute, Watt & Rack, Coloprice) is shown with its credit line and a link, in the source popovers and on the files.
- **Hardware prices** are dated facts, possibly captured during promotions. Re-check before showing one as a current offer.
- **Spot-check:** 10 random built values were re-fetched; all 10 matched. See `offers/SPOTCHECK.md`.

**Refresh** (from the research notes):

| Data                                    | Cadence                                    |
| --------------------------------------- | ------------------------------------------ |
| Hardware store prices                   | weekly, and daily from November to January |
| EIA Table 5.6.A                         | monthly on release (next: 2026-12-23)      |
| FedRAMP marketplace                     | monthly and on vendor announcements        |
| Plan admin features and BAA scope pages | monthly                                    |
| Certifications                          | quarterly                                  |
| Uptime PUE                              | yearly                                     |
| Regulatory sources                      | quarterly                                  |

**Known gaps:**

- **Validity:** report dates and scopes are missing for every certification.
- **Seat minimums** for Enterprise plans are unpublished.
- **Gemini data regions:** coverage is unclear.
- **Claude app residency** is unpublished.
- **Mistral Team:** SSO, SCIM and retention are unclear.
- **Server power:** typical draw is unpublished for every server.
- **Unpriced systems:** Dell, HPE and Lenovo RTX PRO systems, DGX B300 and GB300 NVL72.
- **Facility costs:** no utility tariffs or demand charges; no colocation rate that states power per cabinet.
- **Rental clouds:** no compliance records for GPU rental clouds.

[rtxwp]: https://images.nvidia.com/aem-dam/Solutions/geforce/blackwell/nvidia-rtx-blackwell-gpu-architecture.pdf
[rtx50]: https://nvidianews.nvidia.com/news/nvidia-blackwell-geforce-rtx-50-series-opens-new-world-of-ai-computer-graphics
[rtx40]: https://nvidianews.nvidia.com/news/nvidia-delivers-quantum-leap-in-performance-introduces-new-era-of-neural-rendering-with-geforce-rtx-40-series
[prowp]: https://www.nvidia.com/content/dam/en-zz/Solutions/design-visualization/quadro-product-literature/pdf/NVIDIA-RTX-Blackwell-PRO-GPU-Architecture-v1_1.pdf
[prods]: https://www.nvidia.com/content/dam/en-zz/Solutions/data-center/rtx-pro-6000-blackwell-workstation-edition/workstation-blackwell-rtx-pro-6000-workstation-edition-nvidia-us-3519208-web.pdf
[prose]: https://www.nvidia.com/en-us/data-center/rtx-pro-6000-blackwell-server-edition/
[prosrv]: https://www.nvidia.com/en-us/data-center/products/rtx-pro-server/
[mbp]: https://www.apple.com/shop/buy-mac/macbook-pro
[studio]: https://www.apple.com/shop/buy-mac/mac-studio
[studiopw]: https://support.apple.com/en-us/102027
[mini]: https://www.apple.com/shop/buy-mac/mac-mini
[minipw]: https://support.apple.com/en-us/103253
[amd]: https://www.amd.com/en/products/processors/laptop/ryzen/ai-300-series/amd-ryzen-ai-max-plus-395.html
[spark]: https://www.nvidia.com/en-us/products/workstations/dgx-spark/
[sparkbuy]: https://marketplace.nvidia.com/en-us/enterprise/personal-ai-supercomputers/dgx-spark/
[air]: https://www.apple.com/macbook-air/specs/
[airbuy]: https://www.apple.com/shop/buy-mac/macbook-air
[lcppbuild]: https://github.com/ggml-org/llama.cpp/blob/master/docs/build.md
[lcpp]: https://github.com/ggml-org/llama.cpp/blob/master/tools/server/README.md
[ollama]: https://docs.ollama.com/faq
[mlx]: https://github.com/ml-explore/mlx-lm/blob/main/mlx_lm/server.py
[vllmseq]: https://github.com/vllm-project/vllm/blob/v0.29.0/vllm/engine/arg_utils.py
[vllmtp]: https://docs.vllm.ai/en/latest/serving/parallelism_scaling.html
[lms]: https://lmstudio.ai/docs/app/advanced/parallel-requests
[lmsgpu]: https://lmstudio.ai/blog/lmstudio-v0.3.14
[eia]: https://www.eia.gov/electricity/monthly/epm_table_grapher.php?t=table_5_03
[eia56a]: https://www.eia.gov/electricity/monthly/epm_table_grapher.php?t=epmt_5_6_a
[ucapi]: https://unitedcompute.ai/api
[wattrack]: https://wattandrack.com/colocation/pricing/
[coloprice]: https://coloprice.com/data/
