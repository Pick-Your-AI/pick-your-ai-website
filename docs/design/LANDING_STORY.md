# Landing story: the cloud of light

The home page opens on a pinned stage holding a live cloud of mint light: about 91,000 glowing
points that move as one flock on a dark studio. Scrolling blows the cloud wide, takes it apart into
seven layers and puts it back together. The cloud is everything AI has become; taking it apart is
what PickYour.AI does (every part, what it needs, what it works with, across seven layers); putting
it back together is what you do with it.

Code lives in `src/features/landing/`:

| File               | Role                                                                     |
| ------------------ | ------------------------------------------------------------------------ |
| `timeline.ts`      | Choreography: scroll position to scene state, copy and camera            |
| `cloud.ts`         | The WebGL2 scene: the studio, the points and their halos                 |
| `splat-gen.ts`     | The points' seed positions (on a box shell that gives the flock body)    |
| `scene-host.ts`    | Runs the scene in a worker (OffscreenCanvas) where possible, else inline |
| `cloud.worker.ts`  | The worker                                                               |
| `LandingStory.tsx` | The pinned stage: canvas, chapters, Pause, the still where no WebGL2     |
| `landing.css`      | Styles                                                                   |

## Statement

- **Hero (five words):** "Find AI that fits you."
- **No claims the product cannot back.** The copy never quotes counts, prices or benchmarks.
  Chapter 3 says what the builder really does: each choice is checked against the others, and
  anything not yet known is marked unknown, never assumed to fit.

## The story

| Scroll (viewports) | On screen                                                                        | Copy                                |
| ------------------ | -------------------------------------------------------------------------------- | ----------------------------------- |
| 0 – 0.6            | The cloud, three-quarter view, drifting; on arrival it bursts out of its heart   | Hero: _Find AI that fits you._      |
| 0.5 – 1.85         | The cloud blows wide, each point out along its own line, scattered               | 1 _There's a lot of AI._            |
| 1.7 – 3.25         | The points sort into seven layers, one above the other, each turning its own way | 2 _We take it apart._               |
| 3.3 – 4.7          | The layers close back in, every point home to its place in the flock             | 3 _You put it back together._       |
| 4.7 – 6            | The whole cloud again, from its other side (the camera walks a quarter turn)     | 4 _Start with what you need._ CTAs. |

The camera steps back while the cloud is wide and looks down on the layers, so each reads as a
ring.

## Reference: axel-labs.com (December 2026)

The effect language comes from axel-labs.com, studied by reading its shipped bundle and by
step-scrolling it in Chromium at 1440×900, in 50 px wheel ticks: scroll is the clock (eased with a
~0.14 s time constant; ours is 0.11 s); the hero copy holds, then fades, lifts and blurs over
~500 px; the picture is a particle field; chapter copy resolves word by word out of a blur. Here
the particles are live, in 3D.

## How the scene works

- **The points** (91,322, seeded on the shell of a 3 × 4 × 2.6 m box every 2.4 cm) are drawn as
  Gaussian point sprites. The shell is never shown: the vertex shader rounds it off into a body.
  Motion is a murmuration, computed per point with no simulation state: the cloud is one body that
  stretches along a turning axis, folds, and carries travelling waves of density (which also ripple
  its brightness), each point wandering a little on its own. Its phase is keyed to scroll, so a
  scroll position always comes to rest on the same cloud, forwards or backwards; a live swing on
  top exists only while someone scrolls or reaches in. Each point moves through the story's
  movements (wide, layers, home) on its own slight lag, so the cloud streams rather than slides.
- **Colour.** The brand's mint, from deep teal through mint (#69e5bd) and aqua to cool white.
  Bands run through the cloud like veins through stone, drawn by the same flow field (so they
  drift with it): between them the points glow mint turning aqua, in them deep teal. Crests of the
  flock's waves are opaque specks of aqua, troughs thin veils of teal; a few points are sparks
  that twinkle while the flock is moving. A sparse second pass draws soft halos for the glow, and
  the studio behind is lit a little round the cloud's heart.
