# UI request audit — #881, 2026-12-05

This audit checks the requests in the design-system thread against the current
branch. Source implementation and native verification are separate. Earlier
handtest reports refer to pre-rebase hashes; the commits below identify the same
work in the current branch history.

| Request | Source status | Verification / remaining work |
| --- | --- | --- |
| Settings canvas matches the main window; nested cards retain a distinct surface | `49ef1023`, `e566aec8` | Earlier Xiaomi reports measured paper canvas and slightly darker usage cards. |
| Usage rankings stack vertically; short lists do not allocate empty rows | `2528586d` | Earlier Xiaomi handtest covered the populated lists. |
| Remove abnormally dark selected/focused navigation; use underlines for keyboard feedback | `2528586d`, `4359272e` | Earlier mouse/keyboard A/B confirmed the selected fill no longer accumulates focus tint. |
| Provider search and metadata refresh match skills controls; balance sidebar spacing | `2528586d`, `4359272e`, `b79a3546` | Search/filter/refresh and aligned list edges were covered in earlier handtests. |
| Provider logo labels reveal text on hover and yield space to long titles | `4359272e` | Shared `RevealBadge` owns the expansion; implementation retained. |
| Search-field contrast, all settings scrollports, compact log filters, remove unnecessary separators | `4359272e`, `b79a3546` | Shared fields/gutters replace local compensating writes. |
| Remove redundant hover hints; conversation hints cannot cover toolbar or composer | `e1c59ee7`, `b7b8605d` | Shared Tooltip/HoverCard boundary retained. Width-resizer hints were missed and are removed in this batch. Follow-up also removes the reading-column hint and floating width label; drag, reset, keyboard and accessible values remain. |
| Heatmap month labels and left/right edges align | `266d157d` | Earlier Xiaomi report confirmed complete December text and matching last-cell/SVG edge. Extreme widths were not rechecked. |
| Browser default directory stays empty; remove redundant language description | `fdddccfa`, `93048938` | Earlier Xiaomi reports confirmed empty input and removed rendered description. |
| Space dropdown options; allow descriptions to wrap to at most three lines | `8cf8d0f4`, `9b512290` | Earlier native and component preview evidence covered spacing and clamp behavior. |
| Standardize radii and light outlined settings buttons | `ef579a09`, `8d7ec142` | Earlier native checks covered the role scale and button fills. This batch fixes the missed attachment-thumbnail nesting. |
| Escape requires a second press within two seconds | `9f2df9d7`, `545c1d93` | Source timeout is 2,000 ms; original confirmation behavior was previously verified on Xiaomi. |
| Sending must not flash the conversation; first pickers expand on the correct side | `9fd8c2c6`, `545c1d93` | Source fixes retained; no new timing or performance suite was run. |
| Default app logo has no gray surround; normal models keep it | `c514fbb2` | Source behavior retained. |
| Reusable, narrower model-setup reply card, proportional type and correct actions | `8c17ed09` | Retained-question flow has no-model, no-default and configured states; opens settings/model picker and retries as requested. |
| Remove the old request-status advice row; share running text shimmer | `59bcc490` | Tools and reasoning use the shared activity label. |
| Show loading dots only before any reply/reasoning/tool activity | `b7b8605d` | In-turn user input alone also leaves the waiting indicator available in this batch. |
| Privacy details align, permit multiple open records, underline protected values, use white inner cards | `b7b8605d`, `b79a3546` | Existing implementation retained; this batch adds gradual open/close with lazy detail disposal. |
| Fix the malformed “show more records” button | `6fb2b7cc` | Earlier Xiaomi measured a normal text-button width instead of the former square. |
| Maximize still pauses | `a15f5ce4` | Browser-driven geometry animation implemented. Native performance measurement was stopped at the user's request; improvement is not claimed as measured. |
| Tool output and the following queued bubble overlap | This batch | List-owned measured padding replaces message-body margins, including virtual rows and queued rows. |
| Steer belongs to the same turn; simplify its presentation structure | This batch | Delivered input becomes an ordered part of one reply, including restored history. One duration/action group; no database or persisted-JSON change. |
| Gray skill-scope tags need a visible fill | This batch | Shared neutral tag fill and quiet edge replace the card-colored fallback. |
| All explicit load-more controls use the outlined button | This batch, approved | User approved the before/after proposal on 2026-12-05. Privacy records and storage picker now share the existing built-in/MCP button variant. Automatic pagination is not changed. |
| Occasional white native shell | Unconfirmed | Earlier investigation did not reproduce the reported expanded-window case. Existing native surface recovery is not proof that this symptom is solved. |
| Screenshot request failure | Diagnostic omission found; original failure cause not established | Core retained the cause in the rejected completion, but Desktop projected only its code and never emitted the declared request-failure diagnostic. This follow-up connects that event to the actual rejection and reads bounded cause metadata; it does not claim to reconstruct the old failure. |

## Request-failure follow-up acceptance

- Given a provider or persistence failure wrapped by Agent Core, when the task
  rejects, local diagnostics receive its classification, underlying error type,
  available HTTP status and task/turn identifiers before resources are released.
- The original rejected completion and failed UI state remain intact. Cancelling
  a request does not produce a request-failed event; a diagnostic failure cannot
  replace the request's failure or prevent cleanup.
- Error messages, response bodies, request bodies, headers and credentials are
  excluded from the event. Cause traversal is bounded and tolerates cycles.
- Regression expectations are added for later CI execution. Per the user's
  instruction, no unit, visual, E2E or performance suite is run locally.

## This batch's verification

- Source and fixture TypeScript checks; lint on the changed files; whitespace check.
- Browser preview of standard-motion expansion and collapse, plus reduced-motion
  behavior. Height progresses in both directions and detail DOM is removed after close.
- The attachment preview uses the actual composer and shared card. Inner radius is
  derived from outer radius minus equal inset and hairline, for files and images.
- Load-more comparison uses the actual Button variants and design tokens; the
  user approved the proposal and both remaining product callers now use it.
- No unit suites, visual suites, model requests or maximize sampling were run in
  this batch, following the user's instructions. Updated behavior expectations
  are supplied for later CI execution, not reported as passing tests.
- The handtest deployment report records the exact pushed commit, build result and
  running executable separately; a checkout update alone does not complete deployment.
