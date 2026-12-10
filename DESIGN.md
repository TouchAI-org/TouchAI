---
name: touchai-design-system
version: 2.4.2
aesthetic: "Warm Paper Craft — warm ivory and tea neutral surfaces, warm charcoal ink ladder, Source Han Serif default prose, 90:10 monochrome restraint, multi-DPI hairline borders, whisper-light elevation, concentric superellipse geometry, and Continuous Paper Craft motion."
appearance: light-first (with single-layer dark semantic contract)
grid: 4px
contrast_floor:
  normal_text: 4.5
  large_text_and_ui: 3.0
motion_philosophy: Continuous Paper Craft
motion_anchor: apps/desktop/src/views/SettingsView/components/Search/SearchProviderCard.vue
---

# TouchAI Design System Specification (`DESIGN.md`)

Single authoritative specification for TouchAI's visual language, interaction geometry, motion choreography, error presentation, and microcopy. For operational commands, PR visual scopes, and agent contribution workflow, read [docs/agents/design-system.md](docs/agents/design-system.md).

---

## 1. Design Soul and Craft Floor

### 1.1 Warm Paper Craft

TouchAI is a local-first desktop AI workspace built around five non-negotiable pillars:

1. **Warm ivory and tea surfaces, never cold white or cool grey.** Canvas `#fbfbfa`, window paper `#f7f6f2`, sunken `#f3f2ee`, hover `#efeee9`, selected / user message `#eae9e4`, elevated `#ffffff`.
2. **Warm charcoal ink ladder, never `#000000` or default Tailwind cool greys.** Heading `#21201c`, primary `#30302e`, secondary `#63635e`, tertiary `#666560` (WCAG AA across every neutral surface up to `#eae9e4`).
3. **Strict three-font contract.**
   - `--font-serif` (`TouchAI Source Han Serif SC`): root `body` default across titles, prose, settings, dialogs, menus, tooltips, and toasts.
   - `--font-sans` (`Segoe UI Variable Text` / `PingFang SC` stack): SearchBar Tiptap composer, file paths and URLs, API keys / secret fields, and window-level non-code chrome.
   - `--font-mono` (`JetBrains Mono` stack): code blocks, inline code pills, Diff views, Bash/terminal output, and shortcut keycaps (`⌘K`, `Ctrl+Enter`). Never apply monospace to Chinese prose or dates.
4. **90:10 monochrome restraint, multi-DPI hairlines, and Whisper Shadow.** Primary actions use warm charcoal (`--color-control`), at most one solid primary CTA per visual region. Content sits flat on paper (`--shadow-none` + `.hairline`); elevated controls, overlays, and native windows use whisper-light warm shadows (light-mode single-layer alpha `<= 0.08`).
5. **Continuous Paper Craft motion.** Grounded in [SearchProviderCard.vue](apps/desktop/src/views/SettingsView/components/Search/SearchProviderCard.vue) in-place edit morphing and sunken-tray gliding selection cards: every transition moves continuously in place without teleporting, colliding, or bouncing.

### 1.2 Hard Bans (Enforced by Automated Gates)

- **No nested bordered cards.** Never place a bordered card inside another bordered card; separate inner groups with whitespace, sunken surface fill, or at most one hairline divider.
- **No Tailwind default palette classes or raw color literals outside `styles/tokens/`.** All 22 Tailwind color families (`white`, `black`, `slate`..`rose`) are prohibited in templates, scripts, and CSS.
- **No sub-AA text.** Normal text and metadata `>= 4.5:1`; large text and meaningful icons `>= 3.0:1` in both light and dark modes.
- **No UI emojis.** All UI icons render via `AppIcon` (`--app-icon-stroke: 1.8`, standard frames `14 / 16 / 20 / 24px`).
- **No layout shift on state change.** Never bold active tabs/choices, never jump button width on loading or retry, and never add box-model borders or padding on hover/focus.
- **No decorative gradients, neon glows, glossy sheen sweeps, or heavy dark drop shadows.**
- **No hardcoded user-facing prose in templates or CSS `content:`.**
- **No standalone error text lines beside or under controls** (especially red text). Errors use only the four controlled channels in Section 4.
- **No raw technical error leaks to UI.** Connection drops, DNS/TLS/timeout errors, HTTP 5xx codes, and Rust/SQLite stacks belong strictly in diagnostic logs and debug tool log views.
- **No unmanaged motion parameters.** Never write ad-hoc `@keyframes`, `cubic-bezier(...)`, default `ease`, `transition: all`, or `getBoundingClientRect().width` lock-width hacks outside `styles/motion.css` and `config/motion.ts`.

