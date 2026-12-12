# Design system

Operational handbook for the desktop app's visual language and automated drift guards. All authoritative values (colors, typography, spacing, shadows, hairlines, Z-index, motion tokens, error channels, and microcopy) live in [DESIGN.md](../../DESIGN.md) — do not duplicate numerical tables here.

- [Mandatory engineering rules](#mandatory-engineering-rules)
- [Token layers](#token-layers)
- [Changing things](#changing-things)
- [Motion preferences](#motion-preferences)
- [Automated guards and commands](#automated-guards-and-commands)
- [Visual regression and baseline fidelity](#visual-regression-and-baseline-fidelity)
- [Where things live](#where-things-live)

## Mandatory engineering rules

Every new feature, refactor, or fix that touches UI must obey all four rules:

1. **Reuse first.** Before writing markup or styles, inspect `apps/desktop/src/components/ui/` and shared patterns. If an existing primitive covers the need — or can cover it with a clean orthogonal `variant` or `prop` — reuse or extend it. Never hand-roll raw `<button>`, `<input>`, `<select>`, `<kbd>`, or `<table>` elements in views.
2. **Extract reusable primitives.** If no primitive fits and the pattern has reuse value (`>= 2` call sites or cross-view utility), abstract it into a design-system-compliant shared component first (zero root margins, semantic tokens only, hairline borders, Whisper Shadow, `useMotion()` integration, full accessibility), then consume it from views. Never copy-paste per-page one-off styling.
3. **Zero rogue styling.** Follow [DESIGN.md](../../DESIGN.md) strictly. Never create standalone `.css` files under `apps/desktop/src/views/`, never introduce new `<style scoped>` blocks or add hard-coded design values to grandfathered ones, never use any of the 22 Tailwind default palette color families or arbitrary class values, never use legacy/arbitrary border-radius utilities (`rounded-sm`/`md`/`lg`/`xl`/`2xl`/`3xl` or `rounded-[...]`) instead of the height- and role-locked radius ladder (`rounded-badge` 6px, `rounded-control-sm` 8px, `rounded-control` 10px, `rounded-card` 12px, `rounded-panel` 16px, `rounded-window` 20px), and never add `!m-*` / `!p-*` overrides.
   A `<style scoped>` block itself is not the debt: structural CSS (pseudo elements, `:deep`, media queries, keyframes, and radius formulas over runtime custom properties) is legitimate. What the ratchet counts is **literal design values written inside it** — hex and `rgb()`/`hsl()` colors, and lengths or durations that should have come from a token. When a formula cannot be a static utility, declare it as a named `@utility` in `apps/desktop/src/styles/utilities/` instead of adding arbitrary values to a class string.
4. **Controlled error channels and minimal copy.** Never render standalone error text lines (especially red text) beside or under controls. Route errors only through the four channels in [DESIGN.md § 4](../../DESIGN.md#4-controlled-error-channels-six-flexible-categories-and-minimal-copy): (1) in-place monochrome button shake + warm charcoal `Retry`, (2) inset hairline + trailing 14px icon Tooltip (`2A`), (3) top-center matte warm-paper Sonner (`useAlert()`), or (4) `EmptyState(error)` / verb-only `AlertDialog`. Keep raw technical details (DNS, timeout, TLS, HTTP 5xx, Rust/SQLite stacks) strictly in logs; pick concise, context-appropriate copy within the six error categories. Prefer icons and single words over phrases or sentences.

## Token layers

Three token layers, each with one owner:

| Layer | File | Contains | May reference |
| --- | --- | --- | --- |
| Primitive | `apps/desktop/src/styles/tokens/primitive.css` | Raw palettes, type scale, radii, spacing, shadows, fonts | Nothing |
| Semantic | `apps/desktop/src/styles/tokens/semantic.css` | Surface, ink, border, status, z-index, and widget roles (plus dark override layer) | Primitives |
| Component | `:root` or primitive scope | Component-specific aliases read as `bg-(--token)` | Semantics |

- Components consume semantic tokens, never ramp steps or literals.
- Container-aware choice groups need an allocated parent width. Use an existing fixed control-column variant when placing them in `SettingsRow`; an intrinsic `auto` track cannot derive its width from an inline-size query container. Verify the assembled row at both narrow and desktop widths.
- Decorative edges share `--color-hairline` and the DPI-aware `.hairline` utilities. Check both the visibility floor and the strength ceiling on the actual surface; a barely painted edge is not automatically a better hairline. L1/L2 shadows already include their contour: do not add a painted border or second ring to those surfaces. Model and session popovers use L2 elevation without native-window rims; their rows communicate selection through the shared fill only. See [DESIGN.md § 5.4](../../DESIGN.md#54-multi-dpi-hairline-border-family).
- Notification animation clipping must include the outer contour and shadow while staying below the titlebar. Inspect screenshot pixels outside the toast's box; computed shadow values alone cannot prove the edge survived clipping.
- Scrollable lists reuse `useScrollFade` on their scroll viewport. Keep the frame, shadow, search header and fixed actions outside the mask; verify both ends and a filtered list that no longer overflows.
- Primitive and semantic utility tokens live inside `@theme` so Tailwind v4 generates utilities; non-utility widget aliases stay outside `@theme`.
- `apps/desktop/src/lib/designTokens.generated.ts` is generated from `tokens/*.css` via `pnpm design:sync` and consumed by `cn()` in `apps/desktop/src/lib/utils.ts`. Never hand-edit the generated token list.

## Changing things

Every PR touching styles or primitives declares its visual scope in the PR template:

| Scope | Meaning | Requirement |
| --- | --- | --- |
| `none` | Rendered class output and token values are byte-identical | Class snapshot diff empty; visual baselines unchanged |
| `additive` | New token, variant, or primitive; existing output unchanged | Snapshot diff has only `+` lines |
| `breaking` | Existing token value or rendered class output changes | Call-site inventory, before/after evidence, reviewer sign-off |

Anything under `apps/desktop/src/styles/` or `apps/desktop/src/components/ui/` requires maintainer review via CODEOWNERS.

## Motion preferences

`App.vue` owns one reactive motion policy per window (`reducedMotion = systemPrefersReduced || autoMotionPressure || userReducedSetting`). CSS reads `--motion-duration-scale` and `:root[data-reduced-motion]`; JavaScript reads `useMotion()` (including shared transitions and choreography helpers). Keep `MotionConfig` stable at mount so suppression and recovery occur without remounting elements. Never query `matchMedia('(prefers-reduced-motion)')` ad hoc in leaf components.

## Automated guards and commands

The unified design verification engine lives under `tooling/design/` and enforces an `error / warn / grandfathered` ratchet: legacy debt frozen in `tooling/design/debt-baseline.json` and `apps/desktop/eslint-suppressions.json` may only shrink; any newly introduced violation exits with code `2`.

| Command | Purpose |
| --- | --- |
| `pnpm design:check` | Fast local and CI gate: runs Layer A (token/AA/shadow/z-index/Rust-gutter cross-check + `design:sync --check`) and Layer B (Vue/TS/CSS static AST ratchet checks). Supports `--changed` and `--json`. |
| `pnpm design:doctor` | Prints the full machine-measured debt report (AA weakest pairs, `<style>` raw-value counts and line counts, raw primitives, standalone red error lines, suppressions, and i18n copy audit). Pass `--write-baseline` only when intentionally ratcheting debt downward. |
| `pnpm design:sync` | Regenerates `apps/desktop/src/lib/designTokens.generated.ts` from `tokens/*.css`. CI runs `pnpm design:sync --check` in read-only mode. |
| `pnpm design:prune` | Prunes stale ESLint suppressions in `apps/desktop/eslint-suppressions.json` after fixing legacy violations. Always prune before adding replacements in a suppressed file. |
| `pnpm design:verify` | Runs `pnpm design:check` plus cross-platform design-system contract and runtime checks. |
| `pnpm test:visual` | Runs Storybook + Playwright component visual regression (`apps/desktop/tests/visual/`). |

## Visual regression and baseline fidelity

Two visual layers answer different questions:

- **Application (`pnpm test:e2e`)**: real Tauri app and backend (`apps/desktop/e2e-tests/__snapshots__/`). Update application baselines only via `gh workflow run e2e-smoke.yml --ref <branch> -f update_visual_baselines=true`.
- **Component (`pnpm test:visual`)**: isolated Storybook + Playwright renders (`apps/desktop/tests/visual/__snapshots__/`).

Baseline fidelity invariants:

- **Font:** Keep `src: url(...) format('woff2')` and the WebKitGTK `prepare_product_font_file` TTF fallback so baselines always rasterize `TouchAI Source Han Serif SC`, never a system fallback.
- **Native window geometry:** Keep CSS `--spacing-window-gutter` synchronized with Rust `WINDOW_SHADOW_GUTTER` (`apps/desktop/src-tauri/src/core/window/mod.rs`), and keep `SEARCH_WINDOW_VISUAL_OUTSET` / `SEARCH_WINDOW_TOP_INSET` synchronized with Rust `SEARCH_HOST_VISUAL_OUTSET_LOGICAL` / `SEARCH_HOST_TOP_INSET_PHYSICAL` (`search_host.rs`). Layer A checks these automatically.
- **Tray boundary:** The tray reuses `window-frame` and the shared native gutter. Keep its visible menu anchored inside that envelope, clip hover fills to the CSS radius, and disable native shadow/rounding so the OS does not paint a second contour.
- **Widget contract:** `apps/desktop/tests/ci/design-widget-contract.test.ts` and `tooling/design/` verify that every `show-widget` variable in `apps/desktop/src/components/widgets/runtimeConstants.ts` resolves to a live token with an identical fallback value.

## Where things live

```text
DESIGN.md                                        single authoritative design specification
tooling/design/
  cli.mjs                                        pnpm design:check / doctor / sync / verify CLI
  manifest.json                                  controlled class whitelist, CSS allowlist, exemptions
  debt-baseline.json                             grandfathered ratchet counts (monotonic shrink)
apps/desktop/src/styles/
  tailwind.css                                   imports tokens, @layer base and @layer components
  tokens/primitive.css                           raw tokens
  tokens/semantic.css                            semantic roles and dark override layer
  motion.css                                     locked curves, durations, and t-* choreography
  markdown.css                                   Markdown reading and Diff surface
apps/desktop/src/components/ui/                  primitives (single source of truth)
apps/desktop/src/lib/
  utils.ts                                       cn() tailwind-merge wrapper
  designTokens.generated.ts                      auto-generated from tokens/*.css via design:sync
apps/desktop/eslint-suppressions.json            legacy ESLint suppressions (prune with design:prune)
```
