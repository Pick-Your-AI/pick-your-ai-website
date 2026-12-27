# Generated art provenance

## assets/icon.png

- Output: `assets/icon.png` (used in `docs/images/banner.png`, `docs/images/card.svg`, and `assets/social-preview.png`)
- Date (UTC): 2026-12-18
- Tool and model: Codex CLI 0.178.0 / `gpt-6.2-astra` (built-in image generation)
- Seed: not supported
- Reference images: none
- Alt text: `Illustration: flat teal geometric icon of a modular AI stack board with processor, database cylinder, and stacked layers linked by traces and a single amber spark.`
- Prompt (verbatim, fenced):

```text
Use your image generation capability to create ONE image. Do not modify any other files.

NEON NIGHT REPO ICON · Pick-Your-AI/pick-your-ai-website

Create one square 1024 × 1024 px image (aspect ratio 1:1) of a single repository glyph.
Style: flat geometric vector line icon with crisp, even, solid outlines (about 16 px stroke weight) and NO glow, NO halo, NO blur, NO gradient, and NO drop shadow.
Fill the entire background with one perfectly flat, uniform, solid #F0FDFA colour edge to edge: identical in all four corners, with NO vignette, NO texture, NO gradient, NO shadow, NO floor, and NO border or frame around the canvas.
Keep the glyph centred inside the central 688 × 688 px square with generous empty margin on all sides (nothing inside the outer 10% margin).
Size class SQUARE: a squarish glyph about 600 to 660 px on each side.

GLYPH: Modular AI stack grid. A clean top-down square frame with rounded corners holding three simple geometric modular blocks arranged inside it — a square processor tile on the top left with three short stub pins on each side, a clean vertical cylinder on the bottom left, and two stacked horizontal rounded bars on the right — linked by straight right-angle trace lines with small hollow circle junctions. Bold even outline weight with generous empty spacing inside each shape so nothing resembles letters or characters.
SPARK PLACEMENT: One small filled four-point spark at the top-right corner of the outer frame.

PALETTE (exact hex values only): all outlines and connector lines in deep brand teal #0F766E (RGB 15, 118, 110); one small solid four-point spark in deep amber #B45309 (RGB 180, 83, 9); flat background #F0FDFA.
The single four-point spark is the ONLY filled shape and the ONLY amber element; every other stroke is flat #0F766E with no fill.

NEGATIVES: no text, letters, numbers, words, logos, brand marks, watermarks, human figures, faces, robots, brains, neural-network webs, violet or purple, blue or slate, third-party IP, 3D rendering, shadows, glow, soft edges, gradients, textures, tiles, or outer borders.
Produce one image. Do not render the repository name in the image.
```

- Requested: 1 image × 4 sequential candidate slots (round 1; raw originals kept outside git under `$CODEX_HOME/generated_images/`):
  - Slot 1 (`session 01a286dc-2f1c-7402-8616-2120e008efd6`, `$CODEX_HOME/generated_images/01a286dc-2f1c-7402-8616-2120e008efd6/exec-099a78f1-aa9e-47eb-b55f-40df4e9e8bca.png`): **Selected** — clean flat modular stack circuit inside rounded frame with single `#B45309` spark; first candidate to pass all 12 automated strict QA checks (`5.14:1` contrast on `#F0FDFA`, family ink ΔE `5.3`, OCR clean) and crisp at 48 px.
  - Slot 2 (`session 01a286dc-9a8a-7262-a1a3-47d44d2da251`, `$CODEX_HOME/generated_images/01a286dc-9a8a-7262-a1a3-47d44d2da251/exec-b6c55f47-1b54-46bf-96ce-7b571ba15d35.png`): rejected — failed strict OCR check (`no-text`: `E2`).
  - Slot 3 (`session 01a286dc-fcb9-7ae3-9e01-2268be33dbe2`, `$CODEX_HOME/generated_images/01a286dc-fcb9-7ae3-9e01-2268be33dbe2/exec-aab8f2b9-0c8f-46af-8487-b8ee0fbfcd39.png`): passed automated QA (`4.89:1`, OCR clean), not selected because slot 1 passed first in generation order.
  - Slot 4 (`session 01a286dd-6f28-7a00-b0c6-05265f7886de`, `$CODEX_HOME/generated_images/01a286dd-6f28-7a00-b0c6-05265f7886de/exec-9ce42dd5-9037-4350-992f-28e5b813744d.png`): passed automated QA (`5.19:1`, OCR clean), not selected because slot 1 passed first in generation order.
- Post-processing: `github-showcase-skill` 1.0.0 (`showcase.py content icon normalize --ground auto --strict --min-contrast 4.5 --ocr`, keyed from `#E8FAF8`, Lanczos resample to 1024×1024 RGBA); output sha256 `3ada9138b97057d062d446887618e7c1abe57f7ada2de2ce232480ae0015992a`; 195,171 bytes (191 KB). Replaced the 2026-10-30 icon (`a04ccbaa...`, 291 KB), which tripped strict `--ocr` (`EHS`).
