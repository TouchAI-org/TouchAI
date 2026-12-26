# Miniapp implementation status

Tracks [#229](https://github.com/TouchAI-org/TouchAI/issues/229). Updated 2026-12-26.
#96 is consolidated here and remains closed. #229 remains open.

The product direction is [complete application packages](package-acceptance.md):
one `.miniapp` file is imported or exported as a complete HTML application, users
manage installed applications instead of editing source in Settings, and guest
pages can use compiled TouchAI UI primitives through the restricted host contract.

## Current checkpoint (2026-12-26)

The task branch is `229-miniapp-core-rebased`, rebased onto the current
`origin/main` at `ceec8b9d517e8768f381f65e601c9d20ef14470a`. The implementation
commit is `d1fbf18dd`; this checkpoint update is being recorded before the branch
is pushed.

The following checks have run on this checkout:

- Miniapp and Visual Reply focused regression: **429/429 passed** across 58 files.
- E2E shard plan: **29 specs verified across 3 shards**.
- Architecture graph: **2,401 files, 0 violations, 0 runtime cycles**.
- Design-system check: **0 errors, 0 warnings, 0 grandfathered**.
- Desktop production and test TypeScript checks: passed.
- Desktop ESLint: passed with **0 errors** (56 existing warnings).
- Repository Prettier, Rust `cargo fmt --check`, and the desktop production build: passed.
- Targeted CI workflow, E2E-shard and scroll-fade regression: **38/38 passed**.

The full `pnpm test:ci` run was started with the repository defaults and recorded
616 passing tests, while architecture cases exceeded Vitest's default five-second
per-test timeout under concurrent machine load. The targeted rerun of the affected
workflow, shard and design tests passed; no timeout or coverage threshold was
relaxed in source.

The current-head native Cargo test was attempted twice. The default all-targets
run and a serialized low-debug-info retry both compiled the application and then
failed in Windows `link.exe` with `LNK1318: 非意外的 PDB 错误: LIMIT (12)` while
linking test binaries. No Rust assertion or compiler error was reported, but the
native test gate cannot be called passing on this host. Windows WebView2 E2E has
not run because `apps/desktop/.e2e-tools/msedgedriver.exe` is absent. This machine
has about 10 GB free on C: and no configured non-system scratch volume. The linked
Xiaomi-MacBook-Pro checkout reports about 0.5 GB free and severe disk pressure, so
an isolated build and launch cannot be claimed. These are explicit remaining gates,
not passing results inferred from earlier checkpoints below.

## Working copy and scope

Branch: `229-miniapp-core-rebased`, base `ceec8b9d517e8768f381f65e601c9d20ef14470a`.
All work is in the owned `.worktrees/229-miniapp-core-rebased` checkout. The
implementation is committed as `d1fbf18dd`; the branch is not yet merged. The
full first release is not complete.

The [architecture migration](architecture-migration.md) records the ownership and
new-base verification. The checkpoint records below are historical evidence from
earlier commits; they do not replace the current-head gates listed above.
The Windows debug build based on `0cb24742` passed all
18 Miniapp scenarios as one run, including real package import and the complete
backup round trip with automatic relaunch. On `a47119b3`, the latest joint run
passes 17/18: configuration, selected files, authoring and AI lifecycle all pass;
the restore app exits on an invalid Windows clipboard image handle before import.
The full desktop smoke reports 72 passing and 7 failing entries, including hooks.
The migration record preserves both runs and their remaining gates. Checkpoint
evidence below keeps its original scope.

The user's continuation followed the concrete [persistence proposal](persistence-proposal.md).
This is contextual implementation authorization, not an invented literal schema
approval or human review. No SQL tables, indexes or migrations changed. The work
adds file records and a Miniapp reference in existing message parts; these are
persisted format changes. No deletion, pruning or backfill is implemented.
The later continuation followed the concrete
[configuration proposal](configuration-proposal.md); its implementation direction
has the same distinction from a literal schema approval or human review.

## Implemented

| Area | Current behavior | Remaining acceptance |
| --- | --- | --- |
| Contracts | Strict TS/Rust manifest and parameter validation, three independently registered modes, fixed bindings, service versions, bounded JSON and paths | Add future services only alongside native implementations and fixtures |
| Installation | Native single-file `.miniapp` picker, bounded ZIP import, immutable revisions, host UUID, atomic activation/grants, generation CAS, update/rollback, rename/copy/package export and reversible archive | Current package E2E |
| Authoring | Agent guide/list/create/edit/read/save/publish/open maintains complete revisions; Settings source workspace removed; completed Artifact saves an installed disabled app, with retry on the same draft | Current package and Artifact E2E |
| Native execution | Windows WebView2 >=156, synthetic HTTPS package origins, engine Connection-Allowlist, sandbox CSP, exact retained asset bytes, owner/nonce authority | Complete G0, resource/crash/performance and other platforms |
| Search | Owner SearchService and QuickSearch dependency patches applied; main renderer registers one Miniapp provider/action, review form, explicit editor selection, revision revalidation and cancellation; selected cache identities become immutable instance files and fresh document handles | Real mounted/native geometry, IME, mixed-provider E2E |
| Conversation | Database-derived session identity, immutable initial checkpoint, idempotent saved reference/result publication, plain-text history projection, explicit Continue/recovery, targeted pause/revoke, live refresh preserving the open document; history Continue and result publication pass after a native restore; conversation AI cancellation and revocation pass | Release resource acceptance |
| Instance/state | Native instance identity, app/instance JSON CAS storage, immutable revision grants, management list, pause/resume, pin, explicit position capture, opt-in startup restore | Native restoration, multiple displays/DPI and long-running recovery |
| Theme and shared UI | Actual Button/Input/Switch/Badge and Vue runtime compiled from TouchAI sources; shared token/motion styles, bounded mounts, theme updates and disposal inside the guest sandbox | Native shared-control, preference and mixed-DPI acceptance |
| Parameters | Native presets with CAS, fixed fields, exact entry/revision validation and retained incompatible presets; shared explicit picker in Settings and launch review; native save/reopen/select and fixed-parameter conversation flow pass | Native Search preset review acceptance |
| Configuration and extension metadata | Strict namespaced inert metadata, Settings schema/defaults form, native schema-bound overrides with revision/generation CAS, immutable read/subscribe SDK, scoped change events, version-bound defaults and backup/copy/export policy; real imported package, three-surface updates/conflict/revoke and both locales pass | Release resource measurements and complete joint gates |
| Cross-surface opening | Permission-bound `surface.open`, native source/active-revision binding, independent tool/widget instances and explicit host conversation selection; bounded request lifetime and cancellation; existing checkpoint/history commit acknowledgement; native tool → widget → conversation/history Continue passes | Release resource measurements and full three-surface lifecycle matrix |
| External services | Exact-origin HTTPS broker, public DNS validation/address pinning, bounded bodies/concurrency/deadlines, shared app request budget, cancellation and optional native bearer injection | Positive external HTTPS acceptance on a host without benchmark-address DNS; other auth schemes |
| Credentials | Settings-only masked configuration, Windows Credential Manager, actual directory identity/app/revision/origin scope, independent secret CAS and no guest read API; restored/copied directories do not inherit tokens | Other operating systems and native UI acceptance |
| Notifications | Permission-bound guest API, native app title, bounded text and shared per-app rate budget; existing Windows SDK submission | Installed OS display and delivery acceptance |
| Monitoring | Entry-declared HTTPS polling, per-instance Settings opt-in, read-only guest API, bounded native workers/timers/cancellation, shared HTTP/vault/notification budgets, retained readings, transition alerts and backup recovery | Installed sleep/resume, live configured stock/Tibo sources, notification delivery and release resource measurements |
| Files | Permission-bound native picker, immutable document-scoped snapshots, bounded base64 chunk reads, release and native save dialog with no overwrite; Search-selected inputs persist with instance/backup and receive fresh handles on reopen; actual Windows Open/Save As and selected-Search-file import/read/reopen/release E2E pass | Complete joint gates and release resource acceptance |
| AI | Permission-bound request broker, exact prompt/model confirmation, existing task center in a new conversation, final text only, cancellation/rate/deadline limits; native tool, widget and conversation lifetime scenarios pass, including revocation and main-host reload without replay | Release resource acceptance |
| Backup | Versioned `.touchai` ZIP using existing SQLite export/import and installed ZIP library; code/state/inputs/checkpoints/drafts/configuration, validated paths/versions, disabled paused restore, conflict preservation and retry; legacy `.db` retained; the joint desktop run passed native export/import, overlapping database admission, automatic relaunch and resumed interaction | Disk-full/process interruption and peak memory/timing |

The Agent cannot grant permissions or enable an app. Its conversation open uses
trusted execution context, never a session chosen by model arguments. Retrying
an explicit invocation UUID persists one reference. Settings owns grant review.

Mutable preferences are stored separately from immutable instance identity.
Pausing revokes that instance's assets/RPC and rejects state access; other
instances remain usable. Startup scans bounded metadata, restores at most eight
opted-in tool/widget windows once per native process, and does not request focus.
Move/resize/close events coalesce placement writes through one bounded worker.
Registered widget presets are 240 and 320 logical pixels; tools start at 800×600.
Restoration clamps to physical monitor work areas and handles DPI changes.
Multiple-display/DPI geometry still needs desktop acceptance. Rounded widget chrome
has passed the Windows production-runtime probe. Widgets use
a separate opaque host document with permanent move/close controls and a
nonce-bound native bridge; tools retain OS decorations. A widget only becomes
visible after the host header and native clipping are ready. The 240/320 square
includes its 32-pixel host header; guest content uses the remaining height.

Storage transactions serialize inside the process before taking the cross-process
file lock. Guest state, automatic placement and monitoring no longer compete through
spurious `MINIAPP_SCAN_BUSY` errors. Backup retains only the OS lock across async
database export, including when the catalog is initially empty. Window attachment,
open/reopen and resize share eight-call admission and wait up to five seconds for
the lifecycle guard; normal background placement does not immediately reject them.

Archiving atomically disables the app and clears every revision grant, then revokes
its views. Code, presets, instances, state and conversation references remain in
place. Restore preserves identity but never enables execution. Code copy creates
a fresh disabled identity; code export contains neither state nor credentials.
The activation record now has an optional `archived` flag, defaulting to false
when absent. This is a persisted-shape addition, not SQL DDL.

## Native isolation evidence

Earlier diagnostics in [the probe](probes/native-isolation/README.md) demonstrated
that CSP, navigation callbacks, resource filtering and proxy/engine arguments
alone did not prevent navigation/WebRTC egress. Those failures remain valid for
those candidates; they are not the current runtime mechanism.

The subsequent production-source probe used `Connection-Allowlist` on a synthetic
HTTPS origin, sandboxed package documents and WebView2 Chromium 156. The embedded
flow executed its own package module (value 42), while the custom native command
counter stayed zero (the trusted-parent control was one). Its local observers
recorded zero TCP connections, zero HTTP requests and zero UDP packets. Scoped
storage persisted count 1 and reopened as count 2 at generation 2. A separate
independent-window flow persisted count 1; that flow did not separately measure
network isolation. The scratch projects/artifacts are `native-preview-probe`,
`runtime-flow-v1` and `runtime-window-v1` under the verification directory.

These results do not establish all of G0. DNS, custom schemes, file/asset protocols,
all three surfaces, renderer failure/CPU/memory, release P50/P95, theme/focus/DPI,
and macOS/Linux remain unverified. Runtime initialization fails closed on other
platforms or an older Windows engine. No application-wide Tauri capability or
security scope was widened. The production adapter's engine boundary is in
`src-tauri/src/core/miniapp/runtime_windows.rs`.

## Upstream integration

Search: <t3-thread://v2/61b57258-fe2b-4bec-8b0d-74e4c7152b91/0235e7f6-de18-4f90-8dff-ee6de77b6dbc>

Owner baseline: `a36502976473dcec814a1446e21c2075e9696ea8`. The five core files
remain unchanged from the 24,701-byte patch, SHA256
`8b894777534f7d36d75600d45cd971068dd9a78ccb96ebf2ade206beb87ba132`.
QuickSearch wiring (101,944 bytes,
`bb3f1958ac53bf112fa247659011443227321908b139eeae5e658419d53047af`)
and the 39-file dependency patch (185,818 bytes,
`3c1d9345968e6a62e7691182cf63adf537a3fbd2a80e506a158bc17181ce13e9`)
were verified before selective integration. Result primitives, file-reference
history, native file APIs and their tests are included. The owner's Skills-dependent
SearchView/SearchBar patch was not imported; Miniapp integrates those points
against this checkout. Input kinds and selection version are hints, never a grant.
The owner was notified; their uncommitted work is not represented by a new SHA.

Renderer: <t3-thread://v2/8981a2c9-8a43-41ea-9c59-8dd2a4fa7f53/587d52cb-ff27-4e97-a703-0557a4dda542>

Shared frame/theme/iframe/protocol initially came from
`f81e0292268b605f4106a94a8bd295b72a491f7e`. The final renderer integration selectively
adopts `c1a190ffad47bb90cfb939bc653321e9094a0a24`: OpenUIReply, VisualArtifactFrame,
bridge/library, prompt, reply button/chart variants, semantic CSS and tests, plus
the matching component-class registrations in the design lint configuration.
Assistant messages split text into Markdown/OpenUI/artifact segments and keep
persisted Miniapp references behind explicit Continue. Legacy widget HTML renders
through the shared artifact frame; the old global action bridge is removed.
Miniapp retains its complete-document builder and nativeDocument adapter. Unrelated
database/context-compaction work was not imported. Owner status was synchronized;
native joint E2E is still an acceptance gate.

## Verification evidence

Current integrated checkpoint, not an aggregate final-suite claim:

- Real imported selected-file desktop acceptance passes **1/1** in 1m04.7s
  (`search-files-isolated-driver-native.log`) on binary SHA256
  `263A013A3F54A4668E5EA4D95BED98449A953AB2B8B97D68F42D3A30603C5ADD`,
  WebView2 157.0.4341.60, 150% DPI. It selects only `report.txt`, excludes query
  text and the other file, reads original UTF-8 bytes, replaces the source, reopens
  the immutable saved input, and verifies release returns `FILE_UNAVAILABLE`.
  Native no-follow validation correctly rejected the earlier junction-based test
  profile. The runner now uses its existing physical-runtime-root override.
- A local proxy occupied the default driver port. Configurable distinct driver
  ports retain defaults and reject invalid/conflicting values: **21/21** regression
  cases pass after seven new cases first failed. Restore reattachment uses the
  same configured native port. The independent service was not stopped.
- The first new AI lifecycle run stalled before its tests: the visual service's
  device-scale query and setup's WebView switch ran concurrently in WDIO `before`
  hooks. Setup now waits until `beforeSuite`, after service initialization; the
  next run reaches actual imported-widget interactions. Full acceptance continues.
- The next combined configuration group passed its initial import/configure/open
  case but failed waiting for tool-to-widget completion; the following conflict
  case could not proceed. `miniapp-integrated-native-final.log` is **not** a passing
  integrated result. The diagnostic configuration run passes **3/3** in 2m35.9s
  (`configuration-surface-trace.log`), but its extra window switching does not
  establish the cause of the earlier intermittent failure. A clean combined run
  is still required.
- Real imported AI lifecycle checks reproduce a main-host reload defect: the
  provider connection remains open after reload. The same run passes widget
  answer/close/cancel and reveals an obsolete conversation-history test locator
  (`ai-lifecycle-serialized-startup.log`, **1 passed /2 failed**). The locator now
  uses the existing Ctrl+H flow. Page-unload cancellation first fails its frontend
  regression, then passes **7/7** real-task/SQLite host tests. Native host-loss
  cancellation also fails before the fix; both linked AI command tests then pass
  (**2/2**, `ai-native-host-loss-green.log`). The frontend production build passes.
  Fresh packaged desktop acceptance remains under verification; these changes
  are not yet a passing lifecycle E2E.
- The next packaged lifecycle run passes **2/3** in 2m50.1s
  (`ai-lifecycle-host-reload-fixed.log`): widget and conversation final-answer,
  close and revoke paths pass. Reload now closes the provider socket without
  replay, but its SQLite turn remains `streaming` because page destruction cuts
  off the asynchronous cancellation persistence. The new regression reproduces
  that exact state, then **20/20** host/output/rollback cases pass after handing
  both status writes to one native-owned transaction. The existing database batch
  command gains an optional `atomic` flag; absent/false preserves its prior
  independent-query behavior. Drizzle still defines the statements and SQLx owns
  commit/rollback. No schema, migration or scope changes are made. Native rollback
  first fails on the partial write, then database/AI commands pass **10/10**
  (`ai-unload-atomic-native-{red,green}.log`). The broader task/AI regression passes
  **303/303** across 25 files (`ai-host-task-regression.log`). Cancellation queries
  use the turn primary key and existing attempt turn-id index; their read-only
  plans are saved in `ai-unload-cancellation-query-plans.json`.
- Native AI lifecycle now passes **3/3**, 4m22.8s
  (`ai-lifecycle-driver-options.log`) on SHA256
  `6EA7101142BE1B11ACEB2FD9AAD96FE0900D1DF745EA70CED8DE72BA25DD8905`,
  WebView2 157.0.4341.60 /150% scale. Real imported widget/conversation answer,
  source close, grant revoke and standalone host reload all verify provider socket
  closure and durable cancellation without replay. Reload preserves the source
  window and delivers `AI_CANCELLED`. This group is registered in the base suite.
- The preceding run stopped before any scenario because EdgeDriver's environment
  replaced the browser arguments/profile: even its first device-scale query hung
  (`ai-lifecycle-durable-unload.log`). The owned process command line and Chromium
  GPU errors are preserved in `durable-unload-startup-failure`. Tauri-driver 2.1.0
  source and Microsoft's capability contract confirm `webviewOptions` owns those
  settings. Passing the existing flags/profile through that field makes the same
  binary pass the lifecycle group. The runner now uses that contract and the
  already-installed MIT `string-argv` 0.3.2 parser for quoted overrides; it is an
  explicit development dependency. No production browser arguments change.
- Full frontend coverage completes in 5,162.37s with **8,045 passed /2 failed**
  across **643 passed /2 failed files**, plus one worker-startup timeout before
  QuickSearch layout tests could run (`final-full-coverage.log`). Both failed
  cold-import tests have focused passing setup fixes (registry **13/13**,
  runtime-mode **2/2**). No timeout or threshold changed. Reported global coverage
  is statements **91.10%**, branches **84.70%**, functions **90.53%**, lines
  **92.15%**; this is not a passing full test gate.
  The corrected registry/runtime-mode tests and the missing layout worker's file
  subsequently pass together **39/39** (`coverage-last-failures-current.log`).
- Patch coverage initially fails at **81.37%** when all untracked source is
  included. Seven unused source files from the older upstream integration have
  no consumers: the old `stores/setting` directory and QuickSearch's former local
  highlight helper. Current code already uses `SettingsService/domain` and
  `utils/searchHighlight`. Their bytes and SHA256 hashes are archived in
  `obsolete-integration-source` before removing the accidental copies. Reusing
  the existing coverage report measures **90.88%** (2,721/2,994 changed lines) with
  every remaining untracked source included. Final current-source coverage still
  requires a fresh complete run.

- Background database restore admission has deterministic failing/passing native
  evidence and packaged desktop overlap evidence:
  `restore-admission-{red,green}.log` and
  `restore-concurrent-native-{red,green}.log`. Transactions retain read admission;
  restore obtains exclusive admission with a five-second deadline. Legacy import
  is async. This resolves the reproduced overlap cause; post-relaunch interaction
  remains a separate desktop acceptance scenario.
- Configuration production-core tests pass **140/140** at the expanded checkpoint
  (`configuration-expanded-core.log`). The subsequent revision-defaults test and
  existing configuration cases pass **3/3** (`configuration-defaults-green.log`);
  the total core suite now contains 141 tests and has not yet run as a whole.
  The tests cover explicit overrides, schema ordering, retained revisions,
  incomplete new defaults, future records, revocation and backup/copy/export.
- The integrated full frontend run completed with **8,040 passed /15 failed** in
  643 files (`integrated-all-unit.log`). Follow-up fixes restore widget tool
  registration, track OpenUI streaming props, correct the guest subscription
  reentrant initial-delivery race, and move full visual syntax to the existing
  on-demand authoring guide. The always-present discovery prompt is under 128
  estimated tokens; the guide is under 2,048. No timeout or threshold was raised.
- Focused integration checks pass **75/75** in five files
  (`integration-guide-lifecycle-green.log`); after lazy guide loading, all skills
  and guide budget tests pass **40/40** (`visual-guide-lazy-green.log`). Markdown
  copy behavior passes **9/9** after moving its cold import to module setup.
  Search empty-panel expectations follow the integrated search contract, and
  history cleanup assertions now identify their owned event subscriptions.
  These focused results do not replace the required full-suite rerun.
- The private OpenUI dependency had a second Vue peer instance; its private
  junction now resolves the already-installed shared Vue/Zod peers. Shared
  dependencies were not changed. Source/test typechecks and scoped lint passed
  at their recorded checkpoints; final joint checks are pending.
- The final integrated frontend build and packaged debug build pass. Binary hash,
  base and matching WebView2 driver version are recorded in
  `integrated-e2e-build.json`. The first configuration desktop run stopped in
  Settings font verification before package import
  (`configuration-desktop-first.log`); this is not extension acceptance.
- The real folder picker exposed missing Windows known folders in the isolated
  test profile. Provisioning Desktop/Documents/Downloads and refreshing Explorer's
  replaced accessibility tree allows actual import/install/configuration save and
  grant review. Settings font verification now waits for the real loaded face
  before comparing glyphs. Neither check substitutes the font or picker.
- The parameterized Search launch E2E found a real cancellation loop: disabling
  Tiptap for launch review emitted a content update, invalidating the captured
  input and cancelling its own pending review. `setEditable` now suppresses that
  synthetic content event during initial setup and disabled-state changes.
  The regression first failed on the extra input version
  (`launch-review-editor-red.log`); search-input, file-reference and host-lifecycle
  checks then pass **49/49** (`launch-review-editor-green.log`). The rebuilt desktop
  passes the parameterized launch as part of the following configuration run.
- Real configuration package E2E passes **3/3**, 1m19.8s, on WebView2
  **157.0.4341.60**, 150% scale (`configuration-desktop-review-fixed.log`). Actual
  folder import, inert metadata preservation, Settings save/grants, Search review,
  tool→widget→selected-conversation opening, one update per generation, retained
  forms/fixed inputs, second-editor conflict/reload and disable cleanup all pass.
  Both locales at minimum/default Settings dimensions have native screenshots.
  This functional run uses existing E2E flags, not production-isolation settings.

- Native restore now passes its complete automatic-relaunch scenario **1/1**,
  1m09.7s (`restore-relaunch-native-driver.log`). The real picker/import drains an
  overlapping database transaction, then independently verified files and SQLite
  survive the application's own restart. The test discovers the replacement
  debugger endpoint from the same profile's `DevToolsActivePort`, requires a new
  browser websocket identity, and attaches directly to the native driver without
  launching another app. Explicit permission review/resume, history Continue,
  fixed CNY 1000/360 parameters, Saved 1→2 publication and reopening Saved 2 pass.
- The real imported selected-files package exposed a host eligibility bug:
  attachment-bearing drafts suppressed launcher results even with an explicitly
  selected file tag (`search-files-native-first.log`). The coordinator now admits
  selected file/image input while retaining model/conversation intent and closes
  results when that selection clears. Its regression failed first
  (`search-selected-files-red.log`), then the four related suites passed **62/62**
  (`search-selected-files-green.log`). Native immutable-file/reopen/release
  acceptance is still running against the rebuilt package.
- Further real-desktop diagnosis found two query lifecycle gaps. A selection
  change could cancel a still-loading query before its result panel opened.
  More fundamentally, the page's post watcher called the nested result component
  with stale `enabled=false` props, so it discarded the only trigger. The native
  trace records that exact call (`search-selection-lifecycle-diagnostic.log`).
  The coordinator now waits for Vue's pending descendant updates and discards
  superseded/disposed synchronizations; selection changes replace pending queries.
  Four related frontend suites pass **70/70**
  (`selected-file-prop-order-final-green.log`). Native file acceptance remains
  pending until the rebuilt desktop passes the original scenario.
- Full native `cargo test --all-targets --locked --offline -j 2` passes with one
  test thread (`integrated-all-native.log`): **1,090 library tests passed, 6 ignored**,
  and all integration targets passed. The disk-pressure attempt is separately
  retained in `native-disk-pressure.log` and is not counted as a successful run.
- The earlier full frontend coverage run found test setup defects: the first
  Markdown behavior test included cold module compilation in its deadline, and
  the missing-diff test omitted its Git resolution boundary and reached a real
  network fetch. The first adaptive MCP timeout case also imported its manager
  after fake timers started. Setup now imports those modules before test execution
  and explicitly injects Git resolution. Focused checks pass **49/49** and
  **16/16** (`integrated-harness-green.log`, `adaptive-timeout-setup-green.log`).
  The obsolete failing full run was stopped with its evidence retained. The new
  run enables reporting even on failure and found another cold import in the
  tool-registry suite; its setup is now corrected. Assertions, deadlines and
  coverage floors are unchanged. A final clean full-suite result is pending.
- Rust coverage tooling is installed and the all-target instrumented build ran.
  The first attempt failed linking a PDB during disk pressure. Lossless NTFS
  compression of owned outputs allowed compilation to finish; the next run passed
  **1,090 library tests** but stopped at two five-second PowerShell command tests
  (`integrated-rust-coverage-compressed.log`). An independent one-line PowerShell
  process took 8.8 seconds while this host was saturated. This is a failed gate,
  not a coverage pass; limits remain unchanged and the report is not yet complete.

The following evidence describes earlier source checkpoints:

- AI/restore continuation: the expanded native desktop run reached **9 passed /2
  failed** (`native-ai-restore-e2e.log`). It verified OS rejection with no task or
  provider request, exact prompt/model approval, a separate normal Bash tool
  approval, final-text-only return, retained editor/source form, and a completed
  background SQLite task. Clean-profile restore passed its real picker/import
  UI and independent JSON/SQLite checks (**1/1**); restored apps have no grants,
  are disabled, and their instances are paused with startup restore off. It stops
  at the restart countdown, not a post-relaunch claim.
- Cancellation correctly marked the task cancelled but left its provider SSE
  connection open. The native TCP test reproduced this in `tauri-plugin-http`
  2.5.9; resource removal did not interrupt the pending body read. A local patch
  now serializes reads with the existing Tokio mutex, signals closure with watch
  and drops the response on terminal paths. All **13 plugin tests pass** (five
  response cases and eight existing scope cases), and the focused AI-host/stream
  frontend run passes **11/11**. The earlier host-close claim regression first
  failed before adding immediate native cancellation for a late claim.
- The patch retains upstream license notices, dependency versions, IPC and scope
  policy. Its only upstream production-source changes are response lifecycle and
  embedding the app's existing Windows Common Controls manifest for executable
  tests. The lockfile delta from the preceding Miniapp checkpoint is exactly the
  two registry source/checksum lines for the patched package; earlier lock changes
  remain intact. See the [patch provenance and removal plan](../../apps/desktop/src-tauri/vendor/tauri-plugin-http/TOUCHAI-PATCH.md).
- Actual linked Tauri/SQLite AI, backup and cross-surface command suites pass
  **3/3** after the HTTP patch (`http-ai-linked-commands.log`), including source
  revocation, reference identity across row remapping, database-failure retry and
  conversation commit acknowledgement. This is separate from the plugin's native
  TCP/command tests. Focused E2E lint, formatting and native patch rustfmt pass.
- The conflicting restore preserved tasks, model configuration, app generations
  and grants. The test's final search had retained an explicit model after opening
  AI task history, which intentionally suppresses integrated search. The test now
  clears that selection through normal empty-editor Backspace before searching;
  Search production rules are unchanged. The new packaged debug build passed
  (3m07s). The expanded desktop group then passed **11/11** (4m34s,
  `native-ai-restore-fixed-e2e.log`). The strengthened cancellation case keeps the
  source window open until both socket closure and persisted cancellation are
  observed. Those three AI scenarios passed in the strengthened run, but the
  overall group failed with **9 passed /2 failed**
  (`native-ai-restore-open-source-e2e.log`): cross-surface opening incorrectly
  returned cancellation, and clean-profile database import did not commit.
- The surface failure was a completion/revalidation race: opening finished while
  an asynchronous authority check was in flight, so removal from the pending set
  hid the already-committed result. A deterministic regression first returned
  `SURFACE_CANCELLED` instead of success. The waiter now consumes the settled
  result, retaining original cancellation/timeout codes. The production-core
  suite passes **138/138**, and the actual linked AI/backup/surface command suites
  pass **3/3** (`surface-race-linked-commands.log`). A new packaged debug build
  passed in 3m03s; its SHA256 is
  `7bedf3bcac814f50db82e9e0ac1e0d4c0380b8ca4e946c4384c480025cf0d5bb`.
- In the failed restore profile, disabled Miniapp directories were present but
  SQLite contained no imported sessions or parts. A standalone diagnostic import
  of the same archive subsequently passed **1/1**, which does not explain or
  close the intermittent failure. Native diagnostics now record an allow-listed
  failure stage without paths, SQL or imported contents. The test now captures
  an error toast before its normal three-second expiry instead of reporting only
  a later wait timeout. Debug builds do not enable file logging, so the empty
  earlier native log cannot establish a failure stage.
- The updated packaged desktop group passes **11/11** in **5m16s**
  (`native-ai-surface-race-e2e.log`): authoring/cross-surface/AI/conflict **10/10**
  in 4m34.3s, and clean-profile restore **1/1** in 24.8s. It retains the stricter
  source-kept-open cancellation assertions. This verifies the surface fix in
  the real desktop; the earlier unexplained restore failure remains open. After
  adding immediate error-toast capture, the isolated restore run passes **1/1**
  in 27s (`native-restore-toast-diagnostic-e2e.log`); no diagnostic failure stage
  was observed in that successful run.

- Cross-surface continuation: `surface.open` and cancellation are implemented in
  the guest/native/main-host adapters. Native resolves the caller's own active
  app revision and registered entry; tools/widgets receive new instances and
  conversations require an explicit host target selection. Only the existing
  durable history/checkpoint contract acknowledges conversation success. No
  state, file handles, source conversation or background preferences transfer
  implicitly. Requests are bounded to one globally, three per app per minute,
  with a three-minute deadline and source revocation checks.
- Its expanded frontend run passes **349/349 in 36 files**; the subsequent
  form-replacement and host-close regression run passes **13/13**. Source/test
  types and focused format/lint pass. The production-core checkpoint passes
  **136/136**; after adding old-revision/revoked-permission behavior, all four
  surface-core cases pass. The actual linked Tauri/SQLite surface command test
  passes, including a committed reference, wrong-session rejection and source
  close. Native cross-surface desktop acceptance passes with the previous flows:
  **6/6**, 2m44.3s, WebView2 156.0.4314.58 at 150% scale, packaged debug binary;
  log `native-surface-final-e2e.log`. The independent widget starts at state zero;
  explicit conversation selection persists a reference whose history Continue
  also starts at zero. The tests first
  failed on missing SDK/RPC, stale review parameters and a late claim after host
  disposal; none was hidden by weakening the assertions.

- After synchronizing native keyboard input with the filename control, the five
  Miniapp desktop scenarios pass again (**5/5**, 2m19.8s;
  `native-management-queued-input-e2e.log`). The complete desktop run stopped in
  its earlier group with **42 passing /2 failing** conversation-scroll assertions
  before executing Miniapp. Its log is `desktop-smoke-final-miniapp.log`; the
  previous original group had passed, so this is unresolved intermittent behavior,
  not a passing final desktop gate. Focused E2E format/lint passes.

- Latest native management run: **5/5 desktop E2E scenarios pass** in 2m0.5s
  (WebView2 **156.0.4314.58**, 150% scale, isolated real profile; packaged debug
  app). It includes actual Open/Save As dialogs and exact Chinese UTF-8 read/export
  bytes; original-instance count 0→1→2; metadata updates without losing input;
  Artifact conversion; saved preset reload; fixed-parameter conversation/results;
  publishing an edit as 1.1, renewed grant review, Search execution of changed code,
  rollback to 1.0 and original-instance count 2→3; native Data Management export.
  An independent .NET ZIP reader verifies the exported database, both tool revisions,
  saved counts, fixed preset, checkpoint and result. Log:
  `native-management-keyboard-e2e.log` in the verification directory. These are
  functional checks with the existing E2E browser flags, not isolation or release
  performance evidence. Native restore UI and task approval remain separate gates.
- The OS helper validates the exact test executable, dialog process/title and
  control ancestry before interaction. This host omits standard Win32 UIA patterns;
  the helper navigates the real dialog and uses verified keyboard focus for filename
  entry. The failing check caught direct text messages changing the visible edit
  without changing the Save As internal filename; keyboard input fixes the test.
  No production file permissions, path checks, Tauri scopes or CSP changed.
- The isolated Markdown inline-copy run still fails **2/9 tests** during initial
  dynamic import (7 pass; 16.27s). No timeout or assertion was relaxed. The existing
  full PR/coverage gate remains unresolved; this is not a successful rerun.

- Theme/authoring continuation: the **382/382 frontend tests in 49 files** pass,
  including Miniapp services, UI, guest, shared frame, search analytics and actual
  SQLite integration. Source/test types and focused ESLint pass. The complete
  production-core harness passes **133/133** (31.68s; not performance evidence).
  Actual linked Tauri theme/window/lifecycle suites pass **3/3** after the new
  metadata request first failed with `INVALID_PARAMS`. The first frontend theme
  run failed on the missing SDK/hook; its focused green run passed **64/64**.
- Fresh production frontend build **passed** (3m33s), followed by the packaged
  debug app **passed** (2m54s). The native E2E test is registered in the desktop
  suite and skips unsupported platforms. The Windows-specific source uses the
  real app, native IPC, SQLite and accessibility controls; no Miniapp IPC is mocked.
- On WebView2 **156.0.4314.58 /150% scale**, all **three native E2E scenarios pass**:
  create/save/isolated preview/publish/review permissions/search/tool state 0→1,
  reopen 1→2 and live host metadata change preserving current input; completed
  Artifact→unprivileged conversation draft in Settings; publish that draft with
  explicit grants, reject a fixed-parameter override, select a real conversation,
  insert via Settings, open it through history, Continue, publish a result without
  replacing the form, close and Continue at saved state. Only the empty SQLite
  session is seeded in the third scenario. Screenshots are in `e2e-runtime/miniapps`.
  These automation settings include the existing E2E browser arguments, so this
  run is functional evidence and does not replace the production isolation probe.
- The native window failure in the earlier E2E profile is fixed: dynamically
  created Miniapp WebViews now receive the same E2E environment options as main
  and Settings. The prior OS accessibility failure came from calling SetFocus on
  the top-level container; invoking its accessible controls passes.
- Both search analytics regressions now pass (**11/11**). The empty-result case
  follows the integrated search's visible empty panel. The surface failure was a
  `DataCloneError`: E2E fixture `ref` wrapped file/action payloads in Vue proxies.
  The fixture now remains plain data. The five owner SearchService files are unchanged.
- Windows patch-coverage path fixtures pass **9/9** with `TEMP/TMP` obtained from
  `fs.realpathSync.native`. Git reports the actual directory as `.../touchai/...`,
  while the supplied path used `.../TouchAI/...`; the strict report matcher treated
  them as different roots. The earlier short-path-only hypothesis was incomplete.
  No coverage script, timeout or threshold changed. This is a fixture result,
  not a passing full coverage or patch-coverage gate. Markdown inline-copy setup
  and the existing native shell tests still need a complete passing run.

- Monitor continuation: complete production-core harness **126 passed** (83.83s
  under shared host load), including Unicode manifest parity, typed reset data,
  cancellation/capacity, damaged-record recovery, backup with disabled monitoring
  and shared foreground/background HTTP budgets. Actual linked Tauri monitor,
  backup, authority and network suites **9 passed /4 files**. The monitor command
  case starts the actual background worker with no attached view, exhausts the
  real shared rate budget before network transport, verifies the saved failure
  and active task, then disables/cancels it. No live DNS is required for that case.
- Monitor Settings/service/guest/manifest checks **103 passed /4 files**, plus
  **3 passed** example behaviors. The importable two-entry stock/reset package
  registers all three modes and does not invent live data or a Tibo endpoint.
  The Unicode pointer case failed on Rust's UTF-8 byte count before matching the
  existing Zod/JSON-Schema codepoint contract. Wrong reset response types now
  fail validation rather than rearming an alert. A corrupted monitor record no
  longer hides the underlying manageable instance.
- Changed frontend format/lint: **192 formatted /178 linted /0 errors**. The
  earlier complete desktop check passed before monitor integration. The expanded
  check found the new MONITOR_UNAVAILABLE code missing from the TS error union;
  after adding it, the **complete desktop check passed**: source/test types,
  ESLint (0 errors/46 warnings), Prettier, rustfmt and native all-targets check
  (2m49s). The subsequently added visual story passed its separate source
  type/lint/format check. The complete focused Miniapp frontend run then passed
  **300/300 tests**. Chinese/English monitoring before/after screenshots at
  **656/856 content pixels** are saved in the verification directory; switching
  off showed the off state while retaining the last success. These are actual
  browser component checks with mocked IPC, not full native Settings screenshots.

- Widget-shell continuation: its owner/nonce/core
  tests passed **2/2** after failing on the missing shell contract. The initial
  shell/runtime/instance frontend run passed **14/14**; the subsequent authenticated
  guest-error test failed before the shell displayed a localized recoverable error,
  then all **5 shell tests passed**. The expanded Miniapp frontend run passed
  **305/305**, and the complete production core harness **128/128** (31.29s;
  not a performance claim). Native lib/tests check and source lint/types
  passed at the initial shell checkpoint.
- The production-runtime Windows widget probe now passes on WebView2
  **156.0.4314.58 /150% scale**. It verifies the 32px header, 240×208 and 320×288
  guest viewports, UTF-8 HTML without a meta charset, opaque guest isolation,
  forged close rejection, 16-logical-pixel keyboard movement, Chinese text entry,
  same form/document through theme and resize, top-level native rounded region,
  actual host close, opt-in restore rejection, and explicit reopen at saved size
  with persisted count 2. Screenshots/report are in `native-window-serialized`
  under the verification directory. The [reproducible executable](probes/window-runtime/README.md)
  links the actual app library and lockfile. Its debug startup timing is not a
  performance result, and engine text insertion is not an IME composition test.
  CapturePreview images show content; GetWindowRgn independently checks clipping.
- Native testing found and fixed three storage/lifecycle races. Concurrent state
  and placement first failed with busy/generation errors, then the **complete
  core 129/129** passed. The empty-catalog backup case first admitted an import
  during export; after fixing its missing barrier, **16 management cases passed**.
  Deterministic background-placement/native-window testing first returned
  `MINIAPP_BUSY`; the linked backup/window/lifecycle suites then passed **3/3**.
  The extended lifecycle test also passes eight-call admission and cancellation
  recovery. The probe's final input callback can be destroyed by a successful
  close, so it records that error and requires actual native window removal.
  The earlier four linked authority/window/network/monitor suites passed **9/9**
  at their preceding checkpoint.
- Complete production-core harness after the backup and lifecycle changes:
  **131/131 passed** (31.52s; not a performance measurement).
- The complete frontend coverage attempt finished with **6,468 passed /5 failed**
  across 542 test files. Failures were two Windows patch-coverage path fixtures,
  Markdown inline-copy setup, and two search analytics cases. No final coverage
  report was produced because the tests failed; coverage floors and patch coverage
  are not verified. The empty-result analytics expectation is now aligned with the
  integrated search's visible empty panel; its targeted run passes. The remaining
  surface test is now fixed and verified as described above.
- Actual native `cargo test --all-targets` reached **905 passed /3 failed** in the
  library. The three failures are the existing PowerShell stream/no-stream/failing
  channel tests (`response.success` was false). Cargo stopped before integration
  targets; this is not a passing complete native gate.
- Fresh frontend production and packaged debug builds passed at the widget
  checkpoint. Native Settings creation, saved-source preview, publication and
  permission review execute successfully with matching signed Edge Driver156.
  Search found the published contribution, but window creation initially returned
  `RUNTIME_UNAVAILABLE` in the automation profile. Dynamic-window E2E environment
  options now match main/Settings; the rebuilt native flows pass as described above.
- Artifact conversion's missing action first failed its mixed-reply regression.
  The first focused conversion/shared-frame run passed **10/10**; the subsequent
  three-surface conversion and search-analytics run passed **18** with the existing
  search-surface case still failing. Conversion saves sanitized source through the
  existing draft contract, never iframe state, and does not publish or grant rights.

- Earlier complete production-core harness: **119 passed** (59.22s under concurrent
  frontend checks). Includes backup empty-catalog recovery, parameter consistency,
  original selected-file bytes across restore, AI claim/approval/cancel/deadline,
  Windows vault copy isolation and geometry. It excludes the Tauri adapter and is
  not a performance measurement.
- Actual linked Tauri AI/widget command suites **2 passed**. Actual SQLite backup
  and Search-input command suites **2 passed** (5.61s/1.04s): row-ID remapping,
  original reference/result identity, cache tamper rejection, no published instance
  on failure and fresh document handles on reopen. The later database-failure/retry
  extension also passed (21.12s under host load): invalid SQLite leaves existing
  sessions and disabled applications intact; retrying the valid bundle succeeds.
- Backup/i18n/manifest/authoring/real-task AI tests **92 passed** in 5 files.
  Search-input/runtime/host tests **13 passed** in 4 files, then launch/search/input
  tests **28 passed** in 3 files. The file-only search test first reproduced explicit
  `undefined` text rejected at the JSON boundary; the Miniapp adapter now omits that
  absent field without changing the owner's SearchService files.
- Latest changed-frontend formatting **190 files**, ESLint **176 files / 0 errors**.
  Source `vue-tsc` passed after Search input wiring. Test `vue-tsc` found one implicit
  test callback parameter; it is now typed. The full `pnpm test:pr` attempt stopped
  at repository CI: **361 passed / 5 timed out** in shell-spawning tests (5s limit).
  A serialized run after native compilation ended had **363 passed / 3 failures**,
  each taking 5.52–6.09s in `ci-required-gates.test.ts`. No timeout, coverage floor
  or source check was relaxed. Desktop checks continue independently; the full
  PR gate remains failed and later coverage/site stages did not run.

- Earlier complete native core harness: **96 passed**, including real loopback HTTP,
  chunked-response limits, timeout socket release, OS credential persistence,
  secret scope/CAS, presets and archive recovery (15.50s). It imports production
  Miniapp sources, but does not include the Tauri window adapter.
- Fully linked actual Tauri command suites: **9 passed** after credentials,
  archive and HTTP wiring; build 6m29s. These verify owner/origin/preview/revocation
  and masked credential IPC, not actual OS notification delivery.
- Archive UI/service and real SQLite Agent integration: **13 passed** in 3 suites.
  Credential service/UI: **3 passed** in 2 suites. Source and test `vue-tsc` passed
  after the archive/credential additions.
- Manifest/authoring/Agent/document: **94 passed** in 4 suites after the network
  contract expansion. OpenUI/prompt/Agent integration: **57 passed** in 12 suites.
- Notification text/rate-budget core tests: **2 passed**. The fully linked native
  network/notification-permission command test passed after the Windows adapter
  addition (build 2m39s). Guest/document/reply-button checks: **19 passed**.
- After file support: complete native core harness **104 passed** (13.43s),
  including snapshot consistency, chunk bounds, link rejection, export bytes,
  no overwrite, handle ownership and capacity recovery. Fully linked file and
  network/permission command suites **2 passed** (build 2m42s). Guest/manifest/
  authoring **90 passed** in 3 files; the two new guest file scenarios first failed
  on the absent API and passed after implementation.
- Full desktop ESLint: **0 errors /46 warnings**; source and test `vue-tsc` passed
  before file support. New file changes still require final format/lint/type checks.
- Result publication: native durable/idempotent/recovery/capacity tests **3 passed**;
  actual linked Tauri authoring/result/file/network suites **4 passed** (build
  3m29s). Frontend result/SQLite/history/rendering/guest/conversation tests
  **73 passed** in 5 files. The refreshed-history test failed before preserving
  equal immutable references. A test-only `Array.at` compatibility error was
  found by test typecheck and corrected without changing the compiler target.
- Existing-query probe used real migrations and 100 sessions / 100,000 messages /
  5,000 Miniapp parts. The session-first query uses existing indexes and preserves
  the behavior/idempotency tests. This is a SQLite microbenchmark, not native
  release performance or a memory result; no index/schema was added.

The following runs describe earlier source checkpoints:

- Source and test `vue-tsc` both passed after the instance readonly type fix.
- Full app `cargo check --lib --tests --locked --offline -j 2` passed after
  native restoration/instance commands (1m16s).
- Agent opening, authoring and instance UI: 6 tests in 3 files passed (47.08s).
- Agent actual BuiltInToolService/SQLite flow and keyboard review: 7 tests in
  2 files passed (52.46s). The first focus regression failed before the fix;
  the first Agent-open test failed before adding the operation.
- Instance native core: 17 tests passed (2.23s), including paused state, CAS,
  restoration selection, corrupt records, retained revision grants and checkpoints.
- Attachment native core: 7 tests passed (0.20s), including targeted per-instance
  revocation, cross-owner rejection, stale lifecycle epochs and capacity.
- Instance service/UI, conversation pause and search-host lifecycle: 12 tests
  in 4 files passed (62.12s).
- Search selection, review, launcher and upstream shared search: 14 tests in
  5 files passed before adding restoration. Real Tiptap selection excludes
  unselected attachments and model tokens.
- Two fully linked Tauri command tests passed after extending instance/restore
  coverage (1.11s): real session ownership, transplanted references, preference
  CAS, conversation window rejection and external-origin denial.

Earlier inspection/import/rendering runs established 236 frontend tests/17 suites,
41 native core tests, six command-only Tauri tests, ten Edge Settings flows and
five renderer flows. They describe earlier source checkpoints. Component browser
flows mocked only IPC, including picker results; they were not native desktop E2E.
Earlier focused lint/format checks passed then; formatting and the full required
gates must be rerun on the expanded current diff.

The full `pnpm test:pr` gate has not passed; coverage, complete desktop regression,
release performance and macOS/Linux verification remain incomplete. No threshold was lowered. The machine
has only C:; heavy output is outside the checkout at
`C:/Users/Administrator/AppData/Local/TouchAI/verification/229-miniapp`.
The private Cargo cache avoids another session evicting shared build output.
This remains a documented exception to the non-system scratch-drive rule.

The production HTTP resolver rejected the unauthenticated GitHub rate-limit smoke
request because this host resolves it into `198.18.0.0/15` and `2001:2::/48`
benchmark ranges. The policy remains unchanged. Loopback transport tests prove
the HTTP mechanics; this failed external smoke is not positive external API
acceptance. OS DNS work retains its two-slot permit until the resolver returns,
even after caller timeout, since an OS lookup cannot be force-cancelled.

## Remaining first-release work

- Live configured stock/Tibo source acceptance, native monitoring sleep/resume,
  Search attachment/external-service/notification acceptance and additional
  credential schemes/platforms. Scheduling and configurable package examples
  are implemented; no fixture is represented as a live integration.
- Verify process interruption, disk-full recovery and release memory/timing. The
  joint Windows run covers automatic relaunch, resumed interaction and AI cancellation
  from a tool, widget and conversation, including while the main host reloads.
- Automatic placement across multiple monitors/DPI, preference-UI theme acceptance,
  performance/resource budgets and complete native three-surface coverage.
- Complete joint gates and release resource acceptance of Settings configuration
  and namespaced extension metadata; their real imported-package desktop scenarios
  pass **3/3**. Their implemented contract and evidence requirements are
  in [the configuration proposal](configuration-proposal.md). This new persisted
  shape is not treated as part of the earlier persistence authorization.
  Cross-surface SDK opening and native handoff acceptance
  pass. Irreversible uninstall/data deletion
  stays outside the documented persistence continuation; reversible archive is implemented.
- Complete final source/test/lint/format/coverage checks and native joint integration.

Stock/tibo integrations must preserve source timestamps, stale/error states and
credential secrecy. A reset countdown alone must never claim server confirmation.
Unimplemented services are not advertised in `host.v1.json`; declared permission
names alone do not implement an SDK or authorize direct browser network access.

## AI assistance disclosure

- Models: `api666-zzzcoding/gpt-6-astra`, `remote-magpie/imported-5/gpt-6-astra`,
  and `remote-magpie/api/gpt-6.1-sol`, via the T3 Code / Codex harness.
- Tools: PowerShell, GitHub CLI, Node, Vitest, vue-tsc, ESLint, Prettier, Cargo/Rust;
  earlier BrowserAct/Playwright and user-authorized T3 thread coordination.
- Scope: issue consolidation/research, Miniapp contracts, native package/runtime/
  persistence/commands, Agent and search integration, conversation references,
  Settings authoring/management, shared renderer integration, tests and documentation.
- User review status: not reviewed; reviewer pending.
- Boundary impact: native subject/grant checks, isolated HTML transport, file formats
  and additive message-part references. No SQL DDL/migrations or global scope widening.
