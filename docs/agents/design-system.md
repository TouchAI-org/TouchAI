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
- **Copy controls use `ui/copy-button`.** Show the success state only after the
  clipboard write resolves. Morph between copy and check with the shared 150ms
  fade/scale transition, then restore the copy icon after two seconds.

## Main window patterns

The main window composes from a fixed vocabulary. A new surface is a missing variant
of an existing primitive, never a new set of literals. The names follow shadcn
(`card`, `popover`, `row`, `accent`, `highlight`, `ring`) so the same mental model
applies when reading either codebase; the values stay in the product's warm palette.

### Surfaces

One ladder, one meaning each. All of these live in `semantic.css` and are consumed
through `ui/Card` rather than repeated per component.

Light paper (`#f7f6f2`) is the shared launcher, conversation and composer canvas.
Warm white (`#fbfbfa`) separates cards, code blocks, attachments and floating panels
from the canvas, and remains the base for default form inputs. The settings shell
and sidebar use the same light-paper canvas as the main window; their content stays
on raised warm-white surfaces. Usage summary and detail cards share the translucent
metric surface so chart, ranking, and loading states do not introduce a second fill.
Model and session rankings stack vertically, with each list fitting its populated
rows up to four visible entries before scrolling.
Settings navigation keeps its selected fill during keyboard focus; an underline
beneath the label (or collapsed icon) marks focus without stacking another tint.
The provider and skills sidebars share `SearchField` and `RefreshButton` above their
lists. Filled searches are one surface step darker than their surrounding panel;
`--search-field-background` adjusts that relationship inside the sunken sidebar.
Settings scrollports reserve native gutters instead of compensating with padding or
ResizeObserver writes. Which edges they reserve follows the line their content has to
continue:

- Both edges (`stable both-edges`) when the content only has itself to stay
  symmetric with — centred page columns, bordered lists whose dividers stop short of
  the border — or when a fixed header or footer reserves the same edges with
  `settings-scroll-gutter`. These pair with their scrollport: tool sub-tabs, skills,
  provider lists, the bordered priority list and the MCP server footer.
- Only the trailing edge (`settings-scrollbar-start-aligned`) when the left edge must
  continue a line that does not reserve: the record comparison under its stage labels,
  a dialog body under the dialog's own padding, rows under the card title that holds
  them, an inline error beside its icon. Reserving the start edge there pulls the
  content one thumb inward from the edge it is supposed to share, which is the mismatch
  this rule exists to prevent.

Hidden outer scrollbars reserve no space at all (`data-scrollbar="hidden"`).
User message bubbles use deeper tea (`#eae9e4`) through `--color-message-bubble`
to remain distinct against the paper canvas. Filled form inputs use light tea
(`#f3f2ee`) within white panels.
Neutral grey remains a distinct functional surface: the quick-search footer uses
`--color-search-footer` (`#eaeae7`) to separate shortcuts and status from results.
Its lighter step, `--color-surface-neutral-soft` (`#f1f1ef`), separates inset commands
and secondary pill actions from approval panels.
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
Primary actions use charcoal with a white foreground. Read-only capability tags use
the shared palette's clean 50-step tints through `--color-badge-*` roles. Their coloured
foregrounds use the matching 700-step colour directly, preserving the hue and small-text
contrast without mixing in neutral ink. Their 0.5px `--shadow-badge` edge uses 6% of that
foreground. Default tags and keyboard hints stay neutral. An enabled toggle chip wears
that same tone tint and steps one ramp stop darker on hover; the `neutral` and `gray`
tones use the interface fill instead. A toggle never takes the charcoal control fill,
which belongs to primary actions.
Neutral display tags use `surface-neutral-soft` and the same quiet badge edge so
scope labels remain visible against card surfaces. Resizable separators retain
accessible names, keyboard controls and resize cursors without hover tooltips.
Composer attachment thumbnails use equal top, bottom and leading insets. Their
inner corner derives from the card radius minus that inset and the hairline, so
file icons and image previews follow the same concentric geometry.
Explicit load-more controls use `Button` with `outline-neutral`, centered under
their list. They share the component's size and padding without link-style overrides.
Model tags and highlighted picker rows use the inset `--shadow-hairline` at half the
strength of the content edge. Editing an input changes its focus fill,
without adding a bottom stroke.
Status colours are reserved for status, and charts share the central categorical
palette. Components must not introduce local accent colours or independent ramps.