---

## 2. Color System

### 2.1 90:10 Distribution and Greyscale Invariant

- ~65% dominant warm paper (`--color-canvas`, `--color-search-surface`).
- ~25% structural neutral ladder (sunken, hover, selected, hairlines, warm charcoal ink).
- `<= 10%` semantic status and data colors (running, success, warning, danger, charts, file icons, capability badges).
- **Greyscale test:** Desaturating any view must preserve full visual hierarchy across text tiers and button priorities. Never communicate state by color alone.

### 2.2 Neutral, Ink, and Earthy Paper Status Tokens

| Role | Light Target | Dark Target | Constraint |
| --- | --- | --- | --- |
| `--color-ui-0` | `#ffffff` | `#252420` (`surface-elevated`) | Elevated controls, gliding card, popovers |
| `--color-ui-50` | `#fbfbfa` | `#181715` (`canvas`) | Primary surface, cards |
| `--color-ui-paper` | `#f7f6f2` | `#141412` | Main search & settings window canvas |
| `--color-ui-200` | `#f3f2ee` | `#1c1b19` (`surface-sunken`) | Recessed trays, filled inputs, badges |
| `--color-ui-300` | `#efeee9` | `#23221f` (`surface-hover`) | Row/control hover |
| `--color-ui-400` | `#eae9e4` | `#2a2925` (`surface-selected`) | Selected state, user message bubble, focus surface |
| `--color-ink-800` | `#21201c` | `#f2f1ec` | Headings, active text |
| `--color-ink-700` | `#30302e` | `#dedcd5` | Body prose, primary solid control |
| `--color-ink-600` | `#63635e` | `#a8a69e` | Secondary prose and icons |
| `--color-ink-500` | `#666560` | `#8c8a82` | Tertiary metadata (`>= 4.82:1` on `#eae9e4`) |
| `--color-status-running` | `#1d4ed8` | `#60a5fa` | Running indicator (`>= 4.5:1`) |
| `--color-status-success` | `#2b6a49` | `#6fc496` | Warm paper sage (`>= 5.30:1` across all surfaces) |
| `--color-status-warning` | `#8c5319` | `#e2a96b` | Warm paper amber ochre (`>= 5.13:1`) |
| `--color-status-danger` | `#9a3d26` | `#e59279` | Warm paper terracotta-cinnabar (`>= 5.63:1`, aligned with `--color-data-terracotta`) |
| `--color-control-danger` | `#9a3d26` (hover `#7f2f1c`) | `#e59279` | Irreversible destructive confirmation primary CTA only |

- **One role, one name:** `danger` is the sole danger role; `error` and `destructive` are legacy aliases scheduled for removal.
- **Disabled state:** Matte recessed fill (`bg-surface-sunken text-text-tertiary shadow-none`), never faded solid charcoal.
- **Dark mode contract:** Single-layer `[data-theme="dark"]` semantic override + pre-paint `color-scheme: light | dark` on `:root` (required for native scrollbars, form controls, and `@pierre/trees` `light-dark(...)`), dark third-party skin bridges in `styles/third-party.css`, and `@media (forced-colors: active)` outlines in `focus.css`.

---

