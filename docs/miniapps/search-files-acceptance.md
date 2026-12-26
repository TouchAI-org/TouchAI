# Explicit search attachments (#229)

- Selecting attachment tags passes only those files. Query text, other draft
  attachments and absolute paths are never implicit Miniapp input.
- Given an idle single-line draft with attachments, selecting a file or image tag
  permits launcher results for the typed query. Clearing that selection closes
  launcher results again. An explicit model or existing conversation still owns
  the draft; neither is bypassed by selecting an attachment.
- Given a compatible attachment search is still loading, when the user adjusts
  the selection before the result panel appears, results are requested for the
  latest selection. Cancelling the old search must not leave the eligible launcher
  permanently closed.
- Given a draft becomes eligible by selecting an attachment, when its result
  component receives the new input through a nested slot, the launcher starts
  only after that component has the current eligibility and selected input.
- The trusted main renderer resolves the captured tag IDs against its attachment
  snapshot and uses the existing attachment persistence service. Native code
  resolves database IDs and SHA-256 hashes within the existing cache directory;
  it rejects changed bytes, links, missing rows and mismatched input kinds.
- The native instance copies at most eight files of at most 1 MiB each before
  publishing its identity. Saved input descriptors contain the selected tag ID,
  name, kind, digest and size, never a database row ID or original path. This is an
  additive file-record format within the #229 persistent invocation contract.
- The immutable copies live under `instances/<id>/inputs/<sha256>`. Reopening and
  restoring backups preserves the original bytes even if cache/source files change
  or database row IDs are remapped. Existing empty/text-only inputs stay valid.
- Each attached document gets fresh handles in `touchai.input.files`; the existing
  `files.read` and `files.release` APIs enforce permission, document lifetime and
  shared memory limits. Handles are never persisted, and previews get none.
- Unsupported input kinds, stale selection or lost permissions fail before a
  runnable instance is published. Conversation references keep their original
  checkpoint and require explicit Continue.
- Given two real file paths pasted as tags into Search and a separately typed
  launch query, when the user selects only the second tag and opens an imported
  extension, the native tool reads only that file's original UTF-8 bytes. Its
  input contains neither the query nor the unselected file. After closing the
  tool and replacing the original file, opening the saved instance from Settings
  still reads the immutable copy. Releasing its handle makes further reads fail.

No SQL migration, arbitrary guest path API or SearchService core change is needed.
Native desktop selection/focus and restored conversation E2E remain required.

The desktop runner uses a physical isolated profile directory: passing a junction
as the app root must not weaken the native no-follow file policy. When another
local process owns the default driver port, the runner can use explicitly chosen,
distinct driver ports without stopping that process or changing the application.
Driver services finish initialization before test setup switches WebViews; setup
must not race the visual service's device-scale query in a fresh native session.
When EdgeDriver creates the WebView2 environment, its `webviewOptions` must carry
the same configured browser arguments and physical profile directory. Environment
variables alone do not configure the driver-owned environment. Quoted arguments
remain individual arguments; existing overrides are preserved.
