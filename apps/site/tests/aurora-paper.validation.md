# Aurora paper-grain optimization — 2026-12-01

Related to [#617](https://github.com/TouchAI-org/TouchAI/issues/617).

This increment keeps the current Aurora palette and supplied noise appearance,
increases its speed to 2.4, and adds vertical space around the Hero copy and
actions. It does not redesign the friction section.

## Rendering changes

- The original broad noise/color field is evaluated on a 64 × 32 mesh and
  interpolated by the fragment shader. This avoids evaluating simplex noise and
  OKLCH conversion at every pixel. The temporary JS mesh is discarded after the
  GPU upload; it is never allocated on the software fallback path.
- Drawing buffers are capped at 180,000 pixels / 30fps. Devices reporting four
  or fewer cores, four or fewer GB of memory, or a coarse pointer use 80,000
  pixels / 24fps. Sustained slow frames lower the budget to 45,000 pixels.
- WebGL requests the low-power GPU preference. Offscreen, hidden-page, reduced
  motion, context-loss and unmount handling continue to stop rendering.
- Known software renderers and unavailable WebGL use a moving CSS gradient.
  Its transform is promoted while active, with 144 steps over six seconds
  (24 visual changes per second). It pauses offscreen and when the page is hidden.
- The supplied turbulence, desaturation and contrast filter is retained in a
  192px repeating SVG image (599 bytes). The texture stays fixed at 18% opacity
  while the color field moves underneath, and fades toward the bottom. No noise
  parameter or full-screen SVG filter changes every frame.
- No dependencies were added for this increment. Existing Astro SSR and SEO
  output are retained.

## Fixed-frame shader comparison

The before source was saved immediately before this optimization. Both shaders
ran with the same uniforms and a 720 × 370 drawing buffer in Chromium's ANGLE
SwiftShader on this machine. Four alternating rounds each collected 24 samples
after warmup. Each sample includes a synchronous one-pixel readback to complete
the work; this is a **software rendering microbenchmark**, not native input
latency or a hardware-GPU frame-time claim.

| Shader | Median render + readback | P95 | Samples |
| --- | --- | --- | --- |
| Original per-pixel field | 24ms | 75ms | 96 |
| Interpolated field | 3ms | 53ms | 96 |

Median cost decreased 87.5%. At a fixed `uTime=4.2`, mean absolute RGBA byte
difference was 0.1302 / 255; the largest channel difference was 4 / 255. This
comparison excludes the new paper overlay. Desktop and phone Hero screenshots
with the actual overlay were also inspected; no visible triangular mesh seams
or horizontal page overflow were observed.

The budget-sized 390 × 202 shader probe measured 3ms median / 4ms P95 across
40 samples. It uses the same software renderer and is not a phone measurement.

## Whole-page limits

A separate production-build probe compared the preceding Aurora page with this
increment under 4× CPU throttling at 1440px and 390px, using fixed font and GitHub
responses. Three alternating rounds took 16 command-palette samples each.
The metric is a synthetic keyboard event to two animation frames, not INP.
The earlier build predates the latest headline/font edit, so this is not a fully
isolated attribution of all page costs to Aurora.

The initial whole-page probe, before the final CSS promotion/cadence adjustment,
did **not** establish the 5% interaction budget:

| Width | P50 before → after | P95 before → after | Median JS heap before → after |
| --- | --- | --- | --- |
| 1440 | 75.0 → 107.3ms | 111.7 → 295.9ms | 1,209,184 → 1,207,202 bytes |
| 390 | 100.2 → 109.2ms | 267.7 → 178.3ms | 1,249,964 → 1,248,266 bytes |

All these samples had zero layout shift. A same-page diagnostic with motion and
grain independently disabled still had large latency variation. Removing grain
did not produce a consistent improvement; compositor promotion improved the
observed P95 in that diagnostic. This motivated the final CSS change, without
claiming that noisy synthetic input measurements prove release acceptance.

The final build was measured again with the same three-round protocol after
the promotion and cadence adjustment:

| Width | P50 before → after | P95 before → after | Median JS heap before → after |
| --- | --- | --- | --- |
| 1440 | 81.0 → 88.0ms | 172.4 → 181.2ms | 1,210,932 → 1,209,326 bytes |
| 390 | 83.0 → 82.0ms | 173.6 → 187.0ms | 1,250,029 → 1,250,414 bytes |

Layout shift remained zero. Heap changed by -0.13% / +0.03%, but the interaction
budget is still not met: desktop P50 +8.6%, desktop P95 +5.1%, phone-width P95
+7.7%. The baseline software path is static; the final path is moving, as
requested. These results must not be summarized as passing the whole-page
performance budget. Hardware validation remains necessary.

The original pre-Aurora performance acceptance in `aurora.validation.md` remains
open. Native interaction latency and steady renderer/GPU memory on an actual
low-end computer and phone have not been measured here. Before release, repeat
those measurements on fixed hardware and resolve any regression over 5%.

## Evidence and checks

- Production Astro build passes; the existing empty Starlight i18n collection
  warning remains.
- The final eight Aurora scenarios and eight existing presentation scenarios
  pass, including 1440, 1024, 768, 390 and 320px layouts. Nine BlurText scenarios
  also passed during this increment. The presentation test now fixes the remote
  font response, as the Aurora and BlurText tests already did, so a font-provider
  connection timeout cannot block page navigation before any assertion runs.
- The 43 title/meta/link/structured-data entries in the two production pages
  compare equal after excluding generated stylesheet/module links.
- The low-power cadence regression was reproduced before its fix: accepting a
  callback 0.5ms early could leave the modulo clock unadvanced and draw again on
  the next browser frame. Waiting for the full interval fixes the cause, and
  the 24fps behavior check now passes.
- Validation uses the existing Playwright installation. Shader scenarios allow
  SwiftShader and substitute a renderer label only within tests to exercise the
  real shader. A separate scenario checks production's software-renderer guard.

Local evidence is outside the repository under
`C:/Users/Administrator/.t3/tmp/aurora-617`: `shader-benchmark.json`,
`benchmark-paper.mjs`, `paper-performance.json`, `paper-performance-final.json`,
`fallback-diagnosis.json`,
`paper-shots/hero-1440.png` and `paper-shots/hero-390.png`.

The separate research deliverable is `friction-references.html`, with the full
text in `friction-references.md`: 20 unique cases each from 21st, Best Designs on
X and 60fps. Its verification labels distinguish public descriptions, inspected
cover images and videos available for playback.
