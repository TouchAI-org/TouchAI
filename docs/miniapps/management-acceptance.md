# Native installation and version management (#229)

- Given a locally named installation, renaming changes only its display name and
  activation generation. Updates and rollback preserve this local name; source
  bytes, identity, grants, instances and history keep their meaning. Empty,
  excessive, boundary-whitespace names and stale generations fail.
- Given a local display name containing supplementary Unicode characters, native
  rename, reopening and search accept up to 160 code points, matching manifest
  titles. A 161-code-point name is rejected without changing the current catalog.
- Given an installed app, copying installs the selected immutable code under a
  fresh disabled identity. User state, instance records and grants are not copied.
- Given a native export destination, exporting creates one `.miniapp` ZIP file with
  only manifest and code assets. Existing files are never overwritten. The export
  is independently importable and carries no grants or user state. Stale or damaged
  source fails before export writes. Cancelling the picker creates nothing.

- Given the user selects one `.miniapp` file in the host's native picker, when importing its
  manifest and app resources, then a bounded validated copy appears for review in
  the data directory, without an installed identity, grants or execution. Later
  source edits do not change that copy. Cancelling leaves the current list intact.
- Given a selected archive contains invalid declarations, links or escaping paths, when importing,
  then no candidate is published and the original files remain untouched. The
  renderer cannot supply an arbitrary external source path to this command.
- Given a valid inspected package, when the user installs that exact digest, then
  native code assigns a fresh identity, retains immutable bytes and records a
  disabled application with no grants. Reopening settings reads the same identity.
- Given a package changed since inspection, has an invalid manifest, unsafe resource,
  incompatible host API or unavailable required service, when installation is
  requested, then no application is activated and a stable error is returned.
- Given two packages claim the same manifest ID, when installed separately, then
  they get distinct native identities and cannot inherit each other's grants.
- Given an installed app and a reviewed candidate, when updating with the current
  generation, then only the activation pointer advances and both revisions remain.
  Package identity and data schema must match; changing either fails before writes.
- Given a stale settings page or another process holding the management lock, when
  a mutation is requested, then a conflict/busy result preserves the current record.
- Given a retained revision, when rollback succeeds, then the generation advances,
  code selects that revision, and app/instance data are unchanged. A missing,
  damaged or incompatible revision cannot replace the current selection.
- Given an installed tool with state saved through its native window, importing an
  updated complete package for version 1.1 keeps one installation and requires
  review of the new immutable revision. Search opens its changed code and distinct
  instance. Selecting retained version 1.0 in Settings makes Search reopen the
  original instance at its original saved count. The desktop scenario performs
  these actions through the real package picker, Search and native runtime.
- Given staging was interrupted or activation replacement fails, when management
  is read again, then the last complete activation remains authoritative; incomplete
  work is reported, never executed or automatically deleted.
- Given an unknown record version, invalid grants, unsafe identity or missing
  revision, when listing installations, then that app is unavailable with a
  diagnostic, its bytes remain untouched and other apps remain visible.
- Given repeated updates or interrupted operations, when storage limits are reached,
  then new writes stop without pruning retained revisions or user data.
- Given many damaged retained revisions, when installations are listed, then the
  response stays within the shared diagnostic limit and reports truncation, so
  settings can still show the valid installations returned in that response.
- Given a restored directory contains more installations than the supported
  maximum, when listing it, then at most 64 apps are returned with truncation
  reported, without rewriting or deleting the additional installations.
- Given a manifest uses build metadata, an oversized version component or Unicode
  whitespace at a title boundary, when either side validates it, then native and
  frontend validation make the same canonical-version and title decisions.
- Given Unicode resource names, when the same package is inspected on different
  operating systems, then its digest uses UTF-8 lexical traversal order and stays
  identical, including names whose UTF-16 ordering differs.
- Given settings lists inspected and installed packages, when installing, updating
  or rolling back, then progress is visible, duplicate actions are disabled, errors
  preserve the last list and a successful refresh shows the native result.
- Given an installed application's source package has been removed, when the user
  searches by a registered keyword or opens its details, then the installed copy
  still exposes its modes, permissions and parameter inspection for the active
  immutable revision. Changing that revision discards the previous entry form.
- Given an untrusted window or origin, when it invokes any management command,
  then the request is rejected before touching the data directory.

The current release cannot execute these installations until native runtime G0
passes. Installation does not grant permissions or enable guest code. Cross-platform
power-loss durability and release performance are separate acceptance gates from
process-interruption recovery tests.
