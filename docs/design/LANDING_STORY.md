# Landing story: the live marble block

The home page opens on a pinned stage holding a live, polished block of Phantom White marble on a
dark studio floor. Scrolling takes the block apart into a cloud of Gaussian points and puts it back
together; dragging across it chisels it. The block is everything AI has become; taking it apart is
what PickYour.AI does (every part, what it needs, what it works with); putting it back together is
what you do with it.

Code lives in `src/features/landing/`:

| File               | Role                                                                     |
| ------------------ | ------------------------------------------------------------------------ |
| `timeline.ts`      | Choreography: scroll position to scene state, copy and camera            |
| `marble.ts`        | The WebGL2 scene: ray-marched block, glossy floor, splats, chisel chips  |
| `splat-gen.ts`     | The block as Gaussian splats, and the erosion fields shared with shaders |
| `scene-host.ts`    | Runs the scene in a worker (OffscreenCanvas) where possible, else inline |
| `marble.worker.ts` | The worker                                                               |
| `LandingStory.tsx` | The pinned stage: still, canvas, chapters, carving input                 |
| `landing.css`      | Styles                                                                   |

## Statement

- **Hero (five words):** "Find AI that fits you."
- **No claims the product cannot back.** The copy never quotes counts, prices or benchmarks.
  Chapter 3 says what the builder really does: each choice is checked against the others, and
  anything not yet known is marked unknown, never assumed to fit.

## The story

| Scroll (viewports) | On screen                                                                     | Copy                                |
| ------------------ | ----------------------------------------------------------------------------- | ----------------------------------- |
| 0 – 0.9            | The polished block, three-quarter view, reflected in the floor                | Hero: _Find AI that fits you._      |
| 0.9 – 2.3          | The block breaks away from the top; its skin lifts off as sheets of points    | 1 _There's a lot of AI._            |
| 2.0 – 3.5          | The points twist slowly round the block's axis, keeping the stone's pattern   | 2 _We take it apart._               |
| 3.35 – 4.7         | The points fly home and the block re-forms from the bottom up                 | 3 _You put it back together._       |
| 4.7 – 6            | The whole block again, from its next corner (the camera walks a quarter turn) | 4 _Start with what you need._ CTAs. |

## Reference: axel-labs.com (December 2026)

The effect language comes from axel-labs.com, studied by reading its shipped bundle and by
step-scrolling it in Chromium at 1440×900, in 50 px wheel ticks: scroll is the clock (eased with a
~0.14 s time constant; ours is 0.11 s); the hero copy holds, then fades, lifts and blurs over
~500 px; the picture dissolves into a particle field; chapter copy resolves word by word out of a
blur. Here the dissolve is not a film: the particles are the block's own surface, in 3D, live.

## How the scene works

- **The solid** is ray-marched: a bevelled 3 × 4 × 2.6 m box, minus the chiselled volume (a
  60 × 80 × 52 voxel distance field updated on the CPU around each strike, so the per-pixel cost
  does not grow with strikes), minus the eroded volume. Polished faces carry the marble textures
  and reflect a studio of one large softbox and two strip lights; broken and cut faces are matte,
  with cellular chisel scallops and ambient occlusion.
- **The floor** is dark and polished: it mirrors the block, fading with height, and darkens under
  it.
- **The splats** (91,322, sampled on the block's faces every 2.4 cm) are drawn as Gaussian point sprites.
  Each works out in the vertex shader when it breaks away and when it returns, from the same fields
  that erode and rebuild the solid (`breakTime`, `returnTime`, baked at start-up into a small 3D texture both read), so stone and points always agree. Their
  colour is the marble texture at their rest position. Motion is coherent (low-frequency flow and a
  twist round the block's axis), so the cloud keeps the stone's bands.
- **The chisel** throws chips and sparks from a small CPU particle system.
- **On demand.** A frame is drawn on scroll, on a strike, and while chips are in the air; nothing
  animates on its own.

## Accessibility

- **Reading order.** All copy stays in the document in reading order. The canvas and the still
  are `aria-hidden`.
- **Nothing moves on its own.** The scene moves only with scroll and strikes; the block's
  assembly on arrival (1.6 s) and the two-pass scroll cue finish in under five seconds.
- **Reduced motion.** The story cuts between three still states (whole, apart, whole again) at the
  same scroll positions, with no blur; strikes carve without chips or sparks.
- **Keyboard.** The Strike button carves the block, as a drag does. Focus on a call to action
  inside a chapter that is off screen scrolls that chapter into view.
- **Contrast.** Ivory copy on the dark studio, over a pool of shade; nothing is laid over the stone.

## Performance

- **First paint is the copy.** The hero text is crisp from the first frame (no entrance blur),
  over the dark studio. The renderer and the marble textures load on the frame after; when the scene
  can draw, the block assembles itself out of its points in about 1.6 s (the story's re-forming,
  played once on arrival; skipped under reduced motion or if the page opens mid-story), while the
  canvas fades in. The still of the block (AVIF: 1920 and 960 wide, and 720 × 1280 for upright
  screens) is only for browsers that cannot run the scene.
- **Off the main thread.** Where the browser can hand a canvas to a worker (OffscreenCanvas), the
  WebGL2 context, the shader compile, the baking and every frame happen there: measured on a
  production build in Chromium (RTX 4070 Ti), no main-thread task over 50 ms while the scene starts,
  and the scene ready about 2 s after navigation in a cold browser. Elsewhere the same loop runs on
  the main thread, and the shaders compile in the background where `KHR_parallel_shader_compile`
  allows.
- **Resolution backs off** (to 1× device pixels) on a device that cannot keep up.
- **Without WebGL2** the still stays.
