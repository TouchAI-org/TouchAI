# Homepage entrance validation — 2026-12-01

Issue: [#617](https://github.com/TouchAI-org/TouchAI/issues/617).
Scope: BlurText headline, grouped entrances, removal of the two Hero helper rows,
and a text-only GitHub label beside the navigation icon.

## Slogan-first entrance follow-up

The first-screen groups now wait for the slogan's actual playback state.
Navigation starts 0.24 seconds later, followed by the subtitle, actions and
product preview at 0.34, 0.44 and 0.54 seconds. Each group keeps the 0.68-second
upward fade, overlapping the headline's character animation.

The regression checks sampled painted opacity on animation frames. Before the
fix, navigation appeared about 300ms before the slogan on an ordinary load and
over 900ms before it with the headline module delayed. After the fix:

- `node --test --test-concurrency=1 apps/site/tests/blur-text.check.mjs`:
  14 passed. This includes desktop/phone ordering with normal and delayed modules,
  overlapping entrances, fallback with late scripts, section-link return,
  reduced motion, no JavaScript, no layout shift and interruption/remount.
- `node --test --test-concurrency=1 apps/site/tests/presentation.check.mjs`:
  8 passed, including product tabs at 320–1440px, keyboard focus restoration and
  the operation/chart interactions.
- Astro production build passed at
  `C:/Users/Administrator/.t3/tmp/aurora-617/entrance-order`. The existing empty
  Starlight `i18n` collection warning remains.
- Production playback was recorded at 1440×900 and 390×844 with an 800ms delay
  applied to the headline module response. Sampled first-visible offsets after
  the slogan were 267/367/467/583ms on desktop and 233/333/433/533ms on phone.
  The slogan settled after 1367/1333ms respectively, so all groups overlapped it.
  Before/after recordings, settled screenshots and `timing.json` are under
  `C:/Users/Administrator/.t3/tmp/aurora-617/entrance-order-evidence/`.
- `git diff --check` passed. No new dependency, animation loop, timer or listener
  was added for the coordination. Browsers without `:has()` show static groups.

The 3-second fallback remains available until the heading actually starts, so
an offscreen heading cannot keep the navigation hidden indefinitely. Once the
fallback reveals content, returning to the headline cannot hide it again.

These are focused behavior and build checks. Whole-repository checks and native
hardware performance measurements were not rerun for this timing adjustment;
the performance limits in `aurora-paper.validation.md` still apply.

## Initial integration results

- `node --test --test-concurrency=1 apps/site/tests/blur-text.check.mjs`: 9 passed.
  Regression checks reproduced the first-paint flash and the slow-stylesheet
  entrance skip before their fixes. They now cover delayed modules, late-module
  fallback, slow stylesheets, a single entrance, reduced motion before/during
  playback, no JavaScript, and interruption/remount.
- `node --test --test-concurrency=1 apps/site/tests/aurora.check.mjs apps/site/tests/presentation.check.mjs`:
  15 passed. Existing background, keyboard, palette focus and product interactions
  remain usable. Layouts checked at 320, 390, 768, 1024 and 1440 CSS pixels.
- `pnpm --filter @touchai/desktop exec vitest run --configLoader runner tests/site`:
  15 passed across 3 files.
- Astro production build passed, with output outside the worktree at
  `C:/Users/Administrator/.t3/tmp/aurora-617/blurtext-build`. Starlight still reports
  its existing empty `i18n` collection warning.
- `git diff --check` passed.
- T3 Preview inspected at 1280×800 and 390×844. GitHub text is visible at both
  widths; the removed Hero rows are absent. Canonical URL and Organization,
  WebSite and SoftwareApplication structured data are intact. The build emits
  the sitemap and search index.

## Animation and performance scope

The heading uses Motion 14.0.0's native animation implementation and spring
generator. Its production script is 13,927 bytes before compression. The added
package is MIT; React Bits' existing notice remains in `/licenses/react-bits.txt`.
There is no React hydration runtime on the homepage.

The browser checks observed zero layout shift in the controlled 1440px and 390px
runs and no running headline animations after completion. Temporary styles and
the preference observer are released. Page entrances last 0.68 seconds, with a
0.12-second default delay and 0.1-second increments for selected groups.

These are targeted behavior/build checks, not full repository or hardware
performance sign-off. The outstanding hardware/GPU measurements documented in
`aurora.validation.md` remain open.
