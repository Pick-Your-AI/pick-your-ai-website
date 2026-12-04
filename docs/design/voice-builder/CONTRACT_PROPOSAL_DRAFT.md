# Draft: contract proposal for local-hardware capacity (option c)

Status: **draft, not posted.** Website-side draft to hand to `pick-your-ai-research`. The website never edits `contracts/v1` itself. Routing is open: issue #40 (contract governance named in `CONTRIBUTING.md`) is closed; #61 (MR-09, sizing validation against pinned measurements) is the closest open issue; #10 (T2 GPU / Compute, owner of `ResourceEstimate` records) is closed.

## User decision it serves

"Which model + quantization + engine runs on **my** machine, and how much of the machine is left for me?" — for a desktop with an RTX 5090 and a MacBook Pro M5 Max as the first two cases.

## What v1 already supports

- `ResourceEstimate` with `estimator_id`, `estimator_version`, `assumptions`, `selection_ids`, `source_uri`, `unit`, `value`, `confidence` (`verified` / `calibrated` / `estimated` / `unverified`).
- Metrics: `inference.estimated_required_vram_gb`, `inference.estimated_peak_per_device_vram_gb`, `inference.estimated_tokens_per_second`, `compute.estimated_gpu_power_w`, `training.estimated_gpu_hours`.
- Rules `rule.vram.estimate.fit` and `rule.vram.per.device.fit`; build policy `min_resource_confidence` (default `calibrated`), so estimates below it evaluate to `unknown`.
- Selection settings `precision`, `quantization`, `kv_cache_precision`.

## Gaps

1. **No system-RAM, unified-memory or CPU metrics**, so VRAM + RAM offload and Apple machines cannot be evaluated.
2. **No placement**: how much of the model is on GPU vs RAM (layers or MoE experts) lives only in free-text `assumptions`.
3. **No headroom input** ("leave room for my other apps").
4. **Hardware fields missing**: GPU architecture / compute capability as a field (today only in provenance notes), memory bandwidth, memory type (dedicated vs unified), Apple silicon as an accelerator.
5. **Local machines don't fit `compute_profile`**: it requires `hosting_ref` and `region`.
6. **Model facts for estimation missing**: total and active parameters, attention layout (full-attention layers, KV heads, head dim, sliding window, linear-attention layers), architecture class.
7. **No model artifact concept**: a specific quantized file (format, quantization, exact size, source repo, `base_model`) is what actually runs.
8. **Engine capabilities missing**: offload modes (layer, MoE expert), supported architecture classes, platform requirements (minimum compute capability, Apple only), memory pre-allocation behaviour.
9. **No estimator registry**: how an estimator is defined, validated against measurements, and promoted from `estimated` to `calibrated`.

## Proposal (for discussion)

| #   | Change                              | Shape (indicative, names open)                                                                                                                                                                                        |
| --- | ----------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| P1  | New metrics                         | `inference.estimated_required_system_ram_gb`, `inference.estimated_required_unified_memory_gb`, `inference.estimated_cpu_threads`, `inference.estimated_kv_cache_gb`, `inference.estimated_prefill_tokens_per_second` |
| P2  | Structured placement on an estimate | `placement: { gpu_layers, offloaded_layers, offloaded_experts, device_split }` instead of free text                                                                                                                   |
| P3  | Headroom settings                   | Build policy or `context_policy` settings: `reserve_gpu_memory_gb`, `reserve_system_ram_gb`, `reserve_cpu_threads`                                                                                                    |
| P4  | Accelerator fields                  | `architecture`, `compute_capability`, `memory_bandwidth_gb_s`, `memory_type: dedicated \| unified`; Apple silicon records                                                                                             |
| P5  | Local machine                       | Optional-region / optional-hosting variant of `compute_profile` for owned hardware: CPU model, cores/threads, system RAM, accelerators                                                                                |
| P6  | Model fields                        | `total_parameters`, `active_parameters`, `architecture_class`, `attention_layout`                                                                                                                                     |
| P7  | Model artifact                      | Either a new kind or `model.spec.artifacts[]`: `format`, `quantization`, `size_bytes`, `source_uri`, `base_model_ref`                                                                                                 |
| P8  | Engine fields                       | `offload_modes`, `supported_architecture_classes` (version-pinned), `platform_requirements`, `memory_preallocation`                                                                                                   |
| P9  | Rules                               | Offload-aware fit (GPU part ≤ VRAM − reserve and RAM part ≤ RAM − reserve), unified-memory fit, engine × architecture support, engine × platform support                                                              |
| P10 | Estimator registry                  | Estimator id + version + published formula + validation results against #61-style measurements + error bound per model family; promotion rule `estimated → calibrated` when within bound                              |

## Evidence the website can contribute

- The formula estimator (see [DATA_SOURCES.md](DATA_SOURCES.md) §5) as a published, versioned estimator.
- Worked examples (DATA_SOURCES.md §6) as test cases.
- Measurements on the two demo machines, if the team runs them, in the #61 matrix format.

## Not proposed

- No new outcome states or severities; `unknown` remains the result for anything below the confidence policy.
- No change to how quality scores (Epoch AI, LMArena, vendor claims) are used; they stay presentation-only and attributed.
