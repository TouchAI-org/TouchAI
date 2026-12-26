# Miniapp integration after #739

Related to #229. The user requested rebasing onto remote main and adapting to its
architecture on 2026-11-20. The architecture landed in
`09fd8a21c24fea72711dd6b04cb27ec264f8518e`. On 2026-11-21, the worktree
advanced from `0cb247425629e48ad750af5a9b580c6f1876cb2d` to remote `main` at
`a47119b3c5c340a532a44d720aec870a58147e36` (#814). The seven overlapping
files were merged against their common base. Miniapp registration and events
coexist with Search routing, activity events and Settings. All local changes
remain uncommitted.

The worktree subsequently advanced to `f30acf0984d988e9bd57a272c9f6be5949f0e823`
(#815). The two overlapping token/style files were merged against their common
base, and hashes confirmed the other 387 modified or untracked files were
unchanged (`f30acf09-sync/result.json`). The index remains empty. Miniapp now
imports the same scrollbar stylesheet and visibility owner as the main window,
including document-exit cleanup and the host reduced-motion attribute.

## Acceptance scenarios

- Given an installed, enabled extension, when the user searches and opens an entry,
  the existing main search owner runs its provider/action with the original selected
  file snapshot and explicit review. UI code receives injected capabilities.
- Given a Miniapp requesting AI, when the user approves its exact prompt/model,
  the sole main Agent Core executes a new background conversation. Closing or
  revoking the source cancels it. Unloading main durably cancels pending work
  before renderer teardown; Settings never creates an execution host.
- Given the built-in Miniapp tool, when an Agent creates, edits, publishes or opens
  an extension, its tool context supplies the trusted persisted session identity.
  Model arguments cannot select a different conversation or grant permissions.
- Given saved Miniapp references and plain-text results, when history is reopened,
  references remain resumable and results remain inert text.
- Given a `.touchai` bundle, when Settings exports or imports it, the existing
  main data-management owner serializes the operation, preserves conflict errors
  and retains `.db` compatibility. After automatic relaunch, the user can grant
  permissions again and resume the same instance from history with its saved
  parameters, state and results.

## Ownership

| Area | Owner |
| --- | --- |
| Manifest, parameters, compatibility, catalog | `modules/miniapps` pure domain |
| Validated native operations | `modules/miniapps/*.io.ts`, `platform/native/miniapps.ts` |
| Search, authoring, conversation, AI and surface coordination | `app/workflows/miniapps` |
| Window assembly and tool registration | `app/composition`, existing main bootstrap |
| UI capabilities | injected `app/api/miniapps` |
| HTML frame, guest SDK, widget chrome and visual replies | `components/miniapps`, `components/visualReply`, `utils/visualReply` |
| Shared inert history/results | `types/miniapp`, existing Agent history projection |
| Backup serialization | existing main data-management owner |

Source, tests and native resource paths have been ported to these owners; no
compatibility `services/` tree is retained. The duplicate model-ID implementation
and tests were removed because `@touchai/models/catalog` already owns both.
The existing SQLite tables, indexes, migrations and application-wide permissions
are unchanged. The Miniapp message-part variant and versioned extension records
are persisted format additions; separate approval for those shapes is not recorded.

## Verification on the new base

Evidence is under the external `verification/229-miniapp` directory.

### Complete package and shared UI correction (2026-11-21)

The user's corrected product direction is recorded in
[package acceptance](package-acceptance.md). Settings no longer owns source or
draft editing. Import/export now use one `.miniapp` ZIP, while the immutable
revision, activation, backup and database layouts remain unchanged. Shared guest
controls compile from the existing Vue `components/ui/` primitives and token
sources through the same build script for native documents and conversation
frames. No guest CSP, native permission or network allowance was widened.

- Native core regression: **144 passed**, `package-native-final.log`. The added
  maximum-length resource test first failed with `UNSAFE_PACKAGE`
  (`package-resource-length-red.log`), then passed after excluding the `app/`
  container prefix from the resource-path length check.
- Frontend regression: `package-frontend-current.log` passes 312/314; two monitor
  examples still loaded the old guest-only fixture. Loading the production UI
  bundle makes both pass (`package-fixtures-green.log`, 6/6 including the package
  management tests). The expanded document suite passes 15/15
  (`package-mount-boundaries.log`), yielding 315 distinct passing cases.
- Production frontend builds successfully through the normal external `dist`
  junction (`package-frontend-build-relative.log`). Production types
  (`package-types.log`) and the final test types (`package-final-test-types.log`)
  pass. Scoped lint and import-order correction pass.
- Architecture: 1,872 files, zero violations and runtime cycles
  (`package-architecture.log`). CI preparation: 12/12
  (`package-ci-preparation.log`).
- The Windows fixture packer initially wrote backslash-separated ZIP entries.
  The portable-path regression fails on that archive
  (`package-windows-archive-red.log`) and passes after explicitly naming entries
  through .NET's ZIP API (`package-windows-archive-verified.log`, 1/1). It also
  verifies unchanged Chinese source content. The real OS packaging/readback is
  fixture setup; assertions keep the normal test deadline. Four corrected sample
  archives are under `package-examples-portable/`.
- The normal Windows debug build first stopped on insufficient disk space while
  writing the static library (`package-native-build.log`). A local verification
  build succeeded with only the `rlib` library output and package optimization 1
  (`package-desktop-optimized-executable-build.log`). The script restores the
  original Cargo manifest byte-for-byte; this is a debug executable with embedded
  production frontend assets, not the standard all-output build or a release
  performance measurement. Its SHA-256 is
  `c21e3bdd47a7107ac98fc4be54f9f777c37b8067350510f584b31afe995708e4`.
- On that executable, configuration passes 3/3 and selected files 1/1
  (`current-package-miniapp-joint-20261121-195415/e2e.log`). The corrected package
  lifecycle passes 11/11, AI lifetime 3/3 and fresh-profile restore/relaunch 1/1
  (`current-package-lifecycle-20261121-202016/e2e.log`): **19 distinct scenarios**.
  All use the real native dialogs and installed packages. Each run also passes
  the three startup/process-cleanup regressions. A controlled plain-text system
  clipboard isolates the earlier unrelated image-handle startup failure.
- The export regression exposed duplicate Windows UIA IDs: the entered name was
  `exported.miniapp`, but the helper invoked a file-list item with ID `1`, opening
  an overwrite confirmation. The diagnostic is
  `current-package-lifecycle-20261121-201507/runtime/miniapps/package-picker.dialog.json`.
  The helper now requires native class `Button`, the ID and verified dialog/process
  ownership. On this Windows host the real button reports UIA type `Pane`, so type
  alone is insufficient. The same import/export/backup assertions pass afterward;
  no production export guard or timeout was weakened.
- Shared-control computed styles are identical for the host and guest: font,
  button/input sizes, radius, backgrounds and padding. The lifecycle run records
  `runtime/miniapps/shared-controls.json` and keyboard Tab/Enter publication with
  retained input. Settings has no source-editing path; Artifact saves an installed
  disabled application. Updated complete packages and rollback preserve identity
  and the original revision's instance data.
- On `f30acf09`, the new scrollbar lifecycle case first fails without the shared
  owner (`package-scrollbars-red.log`). The reduced-motion contract also first
  fails without the host attribute (`package-scrollbar-theme-red.log`). Both are
  fixed in the guest UI owner. The document, monitor examples, Windows archive
  fixture and upstream scrollbar suites pass **29/29**
  (`package-final-shared-ui-green.log`). Current-head native verification follows
  the rebuilt executable; the prior 19-scenario evidence does not cover this
  subsequent scrollbar change.
- The final `f30acf09` desktop build succeeds in 33m19s with the same local
  verification configuration (`package-final-desktop-optimized-executable-build.log`).
  Its SHA-256 is
  `e98bfa78d5ec0845d124b941baa46d882f42113c1854ea988cbf753fb85cb064`.
  `package-final-desktop-optimized-build-configuration.json` records matching
  original/restored Cargo manifest hashes and exit code 0. A preceding attempt
  failed while writing the Rust archive because the disk was full
  (`package-final-desktop-archive-disk-full.log`); the rerun began after available
  space recovered. This remains the documented debug executable configuration,
  not a release or standard all-output build.
- Current-head production frontend build, test types, scoped lint, Rust format
  and architecture checks pass. The graph now covers 1,876 files with zero
  violations or runtime cycles (`package-final-architecture.log`). Four complete
  example archives are recorded in `package-examples-final/packages.json`.

### Earlier architecture checkpoints

- The registered IPC, Vue template dependency, database artifact and generation
  checks, their regression tests and architecture CODEOWNERS rules match `main`.
  `pnpm check:architecture` passes on 1,869 files with zero violations, parse/source
  errors or runtime cycles (`a47119b3-gate/architecture-restored.log`). The approved
  database artifact hashes were unchanged and isolated generation produced no drift.
- Repository CI types and focused Search tests pass; Search covers 51 cases. The
  Search test fixtures now supply the production pin and blur policy owners.
- E2E runner contracts: 31 pass (`current-e2e-runner-contracts-serial.log`). The
  unlisted argument tokenizer reproduced a module-resolution failure before its
  direct declaration. Frozen, offline installation passes with the existing
  `string-argv` resolution (`current-frozen-install.log`).
- On `a47119b3`, the production Vite frontend and Astro site builds pass
  (`a47119b3-gate/frontend-relative-build.log`, `a47119b3-gate/site-build.log`).
  The Windows debug build embeds that frontend through Tauri's normal `../dist`
  resource path (`a47119b3-gate/native-build-embedded.log`). SHA-256:
  `62d89734489f78f940eda20be501b0821641f4e8137eb035ac96cf73fbf05fa3`.
- On the first joint run with that binary, the startup preflight (3/3) and
  imported-package configuration (3/3) passed on WebView2 `157.0.4341.60`.
  The selected-files test read the original selected bytes, then hit its test
  deadline before reopening the instance and releasing the handle. Its WebDriver
  trace records a 46.7-second gap for two native probes of the same window
  (`current-miniapp-joint-20261121-160158`). The fixture now imports and enables the
  real package in the setup hook, then checks each tool window in a single native
  probe. All file-selection, retained-byte and release assertions remain.
- The later joint run on the same `a47119b3` binary completes all five specs:
  **17 scenarios pass and one fails**
  (`current-miniapp-joint-20261121-165717/e2e.log`). Configuration passes 3/3,
  selected files 1/1, authoring 10/10 and AI lifecycle 3/3. The file case now
  completes in 1m06.3s, including real import, original bytes after reopening and
  explicit handle release. Native helper stage timings are recorded alongside
  screenshots; these are test diagnostics, not release performance measurements.
  The restore app exits during its initial clipboard snapshot with
  `Get image error, code = OSError(6)`, before opening Settings or importing the
  bundle. The unchanged `core/system/clipboard/runtime.rs` propagates that image
  read failure through `ClipboardRuntime::initialize` into startup. The bundle
  produced by this run is retained, but this is not a successful restore run.
- The full desktop smoke run on that binary reports **72 passing and 7 failing
  entries**, including hook failures
  (`current-desktop-smoke-20261121-164219/e2e.log`). The distinct failures are
  computer-control preparation, retaining scroll position during a stream,
  QuickSearch handoff sampling, and burst queue delivery/cleanup. Its fail-fast
  policy prevents the eight later worker groups from running. In the handoff
  trace, 13 samples span 922ms and the card/frame both stay at 305px after 439ms;
  the last-ten-frame assertion includes earlier transition frames on this host.
  That explains this assertion's failure without establishing the remaining
  desktop or release-performance gates. No timeout or assertion was relaxed.
- On `0cb24742`, the production frontend bundle and Windows debug desktop build pass
  (`current-native-build-dedup.log`). The binary SHA-256 is
  `b196aecd6a1afb93b512a30a19d99a67c1c19576f86dd346b3e98995b80a751a`.
  Three native startup and process cleanup checks and all 18 Miniapp scenarios in
  five specs pass on this binary (`current-miniapp-joint-20261121-143534/e2e.log`).
- Workspace test types passed at the architecture port checkpoint
  (`rebase-test-types-current.log`).
- The Miniapp test host is now installed explicitly by its view suites instead
  of dynamically loading it in every Desktop test's setup hook. The unchanged
  updater suite previously timed out before mounting its component. With the
  scoped fixture, all 158 cases in 15 focused suites pass, including updater,
  Miniapp management/configuration/conversation and existing Widget rendering
  (`a47119b3-gate/fixture-isolation-green.log`). The local `morphdom@2.7.8` dependency
  was materialized inside this worktree because its shared-directory junction
  resolved outside Vite's permitted source tree; neither Vite policy nor app
  permissions changed.
- Contract regressions: 145 tests pass (`rebase-contracts-green.log`). The red
  migration caught three dot literals changed by import rewriting and old internal
  invoke mocks; the latter now intercept actual Tauri IPC.
- Expanded regression: 423 pass, seven fail under concurrent compilation and a
  full disk (`rebase-expanded-regression.log`). Two mounts were missing the new
  injected Settings/Search owners. After fixing those and releasing rebuildable
  artifacts, the four affected suites pass all 12 cases serially
  (`rebase-lifecycle-regression.log`), including delayed-provider unload cancellation.
- Native Miniapp core: 141 pass (`rebase-native-unit.log`). Native command tests:
  20 pass across 13 targets (`rebase-native-commands.log`). An earlier parallel
  linking attempt failed with LNK1000 when disk space was exhausted; its failure
  log is retained.
- Changed-file ESLint with the desktop suppression file passes at the port checkpoint
  (`rebase-lint-fix.log`). The earlier full PR attempt stopped at repository tests
  (`current-pr-gate/test-pr-20261121-143153.log`). On `a47119b3` the repository CI
  typecheck passes and the workspace fixture passes 12/13 using the pinned Windows
  `pnpm.exe`; the coverage fixture still exits 0 where it expects a 50% threshold
  failure in the original run (`a47119b3-gate/repository-workspace.log`). A
  case-preserving Windows temp directory restores coverage of all six fixture
  files and the expected 50% rejection in isolation. The full repository and PR
  gates remain separate from that fixture proof. No threshold was changed.
- The complete serial repository rerun with that canonical temp path and pinned
  `pnpm.exe` finishes with **446 passed, 119 timed out and 2 skipped** in 17 files
  (`a47119b3-gate/repository-current.log`, 1370.62s). The workspace suite now passes
  all 13 cases, including the executed/untouched coverage fixture and typecheck
  failure propagation. All 119 failed cases are in the architecture repository
  suite's 5-second deadline; the metadata graph setup exceeds its 60-second
  deadline and skips its two cases. The other 15 files pass. These results leave
  the repository gate failed despite the separately passing production graph.
- The scoped SearchView fixture passes all 54 lifecycle cases
  (`a47119b3-gate/remaining-fixtures.log`). The same run passes 29/30 Agent queue
  cases, with the first long-context case timing out while the production host is
  first loaded. Importing that host with the dedicated Agent window fixture moves
  module loading outside per-task deadlines; that case then passes in 1.56s.
  Three other queue cases exceed their one-second request wait in the follow-up
  run (27/30 pass). The complete coverage run retains those assertions and the
  original timeouts; this fixture change does not establish a green Agent gate.

The restart harness now launches the Windows app in a job that survives the first
process exit and contains the replacement. EdgeDriver only attaches. The restore
spec requires a new WebView debugger identity for the same isolated data root,
then checks permission review, explicit resume and Continue, fixed parameters,
result publication and reopening. The complete scenario passed in the standalone
runner proof (`relaunch-runner-proof-20261121-141641/restore-proof.log`) and in the
joint `0cb24742` desktop run using a bundle produced by its authoring spec.
