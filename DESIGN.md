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
   - `--font-serif` (`TouchAI Source Han Serif SC`): root `body` default across titles, prose, settings, dialogs, menus, tooltips, and toasts. Shared `Input` and `SecretInput` use serif for both values and placeholders; provider forms and configuration keep labels, names, request URLs, API keys, endpoint previews, and select options in this same family, including revealed secrets.
   - `--font-sans` (`Segoe UI Variable Text` / `PingFang SC` stack): SearchBar Tiptap composer, file/path navigation, and window-level non-code chrome. A request URL or API key inside a settings form follows the form's serif contract.
   - `--font-mono` (`JetBrains Mono` stack): code blocks, inline code pills, Diff views, Bash/terminal output, and shortcut keycaps (`⌘K`, `Ctrl+Enter`). Never apply monospace to Chinese prose or dates.
4. **90:10 monochrome restraint, multi-DPI hairlines, and Whisper Shadow.** Primary actions use warm charcoal (`--color-control`), at most one solid primary CTA per visual region. Content sits flat on paper (`--shadow-none` + `.hairline`); elevated controls, overlays, and native windows use whisper-light warm shadows (light-mode single-layer alpha `<= 0.08`).
5. **Continuous Paper Craft motion.** Grounded in [SearchProviderCard.vue](apps/desktop/src/views/SettingsView/components/Search/SearchProviderCard.vue) in-place edit morphing and warm-grey-tray gliding selection cards: every transition moves continuously in place without teleporting, colliding, or bouncing.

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
| `--color-ui-200` | `#f3f2ee` | `#1c1b19` (`surface-sunken`) | Filled inputs, badges, recessed controls (`bg-surface-sunken text-text-tertiary`) |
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
- **CJK optical centring in 9px chips:** Source Han Serif draws ideographs about `1px` below the Latin cap centre at `--text-3xs`. `Badge variant="source"` therefore pads `1px` top / `3px` bottom (`pt-px pb-0.75`) instead of a symmetric `py-0.5`: the CJK ink lands exactly on the pill centre, the pill keeps its resting height, and Latin-only chips may read up to `1px` high. Never re-symmetrise this padding without re-measuring the ink centre.

---

## 4. Controlled Error Channels, Six Flexible Categories, and Minimal Copy

### 4.1 Four Controlled Error Channels (Standalone Red Lines Strictly Banned)

| Scenario | Approved Channel | Behavior and Visual Contract |
| --- | --- | --- |
| **1. Instant button action failure** (save, test connection, copy, refresh) | **In-place button morph (90:10 monochrome, zero red fill)** | Pure CSS `inline-grid` zero-jitter stacking (`0.0px` neighbor shift): on failure, run a `240ms ±3px` dampened horizontal shake, swap in place to warm charcoal `RotateCcw` + `Retry` (hover shows matte warm-paper Tooltip with concise reason). Never paint ordinary buttons pink/red. |
| **2. Single-field validation failure** (URL, port, shortcut conflict) | **Inset hairline + trailing 14px solid-circle icon Tooltip (2A)** | Input gains `box-shadow: inset 0 0 0 1px` muted terracotta hairline + trailing `14px` solid-circle `!` icon button inside the field; hovering or focusing the icon shows a concise `4–8` word rule Tooltip. Strictly `0.0px` vertical push. |
| **3. Async / background failure & Undo** | **Top-center matte warm-paper Sonner (`position="top-center"`)** | Single root `<Sonner />` + `useAlert()`. Solid opaque matte warm-paper `--color-notification` (zero transparency, zero backdrop bleed-through) + L2 Whisper Shadow (`--shadow-popover`, owns the only hairline; no extra border), zero gradients and zero glossy sheen. Height `40px`, `--radius-panel (16px)` outer -> concentric `28px` `--radius-control (10px)` text action and close buttons, bare `16px` semantic `AppIcon` (`20px` circular countdown ring for 5s Undo, pauses on hover/focus), `13px` `--text-compact` serif, Continuous Paper Craft `150/200/260/360ms` in-place width morph, up to 3 stacked cards. |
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

