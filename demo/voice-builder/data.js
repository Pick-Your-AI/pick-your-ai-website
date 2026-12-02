// Demo data. Model facts and artifact file sizes come from the Hugging Face API (checked 2026-12-01);
// sizes are total file sizes in GB (10^9 bytes). Hardware facts come from the research catalog proposal
// (RTX 5090) and Apple's tech specs (M5 Max). See docs/design/voice-builder/DATA_SOURCES.md.

export const MODELS = [
  {
    key: 'q24t',
    id: 'Qwen/Qwen3.8-2.4T-A95B',
    l1: 'Qwen3.8',
    l2: '2.4T-A95B',
    created: '2026-08-08',
    params: '2,446 B',
    licence: 'other',
    notes: ['Mixture of experts, ~95 B active (from name)'],
    spoken: 'Qwen 3.8, the 2.4 trillion parameter model',
    describe:
      'Qwen3.8 2.4T-A95B: the newest and by far the largest Qwen model, 2.4 trillion parameters',
    kv: null,
    artifacts: [
      { q: 'BF16', bits: 16, gb: 4892.4, repo: 'Qwen/Qwen3.8-2.4T-A95B' },
      { q: 'FP8', bits: 8, gb: 2496.1, repo: 'Qwen/Qwen3.8-2.4T-A95B-FP8' },
      { q: 'NVFP4', bits: 4, gb: 1444.5, repo: 'nvidia/Qwen3.8-2.4T-A95B-NVFP4' },
      { q: 'UD-IQ4_XS', bits: 4, gb: 1311, repo: 'unsloth/Qwen3.8-2.4T-A95B-GGUF' },
      { q: 'UD-IQ2_XXS', bits: 2, gb: 657, repo: 'unsloth/Qwen3.8-2.4T-A95B-GGUF' },
      { q: 'UD-Q1_0', bits: 1, gb: 397, repo: 'unsloth/Qwen3.8-2.4T-A95B-GGUF' },
    ],
  },
  {
    key: 'q35b',
    id: 'Qwen/Qwen-AgentWorld-35B-A3B',
    l1: 'Qwen-AgentWorld',
    l2: '35B-A3B',
    created: '2026-06-22',
    params: '34.7 B',
    licence: 'Apache-2.0',
    notes: ['256 experts, 8 active per token', '74 quantized versions on Hugging Face'],
    spoken: 'Qwen AgentWorld 35B',
    describe:
      'Qwen-AgentWorld 35B-A3B: the 35B one, 35 billion parameters, mixture of experts with 3 billion active',
    // 10 of 40 layers use full attention; the rest are linear attention with a small fixed state.
    kv: { layers: 10, kvHeads: 2, headDim: 256 },
    artifacts: [
      { q: 'Q8_0', bits: 8, gb: 36.9, repo: 'unsloth/Qwen-AgentWorld-35B-A3B-GGUF' },
      { q: 'UD-Q6_K', bits: 6, gb: 29.3, repo: 'unsloth/Qwen-AgentWorld-35B-A3B-GGUF' },
      { q: 'UD-Q4_K_M', bits: 4, gb: 22.13, repo: 'unsloth/Qwen-AgentWorld-35B-A3B-GGUF' },
      { q: 'UD-Q3_K_XL', bits: 3, gb: 16.8, repo: 'unsloth/Qwen-AgentWorld-35B-A3B-GGUF' },
    ],
  },
  {
    key: 'qcoder',
    id: 'Qwen/Qwen3-Coder-Next',
    l1: 'Qwen3-Coder',
    l2: 'Next',
    created: '2026-01-30',
    params: '79.7 B',
    licence: 'Apache-2.0',
    notes: ['Coding model'],
    spoken: 'Qwen 3 Coder Next',
    describe: 'Qwen3-Coder-Next: the coding model, 80 billion parameters',
    // 48 layers, full attention every 4th layer.
    kv: { layers: 12, kvHeads: 2, headDim: 256 },
    artifacts: [
      { q: 'Q8_0', bits: 8, gb: 84.8, repo: 'Qwen/Qwen3-Coder-Next-GGUF' },
      { q: 'Q6_K', bits: 6, gb: 65.5, repo: 'Qwen/Qwen3-Coder-Next-GGUF' },
      { q: 'Q5_K_M', bits: 5, gb: 56.7, repo: 'Qwen/Qwen3-Coder-Next-GGUF' },
      { q: 'Q4_K_M', bits: 4, gb: 48.4, repo: 'Qwen/Qwen3-Coder-Next-GGUF' },
    ],
  },
  {
    key: 'qnext',
    id: 'Qwen/Qwen3-Next-80B-A3B-Instruct',
    l1: 'Qwen3-Next',
    l2: '80B-A3B',
    created: '2025-09-09',
    params: '81.3 B',
    licence: 'Apache-2.0',
    notes: ['General chat model'],
    spoken: 'Qwen 3 Next 80B',
    describe:
      'Qwen3-Next 80B-A3B Instruct: the general chat model, 80 billion parameters, 3 billion active',
    kv: { layers: 12, kvHeads: 2, headDim: 256 },
    artifacts: [
      { q: 'Q8_0', bits: 8, gb: 84.8, repo: 'Qwen/Qwen3-Next-80B-A3B-Instruct-GGUF' },
      { q: 'Q6_K', bits: 6, gb: 65.5, repo: 'Qwen/Qwen3-Next-80B-A3B-Instruct-GGUF' },
      { q: 'Q5_K_M', bits: 5, gb: 56.7, repo: 'Qwen/Qwen3-Next-80B-A3B-Instruct-GGUF' },
      { q: 'Q4_K_M', bits: 4, gb: 48.4, repo: 'Qwen/Qwen3-Next-80B-A3B-Instruct-GGUF' },
    ],
  },
];

export const HARDWARE = {
  desktop5090: {
    key: 'desktop5090',
    kind: 'desktop',
    label: 'Desktop · RTX 5090',
    spoken: 'an RTX 5090 desktop',
    describe: 'A desktop PC with an NVIDIA GeForce RTX 5090 graphics card',
    vramGb: 32,
    cpu: '16-core CPU (demo default)',
    backend: 'CUDA',
    lines: ['RTX 5090 · 32 GB VRAM'],
  },
  m5max: {
    key: 'm5max',
    kind: 'mac',
    label: 'MacBook Pro · M5 Max',
    spoken: 'a MacBook Pro with the M5 Max',
    describe: 'A MacBook Pro with an Apple M5 Max chip (40-core GPU, 128 GB unified memory)',
    unifiedGb: 128,
    cpu: '18-core CPU',
    backend: 'Metal',
    lines: ['MacBook Pro · M5 Max', '128 GB unified memory', '40-core GPU · 614 GB/s'],
  },
};

export const RAM_OPTIONS = [32, 64, 128];

export const CONTEXTS = [
  { tokens: 32768, label: '32K' },
  { tokens: 131072, label: '128K' },
  { tokens: 262144, label: '256K (max)' },
];

// Product assumptions, shown on the page. Not measurements.
export const ASSUMPTIONS = {
  engineOverheadGb: 1,
  osRamGb: 8,
  macGpuShare: 0.75, // [assumption] share of unified memory the GPU may use; macOS default not yet sourced
  kvBytesPerElement: 2, // FP16 KV cache
  reserveGb: 4, // "keep using my computer"
  defaultContextTokens: 32768,
  rackGpuGb: 96, // RTX PRO 6000 Blackwell class
};