## 3. Typography and Bilingual Readability

### 3.1 Target 8-Step Type Scale

| Step | Token | Size | Line Height | Tracking | Weights | Usage |
| --- | --- | --- | --- | --- | --- | --- |
| Micro | `--text-micro` | `11px` | `16px` (`1.45`) | `+0.01em` (`+0.08em` uppercase) | `400 / 500` | Timestamps, keycaps, chart ticks, status meta |
| Caption | `--text-caption` | `12px` | `18px` (`1.50`) | `0` | `400 / 500` | Tooltips, inline code, compact controls, segmented controls (`12px` floor for interactive text) |
| Compact | `--text-compact` | `13px` | `20px` (`1.54`) | `0` | `400 / 500` | Default UI: settings rows, nav, lists, cards, inputs, toasts |
| Body | `--text-body` | `14px` | `22px` (`1.57`) | `0` | `400 / 500` | Dialog body, default buttons, reasoning prose |
| Reading | `--text-reading` | `15px` | `28px` (`1.85`) | `+0.01em` | `400` | AI Markdown prose & user messages (measure capped at `680px`) |
| Section | `--text-section` | `16px` | `24px` (`1.50`) | `-0.01em` | `500 / 600` | Section & dialog titles |
| Page | `--text-page` | `20px` | `28px` (`1.40`) | `-0.015em` | `500` | Settings page title, SearchBar input (`20px / 32px`) |
| Display | `--text-display` | `28px` | `34px` (`1.21`) | `-0.025em` | `500 / 600` | Usage KPI hero figures (max 1 per card) |

- **Weight discipline:** UI uses `400 / 500 / 600` only (`500` cap for large Chinese headings; `700` restricted to Markdown H1/H2).
- **Explicit migration rule:** Never silently change legacy `--text-caption (11px)` in place; codemod call sites explicitly to `text-micro (11px)` or `text-caption (12px)` and retire duplicate aliases `text-dense` and `text-subtitle`.
- **Global CJK/Latin CSS switches:** Pre-paint `<html lang="zh-CN|en-US">`; `text-wrap: balance` on headings/dialog titles; `text-wrap: pretty` on paragraphs/list items; `:lang(zh) { text-autospace: normal; text-spacing-trim: trim-start; }` (disabled on code/inputs); mandatory `tabular-nums` + `items-baseline` for counters, costs, durations, percentages, and tables; middle truncation (`<MiddleTruncate>`) for paths/URLs/IDs; never truncate numbers or dates.
- **Markdown:** Reading line-height `1.85`; inline `code` renders in `--font-mono` with hairline pill; Diff views use `--font-mono`; zero CSS `content:` prose.

---

## 4. Controlled Error Channels, Six Flexible Categories, and Minimal Copy

### 4.1 Four Controlled Error Channels (Standalone Red Lines Strictly Banned)

| Scenario | Approved Channel | Behavior and Visual Contract |
| --- | --- | --- |
| **1. Instant button action failure** (save, test connection, copy, refresh) | **In-place button morph (90:10 monochrome, zero red fill)** | Pure CSS `inline-grid` zero-jitter stacking (`0.0px` neighbor shift): on failure, run a `240ms ±3px` dampened horizontal shake, swap in place to warm charcoal `RotateCcw` + `Retry` (hover shows matte warm-paper Tooltip with concise reason). Never paint ordinary buttons pink/red. |
| **2. Single-field validation failure** (URL, port, shortcut conflict) | **Inset hairline + trailing 14px solid-circle icon Tooltip (2A)** | Input gains `box-shadow: inset 0 0 0 1px` muted terracotta hairline + trailing `14px` solid-circle `!` icon button inside the field; hovering or focusing the icon shows a concise `4–8` word rule Tooltip. Strictly `0.0px` vertical push. |
| **3. Async / background failure & Undo** | **Top-center matte warm-paper Sonner (`position="top-center"`)** | Single root `<Sonner />` + `useAlert()`. Solid opaque matte warm-paper `--color-notification` (zero transparency, zero backdrop bleed-through) + `.hairline` + L2 Whisper Shadow (`--shadow-popover`), zero gradients and zero glossy sheen. Height `40px`, `--radius-panel (16px)` outer -> concentric `28px` `--radius-control (10px)` text action and close buttons, bare `16px` semantic `AppIcon` (`20px` circular countdown ring for 5s Undo, pauses on hover/focus), `13px` `--text-compact` serif, Continuous Paper Craft `150/200/260/360ms` in-place width morph, up to 3 stacked cards. |
| **4. Unavailable section / blocking destructive decision** | **`EmptyState(type="error")` or `AlertDialog`** | Section failures render centered `EmptyState` (icon + plain status + `Retry`). `AlertDialog` is reserved for destructive or blocking decisions only, with explicit verb buttons (never `OK`, `Yes`, `No`, or `Confirm`). |

