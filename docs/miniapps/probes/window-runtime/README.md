# Native Miniapp window acceptance

This opt-in executable links the current production TouchAI library and uses the
same Cargo.lock. It opens actual WebView2 windows with a temporary, isolated data
root. It does not use the user's app database, credentials, network endpoints or
installed packages. The displayed price is explicitly labeled as a local fixture.

Run from the repository root on Windows with WebView2 >=156:

```powershell
$env:CARGO_TARGET_DIR = '<external-scratch>/miniapp-target'
$env:TOUCHAI_MINIAPP_ACCEPTANCE_OUTPUT = '<external-scratch>/miniapp-window-run'
cargo run --manifest-path apps/desktop/src-tauri/Cargo.toml --locked --example miniapp_window_acceptance -j 2
```

The output directory must be absolute and outside the checkout. Use a new directory
for each source checkpoint. `report.json` records pass/fail and observed state;
PNG files capture the two widget sizes and the reopened window. A nonzero exit
means the acceptance did not pass. The executable has a 60-second runtime deadline
after compilation. It is intentionally not an automatically running unit test.

The scenario checks real package loading, opaque guest isolation, UTF-8 text
without an HTML charset meta tag, forged close rejection, native keyboard movement,
Chinese text entry through the engine, optional theme updates, form/document
identity across a registered resize, the top-level native clipping region, host
close, refusal of unselected startup restore, and explicit reopen with saved state
and size. Native controls and input are driven through WebView2's engine APIs;
there is no remote debugging port or extra product capability. Package and state
are created through the production management/runtime APIs.

Screenshots use WebView2 CapturePreview and therefore show web content, not the OS
desktop or shadow. Native clipping is checked independently with GetWindowRgn.
Keyboard displacement is reported in physical pixels; the host moves 16 logical
pixels. Debug startup time is diagnostic only, not a release performance result.

This does not establish actual IME composition, mouse drag, multiple monitors/DPI,
full Search/Settings/conversation UI, live network/notification delivery, crash
recovery or release performance. Those remain separate acceptance scenarios.

On 2026-11-10 the production-source run passed on WebView2 156.0.4314.58 at 150%
scale. It observed the same document ID and edited Chinese field through theme
and 240→320 resize, a 24-physical-pixel keyboard move, an excluded corner/included
centre in the top-level window region, and persisted count 2 on explicit reopen.
The final close input callback reported `input closed` after the window vanished;
the probe records this separately and confirms window removal before reopening.
