# Hero showcase validation

Issue: [#617](https://github.com/TouchAI-org/TouchAI/issues/617).
Baseline: the preceding `entrance-order` production build from this worktree.

- The Aurora flash reproduced with animation scripts held back: the fallback
  was visible before the headline, and the first WebGL frame had almost no
  color. The Hero now grows a single background layer from the top after the
  headline starts. WebGL supplies a colored first frame without playing a
  second entrance. With an 800ms module delay, the background began 117ms after
  the slogan in both desktop and phone runs and expanded for about 1.8 seconds.
- The 1440px and 390px production layouts start with a mild tilt, flatten the
  showcase below the navigation, and keep the four controls in view. All five
  production scroll checks passed, including reverse scrolling, direct Tab
  selection, keyboard navigation, short screens, and no JavaScript.
- The assistant surface stays fully collapsed and centred while the page is
  unscrolled. It starts expanding only after the whole scene is visible, grows
  symmetrically with continued scrolling, and keeps its shadow attached to the
  resizing box. Switching cases changes only the conversation content.
- The homepage checks passed for headline timing, WebGL and CSS fallback,
  reduced motion, and presentation at widths from 320px to 1440px. The scoped
  Vitest run passed 18 tests. `astro build`, formatting checks and all 48
  production browser scenarios passed. The
  production build retains all 43 checked title, metadata, link and structured
  data entries; the sitemap and search index are generated.

In a 4x CPU throttle check, headless Chromium used the CSS background fallback.
Three rounds of automated wheel input gave the frame intervals below. This is
a small browser sample, not a measurement on native low-end hardware. The
baseline production CSS did not render its tilt, so the comparison includes
the cost of adding the working perspective effect.

| Viewport width | Frame P50 before → after | Frame P95 before → after |
| --- | --- | --- |
| 1440px | 33.4 → 83.3ms | 83.3 → 116.6ms |
| 390px | 16.7 → 16.6ms | 50.1 → 50.0ms |

The updated scroll sample triggered no layout passes. A short transition in
place of the browser scroll timeline reduced style calculations but did not
improve measured slow frames, so the continuous scroll effect was kept. JS
heap grew by 4.4% on both viewport sizes in a separate forced-scroll sample;
this does not cover renderer or GPU memory. Desktop slow frames remain over
the performance budget in the throttle check. Native low-end hardware testing
was not run. The repository PR gate stopped at formatting errors in unrelated
desktop search-input working-tree changes; the site build, scoped tests and
production browser suite passed independently.

Local screenshots and raw measurements are in
`C:/Users/Administrator/.t3/tmp/aurora-617/showcase-scroll-evidence/`.

## Aurora follow-up

- Direct navigation to the download anchor used to request a WebGL context even
  when the Hero was offscreen. The regression test failed with one request
  before the fix and now records zero until the user returns to the Hero. The
  existing entrance remains driven by the Hero wrapper, with no second reveal.
- The 24fps tier submits 1,678 vertices per draw instead of 4,222 (60% fewer).
  A fixed-resolution SwiftShader comparison across three buffer sizes measured
  median draw plus readback of 1.0–1.3ms, down from 1.9–2.3ms. Across 42 paired
  frames with different times and pointer positions, mean absolute RGBA byte
  difference was 0.107 on a 0–255 scale; the largest difference was 8. This
  isolates the shader and does not measure native hardware or scrolling speed.
- The production build, 18 scoped unit tests and 48 Chromium scenarios passed,
  including delayed entrance modules, fallback animation, desktop and phone
  layouts, and four-case scrolling. The offscreen regression check waits for a
  browser intersection notification before verifying that draws stop. All 43
  checked SEO head entries, robots directives, manifest and sitemap matched the
  preceding showcase build. The existing Starlight `i18n` warning remains.

The desktop slow frames from the earlier throttle check are still an open issue.
Disabling fallback drift alone did not produce a consistent improvement in a
separate, two-round desktop probe. The site still needs native low-end frame-time
and renderer/GPU memory measurements before the performance budget can be signed
off. The repository PR gate stopped at formatting errors in unrelated desktop
search-input working-tree changes; the site checks passed independently.

Local evidence: `C:/Users/Administrator/.t3/tmp/aurora-617/`, including
`aurora-mesh-comparison.json`, `hero-performance-diagnosis.json` and
`hero-performance-shots/`.
