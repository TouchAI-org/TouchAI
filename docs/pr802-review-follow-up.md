# PR #802 review follow-up

The branch was rebased onto main `5b234aed` and published as Ready at the maintainer's request. The existing review findings were checked against `42cafd8e`; their original line numbers alone are not evidence of resolution.

## Acceptance scenarios

- Given archived requests from two models of one provider, when the user switches to provider breakdown, live, frozen and legacy data use provider labels and accurate totals
- Given cleanup runs while the usage dashboard is loading, when the dashboard reads its totals, live and archived usage come from one database snapshot and each request is counted once
- Given a provider named `constructor` or `__proto__`, when its usage is plotted, its numeric values remain correct
- Given invalid foreign keys in a pre-upgrade database, when a table-rebuilding migration runs, the upgrade rolls back and restores the original foreign-key enforcement setting
- Given an attachment cache was removed, when its message is resent, the native publication boundary restores usable bytes without adding another attachment record
- Given a fresh or relocated installation, when privacy records initialize, they use the final data root; initialization failure can exit before privacy state exists
- Given restored prompt text exactly matches an attachment path, when managed paths are remapped, only named path metadata changes and the prompt text is preserved
- Given a conversation is cleared but its call detail retained, when its backup is restored, the existing turn keeps its identity and regains both conversation and prompt-message links
- Given an attachment is referenced only by a prompt snapshot's attachment ID, when a backup is exported and restored, its bytes and relationship survive
- Given an unrelated browser profile contains symlinks, when temporary files are cleaned, accounting warnings do not block cleanup; incomplete selected roots still prevent deletion
- Given a draft pins a file with redundant separators or dot components, when cleanup runs, the same physical path remains protected
- Given a renderer is replaced before delayed retirement finishes, when the replacement holds storage, retiring the old renderer cannot release that hold
- Given the settings window closes while the main window retains draft files, when that request completes, its protection survives; a retired renderer's hold cannot authorize new pins
- Given cleanup succeeds but an unrelated recording directory prevents the overview refresh, when the result is returned, the deletion counts survive with an incomplete-usage warning
- Given a successful partial overview, when the user selects a complete cleanup scope, the UI permits the action and native validation checks the selected roots
- Given maintenance holds the storage write gate, when a clipboard command arrives, waiting occurs on a blocking worker rather than the desktop or async executor thread
- Given another writer replaces a Unix deletion candidate, when quarantine validation and removal occur, unrelated replacement bytes survive
- Given maintenance temporarily blocks a scheduled task, when storage becomes available, a one-time schedule still executes; removal, changes and disposal invalidate deferred work
- Given queue reload fails after resumable maintenance, when a new unrelated task starts, admission is released and stale pending messages do not reappear

## Verification

Passing pre-rebase checks do not replace current-head validation. No database schema change is part of this follow-up. The backup-reference SQL artifact and its architecture hash change together to retain ID-only prompt attachments; this changes neither the migration history nor the schema.

The following evidence was collected on the shared Windows worktree after the rebase, before publication of these review fixes:

- Native storage review: four regressions failed before their fixes; all five cases subsequently pass, including the selected-root refusal control
- Backup/restore: exact-path prompt text, queued editor text and ID-only attachment references failed before their fixes; all 35 bundle tests subsequently pass, including repeated restoration into an installation retaining the original turn
- Clipboard dispatch: all three generated-IPC regressions first fail because a window command cannot respond while paste/copy waits, then pass after the commands move their full synchronous operation to blocking workers; the tests poison a fixture-owned context before any OS clipboard access
- Usage and migration tests first reproduce incorrect provider grouping, mixed snapshots, inherited-key accumulation and unchecked foreign keys; focused passing evidence is retained in the external test logs
- Queue/scheduler: 89 tests pass across six related suites; the final lint cleanup is followed by another passing run of all 11 added regressions
- Shared UI and translations: 74 tests pass across five suites; partial-overview cleanup first fails four cases, then passes all 66 storage-section/locale cases
- Application and package type checks and test type checks pass. Full ESLint found two import-order errors; both were corrected and their scoped check passes. The architecture check passes with 1,870 files, zero violations and zero runtime cycles