Code areas use `ui/CodeBlock`: tool arguments, tool output, the bash command and
output, and the approval command all render it. It is full-bleed inside
`ui/ToolPanel`, shares the card fill, and has no inner radius, border or tint, so the
header and the body are one flat surface. Pending composer approvals use its compact
inset variant, described under Floating surfaces above the composer.
Bash keeps its original text log entry:
action, command summary and duration. Clicking the text reveals its shell, status,
command and output in an expandable detail panel using `ui/Card` and `ui/CodeBlock`;
do not turn the log entry into a tool card. Markdown fences are rendered by markstream
outside Vue; they resolve to the same `--color-code-surface`, 13px mono and 1.65 line
height, and add the language/copy header. Fences without a language show the localized
plain text label. Tool output can remain headerless.
Privacy record comparison panes use the pure-white `surface-elevated` role above the
warm-white expansion shell. Protected values use the same underlined treatment as
the conversation and do not add another hover detail control.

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

### Scrollbars

Every application-owned native scrollport uses the skin in
`components/ui/scroll-area/scrollbars.css`, including settings, dialogs, pickers,
textareas, tool output and Markdown tables. Its visible thumb is 3 CSS pixels,
inside an 11px native hit area with 4px transparent insets. Tracks are transparent;
only overflowing axes paint a thumb. Do not add a local scrollbar skin. The conversation
message viewport is an explicit exception: `data-scrollbar="hidden"` hides its outer
bar and removes the gutter while preserving native wheel, touch and keyboard scrolling.
It uses the message navigation rail; nested code, tables and tool output retain the
shared scrollbar. AskUser question lists use the same opt-out to keep their left and
right insets equal while retaining wheel, touch and keyboard scrolling. The approval
panel does the same: its command body hides the bar and fades under the footer through
`data-scroll-fade`, so a long command never narrows the code block away from the
buttons below it. File and skill result panels also hide the viewport scrollbar so
selected rows keep equal side insets in both compact and expanded layouts. The activity
owner skips hidden bars.

`ScrollbarHost` installs one activity owner per document. Motion for Vue fades the
thumb in on hover, keyboard focus or scrolling; dragging keeps it visible. After
activity ends it waits 300ms, then uses the shorter fade out. Visibility never
changes the scrollbar geometry. Reduced motion removes the fade and forced colours
retain a visible system-colour thumb. Touch scrolling reveals temporarily without
retaining hover. Blur, hidden documents, removed nodes and disposal clear activity.
Automatic following in reasoning and command output scrolls the viewport without
revealing the thumb; manual interaction still uses the shared feedback.

Keep the browser's scroll, hit-testing and dragging implementation. Reka ScrollArea
requires a replacement viewport and content wrapper; that would change the refs and
layout owned by the virtualizer, contenteditable and Markdown renderer. The shared
controller owns only presence, observes active nodes for removal, and performs no
per-frame tree scans or thumb measurements.

The same stylesheet enters code Shadow DOM. An inline build of the same Motion
controller enters opaque widget frames without adding network resources or changing
their sandbox/CSP. The opaque widget document root is an explicit exception: the
parent iframe is measured from the widget content, so its outer scrollbar is hidden
and reserves no gutter. Scrollports inside generated content keep the shared skin.
Widget motion preferences follow the owning window.

Ordinary Markdown code follows its content height. Code over 80 lines has an explicit
40-line preview and a Show more control; expansion retains the original copy action.
The light-DOM code viewport owns both axes through streaming and highlighting, so a
bounded preview's horizontal thumb remains reachable at its bottom edge.

### Focus and selection

Do not draw enclosing outlines, focus rings or selected-node rings in any colour.
Keep keyboard focus visible with `--color-focus-surface` / `--color-focus-tint`, an
underline for text actions and links, or `--brightness-focus-image` for thumbnails.
Filled actions retain their foreground; switches retain their checked state and
change the thumb fill when focused. Shared text fields use the focus surface and
retain their border and caret without adding a bottom stroke. Normal control borders,
validation errors, window edges and elevation remain separate from focus.

Shortcut recorders capture key combinations, so they show focus through a fill
instead of a text-field underline. Fixed shortcut values have no border.
Held-modifier hints use separate serif keycaps without plus separators. The jump-to-bottom
control shares the toolbar's reveal state and expansion; Ctrl/Cmd+Down and the
Ctrl/Cmd+End alias route through the page, including an empty focused composer.
Drafts and other editable fields retain their cursor navigation.
Composer tags use the product serif. Truncated labels must retain at least a normal
line box; `leading-none` clips descenders when `truncate` hides vertical overflow.
Closing an image preview restores its original focus owner, including the composer
for pointer-opened attachments and the thumbnail for keyboard-opened previews.
Model picker highlighting follows actual pointer movement or keyboard navigation;
scroll-induced pointer entry and equivalent list refreshes must not reset it.
The settings sidebar uses the filled search field: the whole field changes fill on
focus, with a visible caret and no bottom stroke. Popover search fields stay bare.
Select menus keep a 6px inset on all four sides and a 4px gap between choices. Each
choice uses the control radius; when a row includes actions, its fill spans the label
and actions together. Descriptions wrap to at most three lines, then truncate. Long
lists scroll inside this inset without reserving a scrollbar gutter. Ordinary
settings selects keep their field width; the routing diagram's compact menu fits its
names.

