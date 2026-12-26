# Proposed persistent contract for #229

Status: implementation authorized by the user's continuation after this concrete
proposal was presented (2026-11-10). This records the conversational context, not
a separate literal schema-approval statement or human review of the code. Human
review remains pending. Installation, grants, drafts, immutable revisions,
instances/state/preferences/checkpoints, parameter presets, reversible archive and
conversation references and complete backup bundles are implemented locally.
File/data deletion is not implemented. This page records the concrete
formats in use, superseding the early illustrative field names.

The governing rule in [product-rules.md](../agents/product-rules.md#database) is:
“Any change to the database data structure requires the user's explicit approval
before implementation.” It explicitly includes persisted JSON/blob shapes,
retention and deletion. An accepted RFC is not approval. Putting the same schema
in files does not avoid that rule.

## Minimal durable model

Use files under the existing native-owned data directory. No new SQL tables,
columns, indexes or Drizzle migration are proposed. Package code, user data and
credentials remain separate.

```text
data/miniapps/<native-app-uuid>/
  app.json
  presets.json
  revisions/<sha256-hex>/manifest.json
  revisions/<sha256-hex>/app/...
  state/app.json
  instances/<native-instance-uuid>/instance.json
  instances/<native-instance-uuid>/state.json
  instances/<native-instance-uuid>/preferences.json
  instances/<native-instance-uuid>/checkpoints/initial.json
  instances/<native-instance-uuid>/results/<submission-uuid>.json
  instances/<native-instance-uuid>/inputs/<sha256-hex>
  staging/<native-operation-uuid>/...
```

The root also contains `.management.lock` and `draft-<uuid>/draft.json` with
immutable draft revisions. A native-picker import is first copied
to `miniapps/import-<native-uuid>/revisions/<digest>/` for review; that source has
no activation record and is not an installation.

`app.json` is the sole activation record. Its v1 fields are:

```json
{
  "formatVersion": 1,
  "appId": "host-generated-uuid",
  "generation": 1,
  "displayName": "Loan planner",
  "enabled": false,
  "archived": false,
  "activeRevision": "sha256:…",
  "grants": { "revision": "sha256:…", "permissions": [] },
  "retainedGrants": []
}
```

The host assigns identities; a package's manifest ID or folder name cannot import
another app's grants. The record binds activation and grants in one atomic write.
Update and rollback compare `generation` before changing it. Permission expansion
requires renewed user consent; an older grant cannot silently cover a new revision.
Publication hashes a canonical inventory of immutable staged bytes, not the live
inspection traversal. The current inspector digest is not a publication transaction.

`displayName` is local metadata independent of the immutable manifest name.
Renaming uses the same activation generation and preserves grants. Copy/export
transfers code only; the new installation has a fresh disabled identity and empty
grants. Existing instances retain their revision's grants until app-wide disable
revokes all grants. Reenabling does not silently reapprove historical revisions.

Missing `archived` is false for earlier v1 records. Archive/restore updates the
same activation CAS, clears active/retained grants and leaves execution disabled.
An archived record cannot be enabled directly. No files are moved or deleted.

`presets.json` contains `{formatVersion:1,generation,presets:[{id,name,entryId,mode,
arguments,fixedBindings}]}`. IDs are host UUIDs, with at most 32 presets and 256 KiB
total JSON. Each save checks the current revision and expected generation. Listing
returns unavailable IDs separately when a later manifest no longer accepts a
preset; stored inputs are never silently rewritten or discarded.

Bearer credentials are stored only in Windows Credential Manager, keyed by a
digest of the actual installation directory's volume/file identity/creation time,
app UUID, immutable revision and exact-origin digest. Its encrypted blob contains
`{formatVersion:1,version:<host UUID>,token}` for independent compare-and-swap.
Settings receives only the origin and change UUID. A token is injected by the
native HTTP broker, never serialized to guest code, app state or code exports.
Explicit token removal affects only that vault entry. A full restore must require
local credential setup again, including when restoring on the same machine.
The unreleased v1 vault namespace is not read or migrated. The v2 namespace
requires reconfiguration; old entries are not automatically deleted.

`instance.json` binds `formatVersion`, `generation`, `instanceId`, `appId`,
`revisionId`, `entryId`, `mode`, effective `parameters`, `fixedBindings`,
`conversationId`, `invocationId`, `schemaVersion`, initial `restore:false` and
optional explicit `input:{text?,files}`. Selected files add immutable
`{id,name,kind,digest,size}` descriptors and bounded content copies in `inputs/`;
neither source paths, database attachment row IDs nor live handles are persisted.
This extends the #229 invocation file format without SQL DDL. Every attachment
gets fresh document-scoped handles when opened. It is immutable. The separate `preferences.json`
contains `formatVersion`, CAS `generation`, `paused`, `restore`, `pinned` and
nullable logical `placement:{x,y,width,height}`. Missing preferences mean generation
zero and all preferences off. Conversation instances cannot pin, restore on startup
or own placement. Mutable `state.json` contains
`formatVersion`, package `schemaVersion`, a monotonically increasing `generation`
and bounded JSON `value`. Writes use compare-and-swap; stale writers receive a
conflict. Scope is resolved from the native instance, never a guest-supplied app ID.

`instances/<id>/monitor.json` is a separate host-owned optional format for the
declared background monitor. Missing means disabled at generation zero. It stores
`formatVersion`, CAS `generation`, `enabled`, nullable `lastSuccess` (bounded JSON
`data`, `fetchedAt`, nullable HTTP `sourceDate`), `lastAttempt`, `lastError`, bounded
`failures` and `alertActive`. Successful samples replace only this reading; failures
retain it. Backup validates and preserves readings while setting `enabled:false`.
Unknown versions fail without rewriting the file. No SQL DDL, deletion, backfill,
credential serialization or automatic migration accompanies this #229 addition.

Conversation history uses an additive `miniapp` reference in existing message parts:
`formatVersion`, `appId`, `revisionId`, `entryId`, `mode`, `instanceId`, stable
`invocationId`, `conversationId`, effective `parameters`, `fixedBindings`,
`checkpointId`, `title` and `schemaVersion`. The summary is the existing part content;
an ordinary text part preserves model context and text-only exports. The native
`initial.json` checkpoint contains a host UUID, title, full immutable instance and
its initial state. Later mutable state cannot rewrite that checkpoint.
Conversation/message ownership is resolved from existing database relationships,
never from a guest-supplied ID. Persist the immutable checkpoint before committing
the message reference, and deduplicate retried invocations. Later results become
new immutable records; current instance state never rewrites a historical result.
Replay shows the summary; only explicit Continue creates an active view. This is
a persisted message-shape change even though it needs no SQL migration, and needs
the same approval.

## Publication, interruption and rollback

1. Stage and validate a bounded package in a host-created operation directory.
   Reject links, ambiguous paths, unsafe files and incompatible declarations.
2. Flush validated resource bytes and manifest; publish the immutable revision
   without replacing an existing revision directory.
3. Atomically replace `app.json` last, using the existing generation as the expected
   version. Keep the last valid activation record until replacement is durable.
4. On interruption, an old record still points to its old revision. A staged or
   unreferenced revision cannot become enabled automatically. Report incomplete
   operations for recovery without executing package code.

Rollback selects a retained compatible revision and updates only the activation
record. It must not roll user data back implicitly. An incompatible data schema
requires a separately approved migration or restoring a matching backup. Running
instances stay pinned to their original revision until an explicit restart.

No automatic revision pruning, app-data deletion or backfill is proposed for this
first contract. Storage quotas stop new writes before exhaustion. Uninstall offers
an explicit data scope; export a recoverable copy before an irreversible deletion.
Deletion, pruning and backfill are outside the continuation's implementation scope.

## Compatibility and verification

Unknown record versions stay untouched and produce an unavailable state. Older
TouchAI versions must ignore these app records, and must not rewrite the new
conversation references. Package/state export must integrate with backup/restore;
restored credentials and grants require local reauthorization.

There is no `pnpm db:generate` output or SQL DDL change. The new invocation lookup
joins existing messages/message_parts within a session and filters the JSON
invocationId. A real-migration fixture of 100,000 messages / 5,000 references showed
the default join scanning the global Miniapp type index. The current CROSS JOIN
uses the existing `message_parts_message_id_sort_order_idx` explicitly, with the
session index first; the real SQLite behavioral/idempotency tests pass. This is
a query-plan measurement only; release latency and full history memory remain
acceptance gates.
JSON changes remain covered by the authorization context above. Continue to
test realistic copies with interrupted staging, interrupted pointer replacement,
concurrent edits, disk-full failures, restore into a clean directory, old/new
readers and missing revisions. Report package counts/bytes and publication/restore
time. The current limits are 20 MiB per package, 1,000 resources and 256 KiB per
parameter document. Management enforces 256 MiB total stored content, 64 app/source
directories, 32 revisions and 32 pending stages per app. Release latency/state
budgets still require measurements.

The alternative requiring no new persisted model was read-only package
inspection and ephemeral preparation. It cannot provide installation, durable
grants, instance recovery, update/rollback or persistent conversation applications.