- **Optional usage sections:** Once loaded, a tool, ranking, composition, trend or yearly-activity section with no records omits its heading and surface together. Keep loading skeletons while data is pending and retain real records whose selected metric is zero, such as free requests. Composition panels show only populated breakdowns and expand a lone panel to fill the row.

---

## 5. Spacing, Concentric Geometry, Whisper Shadow, Hairlines, and Layers

### 5.1 Strict 4px Spacing Ladder and Typed Exemptions

- **Layout spacing ladder (95% of spacing):** `0, 4, 8, 12, 16, 20, 24, 32, 40, 48, 64px`.
- **Three typed exemptions (validated by prefix):**
  1. `--space-optical-*`: `2px` (segmented track inset, badge `py-0.5`), `3px` (scrollbar thumb), `6px` (menu container `p-1.5` for `16 - 6 = 10px` concentric corners), `0.5/1px` hairlines.
  2. `--reading-rhythm-*`: Markdown vertical prose rhythm inside `markdown.css`.
  3. `--control-height-*`: Standard interactive heights (`28 / 32 / 36 / 40 / 44px`).
- **Container padding matrix:** Page `pt-16 pb-12` (wide `p-6`); Dialog/Drawer `p-6` (scrollable header/footer `px-6 py-4`); Menus `p-1.5` outer + `px-2 py-1.5|2` rows; Cards `compact=p-3`, `default=p-4`, `comfortable=p-5`; SettingsRow `px-5 py-4`; Buttons `xs=h-7 px-1.5`, `sm=h-7 px-2`, `default=h-8 px-3`, `lg=h-9 px-6` (28 / 28 / 32 / 36px); Tooltip `px-2 py-1`, Badge `px-2 py-0.5`, Keycap `h-5 px-1.5`.
- **Select menu height:** Default maximum `320px` (`--spacing × 80`), further clamped to the available popup space. Long lists scroll inside the menu; short lists keep their natural height.
- **Search overlay bounds:** Maximized search windows use the visible work-area boundary for model and history popovers, without the floating window's shadow outset. A model picker above the editor keeps its existing `5px` gap as its filtered height changes; restoring the floating window restores its shadow clearance.
- **Scrollable list hints:** One contract, one implementation: every scrolling list in `views/**` renders `<ScrollFade>` (or, when it cannot own its scroll host, calls `useScrollFade` and carries `data-scroll-fade`), with a maximum `28px` content mask at each hidden edge. The corresponding mask recedes to zero at the start/end; fitted and filtered lists have no fade. Keep masks off the surrounding frame, shadow, search header and fixed footer. Selects, searchable selects, context menus, provider/MCP lists, built-in tool lists, skills, usage ranking, settings search results, privacy detail lists, scope dialogs, update notes, model/session pickers and the shared `ScrollAreaViewport` follow this contract; `tests/ci/design-system/scroll-fade-contract.test.ts` fails the build when a new view list skips it, and three documented hosts (height-animated ask-user panel, rich-text editor viewport, draggable priority list) are exempt because their scroll host is not a plain list.
- **Notification clipping:** The stack's animation clip keeps `8px` above the first toast for its outer hairline and shadow, within the settings window's `40px` titlebar clearance. Never clip exactly at the toast's top edge or add another border to compensate.
- **Illustrated choices:** The parent supplies the control column width; never place an inline-size query container in an intrinsically sized `auto` track. Privacy mode uses the existing `360px` settings column. Two choices stay side by side while the tray's content width is at least `280px`; three choices stack at `360px` and below. Narrower trays stack without clipping labels or illustrations. Search modes use the shared compact image size: a centered `128px` maximum illustration frame, independent of the equal-width columns, so widening the window does not inflate card height.
- **Margin Ownership Laws:** Atomic primitives in `components/ui/**` declare zero root `m-*` utilities; parent containers own sibling rhythm via `gap-*` (`4–8px` tight, `12–16px` group, `16–24px` block, `40–48px` section); `!m-*` / `!p-*` overrides are banned.