An expanded live thought follows the rendered Markdown until the reader scrolls up;
returning to the end resumes following. Finished thoughts start at the first line
on review unless the reader has already chosen a position. Folding a thought keeps
that position; automatic scrolling does not count as reading.

In automatic conversation scrolling, only an explicit `final_answer` starts early
reading: fold the work and align the current user bubble with the top reading inset.
Unmarked text, `commentary` and `partial_answer` continue following until the whole
turn completes successfully; an individual text block or model request ending is
not sufficient. Completion does not repeat an earlier answer-start jump. A reader
who has scrolled up keeps their position at both transitions.
Automatic positioning uses native smooth scrolling and reserves its starting scroll
range before work folds. Streaming resizes do not restart a scroll to the same
destination. Wheel, touch, pointer or scrolling keys interrupt it immediately;
reduced motion skips the animation.
Completion notifications summarize the same answer tail outside folded work. Hidden
intermediate text is excluded; an empty answer produces the completion notice.
Queued and pending steer bubbles live at the end of the scrollable conversation,
outside the virtualized history. They leave the viewport when reading older output;
streaming does not replace the queue collection or reinitialize its drag state.
Queue action icons retain their original gray tone through `message-queue-action`,
independently of the conversation text palette.

Conversation prose, reasoning text and literal command/output text are selectable.
Use `select-text` on the text owner and keep title bars, buttons, labels, status
chrome and other controls non-selectable. A selectable command or summary nested in
a toggle must ignore the click that ends a text selection so it does not collapse
the panel.

`styles/focus.css` owns the document-wide reset and native-control fallback.
Primitives that own focus mark the actual interactive element `data-focus-managed`;
the fallback must skip them. Each owner supplies a single visible keyboard treatment,
verified in `focusFeedback.browser.mjs`. Never combine a component fill with the
global tint or bottom border. This also applies to search-field inner inputs and
navigation items that already provide their own underline.
Bare popover searches retain their transparent surface and strengthen the search
icon when focused; filled searches also use the focus surface.
Import the same stylesheet into code Shadow DOM styling and isolated widget base
styles; document selectors cannot reach those boundaries. Widgets copy the same
focus tokens through their existing theme contract. Do not add per-view focus
timers or event listeners. Editor atom and range selections use the shared selection
fill; search matches use the highlight fill without an inset ring.

### Radius and elevation

Choose a radius by the box's role, not by the shape that looks right in one
screen. `--radius-micro` (2px) is reserved for pixels, ticks and other chart
marks; `--radius-xs` (4px) is for inline chips, tags and compact icon wells;
`--radius-control` (10px) is for controls and rows; `--radius-card` (12px) is for
content cards; `--radius-panel` (16px) is for floating panels; and
`--radius-shell` (20px) is for native window shells. `--radius-full` is only for
intentional circles and capsules. Do not introduce another numeric radius or use
Tailwind's `sm/md/lg/xl` aliases in product UI. Content stays flat:
`--shadow-card` and `--shadow-card-hover` resolve to a zero shadow, and interactive
cards change fill on hover. `--shadow-popover` gives floating cards and controls
a small contact and ambient shadow; the native shell keeps `--shadow-window`.
A component with `11px`, `0.65rem` or `1rem` on the same kind of card is drift.

Nested surfaces follow their parent's curve when they touch the same corner:
`innerRadius = max(0px, outerRadius - borderWidth - padding)`. An inset child
therefore uses tokens and `calc()`, and a full-bleed child inherits the parent's
radius. Common examples are a 10px control with a 2px inset and 1px border giving
a 7px inner radius, or a 16px panel with 8px inset and 1px border giving a 7px
inner radius. Do not pick a nearby radius from the ladder for an inset child.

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
Conversation hover surfaces share the conversation container's tooltip collision area,
below the toolbar and above the composer. The area is a pointer-transparent positioning
reference, not a layout element. Tooltips and source previews use the same boundary;
they must not override it with the whole window. Floating UI owns flipping and shifting,
including hints triggered from controls above or below that area.

A single listener set dismisses open and pending hints on window blur, hiding, leaving
the window, navigation, resizing, scrolling outside the hint or Escape. Hidden triggers
close their hints; component disposal releases timers, observers and listeners. Reka
owns hover grace and keyboard focus. Non-keyboard focus restoration must not reopen a
hint. Rich hint content remains hoverable and scrollable.

