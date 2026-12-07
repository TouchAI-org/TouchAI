# Aurora validation — 2026-12-01

Related to [#617](https://github.com/TouchAI-org/TouchAI/issues/617).

For the later shader optimization and paper texture, see
[aurora-paper.validation.md](./aurora-paper.validation.md).

This record describes the initial Aurora integration, before the subsequent
headline update and removal of the navigation's pause button. Its performance
figures and pause-control results refer to that earlier revision.

The Hero integration is ready for visual review. Functional checks pass;
**performance acceptance remains open**. This is not a release performance sign-off.

## Functional and visual checks

- Production Astro build passed. The existing empty Starlight `i18n` collection
  warning remains.
- Seven Aurora browser scenarios passed, including navigation, pause/resume,
  offscreen suspension, browser motion preferences, software/no-WebGL fallback,
  context restoration and component remounting.
- Eight existing presentation browser scenarios and 15 existing site unit tests
  passed before the final fallback-only change. The Aurora scenarios were rerun
  after that change.
- Desktop 1440×900 and touch viewport 390×844 screenshots were inspected. The
  navigation shares the Hero background at the top and becomes opaque on scroll.
- All 38 existing SEO entries compared with the pre-Aurora build were unchanged:
  title, metadata, canonical/alternate links, manifest and structured data.
- React Bits' upstream MIT + Commons Clause notice is included with the source
  and in the built public `/licenses/react-bits.txt` file.

The shader tests explicitly allow the software GPU and simulate a hardware
renderer name. This exercises the real shader and lifecycle in automation;
it is not a hardware performance measurement. The separate software-renderer
scenario reproduces the original unwanted animation and passes with the guard.

## Local performance evidence

Baseline: the pre-Aurora working tree on `31fe7101`, including the existing
uncommitted homepage redesign. Both variants were production builds served by
the same local Vite preview implementation. Headless Chromium selected ANGLE
SwiftShader on this Windows environment.

The final default-browser run used three alternating before/after rounds, cold
and warm navigation, and 12 command-palette opening samples per round. Fonts and
GitHub responses were fixed. Each sample measures a scripted palette click to
two animation frames; it is a laboratory responsiveness proxy, **not native
input latency, INP or a substitute for hardware end-to-end measurements**.

| Viewport / load | P50 before → after (ms) | P95 before → after (ms) | JS heap before → after (bytes) |
| --- | --- | --- | --- |
| 1440 / cold | 33.7 → 34.0 | 80.1 → 73.4 | 873,169 → 1,036,559 |
| 1440 / warm | 33.5 → 33.7 | 67.3 → 69.0 | 874,145 → 1,037,519 |
| 390 / cold | 34.4 → 33.0 | 66.8 → 76.0 | 914,273 → 1,077,647 |
| 390 / warm | 33.6 → 34.0 | 65.0 → 68.0 | 913,273 → 1,077,571 |

- Layout shift was zero in every sample; retained DOM grew from 1,087 to 1,094
  elements (+0.64%).
- Median long-task counts before → after were 1 → 2, 1 → 1, 1 → 1 and 0 → 1
  respectively. Corresponding total blocking times were 15 → 34, 18 → 4,
  27 → 30 and 0 → 16 ms.
- Software rendering was declined in every final after-build sample. The static
  background remained visible, and no Aurora draw loop ran.
- The cold phone P95 proxy increased 13.8%. Steady JS heap increased about
  0.16 MB (18–19%). These exceed the 5% proxy budget stated in the acceptance
  document; do not record that budget as passed.
- A separate single-pair Windows process-memory probe measured combined
  renderer/GPU working sets of 144,285,696 → 155,979,776 bytes (+8.1%) and private
  memory of 57,909,248 → 75,460,608 bytes. GPU initialization and process caches
  are included. This is not a repeatable hardware GPU allocation measurement,
  and it does not establish compliance with the memory budget.

The initial test that forced continuous SwiftShader animation also exceeded
the latency budget. That finding motivated the software-renderer guard; the
WebGL `failIfMajorPerformanceCaveat` flag alone did not reject SwiftShader here.

Before release, repeat cold/warm native interaction and steady process/GPU
memory measurements on a fixed device with hardware acceleration, plus an
actual phone, and resolve any regression above the repository's 5% budget.

Local evidence is stored in the task scratch directory
`C:/Users/Administrator/.t3/tmp/aurora-617`: `performance.json` (initial forced
software run), `performance-final.json`, `memory.json`, `screenshots/hero-1440.png`
and `screenshots/hero-390.png`.

## Reproduce behavior checks

With the site served locally, set `TOUCHAI_SITE_TEST_URL` if its port differs from
4321, then run:

```sh
node --test --test-concurrency=1 apps/site/tests/aurora.check.mjs
```

Set `TOUCHAI_SITE_SCREENSHOTS` to an external scratch directory to also capture
the two Hero screenshots. No React runtime or new dependency was added.