### 5.2 Concentric Radius Ladder (Height- and Role-Locked)

| Token | Value | Strict Component Roles |
| --- | --- | --- |
| `--radius-micro` | `2px` (`0.125rem`) | Heatmap cells, micro bar tips |
| `--radius-xs` | `4px` (`0.25rem`) | 16px checkboxes (`size-4`), 16–20px inline thumbnails, skeleton lines, calendar range connectors, message tail corner |
| `--radius-badge` | `6px` (`0.375rem`) | All text tags/badges (`Badge`, `StatusPill`, version/built-in/protocol tags), `Keycap` (`sm`/`md`), and tiny `20–24px` (`h-5`/`h-6`) auxiliary buttons (`tag-close`, clear icons) |
| `--radius-control-sm` | `8px` (`0.5rem`) | Compact `28–32px` (`h-7`/`h-8`) buttons & inputs (`Button xs`/`sm`/`default`/`pill`/`icon`/`icon-sm`/`icon-md`/`ghost-neutral`, `CopyButton`, toast buttons, `SegmentedControl` track, compact `CustomSelect`/`SearchField`, `IconTile xs`/`sm`), plus nested inset boxes inside `12px` cards (`CodeSurface`, `ToolLogContent`, inner schema tables) |
| `--radius-control` | `10px` (`0.625rem`) | Standard `36–40px` (`h-9`/`h-10`) interactive controls (`Button lg`, `Input`, `SecretInput`, `SearchField`, `SelectTrigger`, `CustomSelect`, `SearchableSelect`, `DateRangePicker`, nav rows, `IconTile md`) and `6px`-inset children inside `16px` panels (`SelectItem`, `VisualChoiceGroup` gliding card) |
| `--radius-card` | `12px` (`0.75rem`) | All content cards, sidebar list cards, Usage KPI & chart cards, expandable tool/log/privacy cards, code blocks, `IconTile lg` |
| `--radius-panel` | `16px` (`1rem`) | Floating overlays & modals (`Dialog`, `AlertDialog`, `Popover`, `SelectContent`, `DropdownMenu`, `Sonner` toast, `VisualChoiceGroup` outer tray) |
| `--radius-shell` / `--radius-window` | `20px` (`1.25rem`) | Top-level native windows (`SearchHost`, `SettingsWindow`, `TrayView`) and user message bubbles |
| `--radius-full` | `9999px` | Physical circles/capsules only (`Switch`, `Radio`, status dots, spinners, `ProgressBar`, circular `ModelLogo`, circular `Button logo`/`floating`, expanding circular `RevealBadge`). Never apply `rounded-full` to rectangular buttons or text badges. |

- **Height-to-radius pairing:** Standard inputs (`Input`, `SearchField`, `CustomSelect`, `SearchableSelect`, `DateRangePicker`) use `h-9 (36px)` + `rounded-control (10px)`; standard buttons use `h-8 (32px)` + `rounded-control-sm (8px)`. Compact controls (`h-7`) also pair with `rounded-control-sm (8px)`; large buttons use `h-9 (36px)` + `rounded-control (10px)`; tiny `h-5` / `h-6` inline buttons pair with `rounded-badge (6px)`.
- **Concentric nesting & curvature:** Every nested surface follows `r_inner = max(4px, r_outer - padding - border)` (never nest equal or larger radii inside a card/panel), and all rectangular radius utilities share `@supports (corner-shape: superellipse(1.25))`.

### 5.3 Four-Tier Whisper Shadow and Native Window Matrix

Light-mode single-layer shadow alpha is capped at `<= 0.08` (CI guard `<= 0.09`), using warm charcoal `rgb(33 32 28 / ...)` only (retiring cool slate `15 23 42` and heavy brown `74 64 57`):