A hint must add information that the surrounding UI does not already provide. Keep
hints for hidden semantics, complete values that the layout actually truncates,
shortcuts, timestamps, chart samples, and security-sensitive
destinations. Do not wrap a visible label, value, row, input, path or settings control
just to repeat its text. Standard self-explanatory icons such as copy, edit, delete,
reveal, refresh, cancel and window controls keep their accessible names and focus
states without a visual hint. If an icon is genuinely ambiguous, first improve its
label or surrounding context; use a hint only when the missing information is both
invisible and useful. Use `when-truncated` for text that is already visible when there
is enough room, and use `aria-description` without a visual hint for secondary context
that assistive technology needs but sighted users do not need to hover for.

`NativeTooltipHost` adapts titles generated by Markdown through the same Reka tooltip.
It retains at most one external trigger, removes its browser title before display,
and preserves the original metadata for clipboard export. Iframe document
titles remain accessibility metadata. Tooltip content is already localized or user
data, so the DOM translator must not translate portaled filenames or source excerpts.

### Conversation controls

The conversation starts 56px below the 48px toolbar fade.
Its viewport ends with 40px of padding; a settled message's 16px trailing gap makes
the space before the full-width composer match the 56px above a short reply.
While waiting for the first reply, measure the upper inset from the toolbar's bottom
edge to the user bubble and the lower inset from the loading indicator to the composer.
Both gaps are 24px. The three-dot indicator is visible while the turn is running
without visible activity, including waits after finished thoughts and tool calls.
Live reasoning, visible executing tools and compaction provide their own progress;
pending user input or approval suppresses the dots. Incoming text replaces them;
a one-second text pause restores them below the latest content without delaying output.
Empty text chunks keep them visible. Stopping the turn clears the pending indicator.
An empty reasoning-start event also keeps the dots visible; the thought appears
only after its first non-whitespace character arrives.
Markdown renders incoming chunks without a typewriter cursor or character-rate buffer.
The parser may coalesce updates within its 16ms window; received text is never held
in a presentation queue to simulate typing.
Retry status stays in the work header. Show activity where it happens: executing tool labels and live
thoughts share the same text sweep. Output, approval prompts and settled labels stay
still. Reduced motion keeps the labels readable without animation. A retry uses the
existing work header; do not add another progress row beneath the answer.
Use `ui/ActivityLabel` for that text and `ToolActivityHeader` for a tool's action,
summary, optional badge and duration. Keep the tool's output outside the label.
Keep that first bubble anchored when the answer arrives. A follow-up never reapplies the
first-reply insets or remounts visible history, including when the list begins windowing.
The message rail and reading-width handles follow the same viewport insets.
At normal and narrow widths the reading column has matching 24px side insets, aligned
with the toolbar's outer icons. Prose, cards and the right edge of user bubbles share
this column. Wider windows retain the centred, adjustable reading width. The message
rail fits inside the right inset, including its hover expansion.

Holding Ctrl for 250ms reveals the toolbar's current configured shortcuts (Cmd also works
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
`--color-shortcut-keycap`. Only the toolbar's chrome variant scopes that token to the
white elevated surface, including when the action is pressed. The outer control retains
its own hover and selected fill. Shortcut text uses Source Han Serif at 12px.
The floating return-to-latest control keeps its white popover surface while hints
expand, on hover and on keyboard focus; only its label animates, without the toolbar fill.
Its keycaps keep the default muted `--color-surface-hover` background.
Its hint shows Ctrl/Cmd + ↓. The page keyboard owner routes that shortcut and the
retained Ctrl/Cmd+End alias to the same smooth return as a click, without moving focus.
It works from the reading surface, page background, controls and empty main composer;
a model-only tag does not count as a draft. Drafts, other editable fields and local
controls keep their native navigation. Open pickers, approvals, previews, composition,
held keys and already-handled events do not trigger a return.
The keycap has equal internal padding, and its gap to the icon matches the outer end
padding. These roles are independent of the general hover surface.

The conversation toolbar puts session actions at the leading edge and window controls
at the trailing edge. Both use `ui/Button` with the neutral `chrome` variant. The middle
remains a drag area with the normal arrow cursor, including while pressed. The header
and return-to-latest fade use the reading canvas color.
Keyboard focus uses the same quiet shortcut surface and clearer icon colour, without
an enclosing outline or ring around the toolbar actions.

