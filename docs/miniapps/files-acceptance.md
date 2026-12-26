# Selected files and exports (#229)

- Given an enabled application with `files:read`, calling
  `touchai.files.select()` opens a native picker titled with the installed app's
  name. Cancel returns `null`. A guest cannot submit a path. Selected regular
  files are captured as immutable snapshots, with at most eight files per dialog,
  eight retained handles per view, one MiB per file and eight MiB across views.
- The guest receives only `{handle,name,size}`. `files.read({handle,offset?,limit?})`
  returns a base64 chunk, total size and nullable next offset. Chunks are at most
  64 KiB. Changes to the original file do not change a previously selected snapshot.
  No absolute path, directory listing or general filesystem API is exposed.
- Handles belong to the exact attached document. Another frame, another instance,
  a reopened document, preview, or revoked application cannot use them. Explicit
  `files.release({handle})` frees the snapshot; close/pause/disable frees all of the
  affected view's snapshots. Reads recheck current native capability authority.
- Symlinks, reparse points, hardlinks, directories, non-regular files, excessive
  sizes and invalid offsets fail with stable errors. Every selection is atomic:
  one invalid file adds no handles. Reads use existing capability filesystem
  primitives and retained bytes; neither a path race nor later file replacement
  changes the selected snapshot's identity.
- Given `files:export`, `files.export({name,data,encoding})` accepts UTF-8 or strict
  base64 data up to 128 KiB. Native validates the single-component suggested name
  and uses a save dialog; only the user selects the destination. Cancellation
  writes nothing. Existing files are preserved and return `FILE_EXISTS`; the
  caller can retry with a new name. Return `{saved:true}` only after a successful
  write and file sync. I/O failure reports `FILE_EXPORT_UNCERTAIN`, because a new
  partial file may exist; it must not retry silently.
- One file dialog may remain open across all Miniapps. The permit stays with the
  actual dialog callback even if its request is dropped. Each app can open at
  most three dialogs per minute. Guest dialog requests wait for user completion
  without the ordinary ten-second RPC timer; page closure still rejects them.
  After the dialog, recheck attachment/grants under the lifecycle gate before
  capturing or writing. Closing or revoking while choosing prevents the action.
- Search selections use the native identity/cached-byte adapter described in
  [search-files-acceptance.md](search-files-acceptance.md). Picker handles remain
  ephemeral and are never persisted; saved Search inputs receive fresh handles.
- Given an isolated native desktop test, a permitted tool selects a UTF-8 fixture
  through the actual Windows dialog, reads and releases its native snapshot, then
  exports UTF-8 bytes through Save As to a fresh test directory. Both the displayed
  content and exported bytes must match; no dialog response or file API is mocked.

Use the installed Tauri dialog plugin, capability filesystem libraries and base64
codec. No additional dependency, SQL change, filesystem scope or CSP expansion is
needed. The Windows native Open/Save As scenario passes, including exact UTF-8
bytes. The OS helper uses the real controls and checks process/handle ownership;
it does not replace the native picker response. Other-platform dialogs and native
Search attachment interaction remain separate acceptance gates.
