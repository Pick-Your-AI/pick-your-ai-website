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
| `stage.ts`         | The two acts in one WebGL2 context: the opening cloud, then the marble   |
| `cloud.ts`         | The opening cloud of mint light (light shaders: up almost at once)       |
| `marble.ts`        | The WebGL2 scene: ray-marched block, glossy floor, splats, struck light  |
| `splat-gen.ts`     | The block as Gaussian splats, and the erosion fields shared with shaders |
| `scene-host.ts`    | Runs the scene in a worker (OffscreenCanvas) where possible, else inline |
| `stage.worker.ts`  | The worker                                                               |
| `LandingStory.tsx` | The pinned stage: still, canvas, chapters, carving input                 |
| `landing.css`      | Styles                                                                   |

Reviewed against [LANDING_RUBRIC.md](LANDING_RUBRIC.md); the tools for measuring the opening and
redoing its assets are in `scripts/landing/` ([TESTING.md](../TESTING.md)).

## Statement

- **Hero (five words):** "Find AI that fits you."
- **No claims the product cannot back.** The copy never quotes counts, prices or benchmarks.
  Chapter 3 says what the builder really does: each choice is checked against the others, and
  anything not yet known is marked unknown, never assumed to fit.

## The story

| Scroll (viewports) | On screen                                                                     | Copy                                |
| ------------------ | ----------------------------------------------------------------------------- | ----------------------------------- |
| 0 – 0.9            | The polished block, three-quarter view, reflected in the floor                | Hero: _Find AI that fits you._      |
| 0.9 – 2.3          | The block breaks open from the top: light from inside, its skin lifting off   | 1 _There's a lot of AI._            |
| 2.0 – 3.5          | The points, lit mint and aqua, move like a murmuration round the block's axis | 2 _We take it apart._               |
| 3.35 – 4.7         | The points fly home, the block re-forms from the bottom up, its veins cooling | 3 _You put it back together._       |
| 4.7 – 6            | The whole block again, from its next corner (the camera walks a quarter turn) | 4 _Start with what you need._ CTAs. |

## Reference: axel-labs.com (December 2026)

The effect language comes from axel-labs.com, studied by reading its shipped bundle and by
step-scrolling it in Chromium at 1440×900, in 50 px wheel ticks: scroll is the clock (eased with a
~0.14 s time constant; ours is 0.11 s); the hero copy holds, then fades, lifts and blurs over
~500 px; the picture dissolves into a particle field; chapter copy resolves word by word out of a
blur. Here the dissolve is not a film: the particles are the block's own surface, in 3D, live.

## Opening: the cloud, then the stone

The page opens on the copy, crisp. Right after its first paint the canvas comes up on a cloud of
mint light (from the cloud-only hero explored on this branch): a seed of light at the block's
heart bursts out into the drifting murmuration. The cloud is cheap (two small point shaders), so
it is on screen well under a second after the copy, in a warm browser almost at once.

The marble is prepared behind it in the same WebGL2 context (`stage.ts`): its shaders compile in
the background (`KHR_parallel_shader_compile`), its textures decode in the worker, its erosion
field is baked in slices that yield between them, and it reuses the cloud's points (the same
seeds). The cloud therefore never stops moving while the stone loads. Once the cloud has burst
out, it hands over: it fades as the stone's own points gather close and the block assembles out of
them, bottom first, its veins glowing and cooling. Carving (and the Strike button) waits until the
block is whole.

If the visitor scrolls before the stone is ready, the cloud swirls as the stone's own cloud will
(`cloudAt` in `timeline.ts`), seen by the stone's camera, so when the stone takes over mid-story
one murmuration of the same points fades into another of the same shape, in the same frame. If the marble cannot be built, the
cloud stays, without carving. Without WebGL2 the still of the block stands in.

## How the scene works

- **The solid** is ray-marched: a bevelled 3 × 4 × 2.6 m box, minus the chiselled volume (a
  60 × 80 × 52 voxel distance field updated on the CPU around each strike, so the per-pixel cost
  does not grow with strikes), minus the eroded volume. Polished faces carry the marble textures
  and reflect a studio of one large softbox and two strip lights; broken and cut faces are satin,
  with cellular chisel scallops and ambient occlusion.
- **The floor** is dark and polished: it mirrors the block, the points and the chips, fading with
  height, darkens under the block, and catches the cloud's light in a warm pool.