The combined frontend follow-up run records 104 passes and three failures in the bootstrap retry suite. Preloading the lazy host graph outside timed fixture setup and coordinating controlled network replies through public retry state fixes those failures without increasing deadlines. The first focused post-change run passes all 16 bootstrap tests, including cancellation, retry exhaustion, frozen prompt/locale and one-time remote effects. The earlier failing aggregate remains recorded separately.

The final Windows library build runs 1,197 tests: 1,186 pass, three fail and eight are ignored. All eight storage review regressions, all 35 bundle tests and all three clipboard command tests pass. The three failures are existing PowerShell streaming/output cases with a 5,000 ms subprocess deadline; an isolated single-thread run reproduces them, and an independent `powershell.exe -NoProfile` invocation that only prints `alpha` takes 8,394 ms on this host. Their code and deadlines are unchanged. This is not a passing full-native gate; supported-runner CI must still establish the result.

Logs are under the existing external task scratch directory, `C:/touchai-scratch/tmp/storage-scenarios/`, with prefixes `pr802-native-`, `pr802-final-`, `pr802-clipboard-`, `pr802-queue-`, and `pr802-ui-review-`. This directory is reused rather than allocating another build target. The live preview executable is not overwritten.

## Boundaries and validation limits

Native activity retirement advances a counter for the affected window synchronously, before scheduling its cleanup. Retired activities cannot release a replacement renderer's holds or authorize new file pins. Main and settings use separate counters, matching the existing admission policy, without retaining an unbounded window registry.

Deletion planning discovers and validates only the requested categories, including implicit unused/history scopes and temporary aliases. The post-operation overview still covers all categories; warnings do not erase completed deletion results or disable unrelated selections. The native owner continues to reject incomplete selected roots before mutation.

Unix deletion uses an existing `libc` directory descriptor and a private mode-0700 quarantine. `tempfile::TempDir` cannot implement this boundary because its path-based recursive cleanup can follow a replaced directory name. Seven deterministic Unix cases cover replacement, redirection, recovery, permissions and hard links, but await Linux CI on this Windows host. Same-UID/root actors are outside the private-directory boundary. A final empty-directory cleanup can race with an empty replacement; it never recursively deletes replacement bytes. Failed or renamed quarantine directories can remain for recovery.

The Windows test loader previously exited before running tests because the library unit-test executable lacked the Common Controls v6 manifest. The build script supplies the existing manifest to every linked target and disables Tauri's duplicate manifest resource, preserving its icons, version resources and CRT directives. `/MANIFESTUAC:NO` preserves the existing application's privilege metadata. The final linked application's extracted manifest contains the shared identity and Common Controls v6 dependency with no added execution-level declaration. A fresh library test executable lists all 1,197 tests and passes the eight storage and three clipboard review cases without manual manifest injection.

Startup's default, moved and invalid-root regressions first fail against the rebased implementation. The final real-process run passes all six cases in 22.999 seconds, including the owning database error, interactive dialog, descendant cleanup and final-root privacy records. No test deadline or cleanup retry is extended. An earlier run passes all behavior assertions but records two transient WebView2 profile-lock failures in teardown; that failed run remains retained. All 26 browser-command integration cases pass against the same production library. Application and test executables are linked in scratch without overwriting the live preview.

The local Storybook navigation initially exceeded the DOMContentLoaded deadline, but the page subsequently rendered. Browser inspection and screenshots confirm the completed, error and progress DialogStatus stories display the intended centered icon, title and single result/status line. This is a scoped visual inspection, not a baseline comparison. The task's browser session and port-6007 server were closed afterward; the other worktree's server and the native preview were untouched. Official baselines must be generated and inspected in the workflow's pinned Linux renderer.

The full hosted CI/coverage/E2E gates, current visual baselines, installed-release latency/memory budget and the earlier long relocation-startup observation remain explicit acceptance items. Focused regression results do not establish those gates.