### 4.2 Six Error Categories (Category-Locked, Context-Flexible Copy)

UI surfaces must never render raw `error.message`, HTTP status codes, network/TLS codes, or Rust/SQLite stacks. Route exceptions through `mapErrorToUserCategory()` so full technical context goes to diagnostic logs (and `ToolLogContent` debug views), while user-facing surfaces stay within six high-level categories. **Modules may tailor concise, context-natural wording within each category rather than hardcoding one rigid string across the entire app:**

| Category | Technical Details Kept Strictly in Logs | Example Concise User Copy | Default Recovery |
| --- | --- | --- | --- |
| **Network** | Offline, DNS failure, timeout, reset, proxy unreachable, TLS error, 502/503/504 | `Network unavailable` / `Connection failed` | `Retry` |
| **Auth / Permission** | 401/403, invalid key, quota depleted, OS accessibility/folder denial, shortcut conflict | `Invalid key` / `Permission required` | `Configure` / `Authorize` |
| **Service Unavailable** | 429 rate limit, deprecated model, upstream 500, MCP server down/crash | `Service unavailable` / `Model unresponsive` | `Retry` |
| **Invalid Format** | Malformed URL, port out of range, JSON syntax error, missing required input | `Invalid address` / `Start with https://` | Focus field |
| **File Unavailable** | Missing path, disk full, locked file, corrupt backup | `Folder unavailable` / `File damaged` | `Choose` |
| **Action Failed** | Other unclassified operational errors | `Save failed` / `Export failed` | `Retry` |

### 4.3 Apple HIG Minimal Copy Rules

1. **Icons and layout before words.** Express common actions (edit, copy, delete, refresh, close) and states (running, ready, error) through `AppIcon` and `6px` status dots; add single-verb Tooltips instead of permanent prose.
2. **One word beats a phrase; a phrase beats a sentence.** Button/tab/menu labels target `1–2` words (`Save`, `Retry`, `Clear`) with consistent verbs across states (`Save -> Saved`, `Copy -> Copied`).
3. **Zero filler, apologies, or internal jargon.** No `we`/`your`, no `Sorry`/`Oops`/`Please try again later`, no internal names (`ProviderDriver`, `IPC`, `SQLite`, `Schema`). Settings switches omit descriptions unless non-obvious, and describe only the enabled effect.

---

## 5. Spacing, Concentric Geometry, Whisper Shadow, Hairlines, and Layers

### 5.1 Strict 4px Spacing Ladder and Typed Exemptions

- **Layout spacing ladder (95% of spacing):** `0, 4, 8, 12, 16, 20, 24, 32, 40, 48, 64px`.
- **Three typed exemptions (validated by prefix):**
  1. `--space-optical-*`: `2px` (segmented track inset, badge `py-0.5`), `3px` (scrollbar thumb), `6px` (menu container `p-1.5` for `16 - 6 = 10px` concentric corners), `0.5/1px` hairlines.
  2. `--reading-rhythm-*`: Markdown vertical prose rhythm inside `markdown.css`.
  3. `--control-height-*`: Standard interactive heights (`28 / 32 / 36 / 40 / 44px`).