- **Light from within.** The stone is white outside and alive inside, in the brand's mint,
  from deep teal through mint (#69e5bd) and aqua to cool white. Faces the story is breaking
  open glow, brighter deeper into the block and along fissures; the cloud lights what is left of
  the stone from above and hazes the air round its heart; stone that has just come back keeps an
  mint glow in its veins while the block is closing, and cools to white 1.6 s after it stops.
- **The splats** (91,322, sampled on the block's faces every 2.4 cm) are drawn as Gaussian point sprites.
  Each works out in the vertex shader when it breaks away and when it returns, from the same fields
  that erode and rebuild the solid (`breakTime`, `returnTime`, baked at start-up into a small 3D texture both read), so stone and points always agree. A
  point leaves white and takes the colour of the light inside, keyed to the marble at its rest
  position and to the flock's waves: crests and white stone are opaque specks of aqua,
  troughs and veins thin veils of deep teal, so the cloud keeps the stone's bands. Motion is
  a murmuration, computed per point with no simulation state: the cloud is one body that rounds
  off, stretches along a turning axis, folds, and carries travelling waves of density (which also
  ripple its brightness), each point wandering a little on its own. Its phase is keyed to scroll,
  so a scroll position always comes to rest on the same cloud, forwards or backwards; a live swing
  on top exists only while someone scrolls or reaches in. A sparse second pass draws soft halos for
  the glow; a mirrored pass draws the reflection. On arrival the cloud is held close to the block
  (clear of the header) while it assembles.
- **A hand in the flock.** Where the pointer (or a finger) is over the cloud, the points along its
  line of sight swirl round it, each with its own reach, and brighten.
- **The chisel.** A strike sends light through the stone: a glow at the blow and two soft rings
  spreading from it over 1.6 s, strongest where the marble is white. The chunk it takes out comes
  away as living light like the cloud: about 340 points from the struck volume (a small CPU particle
  system), white at first, then deep teal, mint and aqua, drifting out on a slow swirl and
  rising a little as they fade, with a few bright sparks that fall. Both are reflected in the floor.
- **Edges.** The block is drawn to an offscreen target and then to the screen, its depth carried
  along so the points (drawn after, sharp) still hide behind it. On screens of about one device
  pixel per CSS pixel it is drawn at twice the size and averaged down (four samples a pixel), so
  the outline, the bevel and cut rims are smooth; on denser screens each edge pixel is blended by
  how near its ray passed the stone. A device that cannot keep up drops the supersampling first,
  then resolution. Where WebGL is emulated on the CPU (SwiftShader, llvmpipe) there is no
  supersampling, and the flow draws 8 frames a second instead of 30.
- **The cloud flows too.** Out of the block, the points are carried by the same fBm field as the
  veins (sampled faster, about 15 cm of drift), so the cloud keeps drifting while nothing else
  moves; Pause stops it with the veins.
- **Flowing veins.** The marble's pattern drifts slowly, as if the stone were still settling: the
  texture lookup is warped by a 3D fractal Brownian motion field (four octaves) that drifts about
  4 cm a second, the same field for every face, the inside and the points, so the veins stay
  joined round corners and into cuts. Cut and broken faces inside the block take the nearest
  outer face's pattern carried straight in (weighted by distance to the faces, not by the cut's
  normal), so a vein runs on into a crater and meets itself at the rim.
- **On demand.** While the veins flow, frames are drawn at a capped 30 a second, only while the
  story is on screen and not paused. Otherwise a frame is drawn on scroll, on a strike, while chips are in the air, while the
  re-formed stone cools, and while the cloud coasts: scrolling or reaching in drives the flock's
  swing, which decays (0.6 s time constant, in real time, so slow frames do not stretch it) and
  stops: measured, the last visible change comes about 2.6 s after the last scroll and 1.7 s after
  the pointer stops, and within 3.5 s at 6x CPU throttling.

## Accessibility

- **Reading order.** All copy stays in the document in reading order. The canvas and the still
  are `aria-hidden`.
- **Pause (2.2.2).** The veins flow until paused: a Pause button in the hint row (labelled "Pause
  the marble's motion" / "Play the marble's motion", reachable from anywhere in the story)
  stops and restarts them. Under reduced motion they do not flow and the button is not shown.
- **Blur without a filter.** Copy blurs in and out as each glyph's own blurred shadow (transparent
  fill, `text-shadow` in its colour), not a CSS `filter`: a filter made a new GPU layer at the
  first scroll, which stalled phones for ~140 ms twice. No `backdrop-filter` either, for the same
  reason.
- **Nothing else moves on its own for long.** The scene moves with scroll, strikes and the pointer;
  after each, the flock coasts to rest and the stone cools in under four seconds (measured
  1.7 – 2.6 s). The block's assembly on arrival (1.6 s, then 1.6 s of cooling) and the two-pass
  scroll cue finish in under five seconds. Under reduced motion, including when it is switched on
  mid-visit, the flock has no swing and does not follow the pointer.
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
