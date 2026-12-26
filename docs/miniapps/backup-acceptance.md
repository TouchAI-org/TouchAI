# Miniapp and conversation backup (#229)

The existing `.db` backup stays readable and available. A `.touchai` ZIP bundle
adds the existing database snapshot and a bounded Miniapp directory snapshot.
Use the installed `zip`, `tempfile`, `cap-std` and existing package validators;
do not introduce another database export or SQL merge implementation.

- Given installed apps and saved conversations, export includes immutable code,
  app/instance state, immutable selected-file inputs, presets, initial checkpoints,
  results and saved drafts.
  Import sources and unfinished staging are omitted. Package code never runs.
  Existing database export still owns its transactionally consistent SQLite copy.
- Given apps edited and used through the native desktop, selecting Export in
  Data Management and choosing a new `.touchai` destination in the real Save As
  dialog produces a readable archive containing both code revisions, the saved
  instance values, fixed-parameter preset, conversation checkpoint/result and the
  database. The OS picker and export command are not mocked.
- A native management lock covers the file snapshot and database export, keeping
  checkpoint identities valid. Database row IDs may change on merge; app UUIDs,
  instance UUIDs, invocation UUIDs and checkpoint UUIDs remain stable.
- Given a retained export snapshot, writes to its source return a bounded busy
  response, while another data root remains writable. Dropping the snapshot
  allows source writes again. The process mutex ends with each synchronous file
  transaction; only the source OS file lock survives across async database export.
- Given the first backup before any Miniapp is installed, importing an application
  during database export is also blocked. Otherwise the database could capture a
  new conversation reference whose package is absent from the file snapshot.
- Restoring strips enabled state and all active/retained grants. It turns off
  startup restoration and pauses saved instances. Tokens are absent from the
  archive and native credential keys bind the destination directory identity,
  so a same-machine restore cannot inherit the old installation's credentials.
- Validate archive bounds, paths, duplicate/case-colliding entries, file types,
  package hashes and record versions before publishing any app. Links, traversal,
  malformed archives and missing revisions fail without overwriting local data.
- An installation with no Miniapps can still export and restore a complete bundle.
  Saved entry, mode, parameters and fixed bindings must match their immutable
  revision. Conversation checkpoints must have the same instance and data schema.
- Restoring an app with an existing different identity directory returns
  `BACKUP_CONFLICT`. An identical, already-restored directory can be reused for
  a retry; newer local state, grants or edits never get overwritten.
- Given the desktop has newer Miniapp instances and model tasks than an earlier
  exported bundle, when the user selects that bundle through the actual Import
  dialog, then Settings explains the conflict without restarting, rewriting the
  current app's grants/state or dropping newer conversations/model configuration.
  After leaving the current conversation/model selection through normal controls,
  the user can find and reopen the installed tool with its latest saved value.
- Given a fresh isolated desktop profile, when the user selects the complete
  bundle in Data Management and the native Open dialog, then import reaches its
  normal restart countdown. An independent read of the actual destination finds
  the saved revisions/state/checkpoint/result and conversation references, with
  apps disabled, grants cleared and instances paused. This verifies the restore
  transaction/UI. The strengthened scenario then reattaches after automatic
  relaunch and verifies normal interaction in the same restored profile.
- Publish validated disabled directories before merging the database. If SQLite
  import fails, keep those directories and report `BACKUP_DATABASE_FAILED`.
  Retrying the same bundle reuses identical directories. An interruption cannot
  enable an app or create references to files that have not been published. No
  automatic deletion or destructive rollback is part of recovery.
- Given a completed native import, when its normal countdown relaunches TouchAI,
  the test reattaches to the new WebView process in the same isolated profile.
  A Windows job owned by the test keeps the replacement alive and contains it for
  cleanup. EdgeDriver attaches without launching the app. The test reads the
  assigned debugger port from the isolated profile and requires a new browser
  websocket identity before reattaching.
  Restored apps remain disabled. After explicit permission review and instance
  resume in Settings, the original conversation opens only on Continue, retains
  fixed parameters and saved state, and can publish another durable result.
- Given a normal background database transaction is finishing when restore starts,
  import waits for that transaction and then merges once. New database operations
  wait until the merge finishes; a short-lived background read or metadata update
  must not leave a file-only restore. An abandoned transaction reaches the bounded
  admission deadline, preserves local data, and leaves later operations usable.
- Export uses a new file and refuses an existing target. Cancellation changes
  nothing. File size is bounded to 1 GiB for SQLite, 256 MiB Miniapp content,
  32,768 entries and 24 directory levels. Import checks decompressed bytes as well
  as archive metadata. Existing `.db` import is unchanged and does not carry apps.

The bundle is a new versioned interchange format, not a SQL migration. It contains
the same database data as existing backups; Miniapp vault entries are excluded.
The actual Tauri/SQLite restore test passes with changed message-part row IDs,
unchanged reference identities and recoverable results. Empty-catalog restore,
conflicts and selected-input recovery have native core coverage. Packaged-debug
export UI and independent archive-content verification now pass on Windows.
Clean-profile native restore UI and independent destination verification have
passed. A later failed overlap left disabled application files with no imported
sessions. Deterministic native and desktop tests reproduced the database admission
race: background transactions could remain active while import attempted its
exclusive database work. Database operations now retain read admission; import
drains them before acquiring exclusive admission, with a five-second deadline
for abandoned transactions. Both `.touchai` and legacy `.db` paths use the async
admission contract. Failing/passing evidence is recorded in
`restore-admission-{red,green}.log` and
`restore-concurrent-native-{red,green}.log`.

Native diagnostics record only an allow-listed failure stage. The desktop test
captures error toasts before their three-second expiry and retains failed-page
screenshots. The updated independent runner passed the complete restart scenario
against the earlier binary in 1m03.6s (`relaunch-runner-proof-20261121-141641/restore-proof.log`).
The joint `0cb24742` Windows run passed the same scenario in 1m01.5s with a new
bundle produced by its authoring spec (`current-miniapp-joint-20261121-143534/e2e.log`).
Explicit grant review and resume, original fixed parameters, history Continue,
durable Saved 1→2 publication and reopening Saved 2 all passed. The
[migration record](architecture-migration.md) tracks later builds. Disk-full/process
interruption and release memory/timing remain gates.

On `a47119b3`, the authoring and native export scenarios pass again in
`current-miniapp-joint-20261121-165717`. Its subsequent restore app exits during
the initial clipboard snapshot with `Get image error, code = OSError(6)`; it never
reaches Settings or the import command. This run retains its real exported bundle
and 17 successful Miniapp scenarios, but does not verify restore on the new base.
The initial startup failure must remain visible alongside the earlier successful
round trip.

The installed ZIP library parses and decodes the archive. A fixed 42-byte footer
gate constrains the writer's no-comment, non-ZIP64 format before library parsing:
the current library allocates central-directory entries before exposing an entry
limit. This small preallocation guard does not replace the ZIP decoder. Export
and comparison inventories are bounded to 256 MiB; their peak memory still needs
measurement on a representative backup.