In a conversation, the composer spans the window width and sits flush to its bottom.
It shares the reading canvas fill, with only a top separator using the hairline color;
there is no inner card radius, surrounding frame, shadow or outer margin.
Both the compact launcher and conversation input use 14px left and 12px right padding
and a 60px minimum row, with equal 8px top and bottom padding. The logo, text and
caret share the row's vertical centre.
Both use 20px system sans-serif input text
on a 32px line and a 32px provider logo, centred inside the shared 36px circular logo
button. Larger content fills the row while leaving room for pointer and focus states.
The TouchAI logo sits directly on the search surface. Hover and keyboard focus dim
the artwork. A model logo, including a model’s initial, has a hairline inside its
32px edge and a 36px neutral circular surround. Hover and keyboard focus expand the
surround to 38px with the shared quick transition. Reduced motion skips the animation.
The 36px hit target stays fixed when switching logos or editing the draft.
The text starts 60px from the window edge,
with a 10px layout gap. Including the button's 2px inner inset, the visible logo has
16px space to the window edge and 12px to the text. This optical adjustment gives the
logo more room beside the outer corner while keeping the text start stable. Pointer
activation preserves the editor selection; the button supports keyboard focus,
Enter and Space. Tab inside the editor remains reserved for file completion.
The row grows with the draft until the editor reaches its existing seven-line scroll
limit, keeping the model control aligned with the first line. The scroll limit derives
from the editor's line height, so enlarging the type preserves seven visible lines.
The editor uses 3px top and 5px bottom padding to bring the system font's visible
text into line with the logo without changing the row height. The inline model chip
keeps its alignment with the logo. A multiline model control has a 2px top inset to
follow the first line. Keep the native bar caret and use the softer
`--color-search-caret` role; the browser does not expose a subpixel caret width.
Placeholder and draft share the same font family, size and baseline. The placeholder
uses `--font-weight-ultralight` (250); the draft uses normal weight (400) for reading
and editing.
The empty prompt uses a dedicated warm-grey `--color-search-placeholder` (`#6b6a65`,
over 4.5:1 on the paper canvas), while the draft uses `--color-search-text`.
Keep the placeholder role separate from metadata and inline completion text. The
launcher prompt names its two supported uses, searching files and asking AI; the
composer invites continuing the conversation. The trailing ellipsis marks the prompt
as an invitation to type.
Changing mode or language updates the prompt without remounting the editor.

An explicit model selection stays inside the editor as an `ui/Badge` input variant:
32px tall, 16px normal serif text with a 24px line box, and the warm-grey `surface-active` fill without
an extra border. Its name and 20px close target share one background and
vertical centre. The close target has equal 6px gaps on either side; its glyph sits
1px lower for optical alignment while the hit area stays centred.
The node reserves the
editor's line height so the badge aligns with the leading logo and draft. Long names
truncate within the editor width; removing a model preserves the draft and supports
pointer and keyboard activation.

Keep the model atom in normal paint order: relative positioning lets its fill cover
the native caret at the tag boundary. Caret regressions check painted pixels as well
as selection geometry, since the range rectangle alone misses that occlusion.

Skill tags use 16px labels (`var(--text-base)`), matching ordinary composer text rather
than the surrounding draft size.
In a draft image card, the thumbnail and filename open the preview. The card has no
trailing remove button; keyboard users select the image atom and press Backspace to
remove it.
On either side of an attachment, the native caret matches the height of typed text
and leaves a small gap to the card. This spacing does not add text to the draft.

Maximize and restore animate the visible panel's screen position, width and height
on one Motion timeline inside a stationary Windows viewport. Reserve that viewport
before native show; moving or resizing a visible HWND can expose the old composited
frame even when the DOM already compensates its position. All four edges move
together, with no separate positioning phase and no scaling of text. Use the shared
surface duration/easing, reverse from the currently painted frame when interrupted,
and honor reduced motion. Motion writes the frame's geometry without rerendering
the conversation tree on every tick. Native clipping is reserved before an
interaction and tightened afterwards, including cancellation and failure.

### Floating surfaces above the composer

Quick search and skill search join the composer's top edge in a centred 80% column,
bounded by `max-w-composer-overlay`. `ui/ResultPanel` owns the `joined` variant,
using `.composer-panel`: the shared `search-floating-surface` fill and
`blur-search-floating` backdrop blur, a thin outline on the top and sides, and
square bottom corners meeting the composer without a gap. The shared host paints
`shadow-composer-panel` above and beside the panel. Only the shadow is clipped at
the bottom join, so it neither darkens the input nor interferes with the backdrop blur.
Question and approval panels reuse this material, derived from the composer's paper colour.
Opening a panel must not recolour the search input.
`SearchBar` retains its top border.
The joined panel's host overlaps that border by 1px, covering only the real panel's
footprint. The exposed border on either side and the window outline remain visible,
with no change to the input's geometry. Production and Storybook use the same placement
and variant.

In a conversation, `.composer-overlay` anchors all four panel types absolutely above
the input. They occupy no conversation height, do not enter its content-height measurement,
and never override a manually chosen window height. Skill and file pickers are capped
to 80% of the space above the input. Questions and approvals grow with their content up
to 75% of the visible window height, further limited by the space above the editor.
An oversized request scrolls its details or options inside that cap while keeping the
action footer visible. With no conversation,
the request remains in the content flow so the compact window can reveal it.
The composer stays mounted and visible underneath, so the user can still read what they typed.

