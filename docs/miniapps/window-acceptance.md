# Miniapp windows (#229)

- A widget uses its first declared size preset by default: `square-small` is
  240×240 logical host pixels and `square-medium` is 320×320. The square includes
  a permanent 32-pixel host header; the guest uses the remaining height. Only the presets
  registered by the running immutable revision may be selected. Tool windows
  remain freely resizable; widgets use fixed presets, not arbitrary aspect ratios.
- Settings shows size controls for the running widget's actual revision, including
  retained revisions. Native rechecks the owner, instance, revision and grants.
  Selecting a size updates the current window and persists the measured placement.
  Changing size never replaces the document or resets app state.
- Given a desktop widget, when it opens, its complete host surface is a rounded
  240 or 320 logical-pixel square. A permanent host header contains the installed
  app name, a drag handle and an accessible close button. The remaining space is
  the app viewport; content cannot cover the header. Tools retain native decoration.
- Given the host controls, when the user drags the handle, presses an arrow key
  on the focused handle, or activates Close, the native window moves or closes.
  Moving and closing preserve the instance and its state. The standard Alt+F4
  path remains available. No control is hidden behind hover.
- Given hostile guest HTML, when it sends window-control messages or uses another
  instance's identity, native rejects it. Only the current host document and its
  private nonce can control that window. The shell relays only the current frame's
  ordinary SDK requests; existing capability checks still apply. The guest CSP,
  package-origin policy and application-wide Tauri capabilities remain unchanged.
- Given a theme update or a widget resize, when it is applied, the same guest
  document retains its form and script state. The shell consumes existing TouchAI
  colour/font/radius tokens and the guest remains free to use its own styles.
- Given a guest that fails before becoming ready, when loading fails or ten
  seconds elapse, the shell shows a localized failure and keeps its controls.
  Late readiness cannot erase the failure or create a second document.
- Given UTF-8 package HTML without a charset meta tag, when the native host serves
  it, Chinese and non-ASCII text is preserved by the response Content-Type charset.
- Given a rounded widget at either size, when inspecting the native top-level
  region, the corner is excluded and the centre included; clipping a WebView child
  alone does not meet the window contract.
- Given simultaneous app state writes and host placement saves in one process,
  when both complete, neither reports a spurious management-lock conflict and
  both records survive. Short synchronous storage transactions serialize locally;
  another process holding the file lock still produces a bounded busy response.
- Given an automatic placement save in progress, a window open/reopen/resize waits
  for that short lifecycle operation instead of immediately failing busy. Admission
  shares the existing eight-call budget and waits at most five seconds. All grants
  and preferences are checked after acquisition; unselected startup restore stays
  closed, and resizing preserves the saved instance.
- The small isolated shell uses DOM controls rather than loading the privileged
  Vue application bundle. It has no Tauri invoke capability, no arbitrary script
  loader and no network service. This is a deliberate boundary exception to the
  normal component-primitive rule; native Tauri/Win32 APIs own movement and clipping.
- Saved tools/widgets restore within a visible monitor work area. Missing displays
  and changed scale factors cannot leave the title/close controls offscreen. Bounds
  use physical monitor coordinates and per-monitor conversion, with no mixing of
  logical positions from different DPI monitors.
- Move/resize/close captures placement without rewriting immutable identity. A
  bounded coalescing queue writes at most once per 300ms for each active window;
  writes merge with the latest pause/pin/restore preferences under the native lock.
  Pausing or stopping preserves placement. Failures are surfaced through the
  existing instance-change notification and diagnostics; no silent data loss.
  A process exit before the coalesced write completes can lose its last 300ms of
  movement; explicit position capture remains available. Startup restore is an
  opt-in, not an assurance against abrupt OS/process termination.

The existing preference placement shape is reused. No new SQL or persisted
preference fields. The [native executable](probes/window-runtime/README.md) verifies
the production widget host, real input/theme/resize and close/reopen. Multiple
monitors/DPI, mouse dragging and full application UI still require additional E2E.
