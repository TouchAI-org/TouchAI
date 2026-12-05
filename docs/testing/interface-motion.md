# Interface motion — #881

Extends the existing dropdown vocabulary to the approved settings and reply-card
interactions. Colours, type, sizes, surfaces and focus feedback remain owned by
the design system. Vue transitions, Reka presence and the installed Motion library
own animation lifecycles; no dependency or persisted data shape changes.

## Acceptance

- Given a date trigger, opening and dismissing it animates the panel from its
  anchor and rotates the chevron. Calendar dates appear together; keyboard focus
  and selected range keep their existing owners.
- Given a model setup card, configuration changes update its content and height
  locally. Its outer card remains mounted and no request is automatically sent.
- Given backup groups, expanding and collapsing animates intrinsic height, fades
  content and rotates the chevron. Closed content cannot receive focus.
- Given settings navigation or a different tool/provider/skill, the destination
  content arrives promptly. Tabs, sidebars, scroll hosts and cached views are not
  remounted to replay an effect. Search typing does not replay the opening.
- Given editable header/environment/domain rows, addition and removal expands
  locally. Remaining inputs retain their identity, draft and focus; outgoing
  rows cannot receive input during their exit.
- Given successful model/provider creation or load-more results, only added
  records fade in. Initial loading, filtering and existing rows stay immediate.
- Given operation success or failure, the status icon changes with a short
  fade/scale while the dialog stays mounted. Ordinary dialogs settle gently.
- Given a hidden launcher, opening it with the global shortcut briefly resolves
  a soft blur on the prepared card. The input accepts focus during the reveal,
  and the card's bounds and native hit region stay fixed. Focusing an already
  visible launcher, resizing it, or showing it maximized does not replay the blur.
- Given an in-app dialog, its card resolves from blur with the dropdown spring.
  Forms, confirmations, status dialogs and the required update card share the
  entrance. The backdrop, keyboard focus and dismissal keep their own lifecycles.
- Given slower/faster or reduced motion, CSS and JavaScript animations follow
  the same policy, including launcher and dialog entrances, reasoning disclosure,
  drag settling and chart zoom.

## Evidence

`Motion/InteractionTour` renders production components with deterministic,
non-persistent data. Its fixed action sequence is used for before/after recordings
at 1280 × 800: calendar, backup expansion, model-card states, detail tabs, editable
rows and operation loading/success/error. These are browser component recordings,
not recordings of the native Xiaomi window. Native deployment is verified
separately against the exact pushed commit and executable hash.

Launcher and dialog entrance checks sample the real motion stylesheet in Chromium.
They check that the blur clears, input and actions stay usable, and the launcher
does not move. The launcher uses the current native show protocol and adds no IPC,
wait for a frame, or measurement to it. Recheck shortcut activation and dialogs in
the isolated build. Keep verification focused on the affected flows, without
repeated unit or performance suites. Main-window geometry and streaming output
paths remain outside scope.
