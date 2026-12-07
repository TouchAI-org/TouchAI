# Hero Aurora acceptance

Related to [#617](https://github.com/TouchAI-org/TouchAI/issues/617).

This increment adds the user-supplied React Bits Aurora to the existing Astro
homepage. It uses the supplied lilac, mint and blue palette from left to right,
with light mode, amplitude
1.25, blend 0.5, height 0.45, speed 2.8, glow 0.6 and opacity 0.4. The Hero headline
is “让AI离你再近一点” without a full stop, with weight 400. The copy,
product demonstration and SEO remain server-rendered. The navigation has no
background-animation toggle, as requested by the user.

- Given a desktop or phone viewport, when the visitor opens the homepage, then
  the aurora starts at the page's top edge behind the navigation and fades into
  the white Hero without covering text or intercepting controls.
- Given the visitor scrolls down, when the fixed navigation passes over page
  content, then its solid surface keeps the logo, GitHub link and download action
  readable and clickable. Returning to the top restores the shared backdrop.
- Given the background is moving, when the visitor leaves its viewport or hides
  the page, then it stops rendering and resumes when visible again.
- Given the visitor opens the page at the download anchor, when the Hero has
  never been on screen, then Aurora does not initialize a graphics context.
  Returning to the top starts the background without requiring a reload.
- Given the browser reports reduced motion, when the visitor opens the page or
  changes that preference, then the background remains still. This reads a web
  platform preference and has no dependency on the TouchAI desktop application.
- Given hardware-accelerated WebGL is unavailable, only a known software renderer
  is available, or its context is lost, when the visitor opens or uses the page,
  then a lightweight moving pastel background remains and page navigation and
  the command palette continue to work. Reduced motion still shows a static frame.
- Given a low-powered or touch device, when the Hero is visible, then its color
  field keeps moving at a bounded render resolution and frame rate. Navigation
  remains usable; leaving the Hero stops both shader draws and fallback motion.
- Given the Hero is visible, when its color field moves, then its fine paper grain
  stays fixed and the title, subtitle and buttons have more vertical breathing room.
- Given the component is removed, when it is subsequently mounted again, then
  the old rendering loop, GPU resources and observers have been released.

Use the existing Playwright installation to verify rendering and interactions.
Compare production builds from the same machine at 1440×900 and 390×844. The
baseline is the pre-Aurora working tree on `31fe7101`, including the uncommitted
homepage redesign. Budget: at most 5% P50/P95 interaction and steady JS heap
regression, no layout shift introduced, one WebGL context, no offscreen draw
loop, and at most 30 draws/second with a bounded drawing buffer. Report GPU
memory separately as unavailable if the browser does not expose it.

The live shader suite explicitly enables the software GPU and simulates a
hardware renderer name to exercise rendering on CI. Production requests
`failIfMajorPerformanceCaveat` and also declines known software renderers, because
Chromium can accept that flag with SwiftShader. These devices use a compositor
transform on the CSS background, with the same visibility suspension. A separate
test verifies this path. The paper texture uses the supplied SVG noise filter in
a small cached repeating image; the filter does not change on animation frames.

The paper-grain optimization is also compared against the immediately preceding
Aurora revision. Its desktop budget is 180,000 pixels at 30fps; low-core,
low-memory and coarse-pointer devices use 80,000 pixels at 24fps. Sustained slow
frames lower the pixel budget to a 45,000-pixel floor. The field is evaluated on
a 64 × 32 mesh (40 × 20 in the low-power tier), then interpolated; compare image
error at fixed times as well as render cost. Keep the original pre-Aurora release
budget open until repeatable hardware measurements establish it.
