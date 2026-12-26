# Complete application packages (#229)

The product direction was corrected by the user on 2026-11-21: a Miniapp is one
application, imported as one complete package and operated inside TouchAI. The
Settings screen is an application manager. Source authoring belongs to the Agent
or external development tools. This supersedes the earlier Settings editor and
directory-import acceptance scenarios.

- Given an empty application list, when opening Settings, the user can import a
  single `.miniapp` file and review the application and its permissions. No source
  editor, manifest editor, file picker for individual source files, or draft
  workspace appears in Settings.
- Given a complete package containing `manifest.json` and `app/` assets, when
  importing it, the host validates and snapshots the whole package before offering
  installation. Cancelling writes nothing; invalid, linked, duplicate, oversized,
  truncated, or escaping archive entries cannot create an installable candidate.
- Given an installed app, when importing and selecting an updated complete package,
  the application identity and user data survive. The installed revision changes
  atomically and permissions remain tied to reviewed code. A rejected update keeps
  the original application usable.
- Given an installed app, when exporting it, the user saves one `.miniapp` file
  containing its declaration and assets. Reimport produces the same code digest
  without exporting state, configuration, credentials, installation IDs or grants.
  Existing destination files are preserved. Resources at the supported 240-character
  relative-path limit survive the round trip; the `app/` container prefix does not
  consume that allowance.
- Given external development on Windows, when packaging nested resources, the
  resulting ZIP uses `/` entry separators and retains UTF-8 source bytes, so the
  same file can be validated by the production importer on every platform.
- Given an application using TouchAI controls, when opening it in a tool, widget
  or conversation, its controls are the compiled `components/ui/` primitives and
  its styles come from the same token sources as TouchAI. Keyboard interaction,
  disabled state and theme changes work without remounting the app or losing input.
  The component bundle runs entirely inside the existing guest sandbox.
- Given a scrollable application, when scrolling and then becoming idle, the
  scrollbar uses TouchAI's shared visibility policy and tokens without changing
  content geometry. Closing the document releases its scroll listeners and timers.
- Given an application mounting shared controls, when a target is missing, belongs
  to another document, is already mounted or exceeds the eight-root limit, the SDK
  rejects the request without disrupting existing controls. Unmounting releases a
  slot and can safely be repeated.
- Given an AI-created or modified app, when publishing the complete draft, the
  user receives an installed application to review and enable. The Agent's guide
  uses shared TouchAI controls and never sends the user to a source editor.
- Given a completed conversation artifact, when saving it as an application, the
  complete package is installed disabled and offered for permission review. If
  publication fails, retry reuses the saved draft rather than creating a second
  application. No source editing is required to finish the action.

The distribution container is ZIP with a `.miniapp` extension, root declaration
and relative `app/` resources. ZIP parsing uses the existing Rust `zip` dependency.
The internal immutable revision layout, activation record, backup format and
database schema do not change. The existing 20 MiB / 1,000 resource limits apply
after decompression; the container also has a bounded compressed size. UI reuse
adds no native authority, network access, CSP exceptions or external scripts.
