# Miniapp contract foundation

Tracks [#229](https://github.com/TouchAI-org/TouchAI/issues/229). The development
branch now implements native installation/grants/revisions, Windows HTML execution,
durable instances/state, conversation references, authoring and shared search.
A successful frontend plan is never an authorization token. Native code validates
the current installation and exact subject again. The full release and complete
G0 are pending; see [implementation-status.md](implementation-status.md).

## Acceptance scenarios

- Miniapps are installed and updated as complete `.miniapp` ZIP packages. Settings
  offers application management and permission review without a source workspace.
  The [package acceptance](package-acceptance.md) is the current product contract.
- The `ui.components` v1 service exposes `touchai.ui.mount(target, setup)`. The
  guest receives Vue render/reactivity functions and the actual TouchAI Button,
  Input, Switch and Badge components, built from the same source and design tokens.
  It grants no native authority and is available before package scripts execute.
  Scrollbars use the same stylesheet and visibility owner as TouchAI; closing the
  document cancels its timers and listeners. Host reduced-motion updates also
  reach this shared behavior without replacing application content.
- Given a self-contained HTML Miniapp, when mounted in the shared visual frame,
  then document attributes, head styles, forms, inline scripts and application
  layout are preserved, and the app receives immutable invocation parameters.
- Given an application that uses the optional public theme aliases, when the host
  changes theme, then those variables update without reloading the document or
  resetting interaction state. An app that opts out keeps its own styles.
- The `theme.snapshot` v1 service exposes `touchai.theme.getSnapshot()` and
  `touchai.theme.subscribe(callback)`. Its immutable snapshot includes contract
  version, revision, mode, locale, reduced motion and the eleven public tokens,
  including canvas. The subscription returns an idempotent disposer; each document
  has at most 32 subscriptions and clears them on exit. The shared frame's optional
  theme source owns snapshot reads/subscription disposal; default Artifact themes
  retain their existing contract. See [theme acceptance](theme-acceptance.md).
- Given a different frame, stale document nonce or malformed theme update, when
  a message arrives, then it cannot update this document. Unmounting disposes
  the frame and the guest removes listeners/resize work on page exit.
- Given an invalid or excessive document/parameter input, when rendering is
  requested, then construction fails before HTML enters the frame. The document
  builder parses without a live DOM or network and inserts a restrictive CSP
  before application content. Browser tests do not establish native isolation.
- Given local Miniapp packages in the data directory, when opening the Miniapps
  settings section, then each revision can be inspected with its declared entries,
  modes, permissions and validation problems, without running scripts or treating
  directory names as installed identities or grants.
- Given one damaged package among valid packages, when refreshing the package list,
  then the damaged package is reported independently and valid packages remain visible.
- Given a refresh fails, when the user retries, then the last successful list stays
  visible until a complete new result replaces it; a missing directory is an empty
  result and is never created as a side effect of inspection.
- Given local files contain links, excessive nesting, too many entries or oversized
  content, when inspecting packages, then reads stay inside directory capabilities,
  work is bounded and a stable diagnostic is returned without exposing file contents.
- Given multiple revisions exist, when inspecting them, then all are candidates for
  review; inspection never guesses an active revision or enables an application.
- Given a package declares one or more surfaces, when it is validated, then every
  entry and search contribution points to an existing, package-relative HTML file
  and a registered surface. Unknown fields, duplicate IDs and unsafe paths fail.
- Given a package needs a host service, when compatibility is checked, then its
  required API versions must be available. Missing optional services are reported
  without disabling the package; availability does not grant permission.
- Given defaults, invocation arguments and fixed bindings, when an invocation is
  planned, then fixed fields cannot be supplied, even with the same value. Only
  missing top-level fields receive defaults; values are never coerced or merged
  recursively. Explicit `null` is not a missing object for defaults, arguments or
  fixed bindings. The final object must satisfy the declared parameter schema.
- Given a candidate from search, when its package is disabled or revision changed,
  then activation fails instead of silently launching a new revision.
- Given a conversation-only entry, when activated without an explicitly selected
  conversation, then planning requests a target and never creates a conversation
  or chooses another surface. Missing permissions remain a separate outcome.
- Given an entry is not contributed to search, when an Agent or management action
  explicitly selects its registered surface, then it can still be planned. Search
  activation separately verifies its contribution; removing that contribution
  invalidates the old search action without removing the application entry.
- Given two invocations of a conversation app, when their parameters are resolved,
  then each plan has its own immutable parameters and explicit conversation target.
  Changes to the source arguments cannot change a previously prepared plan.
- Given a catalog snapshot, when a new native snapshot replaces it, then the view
  exposes only the new contributions. Search never runs guest callbacks, reads
  files, or calls the network, and old results remain identifiable as stale.
- Given the same JSON conformance corpus, when the frontend and native
  validator resolve its examples, then they produce the same values and error
  codes, including Unicode lengths, explicit nulls, nested replacement and fixed
  fields. Both runners consume the same corpus; this establishes parameter parity,
  not native execution authority or complete manifest validation.
- Given the shared search host registers Miniapp once, when the native catalog
  changes, then its metadata projection is replaced atomically and the host is
  invalidated once. Disposing unregisters both contributions and the action handler.
- Given more Miniapp results than a page, when the user requests subsequent pages,
  then results are deterministic and do not duplicate or disappear; a cursor from
  a different query, input kind, catalog generation or disposed scope is rejected.
- Given the user opens a search result, when invocation preparation is delayed,
  then the explicit input, conversation and draft version remain a captured
  snapshot. Search text never becomes invocation input implicitly. Cancellation,
  disposal or catalog replacement before native launch prevents execution.
- Given native launch revalidates the request, when its permissions or revision
  changed after frontend preflight, then the native result is returned without
  treating a frontend ready plan as authority.
- Given explicit activation input, when its kinds are not accepted by the selected
  contribution, then native launch is not called and the action is unsupported.
- Given optional theme variables, when a theme update removes a token or the
  binding is disposed, then application-owned values and priorities are restored.
  A guest edit made after the last host update is not overwritten during disposal.
  Invalid token types are rejected atomically before changing any application CSS.
- Given a host document, when publishing a theme snapshot, then only the explicit
  public aliases are read from computed styles. Multiline font stacks remain valid;
  custom application layout, classes, color scheme and default margins stay intact.

## Ownership and integration

The Miniapp module owns validation, compatibility, parameters and catalog projection.
Its `*.io.ts` adapters use the native platform boundary. Application workflows coordinate
search, conversation history and the main Agent owner; composition injects these
capabilities through `app/api/miniapps`. UI never accesses native I/O or SQLite directly.

Rust owns immutable package bytes, installed identities, grants, instance subjects,
attachment lifetimes and storage authorization. Only local main/settings host pages
are admitted to trusted operations; install/import/grants/export/rename remain Settings
operations. Guest RPC derives its subject from owner, source and nonce. The guest
cannot supply an app, instance, session or filesystem path to obtain authority.

The search owner's provider registry/session/dispatcher and result primitives are
reused. Main mounts one Miniapp launcher with catalog invalidation and inline review.
The visual-reply owner's frame/theme/message contracts are reused by thin Miniapp
adapters. Artifact sanitization and privileges are independent. Later upstream
integration and native three-surface E2E remain acceptance gates.

## Public API

Domain exports and native adapters are assembled through `src/modules/miniapps/index.ts`.
The public contract lives in `src/modules/miniapps/public.ts`. UI obtains inspection,
preparation and runtime operations from `useMiniappsApi()`; workflows consume the
module entry. `miniappPackages.inspect()` and
`miniappPackages.prepare(item, entryId, mode, arguments?, fixedBindings?)` preserve
their caller-visible contracts.

| API                                                          | Caller-visible result                                                                                |
| ------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------- |
| `parseMiniappManifest(source, files)`                        | Immutable manifest after strict shape, path, inventory, contribution and parameter-schema validation |
| `checkMiniappCompatibility(manifest, host)`                  | Required and optional missing services, separately from permissions                                  |
| `createMiniappParameterResolver(specification)`              | Reusable resolver of arguments and fixed bindings into an immutable JSON object                      |
| `createMiniappCatalog(snapshots)`                            | Replaceable in-memory search projection; failed replacement retains the previous projection          |
| `prepareMiniappLaunch(snapshot, action, options)`            | Search contribution preflight with revision and contribution revalidation                            |
| `prepareMiniappEntryLaunch(snapshot, target, options)`       | Direct entry preflight for Agent/management callers, including entries absent from search            |
| `createMiniappSearchIntegration(host, authority, snapshots)` | One provider and action handler, paging, invalidation, disposal and captured activation input        |
| `readMiniappThemeSnapshot(root, metadata)`                   | An immutable snapshot of the explicit public host token aliases from computed styles                 |
| `createMiniappThemeSnapshot(source, metadata, document?)`    | A validated snapshot from an existing resolved-token source                                          |
| `bindMiniappTheme(root, snapshot)`                           | Optional CSSOM variable binding with atomic updates and ownership-aware cleanup                      |

`MiniappEntryTarget` contains `appId`, `revisionId`, `entryId` and an explicit `mode`.
`MiniappLaunchAction` additionally contains `kind: 'miniapp.launch'` and
`contributionId`; the integrated-search owner has confirmed this extensible action
shape. Both preflight paths return `ready`, `requires-conversation`, or
`requires-permissions`. Invalid inputs throw `MiniappContractError` with stable
`code` and value-free issues. A ready plan contains the package-relative entry,
instance policy, effective parameters, fixed keys and applicable conversation ID.
It does not allocate an instance, execute an action or grant a permission.

`MiniappInstalledSnapshot` is trusted, validated native output, not an import
format. Its `appId` is a host identity separate from `manifest.id`; `revisionId`
is the native package digest. Do not create installed snapshots from arbitrary
JSON in a product flow. The catalog's checks are consistency guards and do not
replace native identity, grant or package validation.

Version 1 implements entries, search contributions and entry-declared monitoring.
Settings schemas and extension metadata remain unsupported. Native selected-file snapshots and document
handles are described in [search-files-acceptance.md](search-files-acceptance.md). Unknown fields
are rejected. Installed state, SDK storage transport and conversation references
use the native contracts below.

## Search adapter

The search owner supplied the contracts, registry, actions, snapshot and index
sources, followed by QuickSearch wiring/dependencies. The five core files remain
unchanged. Miniapp types import them directly. The main renderer mounts
useMiniappSearchHost, which owns createMiniappLauncher, native catalog loading,
review cancellation and one startup restoration request. Search text is not input:
the real editor snapshots explicitly selected text and attachment identities.
Selection changes invalidate same-query results. Explicit files resolve against
the captured attachment identity, then native code verifies the database identity
and bounded cache bytes before copying immutable inputs into the instance. Local display names are additional
search terms and do not mutate the immutable manifest or entry IDs.

The provider is `miniapps`, accepts only `launcher`, emits `group: 'miniapp'` and
never supplies `completionAction`. It indexes declarations only. Paging selects
up to 200 of all matches and reports the full count; it does not truncate the
catalog to the first page. The cursor binds scope, generation, epoch, exact query
and normalized input kinds, with no retained cursor cache. Every supplied input
kind must be declared by the contribution.

Activation captures explicit text/file identities, conversation ID and draft
version before any await. Query text is not invocation text or parameters. Both
authority operations receive a signal combining host cancellation and integration
invalidation. Preparation is side-effect-free; the authority must observe the
signal and a bounded deadline. At most 32 authority operations may remain pending;
if an adapter ignores cancellation, its slot stays occupied until it settles.
The Miniapp adapter uses the shared `awaitSearch` helper to settle a cancelled
preparation promptly. Standard AbortController listeners combine the signals and
are removed on every exit; the supported Chrome 105 does not have AbortSignal.any.
Already-dispatched native launch is not raced against cancellation, because it may
have committed an effect.

Native launch must recheck identity, revision, enabled state, grants, fixed
bindings, input handles and conversation binding at execution. The frontend plan
is advisory. A native success after a committed effect is not rewritten as a
false cancellation. Expected outcomes pass through; unexpected errors propagate
to QuickSearch's existing localized feedback/logging boundary, as confirmed by
the search owner. No duplicate toast, new conversation or mode fallback is added.

## Read-only package inspection

Settings calls `miniappPackages.inspect()` → `NativeService.miniapps.inspectPackages()`
→ `miniapp_inspect_packages`. The command accepts no renderer-controlled directory.
Only the native `settings` webview on the app origin (or the configured dev origin
in debug builds) is accepted. One scan is admitted with a non-waiting semaphore;
blocking work runs in `spawn_blocking` and owns the permit until it ends.

Inspection reads the proposed package artifact layout only:

```text
<DATA>/miniapps/<folder>/revisions/<revision-folder>/
  manifest.json
  app/<relative resources>
```

It never reads or writes app.json, grants, drafts, instance state or enabled markers,
and it never creates the directory. The response contains `packages`, `diagnostics`
and `truncated`. A candidate contains `packagePath` (relative to miniapps), `digest`,
raw `manifest`, `files` (relative to app/) and `totalBytes` (manifest plus resources).
Folder names are locations, not app identities; multiple revisions remain separate
candidates. Candidate objects cannot be passed to the installed search catalog.

`cap-std` directory capabilities and `cap-fs-ext` no-follow opens confine traversal.
Symlinks, Windows reparse points, hard-linked regular files and special files are
rejected. Names/content are streamed into SHA-256; only the manifest and inventory
cross IPC. The digest identifies inspected bytes, not an immutable published
revision or a future launch authorization. Files are rechecked for size/mtime while
read, but inspection is not an atomic snapshot of a concurrently edited package.
Native publication must validate immutable staged bytes separately.

The native reader parses bounded JSON and inventories resources; the existing
frontend manifest validator checks the full declaration, entry and parameter-schema
contract. Invalid manifests are isolated into diagnostics. The bridge rejects
malformed metadata, excessive counts and duplicate paths rather than inventing
identity or silently coercing data. This does not replace future native launch
validation. The Rust parameter conformance runner is now implemented separately.

Package diagnostic codes are `PACKAGE_UNREADABLE`, `UNSAFE_PACKAGE`,
`INVALID_MANIFEST`, `PACKAGE_LIMIT` and `SCAN_LIMIT`. Root failures reject with
`MINIAPP_IO`; caller, admission and worker failures use `MINIAPP_CALLER_DENIED`,
`MINIAPP_SCAN_BUSY` and `MINIAPP_SCAN_ABORTED`. Error payloads contain no file bodies.
Settings displays localized errors, retains the previous result on refresh failure,
and supports explicit retry. The inspection itself never executes a guest iframe
or enables an app; installation uses the separate native management boundary below.

One inspection examines at most 64 app folders and 32 revisions globally; each
revision is limited to 1,000 resource entries, 16 directory levels and 20 MiB.
The manifest is at most 256 KiB. Global work is capped at 8,192 directory entries
and 64 MiB read, with a five-second cooperative deadline between filesystem calls.
A blocked OS call cannot be forcibly cancelled by that deadline; its single permit
remains occupied. Exceeding a scan limit explicitly marks the result incomplete.

## Read-only entry preparation

`miniapp_prepare_entry` accepts `packagePath`, the expected `digest`, `entryId`,
registered `mode`, optional `arguments` and optional `fixedBindings`. It shares the
inspector's local-settings caller check, one non-waiting work permit and bounded
filesystem reader. Explicit null survives IPC deserialization and is rejected;
omitted argument objects mean `{}`.

The reader retains resource bytes during the same read used for SHA-256, bounded
by the existing 20 MiB package cap. It compares the resulting digest, checks the
selected declared entry/surface and resolves parameters natively before returning
`digest`, `entry`, `html`, `parameters` and `fixedKeys`. Only the selected UTF-8 HTML
is returned, at most 1 MiB. No file is reopened after its digest was checked.
Preparation does not make a concurrently edited directory an atomic publication.

The native evaluator uses jsonschema 0.61.0 with HTTP/file resolution compiled out,
Draft 2020-12 and the same bounded supported-keyword policy as the frontend. Full
manifest authorization, installed identity, compatibility/grants and instance
creation remain outside this read-only command. The frontend checks the returned
digest, entry, parameter values, fixed-field order and HTML bound against its
validated manifest. Fixed keys use JavaScript UTF-16 order on both sides, including
non-BMP names. Returned objects are immutable.

Settings lets the user choose a registered surface, supply arguments and fixed
bindings and inspect effective parameters. Editing inputs invalidates previous
results; late results after edits/unmount are ignored. Known errors are localized;
unknown error names use a generic message, including names inherited from Object.
The check does not execute HTML or install/enable an app.

Preparation adds `INVALID_PARAMS`, `INVALID_SCHEMA`, `INVALID_MANIFEST`,
`INVALID_DOCUMENT`, `MODE_UNSUPPORTED`, `FIXED_PARAM` and `STALE_RESULT`, alongside
the inspection/caller/busy/I/O errors. Response mismatch is `INVALID_SNAPSHOT` in
the frontend. Error payloads do not include source content.

## Native import, installation and version management

Acceptance scenarios are in [management-acceptance.md](management-acceptance.md).
The user's continuation after the concrete [persistent proposal](persistence-proposal.md)
was presented authorizes this implementation; it is not a claim of human code review.
No SQL schema, conversation record, pruning/deletion policy or security scope changes.

`miniappPackages.importPackage()` calls `miniapp_import_package` without a path
argument. The native settings window owns the Tauri single-file picker, filtered
to `.miniapp` application packages, and
rechecks the caller after selection. The single admission permit remains held
until the picker and bounded filesystem work finish, including if IPC is abandoned.
Cancellation returns `null` and creates nothing. The selected ZIP container contains
`manifest.json` and `app/` resources at its root. The selected file is opened without
following links; linked, duplicate, escaping, oversized and truncated entries are
rejected before a private temporary extraction becomes a candidate. Source bytes
are retained from the digest read,
fully validated, staged and rehashed before publication under
`miniapps/import-<uuid>/revisions/<sha256-hex>/`. This is a review candidate, with
no `app.json`, installed identity or execution. Source edits cannot alter the copy.
The absolute selected path is never returned to the renderer or logged.

`miniappManagement.list/install/update/rollback` calls
`miniapp_list_installed`, `miniapp_install_package`, `miniapp_update_package` and
`miniapp_rollback_package`. These commands admit only local settings and share
the non-waiting filesystem slot. Mutations also acquire a cross-process native
file lock, so two TouchAI processes cannot both pass a generation check.

- Install requests carry only reviewed `packagePath` and `digest`. The native
  reader revalidates the exact bytes, manifest and compatibility before assigning
  a fresh UUIDv4. Matching manifest IDs do not inherit another installation's identity.
- Immutable revisions contain the original manifest bytes and resources. Files
  are flushed, staged bytes are rehashed, and the revision directory is renamed
  before replacing `app.json`. The activation record is the sole committed selection.
- Update adds `appId` and `expectedGeneration`; rollback adds `appId`,
  `expectedGeneration` and a retained digest. Both require the same manifest ID
  and data schema version. Code rollback does not roll back or delete user data.
- New installations have enabled:false and revision-bound empty grants. Settings
  reviews the current revision permissions before native runtime enablement. Updates
  retain existing revision grants without approving newly published bytes. Disable
  clears all grants and removes assets/RPC for all running instances.
- Stale generations, changed source digests and damaged revisions fail explicitly.
  Unknown record versions stay untouched. Interrupted staging is reported, never
  executed or automatically deleted. A final replacement failure preserves the old
  record; an uncertain post-replacement directory sync returns `ACTIVATION_UNCERTAIN`.
- Native results include the selected candidate and verified retained-version
  summaries. The frontend checks identity, generation, active digest, name, path,
  retained selection and declared revision grants, then freezes them. Settings keeps the last
  valid list on failure. Installed details and keyword search work without the
  original source directory; revision changes discard old entry forms.

The activation shape is version 1: `formatVersion`, `appId`, `generation`,
`displayName`, `enabled`, `activeRevision`, `grants:{revision,permissions}` and
`retainedGrants`. Local displayName is independent of manifest.name; rename, update
and rollback retain identity, package bytes and user state.
It lives at `miniapps/<native-uuid>/app.json`; revisions and temporary stages are
within that installation directory. Inspection candidates and installation records
remain different public types. No disabled installation is registered as executable
search content.

Limits: 256 MiB for the complete miniapps tree, including interrupted operations
and existing data; at most 64 app/source directories, 32 revisions per app and
32 pending stage entries per app. Capacity scans inspect at most 32,768 metadata
entries, depth 24 and five seconds. They never read user-state bodies. Native listing
reserves a complete app's diagnostics within the shared 512-item response bound
and reports truncation before exceeding it. Generation is bounded by JavaScript's
safe integer range. No automatic pruning occurs when a limit is reached.

Full native declaration validation uses the existing jsonschema engine plus
`node-semver` 2.2.0 for npm range grammar and `unicode-normalization` 0.1.26 for NFC.
The portable manifest corpus currently has 35 cases, including canonical package
versions, required/optional services, Unicode titles and unsafe paths. Native and frontend use the same host.v1.json service inventory: storage.instance,
storage.app and theme.tokens at 1.0.0. Missing or incompatible required services fail
as HOST_INCOMPATIBLE. Optional services may be absent; presence never grants access. The range library conservatively limits numeric components
to 900,719,925,474,099, lower than npm's maximum; extreme declarations can therefore
pass frontend inspection and fail native validation. Universal grammar parity is
not claimed. Package-version components themselves use npm's full safe-integer bound.

Stable errors additionally include `GENERATION_CONFLICT`, `HOST_INCOMPATIBLE`,
`APP_ID_MISMATCH`, `DATA_SCHEMA_MISMATCH`, `STORAGE_LIMIT`, `REVISION_DAMAGED`,
`INVALID_RECORD`, `UNSUPPORTED_RECORD`, `INCOMPLETE_OPERATION` and
`ACTIVATION_UNCERTAIN`. Details remain value-free and localized in both languages.
Windows process interruption and replacement failure are tested; cross-platform
power-loss durability, OS picker interaction and release performance are not yet
established by these checks.

## Optional theme helpers

The public profile contains eleven aliases for canvas, surface, primary/muted
text, border, accent, focus, sans/mono fonts and control/card radii. Values come
from existing TouchAI tokens. Theme helpers never copy a stylesheet, reset CSS,
class, body margin, font, color scheme, language attribute or document content.
An app can ignore the variables or not bind them at all.

The source is read once from computed styles or passed as already resolved values.
Zod validates the snapshot; the browser's CSSOM parser validates color/font-family/
border-radius types. The bounded v1 value policy rejects unresolved references,
URLs, CSS-wide values, escapes and markup/declaration syntax. It is not a general
CSS sanitizer or a replacement for native resource isolation. No CSS parsing
dependency was added. Receiver-side validation uses the app root's ownerDocument.

An update validates the whole snapshot before changing style declarations. Omitted
tokens restore the pre-binding value and priority; disposal only restores values
still owned by the binding, retaining a newer application edit. There is one
binding owner per app root. The shared renderer must authenticate, order and
deliver snapshots and own subscriptions; these helpers add no listener, observer,
timer or second message bus. Its transport is connected to the development
renderer through an alias map; full theme metadata remains an integration gap.
Import the dedicated theme module when building a guest SDK; do not bundle the
manifest/Ajv compiler into guest code via the service barrel.

## Development HTML renderer

`MiniappFrame.vue` wraps the upstream `VisualReplyFrame`. Import
`createMiniappFrameSource({ html, parameters?, bindTheme? })` separately from
`MiniappService/document.ts` to produce its source. HTML, parameters and the theme
flag form one source so changing any invocation input creates a fresh document
and nonce. Theme events leave the source unchanged and preserve application input.
The string is an ephemeral rendering input, not a persisted format or authorization.
Malformed or excessive renderer input returns `INVALID_DOCUMENT` without contents.

parse5 8.0.1 (MIT, already in the lock graph) parses without a live DOM, script
execution or resource requests. Document attributes, head styles, forms, inline
scripts and body structure remain intact. The builder removes base and meta-refresh
elements and prepends a restrictive CSP before app content. The profile permits
inline scripts/styles and data images/fonts; connections, workers, nested frames,
objects and form navigation are denied. The frame retains `sandbox="allow-scripts"`
without same-origin, popup or top-navigation permission. This is not a sanitizer
for use in the host DOM or proof of native IPC isolation. Product package candidates
are never sent to the renderer.

Before application scripts run, the guest exposes only `window.touchai.apiVersion`
and deeply frozen `window.touchai.parameters`. It has no native, storage, network
or AI bridge. Parameters use the existing bounded JSON cloning contract; fixed
parameter resolution remains owned by launch preflight and future native authority.

The optional binding maps ten shared transport tokens to public Miniapp aliases.
The shared transport has no canvas token; the app uses its CSS fallback for that
alias. No reset, class, font, margin, language or color scheme is applied.
`bindTheme: false` skips all theme writes. Guest CSSOM checks validate updates
atomically, restore removed variables and preserve later application edits. The
small standalone bootstrap cannot import host modules and owns only parameter
freezing, CSSOM binding and the existing lifecycle message protocol.

Ready follows DOMContentLoaded. Script errors send bounded codes instead of
exception contents. ResizeObserver updates coalesce per animation frame and skip
unchanged heights. Page exit disconnects observers, cancels pending resize work,
removes listeners and restores owned variables. Guest code can interfere with
its own document; this bootstrap is not a security authority or CPU/memory quota.

The shared frame prepares its initial document before iframe insertion, preventing
an empty first navigation observed in Chromium. Its props/emits and bridge contract
are unchanged. Existing utilities and bilingual labels replace raw styling/strings;
`max-w-2xl` gives 672px at the current root size instead of the upstream 680px literal.
Height remains 120–900px. Tool/widget native geometry, metadata events, package
asset loading and capability RPC are not implemented in this development profile.

Input is capped at 1 MiB of HTML, 10,000 parsed nodes and depth 64, in addition to
the existing 256 KiB parameter limit. Parsing happens only when source changes.
Release latency/memory and native three-surface evidence remain required.

Two self-contained examples live in `src/components/miniapps/examples/` and
Storybook's `Miniapps/HTML runtime`: a loan planner with fixed currency/term and an
independently styled JSON formatter. They make no external requests and write no
application state. They are development fixtures, not installed apps. HTML imports
remain separate from the pure contract barrel.

## Bounds

| Input              | Limit                                                                                                     |
| ------------------ | --------------------------------------------------------------------------------------------------------- |
| Each JSON document | 256 KiB UTF-8, 10,000 value nodes, depth 32                                                               |
| JSON object keys   | 128 characters, no control characters or reserved prototype keys                                          |
| Parameter schema   | 256 typed schema nodes, depth 12, 128 properties per object, 128 scalar enum values                       |
| Manifest           | 32 entries, 64 search contributions, 32 required and 32 optional services                                 |
| Package inventory  | 1,000 relative files, 240 characters per path, no case/normalization ambiguity                            |
| Search projection  | 256 installed apps, 512-character query, 1–200 returned results (default 60)                              |
| Search activation  | 32 pending authority operations, 64 explicit file identities, 65,536 text characters, 256 KiB total input |
| Theme snapshot     | Eleven known token names, 512 characters per value; no private token enumeration                          |

Aggregate content is bounded before JSON serialization; the final check counts
serialized UTF-8 including escapes. Inventory validation is lexical: the native
asset layer must additionally reject symlinks/reparse points and check containment
at the actual open operation. No catalog search compiles schemas or loads HTML.
Compilation occurs when validating a package or preparing a launch; runtime
integration must measure it and may retain resolvers only in bounded revision
scopes with explicit disposal.

## Parameter schema v1 subset

Use JSON Schema 2020-12 and Ajv, with synchronous validation, no remote loading,
coercion, automatic defaults, removal of extra fields, or schema cache shared across
packages. The root must be an object with explicit `additionalProperties: false`.
The initial subset covers typed objects, arrays and scalar values, required fields,
scalar enums/constants, numeric bounds, string length and collection size bounds.
Schema depth, node count, JSON size and package contribution counts are bounded.
References, regexes, custom formats, unions and conditionals are explicitly rejected
in this first contract rather than silently ignored. They can be added later with
cross-language conformance fixtures and bounded execution guarantees.

Ajv is already present transitively and becomes a direct runtime dependency;
semver moves from development to runtime dependencies. Zod validates the fixed
manifest shape. The installed Zod JSON Schema converter is marked experimental and
does not preserve every sibling constraint, so it is not used as the JSON Schema
validator. Ajv's runtime compilation belongs to the trusted validation layer; it
must not be copied into a guest SDK or used to justify widening a content CSP.

## Conformance corpus

`apps/desktop/tests/fixtures/miniapps/parameters.v1.json` is language-neutral test
data, not persisted application state. It contains named schema/default profiles
and 24 cases with invocation arguments, fixed bindings and expected values or
error codes. Omitted objects mean `{}`; explicit `null` is retained and validated.
The TypeScript and Rust runners both consume this file directly, including
invalid-schema cases. Additional native regressions cover empty enums, undeclared
required fields, oversized values and Unicode fixed-key ordering. These checks
cover parameters, not the complete native execution boundary.

## Native runtime, authoring and persisted use

Windows uses synthetic HTTPS package origins and the tested WebView2 >=156
Connection-Allowlist engine boundary, alongside sandbox CSP, no nested frames,
no workers/popups/downloads and retained in-memory resources. Package requests are
served only to their owning webview. The native resource path supplies CSP and
Connection-Allowlist headers even for rejected responses. Other platforms and
older engines fail closed. The complete G0 is not yet established.

There are at most eight attachments with 64 MiB retained resources. Owner epochs
reject late preparation after close/reopen; a lifecycle semaphore serializes
launch/revoke. State/instance writes use the cross-process management lock and
expected generations. Root quotas include interrupted operations. Pausing revokes
one instance; disabling revokes every revision of that installation.

The guest exposes frozen apiVersion, parameters, fixedKeys, mode and explicit input.
With runtime authority, storage.read(scope) and storage.write(value,
{scope,expectedGeneration}) resolve app or instance state natively; scope defaults
to instance. Each state is {formatVersion,schemaVersion,generation,value}; absent
state is generation zero and null. At most 32 guest requests wait for 10 seconds;
closing rejects all pending work. Native admits eight calls with no waiting queue.
Unknown methods return METHOD_UNAVAILABLE. Production guests also expose
`network.request` and `notifications.send`, each behind its declared and currently
granted permission. HTTPS requests use exact declared origins, public address
validation, bounded responses and cancellation. Settings can configure optional
bearer credentials in the native vault, scoped to directory identity/app/revision/origin; there is no
guest secret-read API. Notifications use a native app title, bounded body and a
shared per-app budget; queue acceptance is not delivery confirmation. Draft
previews expose none of these privileged services. File selection/read/release and
export are implemented through the native picker and document-scoped immutable
snapshots; see [file acceptance](files-acceptance.md). Conversation publication
durably accepts a bounded plain-text result and projects it into the original
conversation; see [result acceptance](results-acceptance.md). `ai.request` requires
per-call host confirmation, runs a new conversation through the existing task
center, returns final text only and cancels on loss of authority;
see [AI acceptance](ai-acceptance.md).

Draft preview has the same isolated resource transport but no production RPC
subject. The authoring tool maintains complete apps through native draft
save/read/edit/publish contracts; Settings manages published applications.
Saves compare the previously observed digest; publication selects the
exact saved digest and original app identity. Neither operation grants or enables.
Agent open uses an enabled current revision and registered mode. Conversation
insertion uses trusted execution session context, which the native command resolves
against the existing database; model arguments cannot choose another session.

Conversation initial checkpoints precede the SQLite reference. Retried invocation
IDs preserve one reference and immutable parameters; conflicting retries fail.
History reads a bounded static summary and versioned reference. Explicit Continue
checks part/session ownership, checkpoint, original revision and current grants
before attaching. Reopening never silently selects the active code revision.
Mutable preferences do not change that identity. Saved tools/widgets may opt into
startup restore; paused, disabled and conversation instances are excluded.

Code export uses the native save-file picker and creates one bounded `.miniapp`
ZIP file with no app record, grants or user state. Existing destinations are not
overwritten. Copy uses the existing immutable
install path and always creates a new disabled identity. Neither operation is a
full data backup. Data management additionally offers a versioned `.touchai` ZIP
with the existing SQLite backup plus validated code/state/inputs/checkpoints.
Restored apps are disabled and paused; conflicting local directories are preserved.
See [backup acceptance](backup-acceptance.md). Declared entry monitors use the
native HTTP/vault/notification adapters and require a Settings opt-in per instance.
`monitor.read` exposes retained measurements with source/fetch times and errors;
the guest cannot toggle or trigger polling. At most 16 workers share the foreground
network limits. Timers schedule from completion without catch-up; pause/disable
cancels work and generation checks reject stale completions. Backup restores
monitors off. See [monitor acceptance](monitor-acceptance.md). Complete native
lifecycle/performance acceptance remains pending.

## Validation limits

Read [implementation-status.md](implementation-status.md) for current source/test
checks, native probe measurements and remaining gates. Earlier failed isolation
candidates remain recorded in the [probe](probes/native-isolation/README.md).
Component tests and debug checks do not establish release performance or all native
boundaries. No SQL DDL/migrations or global Tauri scope was changed; file formats
and an additive existing message-part reference did change under the continuation
recorded in [persistence-proposal.md](persistence-proposal.md).

Current handoff and commands are recorded in [implementation-status.md](implementation-status.md).
