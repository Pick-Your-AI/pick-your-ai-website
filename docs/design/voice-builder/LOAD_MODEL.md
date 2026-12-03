# Voice builder: multi-model load model (`load.js`)

Status: **estimate, partly calibrated.** Several models run on one machine (or on N identical machines), each with its own users. The question is whether the mix fits, how fast each model's users get answers at typical and busy moments, how many users each model can take, and what limits it. `load.js` is a pure module built on the single-model formulas in `estimator.js` / `capacity.js` ([PICKER_ARCHITECTURE.md §5c](PICKER_ARCHITECTURE.md#5c-capacity-model-capacityjs)). Facts, sources and assumptions live in `catalog.json`; every result lists the assumption keys it used and their `[assumption]` texts. Checked on 2026-12-02.

```js
loadOf({
  hwId: 'pro6000',
  ram: 128,
  count: 1, // as capacityOf: GPUs in one box, or identical machines
  deployments: [
    {
      modelId: 'q36',
      recipe: 'FP8',
      engineId: 'vllm',
      contextTokens: 32768,
      users: 200,
      profile: 'chat',
    },
    {
      modelId: 'gptoss20',
      recipe: 'MXFP4',
      engineId: 'vllm',
      users: 40,
      profile: { id: 'rag', thinkSeconds: 60 },
    },
  ],
  percentile: 0.95,
  minPerStreamTps: 10,
}); // → { fit, reason, machine, deployments: [...], assumptions, assumptionNotes, estimate: true }
```

## 1. Users become streams

A deployment has `users` (people or agents in an active session) and a usage profile: prompt tokens per request (`promptTokens`, history included), the share served from the prefix cache (`cachedShare`), reply tokens (`outputTokens`) and the pause between a reply and the next request (`thinkSeconds`, Z).