- **Layered elevation:** For ambient lift, pair a restrained contact shadow with one or more softer layers that recede through greater offset and blur. Keep each light-mode layer within the alpha ceiling above and define compositions in the existing semantic shadow tokens. Reserve a single contact layer for compact L1 control lift.
- **L0 Flat paper:** `--shadow-none` + `.hairline` (cards, settings groups, code blocks, tool panels).
- **L1 Control lift:** `--shadow-control` (`0 1px 2px rgb(33 32 28 / 0.04), 0 0 0 var(--stroke-hairline) var(--color-hairline)` — gliding choice card, segmented thumb, switch knob).
- **L2 Popover separation:** `--shadow-popover` (`0 1px 2px rgb(33 32 28 / 0.03), 0 4px 12px -2px rgb(33 32 28 / 0.06), 0 0 0 var(--stroke-hairline) var(--color-hairline)` — menus, selects, popovers, tooltips, dialogs, toasts). L1/L2 shadows supply the only contour: never combine their ring with `.hairline`, a physical border, or a second ring on the same surface.
- **L3 Window boundary:** `--shadow-window` + four-window native matrix synchronized with Rust:
  - SettingsWindow: Rust `WINDOW_SHADOW_GUTTER = 24.0` <-> CSS `--spacing-window-gutter: 24px`.
  - SearchHost: Rust `SEARCH_HOST_VISUAL_OUTSET_LOGICAL = 96.0` <-> TS `SEARCH_WINDOW_VISUAL_OUTSET = 96`; `SEARCH_HOST_TOP_INSET_PHYSICAL = 96` <-> `SEARCH_WINDOW_TOP_INSET = 96`.
  - TrayView: `140 × 134px` visible menu inside the shared `24px` transparent gutter (`188 × 182px` native viewport). CSS owns its clipped `20px` superellipse, single inset hairline, and `--shadow-window-ambient`; native shadow, rounding and DWM border are disabled. The visible menu remains anchored to the tray click.
  - ComputerUseGlowView: transparent click-through safety ring only.
- **Choice tracks are one warm-grey step above the paper:** `SegmentedControl` and `VisualChoiceGroup` paint their tray with `--color-surface-track` (`#f7f7f4` light / `#1f1e1b` dark) and paint **no border of their own**, so a tray inside a bordered card never reads as a second frame. The gliding `bg-surface-elevated` plate plus `--shadow-control` is the only raised surface inside the track. Never fill a track with `surface-sunken` (it reads as a heavier second card) and never give it a `hairline`.
- **Secondary panels are one step greyer than the tracks:** `.settings-side-panel` (provider lists, built-in tools, MCP servers, skills) paints `--color-surface-panel` (`#f3f2ee` light / `#1c1b19` dark) and keeps only its right hairline, so a two-column settings page reads as one grey rail beside the paper content. That is exactly one step deeper than `--color-surface-track`, still lighter than a recessed control fill, and never again `canvas-sunken` by accident: both are named tokens now.

### 5.4 Multi-DPI Hairline Border Family