The AskUser card retains its `w-4/5 max-w-composer-overlay` centered column.
Question and approval actions sit directly on the panel surface with shared `ui/Button`
controls. Their footer has no separate fill, divider or shadow.
Question and approval titles use the 15px reading step at semibold and descriptions the
13px compact step, both in Source Han Serif. Question options, their descriptions,
free-text answers, action labels and progress also use the 13px compact step.
Option letters and command shortcut keycaps use 12px. Both panels use the shared
32px-high pill action size.
The shared 20px terminal icon sits in a 32px soft-neutral
rounded-control tile, centred on the title's 24px line. Title and description share one text column 12px
after the icon, including wrapped lines. The icon, command card and footer share the
outer left edge.
Command bodies use the short `ui/CodeSurface` scroll limit
of 80px, leaving the complete command available by scrolling. The inset `ui/CodeBlock`
uses the soft neutral-grey fill without an inner border or shadow and with 16px internal
padding. The header, command surface and actions share a 24px outer gutter, with 20px
above the title and below the footer.
Flush code blocks inherit their owning card's fill so they cannot paint over its corners.
Command approvals end in a compact right-aligned pair of 32px-high `ui/Button` pills:
the neutral `soft` variant for Cancel and charcoal `primary` for Allow. The shared
`pill` size keeps labels and shortcuts together without stretching the buttons across
the panel. Both use `ShortcutChip` keycaps, with the inverted tone on the dark action.
Keycaps are 20px high with a 28px minimum width and the shared small radius. The dark
action uses `keycap-inverse`, a lighter neutral fill, and Return uses the shared Lucide
icon so its size and optical centre do not depend on a font glyph.
The footer's left side shows elapsed waiting time from the request's existing `createdAt`.
Its leading 14px Lucide ring rotates through Motion for Vue using `motion-spinner-cycle`.
It rests when the window or document is hidden and under reduced motion; the waiting
text remains readable without extra live announcements.
It updates once a second in an isolated view, pauses updates while hidden, catches up on
reveal, and disposes its clock with the request. Time passing never resolves an approval.
At narrow widths, long timer text may wrap before crowding the action group.
Plain Enter from the panel or the main composer approves after the arming delay
without moving composer focus; Escape cancels. Composition, modified Enter and
unrelated editable fields stay local. Tab/Shift+Tab and native button activation
remain available. Held keys and outgoing requests cannot approve the next request.
AskUser question headings, option edges and footers share a 24px card gutter. The
actual question sits beside the shared Tabler message-circle-question icon in a 32px neutral tile,
with its description aligned below the title; there is no generic Questions heading. Options have
a static hairline and control radius, with a 24px `ui/Badge` option keycap showing
A, B, C and so on. The keycap aligns with the title's 24px line and alone indicates
selection, without an underline or trailing check. Selected keycaps use `control`
and `option-key-selected`; their resting row retains the panel fill. Questions start 20px below the panel edge, with 16px between
sections, 8px between options and 8px inside their horizontal edges. Stacked rows use
10px vertical padding and a 4px title/description gap; inline rows are at least 40px
high. Stacked descriptions wrap to their full length instead of truncating, while the
24px option key stays centred on the title line. Their scroll viewport has no visible scrollbar or reserved gutter, and the
footer remains outside it, with 12px above and 20px below its actions. Page navigation
and progress sit on the left with left/right arrows, Skip and Continue on the right.
The arrow buttons and Left/Right keys browse pages, including unanswered ones, without
changing answers or submitting. With focus in the empty composer, Down focuses the
first choice and Up the last. Drafts retain
their caret keys, as does a typed custom answer when moving left or right.
Skip shows bare `Esc` text; Continue shows a bare Return icon. Neither has a keycap
background, including at narrow widths. Escape skips only the current question;
held keys and active IME composition cannot skip another question. Direct confirmation
prompts retain Escape to cancel. Tab/Shift+Tab and native button activation remain available.
Question hover and empty input focus use `surface-sunken`; selected rows have no hover fill.
The moving highlight owns unselected rows' focus fill without a second tint on top.
Selected rows keep the panel fill while keyboard-focused; only their letter badge darkens.
Given an unanswered question, choosing a single option records it without advancing;
Continue or Enter on the selected option confirms it. Enter on an unselected option
selects it first; Space toggles it. Ctrl/Cmd+Enter remains an alternative. Letter shortcuts select the displayed options,
and numeric aliases remain available. Typing and IME composition in an editor never
activate an option. A single choice and a free-text answer replace each other. Direct
confirm prompts retain their immediate choice behavior; command approvals retain
their existing arming and decision contract.
Compact quick-search rows retain 32px inline rows, a 16px card gutter, an 8px
row-fill inset and a 20px leading cell. The full quick-search
panel keeps 48px rows because it is a page-level list, not a transient card; its
surface, hover and selection roles still come from the same tokens.

