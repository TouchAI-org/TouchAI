# Search window layout regression

Run from `apps/desktop` with output outside the repository:

```powershell
$env:TOUCHAI_LAYOUT_OUTPUT = 'G:/TouchAI/tmp/search-layout'
$env:TEMP = $env:TOUCHAI_LAYOUT_OUTPUT
$env:TMP = $env:TEMP
node tests/layout/searchWindowHeight.browser.mjs
node tests/layout/searchWindowHeight.browser.mjs --output-growth
node tests/layout/searchSurfaceGeometry.browser.mjs
node tests/layout/searchWindowMaximize.browser.mjs
node tests/layout/focusFeedback.browser.mjs
node tests/layout/pickerNavigation.browser.mjs
```

Uses Edge on Windows and Playwright Chromium elsewhere. Override the browser with
`TOUCHAI_LAYOUT_BROWSER`; `TOUCHAI_LAYOUT_FONT` reuses a checksum-verified product font.
Otherwise the E2E font helper downloads it to the output directory.

The runners exercise production layout, CSS, components and WAAPI at 420/750px widths,
normal/reduced motion and 100%/150% scale. They cover cancellation, streaming, approval
bounds, centered expansion, interrupted transitions, popup alignment/focus and resize
recovery. Native IPC and unrelated renderers are fixtures; native desktop and release
performance acceptance remain separate. Measurements and screenshots go to the output directory.

The maximize runner uses an iframe as the native host and samples the visible panel
in screen coordinates. It verifies simultaneous movement of all four edges, the
original restored position, rapid reversal, and reduced motion at both widths and DPIs.
Geometry assertions sample the real WAAPI effect at controlled times so they do not
depend on the runner's frame scheduler or software GPU speed.
Given a long conversation on a fresh surface, when the user first maximizes or
restores it, the content must lay out at its destination once instead of reflowing
on every animation frame. The same applies to subsequent toggles. The runner uses
the production reading column and font with synthetic prose, records cold/warm
frame intervals and browser layout metrics, and checks that animation does not
introduce intermediate content widths. `browser.json` records the browser and GPU
backend; software-rendered frame intervals are not hardware performance acceptance.
This isolates renderer work; it does not
measure native WebView2 startup, GPU composition or desktop frame delivery.

The motion-preferences layer also tests OS reduction halfway through growth/shrink,
accepted geometry after cleanup, and animation recovery without remounting.

The focus runner requires `TOUCHAI_LAYOUT_FONT` to point to the verified product font.
It bundles real controls, pickers, Tiptap tag views and the isolated widget renderer,
then checks mouse/keyboard focus, selection, activation and delete/undo at both widths.
Focus and selection must paint no enclosing outline or ring, retain visible keyboard
feedback and preserve control dimensions and input fills. It runs with an intercepted
test origin and does not start a server or use application data.

The picker runner uses the real model and topic lists with a stationary pointer.
Holding Down across multiple pages and reversing with Up must paint a full highlight
and keep that row visible on the next frame, without fading trails or pointer takeover.
Enter must open that same row. It checks both widths with normal and reduced motion.