- **Thin, visibly present:** Width and color are independent. Standard `.hairline` edges and L1/L2 contours should gently separate adjacent surfaces, with composited contrast between `1.10:1` and `1.36:1` on their actual background. This is a product visual budget, not a WCAG threshold for meaningful controls or graphics; the secondary `border-subtle` alias is intentionally quieter. Bias toward the floor: one notch lighter than a text-tier grey, never heavy enough to outline a filled surface.
- `@media (min-resolution: 2dppx)`: `--stroke-hairline: 0.5px` (`rgb(33 32 28 / 0.06)` light, `rgb(242 241 236 / 0.095)` dark). The half-pixel stroke is composited as a mask, so browsers quantize its alpha to `1/255` steps (`0.06` paints as `0.059`, `0.065` would paint as `0.067`); the ceilings above are measured post-quantization, not source values.
- Below `2dppx` (Windows 100%/125%/150%/175%): `--stroke-hairline: 1px` with restrained warm ink (`rgb(33 32 28 / 0.055)` light, `rgb(242 241 236 / 0.08)` dark). On the default paper `#fbfbfa`, the light edge composites to approximately `#efefee`; on elevated white it is approximately `#f3f3f3`. A 1px edge carries more ink than a half-pixel one, so it takes the quieter alpha. Window strokes (`--color-window-border`, `--color-main-window-border`) share this exact ink.
- **One decorative edge family:** `--color-border` aliases `--color-hairline`; `--color-border-subtle` uses 70% of that ink. Outlined buttons, inputs, and selects use the DPI-aware `.hairline` width. Strong checkbox/radio boundaries, keyboard focus, and invalid-field feedback retain their own meaningful contrast.
- **Rows use fills:** Model picker and session history share `ListRow` active/selected fills. Do not add borders or inset rings to those rows.
- **Ambient routing branches:** The search diagram's background branches repeat the labeled source structure; provider selection and activity remain in the labeled controls and travelling indicators. Use a constant `1px` SVG stroke with `border-strong/60`, keeping composited contrast between `1.3:1` and `1.85:1` on the actual light/dark surface. These background lines stay below labels and logos in visual weight; meaningful icons, controls, and state indicators retain their own contrast requirements.
- Utilities: `.hairline`, `.hairline-t`, `.hairline-b`, `.hairline-l`, `.hairline-r`, `.divide-hairline`. Paint the edge through Tailwind's semantic inset-shadow utilities so fractional widths survive browser border rounding. A transparent 1px border preserves box geometry; it never paints a second line. Filled inputs/selects suppress the decorative inset. A valid input gaining the focus fill also suppresses its decorative inset, so the focus surface does not read as a heavy enclosing rim; invalid-field feedback supplies its own inset and forced-colors focus keeps its accessible outline. Using `border border-hairline` (fake 1px stroke) is statically banned.
- **References:** [Radix's border steps](https://www.radix-ui.com/colors/docs/palette-composition/understanding-the-scale#steps-68-borders) separate decorative, interactive and stronger boundaries; [Material's divider](https://m3.material.io/components/divider/specs) uses `outline variant`; [Apple's separator](https://developer.apple.com/documentation/uikit/uicolor/separator) adapts its partially transparent color to the environment. [Fluent's light palette](https://github.com/microsoft/fluentui/blob/master/packages/tokens/src/alias/lightColor.ts) uses `#f0f0f0` for subtle strokes and `#e0e0e0` for its default divider stroke. TouchAI keeps its own warmer, quieter palette instead of copying a universal opacity.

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

- **Single source of primitives:** `apps/desktop/src/components/ui/` owns atomic primitives (orthogonal `Button` with 32px default actions, 28px compact actions, `inline-grid` loading/retry and `>= 28px` hit target, single-geometry `Switch`, `Input`/`SecretInput`, `FormField` with 2A icon Tooltip, `Select`/`Combobox`, `Keycap`/`ShortcutInput`, `EmptyState(4×5)`, `Skeleton` + `useDelayedLoading`, `VisualChoiceGroup` warm-grey tray + gliding elevated card, `MorphSurface`, `MotionCollapse`, `IconTile`, `SplitPane` + `useResizablePanel`, `EntityToggleRow`, `ToolLogList` + `useToolLogQuery`, `CitationPill`, `ChartFrame`, `CodeSurface`, `Table`, `MiddleTruncate`, `ProgressBar`/`SegmentedBar`, root `<TooltipProvider :delay-duration="500" :skip-delay-duration="400">`, root `<Sonner />` + `useAlert()`, and `mapErrorToUserCategory()`).
- **Automated verification:** See [docs/agents/design-system.md](docs/agents/design-system.md) for `pnpm design:check`, `pnpm design:doctor`, `pnpm design:sync --check`, `pnpm design:verify`, and `pnpm test:visual`.