Settings notifications adapt Kobra's compact capsule presentation with the installed
Vue Sonner queue, timers, stacking and dismissal. `ui/Sonner` owns their translucent
popover fill, neutral text, status-coloured glyphs and internal close control. Motion
for Vue reveals the message; reduced motion removes its blur. Both desktop and narrow
viewports place notifications 40px below the title bar to clear the top scroll fade,
and clip the entrance and exit at that offset. Long messages wrap
within a 32rem limit and the window gutter; keyboard focus uses a fill, never a ring.
The singleton renderer created by `useAlert` mounts under `body`, so Settings puts the
offset on the document root while its surface is present; keep it there rather than on
the in-tree Settings wrapper so detached and embedded hosts share the same position.

### Type voices

Text uses one warm charcoal scale across prose, tools and controls: `text-heading`
(`#21201c`), `text-primary` (`#30302e`), `text-secondary` (`#63635e`) and
`text-tertiary` (`#6b6a65`). Markdown, code and search roles alias these values.
The lightest text step clears 4.5:1 on the paper canvas, content cards and the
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

Inline code in replies and thoughts, including paths and filenames, uses the prose
serif face and inherits the surrounding weight. Its fill and click-to-copy behavior
distinguish it from ordinary text. Fenced code, command blocks and terminal output
keep their monospace face to preserve alignment. Language labels use the serif family.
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
its light paper canvas, serif prose, full-width composer, compact attachments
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

Dropdowns share the spring-and-blur motion in `styles/motion.css`: a 600ms anchored
panel entrance, 400ms choice reveal and chevron rotation, and 250ms exit at standard
speed. Choice delays are 0/100/200ms and capped at 200ms for long lists. The spring
curve is generated with the installed Motion implementation; CSS presence keeps
Reka responsible for unmounting and focus restoration. Selects, searchable fields,
action menus and model/history overlays use the same tokens. Hover colours remain
the existing row roles; enabled choices have a small press scale. Reduced motion
removes blur, offset, scale and delays. Filtering does not replay the panel entrance,
and searchable fields preserve their results until the exit finishes.

Model and topic lists paint keyboard highlights immediately and scroll the current
row into view before the next frame. Held arrows must not leave fading highlights
behind. A stationary pointer cannot take over as rows move under it; actual pointer
movement restores hover feedback. This choice feedback is independent of the panel
entrance and exit motion.

Date popovers use this panel entrance without staggering individual dates. App
dialogs share the surface entrance with a softer blur, a centered scale and the
same spring at the shared slow duration. The backdrop and Reka exit stay separate.
The launcher uses the same entrance on its card with a slight blur and the shared
quick duration. Prepare the starting appearance while the window is hidden, then
start the reveal with native show. Focus stays immediate and the card never moves
or scales. Do not replay on refocus, resize or a maximized show.

On the stationary Windows host, maximize and restore lay out the conversation once
at the destination size, then
animate the panel's translation and scale with WAAPI at the shared surface timing.
Do not tween its layout width or height: that rewraps the reading column and wakes
Markdown/scroll resize observers on every frame. The transform is temporary and
is removed on completion, interruption or disposal. Reversing starts from the
currently visible bounds; reduced motion uses the destination immediately. The
native host remains stationary and reserves the transition region before motion.

Content changes use `MotionContent` / `useContentMotion`: a short
arrival on a stable wrapper, keyed by navigation or a meaningful state, never by
streamed text. Only reply-card state changes opt into intrinsic-height observation.
Small editable collections use `MotionList` with stable presentation keys and
inert outgoing rows. Successful additions and load-more batches use `useItemMotion`
for a single short fade; initial hydration and search filtering do not mark items.
All of these consume the window's shared speed and reduced-motion policy.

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

The session and model lists use `.popover-scrollport` with `scrollbar-gutter:
stable both-edges`. Their fixed `.popover-search-header` reserves the same native
gutters with hidden overflow; the shared SearchField and ListRow own matching
content padding. Native gutters keep the header and row fills aligned and centred,
and preserve their width
when filtering removes overflow. Do not add horizontal margins on top of the
gutters: the shared thumb's transparent border supplies its inset from the panel
edge. Keep `overflow-y-auto`, the 8px bottom inset and the shared activity-based
scrollbar visibility.
The conversation's message navigation is separate: short, neutral ticks mark
messages, with more contrast for messages in view and when pointed at or focused.