- **Container padding matrix:** Page `pt-16 pb-12` (wide `p-6`); Dialog/Drawer `p-6` (scrollable header/footer `px-6 py-4`); Menus `p-1.5` outer + `px-2 py-1.5|2` rows; Cards `compact=p-3`, `default=p-4`, `comfortable=p-5`; SettingsRow `px-5 py-4`; Controls `xs=h-7 px-2`, `sm=h-8 px-3`, `md=h-9 px-3`, `lg=h-10 px-4`; Tooltip `px-2 py-1`, Badge `px-2 py-0.5`, Keycap `h-5 px-1.5`.
- **Margin Ownership Laws:** Atomic primitives in `components/ui/**` declare zero root `m-*` utilities; parent containers own sibling rhythm via `gap-*` (`4–8px` tight, `12–16px` group, `16–24px` block, `40–48px` section); `!m-*` / `!p-*` overrides are banned.

### 5.2 Concentric Radius Ladder

`--radius-micro (2px)`, `--radius-xs (4px)`, `--radius-control (10px)`, `--radius-card (12px)`, `--radius-panel (16px)`, `--radius-shell / --radius-window (20px)`, `--radius-full (9999px)`. Every nested surface follows `r_inner = max(4px, r_outer - padding - border)` with `@supports (corner-shape: superellipse(1.25))` on rectangular surfaces.

### 5.3 Four-Tier Whisper Shadow and Native Window Matrix

Light-mode single-layer shadow alpha is capped at `<= 0.08` (CI guard `<= 0.09`), using warm charcoal `rgb(33 32 28 / ...)` only (retiring cool slate `15 23 42` and heavy brown `74 64 57`):

- **L0 Flat paper:** `--shadow-none` + `.hairline` (cards, settings groups, code blocks, tool panels).
- **L1 Control lift:** `--shadow-control` (`0 1px 2px rgb(33 32 28 / 0.04), 0 0 0 var(--stroke-hairline) rgb(33 32 28 / 0.07)` — gliding choice card, segmented thumb, switch knob).
- **L2 Popover separation:** `--shadow-popover` (`0 1px 2px rgb(33 32 28 / 0.03), 0 4px 12px -2px rgb(33 32 28 / 0.06), 0 0 0 var(--stroke-hairline) rgb(33 32 28 / 0.08)` — menus, selects, popovers, tooltips, dialogs, toasts).
- **L3 Window boundary:** `--shadow-window` + four-window native matrix synchronized with Rust:
  - SettingsWindow: Rust `WINDOW_SHADOW_GUTTER = 24.0` <-> CSS `--spacing-window-gutter: 24px`.
  - SearchHost: Rust `SEARCH_HOST_VISUAL_OUTSET_LOGICAL = 96.0` <-> TS `SEARCH_WINDOW_VISUAL_OUTSET = 96`; `SEARCH_HOST_TOP_INSET_PHYSICAL = 96` <-> `SEARCH_WINDOW_TOP_INSET = 96`.
  - TrayView: compact `.hairline` + `--shadow-popover` (no flat `backdrop-blur-sm` or raw `shadow-lg`).
  - ComputerUseGlowView: transparent click-through safety ring only.

### 5.4 Multi-DPI Hairline Border Family

- `@media (min-resolution: 2dppx)`: `--stroke-hairline: 0.5px` (`rgb(33 32 28 / 0.08)` light, `rgb(242 241 236 / 0.10)` dark).
- `@media (max-resolution: 1.999dppx)` (Windows 100%/125%/150%/175%): `--stroke-hairline: 1px` with lighter alpha (`rgb(33 32 28 / 0.055)` light, `rgb(242 241 236 / 0.075)` dark) to eliminate vanishing or uneven sub-pixel strokes.
- Utilities: `.hairline`, `.hairline-t`, `.hairline-b`, `.hairline-l`, `.hairline-r`, `.divide-hairline`. Using `border border-hairline` (fake 1px stroke) is statically banned.

