# Miniapp cross-surface opening

Tracks #229. Acceptance scenarios written before implementation.

- Given an enabled app granted `surface:open`, when it calls
  `touchai.surface.open({entryId, mode, arguments?, fixedBindings?})`, then native
  resolves that entry in the caller's own active revision and revalidates the
  declared mode and parameters. No app ID, revision, conversation identity, file
  handle or arbitrary URL is accepted from the guest.
- Given a registered tool or widget target, when opening succeeds, then a new
  independent instance is created with only the explicitly supplied parameters.
  Existing views, state, fixed parameters, monitoring and startup preferences are
  not transferred. The caller receives `{opened:true, mode}` after native opening.
- Given a conversation target, when the request arrives, then the main host shows
  the existing parameter/target review with the supplied values. Only an explicit
  conversation selection creates an immutable checkpoint and history reference.
  Cancellation creates no reference. The success response follows the history
  commit, whose ownership native verifies before acknowledging it.
- Given an old revision, unregistered mode, invalid/fixed parameter override,
  preview, paused instance or missing permission, when it requests a target,
  then it receives an explicit error without opening a view or writing history.
- Given a pending review, when the source closes, permissions are revoked, the
  caller aborts or the deadline expires, then the host dismisses the review and
  cannot later commit it. Cancellation after native commit starts is best effort;
  a newly opened independent instance is never silently deleted.
- Given multiple source views, when they request openings, then there is at most
  one pending request globally and three requests per app per minute. Work,
  listeners and cancellation tombstones are bounded and released. The total
  deadline is three minutes; there is no automatic retry after restart.
- Given a completed reference or native window opening, when duplicate host
  completion arrives, then it cannot create another instance or history entry.
- Given an authority check is in flight, when a window opening or conversation
  commit completes before the check returns, then the caller receives that
  committed result. A completed request leaving the pending set is not a new
  cancellation. A settled timeout/error also retains its original code.
- Given a different request replaces an open review, when its form appears, then
  it starts with that request's parameters and no previously chosen conversation.
  A late conversation-list response from the previous review is ignored.

This uses existing instance/checkpoint/reference formats, grants, native window
opening and the trusted conversation adapter. It adds no persisted schema, SQL
DDL, new Tauri capability or application-wide CSP exception. `surface.open` is
advertised only with its native implementation. Full native three-surface and
release resource measurements remain separate from command/unit tests.

Verification at the implementation checkpoint: the new guest/review tests first
failed on the missing SDK and ignored handoff values; the linked native test first
returned `METHOD_UNAVAILABLE`. The focused frontend run passed 30 tests, the wider
Miniapp run passed 349 tests in 36 files, and the additional form-replacement and
host-close lifecycle run passed 13 tests. The native production-core run passed
136 tests before the added stale-revision/revoked-permission case; all four
surface-core cases then passed. The linked Tauri/SQLite surface command test passes,
including real session resolution, checkpoint preparation, transplanted-history
rejection, one-time acknowledgement and source-close cancellation. These counts
describe separate checkpoints and must not be summed.

The broker uses the installed Tokio oneshot/synchronization primitives, the
existing app rate budget, manifest parameter resolver, instance manager and
window/history paths. Its small pending-request state machine is host-owned
authorization state; it is not a replacement window or conversation framework.
This adds no library dependency. Native end-to-end handoff acceptance passes with
the existing five flows: **6/6**, 2m44.3s, Windows WebView2 156.0.4314.58 at 150%
scale, packaged debug binary. A real tool opens a fresh widget, then inserts into
an explicitly selected conversation; history Continue runs the saved reference
at independent state zero. Log: `native-surface-final-e2e.log`. Source/test types
and focused format/lint pass. Existing E2E browser flags mean this is functional
evidence, not production isolation or release performance evidence.

The strengthened AI/restore group subsequently exposed a native completion race:
the target widget was open, but its source received `SURFACE_CANCELLED`. An
asynchronous authority check resumed after successful completion removed the
pending request. The deterministic regression failed before the waiter consumed
the settled oneshot result; success and terminal error codes now survive that
interleaving. The complete core suite passes **138/138**, and the linked native
AI/backup/surface suites pass **3/3**. The updated packaged desktop group also
passes **11/11** in 5m16s (`native-ai-surface-race-e2e.log`), including the real
tool → widget → conversation/history handoff. The separate intermittent backup
import failure remains documented in the backup acceptance page.
