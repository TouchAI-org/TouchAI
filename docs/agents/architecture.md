# Architecture

Read this before any non-trivial change.

## Stack and layout

| Area          | Path                         | Stack                                              |
| ------------- | ---------------------------- | -------------------------------------------------- |
| Desktop app   | `apps/desktop/`              | Vue 3 + TypeScript + Tailwind + Vite               |
| Native shell  | `apps/desktop/src-tauri/`    | Rust + Tauri 2                                     |
| Database      | `apps/desktop/src/database/` | SQLite, Drizzle ORM over a Rust `sqlx` IPC runtime |
| Official site | `apps/site/`                 | Astro + Starlight                                  |
| Agent execution | `packages/agent-core/` | Platform-neutral TypeScript execution loop |
| Model protocols | `packages/models/` | Provider contracts, drivers and streaming |

```text
views / components
    -> composables / stores
        -> app/api
            -> app/workflows -> modules
                -> database / platform
                    -> Tauri commands -> Rust core -> SQLite / OS
```

- UI, composables and stores use injected `app/api` capabilities; they cannot import modules, SQL, platform or composition directly.
- `app/composition` assembles owners; `app/workflows` coordinates them. Modules never import sibling modules, including types. Pure domain code performs no I/O.
- Main owns the sole Agent Core and settings host. Secondary windows are clients. Core uses Models contracts; neither package imports Desktop.
- Native calls go through `platform/native/invoke.ts`. Run `pnpm check:architecture` to check dependency boundaries, public entries, runtime cycles, registered IPC commands and database drift. Database generation runs in a temporary copy; updating its artifact baseline requires explicit approval for the database change.
- The Rust runtime owns the SQLite pool, migrations, transactions, backup/import, and query execution. The frontend owns business orchestration through Drizzle. Do not add a second schema definition on the Rust side.

The built-in Magpie provider uses the OpenAI driver and Responses API so upstream
text phases can reach presentation. The seed upgrades the previous built-in driver
once, preserving connection details and later explicit driver choices. Magpie may
translate a provider that supplies no early phase; unknown text still waits for
successful whole-turn completion before automatic reading begins.

Code lives in `apps/desktop/src/{views,components,composables,stores}/` for UI, `app/` for composition and workflows, `modules/` for business owners, `platform/` for native I/O, `database/` for data, and `apps/desktop/src-tauri/src/{commands,core}/` for native.

## TypeScript and Rust are one contract

Any change to an invoke payload, return shape, nullability, error code, timeout, or cancellation semantic updates both sides and both test suites in the same change. A change verified on one side only is not verified.

## RFC-first areas

No implementation without an accepted RFC issue and explicit user direction: Agent Core and Desktop Agent, tool execution, session persistence, context construction and instruction loading, agent orchestration, MCP integration, database schema and migrations.

## High-risk surfaces

Read the owning code first and expect cross-window or cross-process consequences.

| Surface                    | Path                                                                                        | Main risk                                                                                                         |
| -------------------------- | ------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| Agent orchestration        | `packages/agent-core/`, `apps/desktop/src/modules/agent/`                                                   | Message ordering, streaming, cancellation, tool loops, final vs intermediate state                                |
| Built-in tools             | `apps/desktop/src/modules/tools/builtin/`                                             | Sandbox escape, unbounded output, approval bypass, resource leaks                                                 |
| Search overlays and events | `apps/desktop/src/views/SearchView/components/SearchOverlayHost/`, `src/platform/windows/events.ts` | Stale async results, duplicate listeners, focus restoration, open/close races                                     |
| Native bridge              | `apps/desktop/src/platform/native/`, `apps/desktop/src-tauri/src/commands/`          | TypeScript/Rust type drift, timeout and cancel semantics                                                          |
| Multi-window shell         | `apps/desktop/src-tauri/src/core/window/`                                                   | Window lifecycle, resize feedback loops, focus restoration, tray state                                            |
| Database runtime           | `apps/desktop/src-tauri/src/core/database/`, `apps/desktop/src/database/`                   | Migration order, WAL/locking, transaction ownership, backup/import                                                |
| Attachments                | `apps/desktop/src/modules/attachments/`                        | Draft state, cached copies, and database rows drifting apart; a failed read silently changing what the model sees |

Window labels, event ordering, and session identity are cross-window contracts. Search overlays share the main Vue tree and its state; they have no standalone popup window or event transport. Duplicate listeners, stale IDs, and races are correctness bugs, not polish.

Windows toast delivery uses the app's identifier as its AUMID. The notification owner
repairs the installed Start Menu shortcut with that same property and the current
executable, including the Velopack/MSI `current/` layout. Normal isolated handtests
require both a dedicated `org.touch-ai.app.handtest.*` identifier and an absolute
app-root override; they use a separate shortcut under `TouchAI Handtest`. The shortcut
passes `--touchai-app-root` so cold launches retain the isolated data root even without
the deployment launcher's environment. This explicit argument takes precedence over
`TOUCHAI_APP_ROOT`. Ordinary local builds and E2E/UI preview runs do not register an
identity. Notification tests create and read shortcuts only in temporary directories.

The search surface's DOM input owner restores composer focus after a completed background click within `data-search-input-surface`. Typing, focus changes and cleared text selections do not redirect focus to the composer. Local inputs, menus, dialogs, text selection, explicit keyboard reading and drag gestures retain their interaction. Native composition belongs to its original editor through confirmation; never replay characters from `KeyboardEvent.key` or move focus merely because a request starts. Window activation and explicit focus shortcuts remain owned by the existing lifecycle and keyboard handlers. Browser composition tests do not substitute for native input-method verification.

`useSearchWindowResize` owns card geometry from natural content and accepted native bounds; `SearchOverlayHost` owns overlay placement. When automatic scrolling enters the answer phase, the geometry owner retains the accepted conversation height before work folds. Answer growth can exceed that floor; session changes, explicit resets and manual resizing release it, and the monitor cap still applies. The measured content and reading scroll room remain independent of this floor. Rust's `search_host` prepares a stationary Windows viewport covering the connected display work areas before show. Maximize, restore, dragging and manual resizing change the panel inside that viewport, never the HWND. `search_region` preserves the shadow in the native paint region, while each region's `inputInset` excludes that shadow from mouse input. On Windows a native pointer hook selects Tauri's existing cursor-passthrough API before input routing; renderer pointer events cannot restore input after passthrough, and `HTTRANSPARENT` alone cannot route to another process. A temporary interaction region must be released on completion, cancellation and error. Dragging changes position only and may leave the card off-screen; overlays and maximize target the panel's monitor. Screen coordinates are physical and renderer geometry uses the host's scale. Only display topology or scale changes refresh the native viewport through the surface preparation protocol.

## Subsystems

Owner pages for areas with their own invariants and contracts:

| Area               | Page                         | Read it when                                                                                     |
| ------------------ | ---------------------------- | ------------------------------------------------------------------------------------------------ |
| Product analytics  | [analytics.md](analytics.md) | Touching the event registry, consent, the delivery queue, the sender, or export/import scrubbing |
