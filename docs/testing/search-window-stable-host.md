# Search window geometry — #872

The user approved a fixed native viewport on 2026-11-27 after native pixel sampling
showed a displaced old WebView frame during maximize and restore.

## Acceptance

- Given a visible conversation at any position, when maximizing or restoring,
  all four panel edges move together from the currently painted rectangle. The
  native viewport does not move or resize. Reversing midway retains the original
  restore rectangle and starts at the current painted frame.
- Given a stationary native viewport, when dragging or resizing the panel, its
  opposite edges and accepted dimensions remain stable. Escape, lost capture,
  blur and disposal end the interaction and release its reserved native region.
- Given several displays, including negative coordinates and different scales,
  dragging can cross their boundary. Maximize targets the panel's display work
  area, excludes its taskbar, and restore preserves the panel position. Native
  coordinates are physical; renderer coordinates use the host's scale.
- Given an open panel, when its content, overlay or height changes, the host stays
  stationary. Native clipping contains the visible surfaces and their shadows;
  the rest of the desktop remains usable after every interaction and failure.
- Given reduced motion or a failed native region preparation, the panel either
  changes immediately or retains its previous accepted state; it never leaves an
  invisible desktop-sized input target.
- Given a conversation with long text, when maximizing or restoring, all four edges
  keep moving together and text retains its size. Interrupting the transition starts
  at the currently painted rectangle; finishing or leaving the view retains no
  active animation.
- Given new default dimensions selected while maximized, restoring applies the
  pending dimensions and remeasures the current content.
- Given a maximized conversation, when creating a new session from the toolbar or
  keyboard, the panel returns to the configured compact search size before the
  conversation clears. This also holds during maximize/restore and for a short
  conversation whose saved height is already compact. A failed reset retains the
  conversation, and the stationary native viewport does not move or resize.
- Given a panel on an external display, disconnecting that display returns the
  panel (including its saved restore rectangle) to a connected display. Ordinary
  dragging still permits partial off-screen placement.
- Given a completed drag to another display, the next native size constraint uses
  the panel's new physical position without moving its native viewport.
- Given the floating panel or its picker, when clicking or scrolling through its
  shadow or transparent surroundings, the underlying application receives the
  input. Returning to the visible panel restores its input immediately. This
  still holds after resizing, dragging, and maximize/restore; the shadow remains
  painted, and an active drag retains pointer capture until release.

## Verification

Behavior regressions cover the native host target, renderer geometry, interruption
and pointer cleanup. The browser geometry harness covers minimum/default width,
100%/150% DPI and reduced motion. Native desktop pixel sampling and window bounds
must also be checked: DOM screenshots cannot reveal a stale compositor frame.

The Windows input regression places a separate-process receiver below TouchAI,
then sends actual click and wheel input over the shadow. The receiver must receive
both, and returning to the panel must route input back to TouchAI. It refuses to
click unrelated windows and restores the pointer when finished. Before the input
region fix, a point 24 logical pixels outside the right edge delivered zero clicks
and zero wheel events to that receiver despite being visually transparent.

Measure baseline and candidate with the same release profile, device, DPI and
WebView version. Budgets remain at most 5% P50/P95 and steady memory regression.
The desktop envelope grows with connected displays, so memory must be measured
explicitly; browser or unit test timings are not release performance evidence.
