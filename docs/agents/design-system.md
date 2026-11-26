# Design system

Owner page for the desktop app's visual language. Read this before changing tokens,
primitives, or view-layer styling.

- [Layers](#layers)
- [Token rules](#token-rules)
- [Primitive rules](#primitive-rules)
- [Main window patterns](#main-window-patterns)
- [Changing things](#changing-things)
- [Motion preferences](#motion-preferences)
- [Guards](#guards)
- [Visual regression](#visual-regression)
- [Baseline fidelity](#baseline-fidelity)
- [Not covered](#not-covered)
- [Where things live](#where-things-live)

## Layers

Three token layers, each with one job. A value belongs to exactly one of them.

| Layer     | File                                           | Contains                                          | May reference |
| --------- | ---------------------------------------------- | ------------------------------------------------- | ------------- |
| Primitive | `apps/desktop/src/styles/tokens/primitive.css` | Raw palettes, type scale, radii, font families    | Nothing       |
| Semantic  | `apps/desktop/src/styles/tokens/semantic.css`  | Roles: canvas, surface, text, border, interactive | Primitives    |
| Component | component scope or `:root`                     | Button/Settings/Markdown/Widget specifics         | Semantics     |

**Components read semantic tokens, never a ramp step.** `bg-surface-sunken` survives a
palette change; `bg-[#f0f0ef]` and `bg-primary-500` do not.

Primitive and semantic tokens must be declared inside `@theme`; Tailwind v4 only
generates utilities for custom properties declared there. Component tokens live in
`:root` and are read as `bg-(--button-bg)` so they do not pollute the utility namespace.

## Token rules

- **One role, one name.** `danger` is the only danger role; `error` and `destructive`
  are legacy.
- **Ramps stay continuous.** Add a missing step instead of skipping one.
- **No arbitrary values in class names.** `bg-[#…]`, `text-[Npx]`, `rounded-[…]`,
  `p-[…]` and `z-[…]` are drift. If a value is genuinely missing, add a token.
- **Never override a Tailwind default with a different meaning.** `--radius-sm/md/lg`
  are deliberately 8/10/12px because many call sites depend on them; changing one
  moves every screen.

## Primitive rules

`apps/desktop/src/components/ui/` is the primitive layer. Check whether an existing
variant can be extended before hand-rolling markup.

- **Prefer extending over forking.** A new `cva` variant is almost always cheaper than
  a new component.
- **A primitive owns its own appearance.** A call site passing `class=` to make a
  primitive look right means a variant is missing.
- **Primitives consume tokens.** No hard-coded palette classes.
- **Class snapshots are the contract.** They live under
  `apps/desktop/tests/components/ui/`; a snapshot change is a visual change.

## Main window patterns

The main window composes from a fixed vocabulary. A new surface is a missing variant
of an existing primitive, never a new set of literals. The names follow shadcn
(`card`, `popover`, `row`, `accent`, `highlight`, `ring`) so the same mental model
applies when reading either codebase; the values stay in the product's warm palette.

### Surfaces

One ladder, one meaning each. All of these live in `semantic.css` and are consumed
through `ui/Card` rather than repeated per component.

Warm white (`#fbfbfa`) is the base window, conversation and search/composer background,
as well as cards, code blocks, attachments, floating panels and default form inputs.
User message bubbles use tea (`#f3f2ee`) through `--color-message-bubble`, one step
darker than the canvas. Filled form inputs use the same tea within white panels.
Neutral grey remains a distinct functional surface: the quick-search footer uses
`--color-search-footer` (`#eaeae7`) to separate shortcuts and status from results.
Its fill reaches both sides and the bottom of the window; only the result viewport
keeps an inset. The window owns the footer's outer corner clipping.
Settings and conversation surfaces consume these same roles.
Content edges use a 0.5px warm stroke (`--color-hairline`, 8% warm charcoal,
applied through the `hairline` component class). The search
window is the exception: it uses a 1px inset `--color-main-window-border` stroke
(`#e2e1de`) and `--radius-window`, without an extra inner rim. Code surfaces
share the card fill and use a quieter 4% ink edge (`--color-code-border`);
inline code uses the next tea step and dark code text.
Hover, active and selected states follow the same ladder: `#efeee9` and `#eae9e4`.
White card hover uses `#f7f7f4` for a quieter step within the same palette.
Primary actions use charcoal with a white foreground; capability tags and keyboard
hints stay neutral. Editing an input changes only its bottom focus edge, never its fill.
Status colours are reserved for status, and charts share the central categorical
palette. Components must not introduce local accent colours or independent ramps.

Code areas use `ui/CodeBlock`: tool arguments, tool output, the bash command and
output, and the approval command all render it. It is full-bleed inside
`ui/ToolPanel`, shares the card fill, and has no inner radius, border or tint, so the
header and the body are one flat surface. Bash keeps its original text log entry:
action, command summary and duration. Clicking the text reveals its shell, status,
command and output in an expandable detail panel using `ui/Card` and `ui/CodeBlock`;
do not turn the log entry into a tool card. Markdown fences are rendered by markstream
outside Vue; they resolve to the same `--color-code-surface`, 13px mono and 1.65 line
height, and add the language/copy header. Fences without a language show the localized
plain text label. Tool output can remain headerless.

Do not reintroduce a 1px border, `border-card-border`, `border-status-*-border` or
`border-row-selected-border`; they were removed when the hairline replaced them.
The remaining full-weight strokes are semantic: the window rim and the markdown rules.

| Role         | Token                                               | Used by                                            |
| ------------ | --------------------------------------------------- | -------------------------------------------------- |
| Canvas       | `--color-background`                                | the window                                         |
| Card         | `--color-card`, `--shadow-card`, `--color-hairline` | tool calls, code blocks, approvals, search sources |
| Sunken       | `--color-card-sunken`                               | arguments, results and commands nested in a card   |
| Popover      | `--color-popover`                                   | session history, model picker                      |
| Row hover    | `--color-row-hover`                                 | pointer over a list row                            |
| Row active   | `--color-row-active`                                | the row the pointer or arrow keys are on           |
| Row selected | `--color-row-selected`                              | the session or model currently shown               |
| Highlight    | `--color-highlight`, `--color-highlight-foreground` | search matches and `<mark>`                        |
| Code         | `--color-code-surface`, `--color-code-foreground`   | every monospace block                              |

### Focus and selection

Do not draw enclosing outlines, focus rings or selected-node rings in any colour.
Keep keyboard focus visible with `--color-focus-surface` / `--color-focus-tint`, an
underline for text actions and links, or `--brightness-focus-image` for thumbnails.
Filled actions retain their foreground; switches retain their checked state and
change the thumb fill when focused. Text fields retain their fill and caret, with
only the existing bottom edge changing to `--color-focus`. Normal control borders,
validation errors, window edges and elevation remain separate from focus.

`styles/focus.css` owns the document-wide reset and shared keyboard treatment.
Import the same stylesheet into code Shadow DOM styling and isolated widget base
styles; document selectors cannot reach those boundaries. Widgets copy the same
focus tokens through their existing theme contract. Do not add per-view focus
timers or event listeners. Editor atom and range selections use the shared selection
fill; search matches use the highlight fill without an inset ring.

### Radius and elevation

Three radii, chosen by what the box is, not by what it looks like:
`--radius-control` (10px) for controls and rows, `--radius-card` (12px) for content
cards, `--radius-panel` (16px) for floating panels. Content stays flat:
`--shadow-card` and `--shadow-card-hover` resolve to a zero shadow, and interactive
cards change fill on hover. `--shadow-popover` gives floating cards and controls
a small contact and ambient shadow; the native shell keeps `--shadow-window`.
A component with `0.65rem`, `0.72rem` or `1rem` on the same kind of card is drift.

Markdown tables share the code block's `--radius-card` corners. Keep the renderer's
separate cell borders and overflow clipping so the header and last row follow the
same outline without extra wrappers. The horizontal table viewport reserves no
vertical scrollbar gutter, keeping its outer edge aligned with code blocks.

Floating windows use `--radius-window`, aliased to the 20px shell radius; popovers
retain the 16px panel radius. Where
`corner-shape` is supported, the shared shell adds a mild continuous superellipse;
other engines retain ordinary rounded corners. Keep the shape on the surface and
the edge overlay together. A full squircle at the same radius reads squarer, so
the continuous curve is deliberately gentler than the `squircle` keyword.

Keep the native search window transparent and leave its background color unset.
Windows ignores alpha when painting that background, which fills the CSS shadow
gutter with a solid color. The visible panel's resize handles own pointer resizing
on Windows because its native host extends beyond the visible window edge.

The large result panel uses a lifted warm-white `--color-search-surface` viewport
inset 4px, sharing the popover fill, with the footer left on the canvas. The
footer is separated by the lighter results above it; do not paint it
with `bg-card-sunken`. Its 24px horizontal padding lines the first keycap and the
status text up with the row content, and it stays flush to the window bottom.

### Tooltips

All desktop hints use `ui/Tooltip`, including settings, attachments, charts, source
previews and message navigation. Use `<Tooltip as-child :text="…">` for one trigger;
rich, read-only content composes `TooltipTrigger` and `TooltipContent`. Clickable source
previews use Reka's `HoverCardRoot` / `HoverCardTrigger` with `HoverTooltipContent`, which
shares the same surface, positioning and dismissal policy. Ordinary Tooltip treats
covered controls as a reason to close, so it cannot own an interactive preview.
Do not add native `title`
attributes or a second hover timer/positioner. Chart data uses Reka's virtual reference.
The surface uses the shared tooltip colour, foreground, border and shadow roles,
the control radius, bundled Source Han Serif text and compact padding. It has no arrow.

Floating UI flips and shifts content within the visible window surface (including
rounded-corner clearance), not the transparent native shadow gutter. Settings hints,
including those triggered in a portal, stay below the title bar. Notifications start
below the same title bar and account for the floating window gutter. Content portals
escape scrolling ancestors, wrap long paths and constrain their height. Nested control
state stays intact: tooltip state uses `data-tooltip-state`, leaving `data-state` to
switches and other controls. `aria-description` preserves each hint for assistive tools.

A single listener set dismisses open and pending hints on window blur, hiding, leaving
the window, navigation, resizing, scrolling outside the hint or Escape. Hidden triggers
close their hints; component disposal releases timers, observers and listeners. Reka
owns hover grace and keyboard focus. Non-keyboard focus restoration must not reopen a
hint. Rich hint content remains hoverable and scrollable.

A hint should reveal information unavailable from the control itself, such as a
shortcut, hidden path or metric definition. Use `when-truncated` for a name that is
already visible when there is enough room. Obvious gallery and close controls keep
their accessible names without a hover hint.

`NativeTooltipHost` adapts titles generated by Markdown through the same Reka tooltip.
It retains at most one external trigger, removes its browser title before display,
and preserves the original metadata for clipboard export. Iframe document
titles remain accessibility metadata. Tooltip content is already localized or user
data, so the DOM translator must not translate portaled filenames or source excerpts.

### Conversation controls

Holding Ctrl for 350ms reveals the toolbar's current configured shortcuts (Cmd also works
on macOS). Releasing earlier cancels the pending reveal; repeated keydown events do not
restart the delay. The delay is an intent threshold, independent of animation speed.
`ui/ShortcutButton` uses one reversible Motion timeline: its dedicated pale fill appears
first, then the label region widens and its text fades in after the fill reaches it.
The leading group expands right and the trailing group left, always toward the window
centre. Outermost icons stay fixed; adjacent controls move through normal flex layout.
Opening uses the shared quick + fast durations; releasing uses fast and retraces the
same stages. Reduced motion skips the animation after the same hold delay. Unbound actions
have no hint. Releasing the modifier, losing window focus, hiding the page or unmounting
the toolbar clears any pending reveal without changing editor focus or shortcut handling.
The 28px control uses `--color-shortcut-surface`; its 20px `Badge` keycap uses
`--color-shortcut-keycap`, one step darker. Shortcut text uses Source Han Serif at 12px.
The keycap has equal internal padding, and its gap to the icon matches the outer end
padding. These roles are independent of the general hover surface.

The conversation toolbar puts session actions at the leading edge and window controls
at the trailing edge. Both use `ui/Button` with the neutral `chrome` variant. The middle
remains a drag area. The header and return-to-latest fade use the reading canvas color.
Keyboard focus uses the same quiet shortcut surface and clearer icon colour, without
an enclosing outline or ring around the toolbar actions.

In a conversation, the composer spans the window width and sits flush to its bottom.
It shares the reading canvas fill, with only a top separator using the hairline color;
there is no inner card radius, surrounding frame, shadow or outer margin.
Both the compact launcher and conversation input use 14px left and 12px right padding
and a 60px minimum row, with equal 8px top and bottom padding. The logo, text and
caret share the row's vertical centre.
Both use 22px system sans-serif input text
on a 32px line and a 32px provider logo, centred inside the shared 36px circular logo
button. Larger content fills the row while leaving room for pointer and focus states.
Search logos use the shared hairline stroke around their circular edge, including
the initial-letter and TouchAI fallbacks. The border stays inside the 32px logo box.
`ui/LogoButton` owns a 36px neutral circular surround, visible as a narrow edge at rest.
Hover and keyboard focus expand only that surround to 40px through Motion for Vue
and the shared quick transition. The 32px logo and 36px hit target remain fixed;
reduced motion removes the animation. The button has no rectangular hover fill.
The text starts 60px from the window edge,
with a 10px layout gap. Including the button's 2px inner inset, the visible logo has
16px space to the window edge and 12px to the text. This optical adjustment gives the
logo more room beside the outer corner while keeping the text start stable. Pointer
activation preserves the editor selection; the button supports keyboard focus,
Enter and Space. Tab inside the editor remains reserved for file completion.
The row grows with the draft until the editor reaches its existing seven-line scroll
limit, keeping the model control aligned with the first line. The scroll limit derives
from the editor's line height, so enlarging the type preserves seven visible lines.
The editor uses symmetric 4px vertical padding so its native caret and first line
share the logo's vertical centre. A multiline model control has a 2px top inset to
follow the first line. Keep the native bar caret and use the softer
`--color-search-caret` role; the browser does not expose a subpixel caret width.
Placeholder and draft share the same font family, size and baseline. The placeholder
uses `--font-weight-ultralight` (250); the draft uses normal weight (400) for reading
and editing.
The empty prompt uses a dedicated warm-grey `--color-search-placeholder` (`#6b6a65`,
over 4.5:1 on the warm white canvas), while the draft uses `--color-search-text`.
Keep the placeholder role separate from metadata and inline completion text. The
launcher prompt names its two supported uses, searching files and asking AI; the
composer invites continuing the conversation. The trailing ellipsis marks the prompt
as an invitation to type.
Changing mode or language updates the prompt without remounting the editor.

An explicit model selection stays inside the editor as an `ui/Badge` input variant:
32px tall, 16px normal system text, and the warm-grey `surface-active` fill without
an extra border. Its name and 20px close target share one background and
vertical centre. The close target has equal 6px gaps on either side; its glyph sits
1px lower for optical alignment with the system text while the hit area stays centred.
The node reserves the
editor's line height so the badge aligns with the leading logo and draft. Long names
truncate within the editor width; removing a model preserves the draft and supports
pointer and keyboard activation.

Maximize and restore animate the visible panel's screen position, width and height
on one Motion timeline. Preserve the initial screen rectangle while the transparent
Windows host expands; restore the panel before shrinking that host. All four edges
move together, with no separate positioning phase and no scaling of text. Use the
shared surface duration/easing, reverse from the current frame when interrupted,
and honor reduced motion. Native bounds and clipping are committed at transition
boundaries rather than every animation frame.

### Floating surfaces above the composer

Quick search and skill search join the composer's top edge at full width, without a gap,
side border, independent corner radius or shadow. `ui/ResultPanel` owns the `joined`
variant: popover fill, top hairline and compact row spacing. The outer window owns the
edges and clipping. Production and Storybook use the same placement and variant.

The pending AskUser card uses the same floating shell above the composer. Its row reserves
space below the toolbar and scrolls if the native window cannot fit the full request. The
composer stays mounted and visible underneath, so the user can still read what they typed.

The AskUser card retains its `w-4/5 max-w-composer-overlay` centered column and
`.floating-card` shell. Command approvals use two actions aligned right: quiet Cancel
and the shared ink-filled `ui/Button` primary variant for Allow. Enter from the panel
approves after the arming delay; Escape cancels. Tab/Shift+Tab and native button activation
remain available. Held keys and outgoing requests cannot approve the next request.
The compact quick-search rows and the
AskUser option rows also share geometry: 32px inline rows, a 16px card gutter, an 8px
row-fill inset and a 20px leading cell (file icon or option number/arrow). The full quick-search
panel keeps 48px rows because it is a page-level list, not a transient card; its
surface, hover and selection roles still come from the same tokens.

### Type voices

Text uses one warm charcoal scale across prose, tools and controls: `text-heading`
(`#21201c`), `text-primary` (`#30302e`), `text-secondary` (`#63635e`) and
`text-tertiary` (`#6b6a65`). Markdown, code and search roles alias these values.
The lightest text step clears 4.5:1 on the warm white canvas, content cards and the
selected picker row;
do not fade small durations or filenames with additional opacity. The brown brand
ramp is retained for compatibility; controls and prose use the shared ink roles. Syntax highlighting keeps the
renderer theme; neutral code chrome and unhighlighted output use the shared text roles.

The main window uses `--font-serif` (bundled Source Han Serif SC) for prose,
tool headers, list rows, status pills, attachments and metadata. Tool titles use
13px medium weight; metadata uses 11px with the same readable text roles. Shared
main-window primitives declare their family so a portal or unrelated parent cannot
change it. The search/composer editor uses the system `--font-sans` stack for its
placeholder and draft, with weight 250 for the empty prompt and normal weight for
user input.

Code, commands and output use `--font-mono` to preserve literal alignment. Language
labels above code are interface text and use the serif family.
Code headers use 13px labels and 14px language/action icons on one centre line;
copy and collapse retain 28px button targets. Inline KaTeX keeps its own font and
aligns to the prose baseline, including fractions and scripts, rather than centring
its line box vertically. Display equations retain the renderer's block layout.

### Product references

The warm-surface pass studies product components and documented application captures:

- [Bluma](https://bluma.design/): its public application styles use warm white,
  a single soft/hover ladder, charcoal actions and neutral separators. These role
  relationships inform this palette; TouchAI's white and tea values come from the
  requested product colours. Claude's current application was blocked by its
  verification screen during research, so no current Claude colour measurements
  are claimed.

- [Cindy design rules, §15.16](https://github.com/makecindy/cindy/blob/b489b11772889dfcf416340a1985095646b06742/docs/design-rules/DESIGN.md):
  the current CINDY light theme uses one ivory hue across page and elevated surfaces,
  an ink-opacity ladder for control states, and explicit component roles. This is the
  current theme section; the earlier Classic palette is not its default.
  [Chat chrome](https://github.com/makecindy/cindy/blob/b489b11772889dfcf416340a1985095646b06742/apps/desktop/src/renderer/components/chat/chatChrome.ts)
  also separates reading type from compact controls and keeps code surfaces flat.
- [Granola meeting chat](https://docs.granola.ai/help-center/getting-more-from-your-notes/chatting-with-your-meetings):
  official product captures show a warm reading area, a brighter input and a compact
  model menu whose shadow establishes its floating position.
- [Craft Assistant](https://support.craft.do/en/ai-assistant/using):
  official product captures inform document/assistant hierarchy and quiet controls;
  its neutral palette is not a source for TouchAI's warm colours.
- [Raycast AI Chat](https://manual.raycast.com/ai/ai-chat): official product captures
  inform compact toolbar groups, flat code surfaces and low-emphasis message actions.
  Its current inset capsule composer differs from TouchAI's flush full-width composer.
  [Action Panel](https://manual.raycast.com/action-panel) documents progressive
  disclosure of secondary actions and right-aligned shortcuts. Learn the hierarchy
  without adding inactive controls or adopting the dark palette from those captures.
- [Raycast's search-bar design rationale](https://www.raycast.com/blog/a-fresh-look-and-feel)
  explains why the input and leading icons became larger, and why secondary actions
  moved into a bottom action bar. This is the dated 2022 redesign, not a claim about
  current pixel values. The current [Search Bar manual](https://manual.raycast.com/search-bar)
  documents a single input, compact mode and results appearing below it. Official
  [list-view captures](https://developers.raycast.com/api-reference/user-interface/list)
  also show the input, results and bottom actions at distinct levels. TouchAI keeps
  the launcher input dominant and secondary actions in its existing results footer.
- uTools' official [main-window capture](https://www.u-tools.cn/assets/quickstart/utools-search.webp)
  and [file-search capture](https://www.u-tools.cn/assets/plugins/cn/files-find/cover.png)
  show the input directly on the window surface, larger than result labels, with the
  current context beside the input and secondary tools at the edges. These application
  captures inform hierarchy and concise, task-specific prompts; the promotional page
  around the captures is not a layout reference.
- [Pane's application captures](https://github.com/LBEILC/Pane/tree/bde74bca3589bd468f0152da47a8080ecbdf62c7/docs/images)
  and [WinUI tokens](https://github.com/LBEILC/Pane/blob/bde74bca3589bd468f0152da47a8080ecbdf62c7/src/Pane.App/Themes/Tokens.xaml):
  20px outer corners, 12px item corners and 10px controls establish a consistent
  hierarchy. Its light theme uses neutral `#f6f6f8` tint and white overlays for
  selected rows and controls; wallpaper supplies much of the apparent colour.
  [Composition rendering](https://github.com/LBEILC/Pane/blob/bde74bca3589bd468f0152da47a8080ecbdf62c7/src/Pane.App/Hosting/SceneB.cs)
  separates a 7% black outer edge from a white inner rim with four stops at
  0/30/70/100%, and uses contact plus ambient shadows. TouchAI adopts this edge
  hierarchy using its warm palette and separate contact and ambient shadows.
  The main window uses the requested neutral inset stroke and larger elevation
  described below. Pane's host backdrop, saturation and paired native
  windows are platform architecture, not CSS material; they are not part of this pass.

These references inform role ownership, type, state and elevation. TouchAI retains
its warm white canvas, serif prose, full-width composer, compact attachments
and text-form Bash log. Cindy's lower-opacity text steps are not copied: small
TouchAI metadata must remain readable against selected rows. Reference captures
and public source are research evidence, not a claim of testing those native apps.

### Status

`ui/StatusPill` owns the five tones: `running`, `success`, `warning`, `danger`,
`neutral`. They resolve to the `--color-status-*` roles, so a failed tool looks the same
in a tool card, a bash panel and an approval record. Pills are fill-only; they carry no
border. Use `appearance="text"` where a header only has room for coloured text, and
`pulse` for a state that is still running.

### Picker state

The model picker names its two states without text badges:

- **Current** — the row the picker will send with carries `--color-row-selected` as a
  background. Nothing is drawn on top of it.
- **Default** — the product default carries a neutral tag next to the model name
  (`model-default-tag`: `--color-card-sunken` fill, `--radius-xs`, 11px serif). It
  never sits inside the logo, so a longer locale label cannot overflow the 30px cell.

Every row keeps one 32px leading cell (`align-self: center`) that holds either the
plain 24px logo or the circle. The fixed cell is what keeps all logos on the same
optical centre; do not size the leading cell by the logo. The same 4px row gap and
bare search field apply to the session history popover — the two lists are one
component family, and a session row shows only its title, preview and status dot; the
date and model are not repeated there.

Popover search fields stay transparent while hovered, focused and edited. Row fills
belong to the results, not the editor.

The session and model lists use `.popover-scrollport`: an 8px outer inset moves the
native scrollbar away from the floating panel rim and retains the existing row
alignment. Keep the bottom inset when the list reaches its
maximum height; padding inside a flush scroll owner does not inset its scrollbar.
Keep the thumb faint at rest and strengthen it on hover. The conversation's message
navigation is separate: short, neutral ticks mark messages, with more contrast for
messages in view and when pointed at or focused.

Native scrollbars use a 10px thin or 12px normal hit area, with a 3px transparent
thumb border and track end gaps. The visible thumb is 4px or 6px wide and stays away
from the scrollport edge. Code's horizontal scrollbar remains visible to signal
overflow. This follows [Cindy's native scrollbar approach](https://github.com/makecindy/cindy/blob/b489b11772889dfcf416340a1985095646b06742/apps/desktop/src/renderer/styles/globals.css)
without adding a custom drag implementation or an auto-hide timer.

Neither state adds a right-hand column. A third badge for the same fact is drift.

### Inline tags

Composer tags are ProseMirror inline nodes with selection, drag, and removal behavior.
Their node views retain that contract; attachment node views render the shared
`ui/attachment/AttachmentCard` inline variant inside the atomic node. Clipboard order,
range selection, removal and undo remain editor responsibilities.

### Sent attachments

Keep the attachment block above the user message and aligned with its right edge.
Files and images keep separate groups. Files use the `ui/AttachmentCard` surface,
icon, filename and optional size. The brighter popover fill, hairline, card radius and
small attachment contact shadow define their edges. Multiple files form an unrotated
stack, with up to three visible layers. Hover or activating the stack itself expands it;
the disclosure has an accessible label and no visible count or separate caption. Hidden
layers are inert. Transform and height transitions use the shared motion policy,
including reduced motion. Images sit 4px above the text bubble and share its right
edge. A single image keeps its aspect ratio within 192px height and the message's
80% width. Multiple images form one 320px-wide rounded group with 1px seams: two
equal columns for a pair, a leading large tile beside two small ones for three,
and two columns for larger sets. An odd final tile fills its row. Narrow windows
shrink the group. Every image remains a named preview button; no count label or
hover icon covers it. This follows the installed T3 Code conversation media layout
and [its user message component](https://github.com/pingdotgg/t3code/blob/main/apps/web/src/components/chat/TimelineUserMessageRow.tsx).
Images without a preview render as named file cards; failed thumbnails retain their names.

Draft images, sent images and assistant Markdown images use the same lazy-loaded
PhotoSwipe 5 viewer (MIT). Reka provides our general dialogs but has no zoom/pan gallery;
PhotoSwipe owns these gestures, keyboard navigation and focus containment. Its local
translucent ink scrim keeps the conversation visible behind the image. The top bar
contains only Close; there is no filename, counter or bottom thumbnail strip. Side
arrows and keyboard arrows switch images. Images use PhotoSwipe's zoom cursor and
click-to-zoom behavior, with its native Z shortcut for keyboard zoom; no zoom button
overlays the image. Preview controls render white Lucide `AppIcon` glyphs at 18px
inside matching 32px circular targets, transparent at rest with a faint gray fill on
hover. The 48% ink scrim keeps those white controls
legible while preserving the underlying conversation. URLs still come from the
attachment presentation API or markstream's sanitized image node. Preview adds no upload,
permission, or persistence path. `useSearchWindowResize` reserves preview height and restores
the prior manual height mode; the viewer stays inside the visible card. Search keyboard
routing yields while it is open. A browser fixture emulates the reservation only.

Tool card headers put the server under the tool title. The trailing group contains a
plain-text status, tabular duration and disclosure arrow. Bash retains its text log;
its expanded header places compression beside the shell and status/time at the right.

### Links and content rhythm

Web citations and ordinary external links use `ui/InlineLink`: a small site icon and a
readable title. The icon sits in the inline text flow, aligned to the first line's
baseline; never absolutely position it against the line box. A word joiner keeps
it with the title's first word. Hover and keyboard focus add a quiet underline.
Real site favicons retain their original colours; unavailable favicons use the
shared neutral globe icon, without an invented gradient or letter badge.
Long titles wrap with prose. Ordinary links retain markstream's URL sanitization
and inline formatting; citations retain their source preview. The built-in prompt
requests descriptive Markdown links and leaves icons and presentation to the UI.

Assistant parts use the shared 16px spacing step. Markdown code cards own the same
block margins as renderer code fences, and consecutive expanded tool cards retain
12px separation. The return-to-latest control uses the shared floating Button variant,
28px icon size and a 14px arrow. Its contact shadow uses `--shadow-floating-control`
instead of the menu elevation, so it remains a small navigation affordance.
[Cindy's desktop jump control](https://github.com/makecindy/cindy/blob/b489b11772889dfcf416340a1985095646b06742/apps/desktop/src/renderer/components/chat/JumpToBottomChip.tsx)
uses a 32px text pill with a 14px arrow and shares placement with its unread indicator.
TouchAI keeps the compact icon-only control and its existing visibility behaviour;
only its visual weight is reduced.

## Baseline fidelity

A baseline that renders a different typeface or viewport from the real app is not
evidence.

- **Font.** Baselines must paint the product face (Source Han Serif), not a system
  fallback. Keep `src: url(…) format('woff2')`; the legacy `woff2-variations` alias and
  the non-standard `format('woff2 supports variations')` both make engines drop the
  rule. WebKitGTK also rejects this face above its decode limit, so keep the
  `prepare_product_font_file` fallback that registers the decoded TTF under the same
  family. Verify a face is registered _and_ the painted Han outline matches a
  reference built from the app's own bytes: `document.fonts.check()` alone returns
  `true` for a failed face, and comparing against generic `serif` reads as a match
  either way.
- **Window size.** Settings baselines capture the real native window: 1120x700 visible
  content plus a 24px transparent gutter per side. Keep
  `SETTINGS_WINDOW_DEFAULT_SIZE` in sync with the Rust constants in
  `src-tauri/src/core/window/settings/mod.rs`.
- **Window chrome.** The main window uses `--color-main-window-border` (`#e2e1de`)
  as one inset 1px stroke. Draw it above content as a pointer-transparent
  `box-shadow` ring, so opaque children cannot hide it and it consumes no layout.
  Its `--shadow-main-window-ambient` is exactly `0 1px 2px rgb(30 25 20 / 0.05),
0 18px 50px rgb(30 25 20 / 0.1)`, with no additional white rim. The main native
  paint region and host both reserve 96px for that falloff; keep
  `SEARCH_WINDOW_REGION_OUTSET`, `SEARCH_WINDOW_VISUAL_OUTSET` and Rust's
  `SEARCH_HOST_VISUAL_OUTSET_LOGICAL` aligned. Visible panel dimensions and the
  resize handles remain owned by the panel, not by the shadow envelope.
  Settings and popup shells retain their compact `--shadow-window-*` elevation
  and masked inner rim; their transparent room remains 24px.
  Maximized and fullscreen windows
  reset ring, rim, radius, gutter and shadow together. Keep
  `--spacing-window-gutter` in sync with Rust's `WINDOW_SHADOW_GUTTER`.
- **Material.** The reading canvas remains opaque warm white. CSS `backdrop-filter`
  blurs content in the WebView; it is not macOS Liquid Glass or a native
  behind-window blur. Do not lower the entire conversation's opacity to imitate
  a native material. Native effects require their own platform and accessibility
  validation, including Reduce Transparency and the search host's clipping region.
- **Preview fidelity.** Search-window stories use the production
  `search-view-container search-view-surface-card search-surface-elevated` shell
  with `border-0`. Do not combine a real `border-window-border` with
  `shadow-window`: that paints the stroke twice. The native search region is a
  conservative shadow envelope, not the visible corner shape. Shadow changes
  must fit that region and its host on the native window as well as in Storybook.
- **Input state.** Search stories render the production `SearchBar`, result-slot
  pickers and `SearchOverlayHost`, with controlled drafts, attachments and model
  overrides. Browser-only catalog reads use deterministic fixtures; the input UI
  is not mocked. Keep ordinary conversation and pending approval separate, and
  disable the pending-approval composer as the app does. Dedicated 750px and 420px
  conversation stories provide a bounded viewport without screenshot-only CSS.
  Retain the production conversation host's isolated stacking context around its
  toolbar and scroller, so the toolbar cannot paint over the window's rim.

### The widget contract

The `show-widget` tool asks the model to style generated HTML against a fixed set of
variable names, documented in `apps/desktop/src/prompts/skills/widget/SKILL.md`.
Those names live in the `Widget contract` block of `semantic.css`.

This used to be a second design language. Twenty of the twenty-nine variables had no token
behind them, so `runtimeConstants.ts` supplied hardcoded fallbacks: a neutral grey
`#2c2c2a` where the app then used warm brown `#4a4039`, an 8px radius where the app uses
10px, and a third copy of the monospace stack. Widgets rendered through the fallback path
did not match the interface they sat in, which is the opposite of what the prompt asks for
("users shouldn't notice where TouchAI ends and your widget begins").

`apps/desktop/tests/ci/design-widget-contract.test.ts` fails if a declared variable stops
resolving to a token, or if a fallback value diverges from its token. Widgets now inherit
the same warm charcoal text roles as the conversation, including the last-resort values.

## Not covered

- Runtime styling in the `show-widget` renderer, which is generated from tokens at
  runtime rather than compiled.
- The `settings-*` and `t-*` classes live in `@layer components` and are whitelisted
  from the unknown-utility rule; only visual regression can catch a change inside them.
- Unknown utilities written in script class strings.
- Native `<button>`, `<input>` and `<label>` are not banned yet.

## Where things live

```
apps/desktop/src/styles/
  tailwind.css          imports the token layers, holds @layer base and @layer components
  tokens/primitive.css  raw values
  tokens/semantic.css   roles
  motion.css            duration/ease/scale tokens and t-* classes
  focus.css             shared focus feedback for documents, code and widgets
  markdown.css          markdown rendering surface

apps/desktop/src/components/ui/   primitives, one directory per element
  card/           content surface (raised, sunken, ghost, overlay, attachment)
  code-surface/   the one monospace block
  highlight/      search matches and <mark>
  list-row/       popover row states (default, active, selected)
  search-field/   popover search input
  status-pill/    running / success / warning / danger / neutral
  tool-panel/     header + collapsible body for tool cards
  code-block/     the full-bleed code area inside a tool panel
apps/desktop/src/lib/utils.ts     cn(), configured so custom tokens merge correctly

apps/desktop/eslint-suppressions.json    existing lint debt, managed by ESLint
apps/desktop/e2e-tests/__snapshots__/    committed visual baselines
```

`cn()` uses `extendTailwindMerge` and knows the custom token names, so a call site can
override a primitive with one of our tokens and win the merge.