- **The flow.** The points are carried by a 3D fractal Brownian motion field (three octaves of a
  tiling noise texture) that drifts slowly, about 15 cm of drift, so the cloud keeps moving while
  nothing else does; Pause stops it. The drift is smaller across the layers, so they stay
  distinct.
- **Arrival.** When the scene can first draw, the points burst out of a small ball of light at the
  cloud's heart, the top first, on a spiral, white-hot as they leave and taking their colour as
  they go (2.4 s, eased in and out, so the seed glows while the canvas fades in).
- **A hand in the flock.** Where the pointer (or a finger) is over the cloud, the points along its
  line of sight swirl round it, each with its own reach, and brighten.
- **Legible copy.** Points that pass behind the copy (left on wide screens, below on upright and
  narrow ones) dim to a tenth, so the wide cloud of chapter 1 never sits bright behind text.
- **On demand.** While the cloud flows, frames are drawn at a capped 30 a second, only while the
  story is on screen and not paused. Otherwise a frame is drawn on scroll and while the flock
  coasts: scrolling or reaching in drives its swing, which decays (0.6 s time constant, in real
  time, so slow frames do not stretch it) and stops within about 3 s. Where WebGL is emulated on
  the CPU (SwiftShader, llvmpipe) the flow draws 8 frames a second instead of 30, and a device that
  cannot keep up draws at a lower resolution (never below one device pixel per CSS pixel).

## Accessibility

- **Reading order.** All copy stays in the document in reading order. The canvas and the still
  are `aria-hidden`.
- **Pause (2.2.2).** The cloud flows until paused: a Pause button at the bottom edge (labelled
  "Pause the cloud's motion" / "Play the cloud's motion", reachable from anywhere in the story)
  stops and restarts it. Under reduced motion it does not flow and the button is not shown.
- **Blur without a filter.** Copy blurs in and out as each glyph's own blurred shadow (transparent
  fill, `text-shadow` in its colour), not a CSS `filter`: a filter made a new GPU layer at the
  first scroll, which stalled phones for ~140 ms twice. No `backdrop-filter` either, for the same
  reason.
- **Nothing else moves on its own for long.** The scene moves with scroll and the pointer; after
  each, the flock coasts to rest in under four seconds. The arrival burst (2.4 s) and the two-pass
  scroll cue finish in under five seconds. Under reduced motion, including when it is switched on
  mid-visit, the flock has no swing and does not follow the pointer.
- **Reduced motion.** No arrival burst and no flow: the story cuts between three still frames (the
  cloud, the seven layers, the cloud again) at the same scroll positions, with no blur.
- **No flashing.** Nothing flashes: the brightest change is the arrival, one burst that spreads
  and dims over 2.4 s; sparks are single small points.
- **Keyboard.** Focus on a call to action inside a chapter that is off screen scrolls that chapter
  into view.
- **Contrast.** Ivory copy on the dark studio, over a pool of shade, with the points behind it
  dimmed: measured at 1440 × 900, 1920 × 1080 and 390 × 844 at every chapter's rest point, the
  brightest pixels behind the copy leave every line above 6:1.

## Performance

- **First paint is the copy.** The hero text is crisp from the first frame (no entrance blur),
  over the dark studio. The renderer loads on the frame after; it needs no textures or images. The
  still of the cloud (AVIF: 1920 and 960 wide, and 720 × 1280 for upright screens) is only for
  browsers that cannot run the scene.
- **Off the main thread.** Where the browser can hand a canvas to a worker (OffscreenCanvas), the
  WebGL2 context, the shader compile, the seeding and every frame happen there. Elsewhere the same
  loop runs on the main thread, and the shaders compile in the background where
  `KHR_parallel_shader_compile` allows.
- **Cheap frames.** One full-screen pass for the studio (no ray marching), then the points: one
  pass for the halos (12% of the points draw) and one for the points, with no depth buffer.
- **Without WebGL2** the still stays.