### 5.5 Z-Index Scale (`popover > modal` Invariant)

`--z-base: 0`, `--z-sticky: 10`, `--z-floating: 20`, `--z-modal: 50`, `--z-popover: 60`, `--z-toast: 70`, `--z-tooltip: 80`, `--z-lightbox: 90`. Portalled selects, comboboxes, and dropdowns (`60`) always layer above modal scrims (`50`).

---

## 6. Motion Philosophy: Continuous Paper Craft

### 6.1 Five Physical Axioms

1. **Anchor First:** Keep shared anchors (container frame, icon, title, sliding indicator) continuously in place across state transitions.
2. **Clear Before Arrive:** Departing content exits first (`150ms --ease-exit`) before arriving content staggers in.
3. **Directional Intent:** Displacements follow causal direction and stay restrained (`4–12px`).
4. **Restrained Tactility:** Primary morphs glide cleanly to zero overshoot (`--ease-morph`); small buttons press with `.t-press` (`scale(0.97)`); full rows and large cards never scale on press.
5. **Zero-Shift, Interruptible, Calm-First:** Zero layout shift (`0.0px`), 100% interruptible mid-flight, `0ms` keyboard arrow navigation, `300ms` delayed skeletons, `@media (hover: hover)` for hover reveals, and single reduced-motion precedence (`systemPrefersReduced || autoMotionPressure || userReducedSetting`).

### 6.2 Locked Curves and Durations

- **Curves:** `--ease-morph: cubic-bezier(0.32, 0.72, 0, 1)`, `--ease-enter: cubic-bezier(0.22, 1, 0.36, 1)`, `--ease-exit: cubic-bezier(0.4, 0, 1, 1)`, `--ease-in-out: cubic-bezier(0.4, 0, 0.2, 1)`, `--ease-spring-soft` (`<= 3%` overshoot), `--ease-linear` (loops only).
- **Durations:** `--duration-micro: 100ms`, `--duration-exit: 150ms`, `--duration-quick: 200ms`, `--duration-fast: 260ms` (popovers tightened from `600ms + 10px blur` to `260ms + <= 3px`), `--duration-medium: 360ms` (gliding choice cards, segmented/sidebar indicators, drawers, toast width morph), `--duration-morph: 640ms` (in-place card edit choreography derived proportionally from `SearchProviderCard.vue`).

---

## 7. Reusable Primitives and Governance

- **Single source of primitives:** `apps/desktop/src/components/ui/` owns atomic primitives (orthogonal `Button` with `inline-grid` loading/retry + `>= 28px` hit target, single-geometry `Switch`, `Input`/`SecretInput`, `FormField` with 2A icon Tooltip, `Select`/`Combobox`, `Keycap`/`ShortcutInput`, `EmptyState(4×5)`, `Skeleton` + `useDelayedLoading`, `VisualChoiceGroup` recessed tray + gliding elevated card, `MorphSurface`, `MotionCollapse`, `IconTile`, `SplitPane` + `useResizablePanel`, `EntityToggleRow`, `ToolLogList` + `useToolLogQuery`, `CitationPill`, `ChartFrame`, `CodeSurface`, `Table`, `MiddleTruncate`, `ProgressBar`/`SegmentedBar`, root `<TooltipProvider :delay-duration="500" :skip-delay-duration="400">`, root `<Sonner />` + `useAlert()`, and `mapErrorToUserCategory()`).
- **Automated verification:** See [docs/agents/design-system.md](docs/agents/design-system.md) for `pnpm design:check`, `pnpm design:doctor`, `pnpm design:sync --check`, `pnpm design:verify`, and `pnpm test:visual`.