- Each user alternates think time Z and service time S (waiting for and receiving a reply). The share of time a user is busy is `p = S ÷ (Z + S)`; their request rate is `1 ÷ (Z + S)`.
- Users act independently `[assumption]`, so the number of active streams of a deployment is **Binomial(users, p)**: the finite-population form of the Poisson/Erlang model, which it approaches when there are many users who are each rarely busy. Deployments of the same model, version and engine share one loaded copy, and their streams add up (a convolution of binomials).
- S depends on speed, and speed depends on how many streams are active. The model iterates (damped) to the fixed point: `S = TTFT + (outputTokens − 1) × round × stretch`. Slower answers mean fewer requests per hour, so the loop corrects itself and closed populations stay stable.
- **Waiting for a slot.** An engine serves at most its slots at once (one, for an engine that does not batch that format). Streams beyond them wait: a stream gains a token only in rounds it is served, so `stretch = E[active] ÷ E[min(active, slots)]` lengthens each request and lowers its per-stream speed. Throughput therefore stays bounded by what the engine can serve (100 users on a one-slot engine share one stream's speed), and so do the maximum-user figures.
- Reported per deployment: streams p50 / p95 / p99 and at the chosen percentile, busy share, requests per user-hour. With several machines, users are whole people: each machine gets ⌊users ÷ machines⌋ and the first `users mod machines` get one more. The fullest machine sets fit, memory and speed (the stream figures are per machine); throughput and mean streams add up what each machine actually serves.
- **Memory reserve.** With "keep memory free for other apps" the pool is reduced by `reserveGb` (catalog assumption) per machine, as in the single-model estimate.
- **Unknown cache.** A model without a cache shape (`kv` null) has unknown speed and an unknown fit as soon as one of its users is active; its cache is never counted as zero.

## 2. Shared bandwidth and compute

- **Decode step** of one model with n streams, from `estimator.decodeRate`: bytes read = weights (MoE: shared part plus the experts the batch touches, `E × (1 − (1 − k/E)^n)`) + n × KV of the tokens a stream holds (prompt + half the reply). Where those bytes live sets the time (next section): all in GPU or unified memory, part in system RAM, split over GPUs by layers or by tensors. The compute cap is 2 × active parameters × n FLOPs against the dense FP16/BF16 rate × `computeUtilisation`, and mixture-of-experts models add the engine's measured fixed cost per step (`moeStepMs`); see §7.
- **Models take turns** `[assumption]`: in each round every model with active streams runs one step, so a round lasts `Σ step time` and every active stream gains one token per round. One model's speed therefore drops with the other models' load (their weights and KV are read in the same round).
- **Prompt reading** is compute-bound and contends with decode `[assumption]`: its share of machine time is `ρ = Σ arrivals × prompt seconds` (`estimator.prefillSeconds`: 2 × active parameters × uncached prompt tokens plus causal attention on the full-attention layers, against the dense rate × `prefillUtilisation`, plus the placement's link time below), and rounds stretch to `Σ step ÷ (1 − ρ)`. Time to first token ≈ `prompt reading ÷ (1 − ρ) + one round`. Where the vendor publishes no compute rate (Apple, AMD, DGX Spark), prompt reading is left out, the result says `prefillIncluded: false`, and TTFT is null.
- **Distributions, not averages.** A model's round, given it has a stream, is the sum of its own step time (conditioned on ≥ 1 stream) and every other model's step time over that model's stream distribution. The sum is computed exactly (up to 20,000 combinations) or on a 1,024-bin grid. From it come per-stream tok/s at p50 and at the percentile, and **P(per-stream speed below the floor)**.
- **Machine:** share of peak memory bandwidth in use with every model at its p50 or percentile streams; prompt-reading share ρ; busy share = P(any stream active).

### Where the bytes live: placement formulas

From the hardware research's build model (BUILD_MODEL.md §3–4, 2026-12-02). Stages that run one after another for one token add up; GPU memory reads and GPU compute overlap (the longer counts). `W`, `KV`: bytes read per step; `B_gpu`: one GPU's bandwidth; `eff`: the engine's `decodeEfficiency`; `H`: hidden size and `L`: blocks (catalog `model.shape`, from `config.json`); `α`: latency floor per transfer (`pcieLatencyUs` 15 µs, `nvlinkLatencyUs` 10 µs). Every key in `[ ]` below is a `catalog.assumptions` entry listed with the result.

| Placement                                                                           | Seconds per step                                                                                                                                                                                                                                                                                                           | Host facts it needs                                                                                                        |
| ----------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| One GPU, or one unified pool (Mac, Strix Halo, DGX Spark)                           | `max((W + KV) ÷ (B_gpu × eff), compute)`; a unified pool is counted once (the GPU's share of it, never pool + RAM) and has no RAM-offload placement                                                                                                                                                                        | none                                                                                                                       |
| Whole layers in system RAM (`-ngl`, every offloading engine)                        | GPU part `(1 − f)(W + KV) ÷ (B_gpu × eff)` + RAM part `f(W + KV) ÷ (B_host × hostDecodeEfficiency)` + `⌈f × L⌉ × hostStageMs` + two PCIe hand-overs `α + n × H × 4 B ÷ B_pcie`; `f` = share of layer bytes in RAM                                                                                                          | `B_host` = populated channels × MT/s × 8 B for the RAM size; `B_pcie` = lanes × GT/s × 128/130 ÷ 8 of the first GPU's link |
| MoE experts in system RAM (llama.cpp `--n-cpu-moe`, LM Studio's all-experts switch) | shared weights, KV and the GPU's experts as above; RAM part `x × routed expert bytes touched ÷ (B_host × hostDecodeEfficiency)` + `⌈x × L⌉ × (hostStageMs + two hand-overs)`, `x` = share of expert bytes in RAM; possible when the GPU holds everything but the experts. The engine uses whichever of its modes is faster | as above, plus `experts` and `shape`                                                                                       |
| Layer split over N GPUs (llama.cpp, Ollama, LM Studio)                              | `(W + KV) ÷ (B_gpu × eff)` (stages in turn: no speed-up for one stream) + `(N − 1)` hand-overs between GPUs `[layerSplitNote]`                                                                                                                                                                                             | GPU links                                                                                                                  |
| Tensor parallel over k GPUs, r = N ÷ k copies (vLLM)                                | `max((W_b + KV_b) ÷ k ÷ (B_gpu × eff), compute ÷ k) + 2L × (α + 2(k − 1)/k × b × H × 2 B ÷ B_link)`, b = ⌈n ÷ r⌉ streams per copy; the plan (k, r) with the best per-stream speed among copies that fit memory `[replicasNote]`                                                                                            | `B_link`: NVLink one-way rate, else the slowest GPU's PCIe link; without peer-to-peer, half the rate and 2α `[p2pNote]`    |
| Prompt (time to first token)                                                        | compute ÷ k for tensor parallel plus 2L all-reduces of `U × H × 2 B`; a layer split adds `(N − 1)` hand-overs of `U × H × 4 B`; RAM offload copies the RAM-resident weights to the GPU once per `prefillChunkTokens` (llama.cpp `--op-offload`, `-ub 512`)                                                                 | as above                                                                                                                   |

**Host facts** (catalog `hosts`, each fact from the hardware research's reference builds, which cite the vendor's spec page or manual): the RTX 5090 / 4090 / 5080 desktops sit on an AM5 Ryzen 9 9950X with ASUS X870E boards (2 channels; up to 96 GB as two DIMMs at DDR5-5600, more as four at 3600; one GPU at PCIe 5.0 x16, two at x8/x8, other wirings named `x8x4-m2` and `x16-chipset-x4`); the RTX PRO 6000 workstation on a WRX90 Threadripper PRO 9985WX (8 channels at DDR5-6400, filled by 64 GB RDIMMs as in the reference build, four GPUs at PCIe 5.0 x16). TRX50 and three EPYC 9555 hosts (12 channels, 8 wired channels, and 2 DIMMs per channel at 4000 MT/s) are there for the checks. Each card's own interface is `gpuLink`.

**Unknown stays unknown.** A known host without a documented population for the RAM size gives no offload speed (null, not 0). A machine with system RAM but no host uses `systemRamBandwidthGBs` (89.6 GB/s) and lists it. Without slot wiring each GPU runs at its card's interface `[gpuLinkNote]`; without a peer-to-peer statement, direct transfers are assumed, so multi-GPU speeds are upper bounds `[p2pNote]`. A model without `shape` has no multi-GPU or offload speed. No CPU has a sourced matrix rate, so the RAM part has no compute ceiling `[hostComputeNote]`.

`demo/voice-builder/placement.check.mjs` holds these formulas to the reference builds: 8 instead of 12 channels makes the RAM stage exactly 1.5× slower (2/3 of the bandwidth); two DIMMs per channel lower MT/s and the offload speed; a card in the chipset x4 slot slows tensor parallel; a layer split gives one stream no speed-up; tensor parallel gets faster from PCIe 4.0 x8 to x16 to NVLink; a unified pool is counted once and never offloaded; MoE expert offload beats dense offload of the same size; unknown host facts give unknown speeds.

## 3. Memory: how each engine allocates

| Engine (`memory.kv`) | What is allocated                                                                                                                                                                                                                     | Source                                                                                       |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| llama.cpp (`slots`)  | `--ctx-size` tokens of KV at start, shared by `--parallel` slots                                                                                                                                                                      | [server README](https://github.com/ggml-org/llama.cpp/blob/master/tools/server/README.md)    |
| Ollama (`slots`)     | context × parallel requests, allocated when the model loads                                                                                                                                                                           | [FAQ](https://docs.ollama.com/faq)                                                           |
| LM Studio (`slots`)  | context and Max Concurrent Predictions set at load (llama.cpp engine)                                                                                                                                                                 | [parallel requests](https://lmstudio.ai/docs/app/advanced/parallel-requests)                 |
| vLLM (`reserved`)    | a fixed share of GPU memory per instance (`gpu_memory_utilization`; unset = all the memory it measures on CUDA/ROCm) holding weights, activations and a paged KV pool; instances that share a GPU need explicit shares, e.g. 0.5 each | [v0.34.0 `cache.py`](https://github.com/vllm-project/vllm/blob/v0.34.0/vllm/config/cache.py) |
| MLX (`dynamic`)      | nothing up front; each session's KV grows in 256-token steps                                                                                                                                                                          | [mlx_lm `cache.py`](https://github.com/ml-explore/mlx-lm/blob/main/mlx_lm/models/cache.py)   |

- Per model: weights (file size) + `engineOverheadGb` + KV. Slot engines reserve `slots × context`. vLLM's pool holds `slots × (prompt + reply)` tokens, because its pages are only as long as the sessions. Slots are sized at the chosen percentile of streams `[assumption]`: more streams than that wait in a queue (`pQueued`), and memory does not overflow. Dynamic (MLX) KV is a distribution. The machine reports memory at p50 and at the percentile, and `pMemoryExceeded = P(fixed + dynamic KV > pool)`.
- Results include `suggested` engine settings (numbers only): parallel sessions, vLLM's memory share, and llama.cpp's total context.

## 4. Swapping

| Engine (`loading`) | Behaviour                                                                                                                                                                               | Source                                                                                       |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| Ollama             | loads on request; if a new model does not fit, requests wait while idle models are unloaded; at most 3 × GPUs models loaded (`OLLAMA_MAX_LOADED_MODELS`); `keep_alive` 5 minutes        | [FAQ](https://docs.ollama.com/faq)                                                           |
| LM Studio          | JIT loading and Auto-Evict (on by default) unload the previous JIT-loaded model before loading another: one API-loaded model at a time; idle TTL 60 min                                 | [TTL and Auto-Evict](https://lmstudio.ai/docs/developer/core/ttl-and-auto-evict)             |
| llama.cpp          | one model per `llama-server`, all stay loaded (assumed). Router mode instead unloads idle models least-recently-used first, `--models-max` 4, and never unloads a model that is serving | [server README](https://github.com/ggml-org/llama.cpp/blob/master/tools/server/README.md)    |
| vLLM, MLX          | one model per process, no automatic unloading (mlx_lm.server replaces its model when a request names another; one server per model is assumed)                                          | as §3; [mlx_lm `server.py`](https://github.com/ml-explore/mlx-lm/blob/main/mlx_lm/server.py) |

If the mix does not fit, models on swapping engines are unloaded, the most-often-idle first (these engines only unload idle models), until the rest fits or the engine's limit on loaded models is met. The result is `fit: 'swap'`. A swapped model's binding is `swap`, with a reload time (`file size ÷ modelLoadGBs`, an assumption of 2 GB/s) and `pOthersIdle`, the chance that all loaded swapping models are idle at the same time (only then can it be loaded). If it still does not fit: `no`, or `unknown` when an engine could spill to system RAM, which is not modelled for a mix.

A swapped model must still fit on its own when it is loaded: if one needs more than the whole pool (weights, overhead and its cache), no amount of evicting helps and the mix is `no` (reason: that model's own need against the pool), not `swap`.

## 5. Outputs

- **`fit`:** `yes` / `swap` / `no` / `unknown`, with `reasonCode` and a sentence.
- **Per deployment:**
  - streams p50 / p95 / p99 / pq, `slots`, `pQueued`;
  - per-stream tok/s at p50 and pq, `pBelowFloor`, mean aggregate tok/s (arrivals × reply tokens), TTFT;
  - `maxUsers` at the floor (default 10 tok/s) and percentile, other deployments fixed, and what stops it (`memory` / `bandwidth` / `compute` / `swap`);
  - `binding` (the current limit);
  - memory parts and suggested settings.
- **Machine:** memory at p50 / pq, `pMemoryExceeded`, prompt-reading share, bandwidth share at p50 / pq, busy share, and power. Power is the stated idle power plus (rated maximum − idle) × busy share where the vendor states idle (Mac Studio 9 W, Mac mini 6 W, [Apple](https://support.apple.com/en-us/102027)); otherwise it is the rated maximum (`powerBasis`). Electricity cost follows from power.

## 6. Usage profiles (`catalog.usageProfiles`)

| Profile      | Prompt | Cached | Reply | Think | Basis                                                                                                                                                                                                                                                                                                       |
| ------------ | ------ | ------ | ----- | ----- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `chat`       | 1,155  | 0      | 211   | 60 s  | means of Azure's conversation trace, 19,366 requests ([AzurePublicDataset 2023](https://github.com/Azure/AzurePublicDataset/blob/master/AzureLLMInferenceDataset2023.md), CC BY 4.0); think time `[assumption]`                                                                                             |
| `completion` | 2,048  | 0      | 28    | 10 s  | means of Azure's code trace, 8,819 requests (same source); think time `[assumption]`                                                                                                                                                                                                                        |
| `agent`      | 67,890 | 85.7 % | 528   | 5 s   | per call in GitHub Copilot coding-agent traces, June 1–7 2026: 631.4B prompt tokens, 540.95B cached, 4.91B completion over 9.3M calls ([dataset](https://github.com/Azure/AzurePublicDataset/blob/master/GitHubCopilotCodingAgentDataset2026.md), CC BY); tool time and local cache hit rate `[assumption]` |
| `rag`        | 8,000  | 0      | 300   | 90 s  | `[assumption]`: no sourced survey found                                                                                                                                                                                                                                                                     |
| `batch`      | 1,000  | 0      | 500   | 0     | `[assumption]`: always busy                                                                                                                                                                                                                                                                                 |

A deployment can override any field (`profile: { id: 'chat', thinkSeconds: 20 }`). The sourced token sizes come from hosted services and may differ for local use.

## 7. Calibration against measurements

Measured anchors (CC BY 4.0, credit shown). Spheron: "Data from Spheron GPU benchmarks", [repo](https://github.com/spheronai/gpu-benchmarks), `data/catalog.csv`, pulled 2026-12-02. llm-speed: "Data from llm-speed", [llm-speed.com/data](https://llm-speed.com/data), v2026-11-06. The calibration script is not in the repo (it reads their CSVs). The catalog now carries the fitted values per engine (`decodeEfficiency`, `moeStepMs`, `calibration` with note, source and credit), and every speed on screen uses them: the speedometer, capacity map, comparison, `solve()`, the data sheet and `loadOf`. Errors below are with the calibrated values, and with the previous single 0.6 assumption for reference.

- **vLLM concurrency, dense** (Spheron, one RTX PRO 6000, vLLM 0.33/0.34, Qwen3.8-27B BF16 and FP8, random prompts 1,024 in / 512 out, closed loop, concurrency 1–128, 13 points; Spheron does not name the edition, so the catalog's Workstation Edition, 1,792 GB/s, is used). Time per output token, mean absolute error (bias):
  - load model, calibrated (0.8, prompt reading at `prefillUtilisation` 0.7): **5 %** (−1 %); 8 % at concurrency ≥ 64; aggregate tok/s 9 %. Before (0.6): 25 % (+25 %).
  - single-model estimator, calibrated (decode only): 22 % (−21 %). It is 48 % too fast at ≥ 64 concurrent requests because it ignores prompt reading, so `loadOf` is the better estimate under load. Before (0.6): 30 % (+4 %), where the low efficiency happened to offset the missing prompt reading.
- **vLLM, mixture of experts, one stream** (Spheron, same GPU, Qwen3.6-35B-A3B FP8 and Gemma 4 26B-A4B BF16): measured 4.8 / 7.5 ms per token, bandwidth alone at 0.8 gives 2.2 / 5.3 ms. The 2.4 ms `moeStepMs` brings both within 4 %. Dense models show no such cost (−1.8 to +0.3 ms). These rows repeat one prompt, so every stream routes to the same experts and they cannot test the expert-union formula at higher concurrency. A private check against another dataset (multi-GPU vLLM, a larger MoE model at 4–64 streams) found a fixed cost of the same size and a closer fit after calibration; that data has no licence, so it is not shipped and its figures are not quoted.
- **llama.cpp, one stream** (llm-speed, RTX 4090, Qwen3.8-27B Q4_K_M, context 0 / 16K / 32K): measured 42.5 / 41.2 / 39.0 tok/s, calibrated estimate 42.6 / 40.0 / 37.7 (0 to −3 %; before: −14 to −17 %). The KV-read term tracks the long-context slowdown. MoE: on the same GPU Qwen3.6-35B-A3B Q4_K_M measured 162 tok/s against 232 estimated (+43 %). Its cost per step (3.6 ms) is the highest of the seven MoE rows behind the 1.7 ms median, so hybrid-attention MoE models stay optimistic on llama.cpp.
- **MLX, one stream** (llm-speed, mlx-lm 4-bit): dense Qwen2.5 7B/14B/32B on M3 Ultra / M3 Pro imply 0.66–0.80 of peak bandwidth (0.7 used). The 9.6 ms MoE cost comes from a single row (Qwen3-Next-80B-A3B on M3 Ultra, 80 tok/s) and is marked `[assumption]`; it brings Qwen3.8 Flash-Next on a Mac Studio from about 175 to about 70 tok/s single-stream.
- **Prompt reading:** `prefillUtilisation` 0.7 is anchored to Spheron's 161 ms to first token for 1,024 tokens (BF16, concurrency 1). For FP8 the model is 35 % slow at concurrency 1 (FP8 tensor rate not used). TTFT under load cannot be compared: the benchmark starts all requests at once, so prompts arrive in bursts, while the model assumes spread-out arrivals.
- **Not checked:** several models on one GPU. No public measurement was found for this, so the turn-taking rule is an assumption. SGLang is not in the catalog's engines.
- **Placements** (before: the previous fixed assumptions, RAM share at a flat 89.6 GB/s and tensor parallel as N × 0.85 of bandwidth and compute; after: the formulas above). Decode tok/s, one stream, mean absolute error (bias); scratch script outside the repo:

  | Placement                                      | Measurements (CC BY 4.0)                                                                                                   |   n | Before         | After        | Note                                                                                                                                                                            |
  | ---------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- | --: | -------------- | ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
  | One GPU                                        | llm-speed: RTX 4090, RTX 3090, L40S with Qwen3.8-27B Q4_K_M; A40 with Llama 3.3 70B Q4_K_M (llama.cpp)                     |   7 | 4 % (0 %)      | 4 % (0 %)    | same code path                                                                                                                                                                  |
  | Layer split, 2 GPUs                            | llm-speed: 2 × RTX 3090, Llama 3.3 70B Q4_K_M, three workloads                                                             |   3 | 19 % (−19 %)   | 19 % (−19 %) | the hand-over adds under 0.1 ms; the miss is llama.cpp reaching more of a 3090's bandwidth on a 70B dense model than on the 27B calibration model (one A40: −12 %)              |
  | MoE experts in system RAM                      | llm-speed: Flint-40B-A2.5B with `--n-cpu-moe` 6 or 12 on RTX 4090 + EPYC 7452, RTX 3090 + EPYC 7763, RTX A4000 + EPYC 7453 |   5 | 616 % (+616 %) | 42 % (+25 %) | in-sample: `hostStageMs` (4.4 ms) is the median of these rows; their DRAM population is not recorded (8 × DDR4-3200 assumed); −24 % to +91 %, slower on hosts with more threads |
  | Tensor parallel, NVLink                        | Spheron row 199: 4 × B300, DeepSeek-V4.1-Flash, vLLM TP 4, one stream (weights only; its cache shape is unknown)           |   1 | +27 %          | +1 %         | in-sample: `nvlinkLatencyUs` is anchored here                                                                                                                                   |
  | Whole layers in RAM; tensor parallel over PCIe | none with a licence that allows use                                                                                        |   — | —              | —            | not checked: `hostDecodeEfficiency` and `pcieLatencyUs` stay assumptions                                                                                                        |

  The offload rows show that a CPU layer costs far more than its DRAM reads: Flint's offloaded experts are 0.07 GB per token, under 1 ms at DRAM speed, yet each offloaded layer adds 2.8–8.6 ms. So the number of layers the CPU runs dominates RAM-offload speeds. Expert offload still beats whole-layer offload for the same spill (it reads only the routed experts and keeps attention on the GPU), but moving every expert to RAM (LM Studio's switch) can lose to whole layers.

- **Depth and KV precision** (`depth.check.mjs`). Each stream reads the cache it holds (prompt + half the reply here; `capacity.js` reports the start, half and full window). Against llm-speed (CC BY 4.0): RTX 4090, llama.cpp, Qwen3.8-27B Q4_K_M, 43.1 tokens/s at the start (run r_do9h933nvme) and 39.0 with 33,133 tokens filled (r_x0ugw32ix4y): measured ratio 0.905, estimated within 5 %. M3 Ultra (819 GB/s), mlx-lm 0.31.3, Qwen3-32B 4-bit (18.43 GB), chat-short: measured 34.4 tokens/s (r_anmmc80-aoq, community row), estimated within 20 % (about 31). A quantized cache (engine `kvCache` option) shrinks the KV bytes in memory and per step by its bytes per element (GGML q8_0 34/64 of 16-bit, FP8 1/2, MLX 8-bit 68/128 after its first 5,000 tokens); its effect on speed is not measured in a permitted source, so it stays a bandwidth estimate. Deployments take `kvCache` too; mlx-lm turns batching off with it.

## 8. Limits

Not modelled:

- waiting time in the slot queue (only its probability), and Ollama's wait for other models to go idle (only `pOthersIdle`);
- RAM offload in a mix;
- pinning models to separate GPUs (every model is assumed to span all GPUs);
- speculative decoding, quantized KV caches, and the FP8 / INT8 tensor rates for prompt reading;
- network between replicas, and time-of-day load (users are a sustained concurrent population);
- KV-head replication under tensor parallelism (vLLM keeps copies when there are more GPUs than KV heads), so cache memory and reads per GPU are under-counted for models with few KV heads, more so for latent attention;
- CPU compute, NUMA locality and CPU thread count (the measured per-layer cost varied 2.8–8.6 ms with the host); weights streamed from host memory (vLLM CPU offload, UVA); micro-batch pipelining across a layer split; PCIe switches and shared uplinks; all-reduce algorithms other than a ring with a latency floor.