All lists use the shared [scrollbar contract](#scrollbars): a 3px visible thumb,
11px native hit area and Motion-controlled activity. Native scrolling and dragging
remain browser-owned.

Neither state adds a right-hand column. A third badge for the same fact is drift.

### Model setup replies

When a question cannot start because no default model is available, keep its user
message and show an `AssistantReplyCard` in the reply position. The card uses the
shared Card and EmptyState, occupies 70% of the reading column, and keeps 40px
vertical padding. Its title matches `text-reading`; supporting type, icons and
actions scale together from EmptyState's standard title.

Given no configured models, sending a question shows “暂无可用模型” and only Add
model. Given configured models without a default, show “暂无默认模型” with Set
default model and Choose model. Given a usable default, show “已配置模型” and only
Retry. Configuration events refresh the visible card; they never submit a question.
Retry or manual selection continues the original question once, preserving its
identity, attachments, skills and the current composer draft. A different session
or a dismissed picker must never resume an old question.

Set default opens the model settings section, selects the first enabled provider
with models (or the first configured provider when all are disabled), and reveals
the first listed model's default button twice. Only opacity changes. Reduced motion
shows the button steadily. The hint remains actionable and stops on navigation.
No schema or persisted message-part changes belong to this presentation feature.

### Inline tags

Composer tags are ProseMirror inline nodes with selection, drag, and removal behavior.
Their node views retain that contract; attachment node views render the shared
`ui/attachment/AttachmentCard` inline variant inside the atomic node. Clipboard order,
range selection, removal and undo remain editor responsibilities. An inline attachment
stays inside one composer line: a 24px thumbnail with 2px vertical padding, so a
thumbnail taller than the 32px line never adds height to the composer.

### Sent attachments

Outgoing bubbles use `--radius-message-bubble` with a smaller logical bottom-end
`--radius-message-tail`. Shape changes do not change their tea fill or text padding.
Message-navigation ticks use a 2px stroke inside the existing hit area.

Sent user messages have one right-aligned timestamp/action row beneath the bubble.
Today shows the local clock time, yesterday adds the relative day, older messages add
the month and day, and dates from a different year include the year. The short time
uses the shared serif tooltip for the full local date/time. Hovering the bubble,
attachments or the time/copy row itself reveals the controls with Motion.
The row reserves its height while hidden so messages never move. Keyboard focus also
reveals it; pointer focus must not leave it visible after the pointer moves away.
Devices without hover keep it visible and tapping the time opens its tooltip. Refresh
the relative date on interaction, without a timer per message. Queue controls retain
their delivery state.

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
Rejected and cancelled approvals use the ordinary tool log text colour. Hovering a
resolved decision does not repeat the approval prompt in a tooltip.

Settings tool logs share a search field and one status select. Execution and approval
states remain filterable without laying every internal state out as a row of tabs.
Model groups use their titles and spacing as separators, without a horizontal rule.

Search provider tags use the shared `ui/reveal-badge`: the provider logo at rest,
with its name and neutral surround revealing on hover or keyboard focus. Motion for
Vue animates the label width; the logo keeps its size and left-hand slot. The log's
flex layout spends free space first, then truncates the summary while preserving
the duration. Centre the badge vertically with the log text rather than aligning its
image baseline to the text baseline. Provider logos share one asset mapping with
Search settings; unavailable logos use the neutral globe and keep the provider's
accessible name. The label uses the full 20px badge line height so horizontal reveal
and truncation do not clip Source Han Serif descenders.

### Links and content rhythm

Web citations and ordinary external links use `ui/InlineLink`: a small site icon and a
readable title. The icon sits in the inline text flow, vertically centred against the
first line of readable text; never absolutely position it against the line box. A word
joiner keeps it with the title's first word. Hover, keyboard focus and an open source
preview paint one quiet underline across the icon, gap and title. The renderer adds its
own hover underline through unlayered `.link-node` rules, so the cancel lives outside
`@layer components`; keep it there or the URL grows a second, harder rule under it.
A source preview selects like body text, because its address is what a reader copies
out of it.
Real site favicons retain their original colours; unavailable favicons use the
shared neutral globe icon, without an invented gradient or letter badge.
Local file links and attachment cards share `ui/FileIcon`: Pierre's `@pierre/trees`
complete icon set and filename/extension resolver, also used by T3 Code. Languages
and known tool/config filenames retain distinct silhouettes and Pierre's type colours,
exposed through the shared file-icon tokens. PDF, Word, slides, audio/video and folders
use supplemental Lucide glyphs in that palette, including red for PDF; unknown files
use Pierre's default file. A single static sprite serves the
whole window. No OS icon lookup or file read belongs to this
presentation path. Local links retain the renderer's sanitization, formatted text
and destination. Their tooltip contains only the decoded local path, preserving Windows
drive letters and network share names. The icon uses the same inline slot as site favicons.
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
- **Material.** The reading canvas remains opaque light paper. CSS `backdrop-filter`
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
  keep the composer editable while approval owns keyboard focus. Dedicated 750px and 420px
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
