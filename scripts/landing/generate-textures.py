#!/usr/bin/env python3
"""
Regenerates the marble textures (src/assets/landing/marble-*.webp) from the settings recorded in
docs/assets/landing-marble-provenance.json: Stable Diffusion XL 1.0 base, run locally.

    pip install "diffusers==0.41.0" transformers accelerate safetensors torch pillow
    python scripts/landing/generate-textures.py                  # the recorded seeds, as shipped
    python scripts/landing/generate-textures.py --seeds 200-211  # new candidates to choose from
    python scripts/landing/generate-textures.py --out candidates --prompt "..."

Needs a CUDA GPU (about 10 GB of VRAM in fp16) and downloads the model (about 7 GB) on first use;
the model's licence (CreativeML Open RAIL++-M) applies to what it makes. With --seeds, every
seed is generated for every file into --out (default `texture-candidates/`, not the assets), so
you can choose; copy the chosen ones over the assets yourself and record the new seed, prompt and
date in the provenance JSON and docs/ASSETS.md. Output is WebP at quality 88, as shipped. The same
seed and settings reproduce the shipped image only with the same library versions and GPU class.
"""

import argparse
import json
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
PROVENANCE = ROOT / "docs/assets/landing-marble-provenance.json"


def seed_list(spec: str) -> list[int]:
    seeds: list[int] = []
    for part in spec.split(","):
        if "-" in part:
            a, b = part.split("-")
            seeds.extend(range(int(a), int(b) + 1))
        else:
            seeds.append(int(part))
    return seeds


def main() -> None:
    record = json.loads(PROVENANCE.read_text(encoding="utf-8"))
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--seeds", help="e.g. 200-211 or 7,39,103 (default: the recorded seeds)")
    parser.add_argument("--out", default="texture-candidates", help="where --seeds runs write")
    parser.add_argument("--prompt", default=record["prompt"])
    parser.add_argument("--negative-prompt", default=record["negative_prompt"])
    parser.add_argument("--steps", type=int, default=record["steps"])
    parser.add_argument("--guidance", type=float, default=record["guidance_scale"])
    args = parser.parse_args()

    import torch
    from diffusers import StableDiffusionXLPipeline

    pipe = StableDiffusionXLPipeline.from_pretrained(
        "stabilityai/stable-diffusion-xl-base-1.0",
        torch_dtype=torch.float16,
        variant="fp16",
        use_safetensors=True,
    ).to("cuda")

    for entry in record["files"]:
        width, height = entry["size"]
        target = ROOT / entry["file"]
        seeds = seed_list(args.seeds) if args.seeds else [entry["seed"]]
        for seed in seeds:
            image = pipe(
                prompt=args.prompt,
                negative_prompt=args.negative_prompt,
                width=width,
                height=height,
                num_inference_steps=args.steps,
                guidance_scale=args.guidance,
                generator=torch.Generator("cuda").manual_seed(seed),
            ).images[0]
            if args.seeds:
                out = ROOT / args.out / f"{target.stem}-seed{seed}.webp"
                out.parent.mkdir(parents=True, exist_ok=True)
            else:
                out = target
            image.save(out, "WEBP", quality=88)
            stamp = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
            print(f"{stamp} seed {seed} -> {out.relative_to(ROOT)}")


if __name__ == "__main__":
    main()
