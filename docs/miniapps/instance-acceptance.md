# Instance and state continuation (#229)

These scenarios precede the new native behavior tests. They extend the concrete
file-based proposal already presented before the user's continuation; no SQL
migration, deletion, pruning or backfill is introduced.

- Given a disabled installation, when a launch is requested, then no instance or
  state is created. Enablement binds the reviewed permissions to the current
  revision and uses the activation generation to reject stale management actions.
- Given a reusable tool, when the same revision, entry, parameters and fixed
  bindings are opened again, then its instance is reused; explicitly opening a
  new copy creates an independent identity and state.
- Given a conversation application, when an invocation is retried, then the
  same conversation and invocation ID return the original instance. Reusing the
  invocation ID with changed parameters fails. A different conversation never
  inherits that instance.
- Given fixed bindings or an unregistered surface, when launch arguments conflict,
  then native validation rejects the request before creating any instance files.
- Given an authorized instance, when it writes bounded JSON with the current
  generation, then the state survives a fresh read. A stale writer receives a
  conflict and the last valid state remains unchanged. App and instance scopes
  remain separate.
- Given an updated app, when an existing instance or saved conversation resumes,
  then it retains its immutable code revision and that revision's reviewed grants.
  New launches use the active revision and require its own permission review.
  Disabling clears every revision's grants and stops all instances; reenabling
  the current revision cannot silently restore revoked historical permissions.
  Code rollback never rolls user state back.
- Given an instance with saved placement or restore preferences, when metadata
  changes, then historical references and authenticated state access remain bound
  to the immutable app/revision/entry/parameters/context identity.
- Given a paused instance, new attachments and SDK access are rejected while its
  state and historical reference remain readable. Resuming restores access after
  native revision and permission checks; stale preference updates fail.
- Given opted-in widget or tool instances, one startup restoration per native app
  process reopens at most eight without stealing focus. Paused, disabled and
  conversation instances are never restored automatically. Corrupt preferences
  produce diagnostics, and unsupported platforms remain unavailable.
- Given one damaged instance among saved instances, listing returns the healthy
  instances and a bounded diagnostic for the damaged record without modifying it.
- Given a restored input record containing excess text or unsupported file handles,
  native read rejects it before guest code or storage can use it.
- Given a forged instance record, unknown state version, unsafe linked file or
  oversized value, when storage is accessed, then the request fails without
  replacing the existing record. Failed final replacement retains the last
  complete state and reports the interrupted staged operation.
- Given a runtime with no verified execution boundary, when callers request
  enablement or attachment, then the native command refuses execution. Core
  persistence tests alone do not satisfy this runtime precondition.
- Given an attached application, when the SDK requests state, then it sends no
  app identity, matches only its host/nonce/request response, bounds pending work
  and payloads, and rejects pending calls when the view closes. The native host
  resolves the storage scope from the authenticated attachment.
- Given two native view owners, when either requests assets or RPC for the other's
  attachment, then it receives no bytes or subject. Revocation immediately removes
  both assets and RPC authority; repeated cleanup is harmless. View count and
  aggregate retained bytes are capped before registration.
- Given a running standalone tool or widget, host theme changes deliver only
  public variables to that exact document nonce. Inputs and state survive the
  update, stale messages are ignored and closed views stop receiving changes.
  An app that opts out keeps its styling. The host listener is removed on unmount.
- Given an installed application in Settings, when enabling it, then the requested
  permissions are visible before the user confirms. Runtime unavailability remains
  a localized error. Once enabled, validating an entry permits an explicit open
  in its registered tool/widget mode; conversation mode requires a real target.

The first implementation adds a generation to `instance.json` for future
placement/restore changes. New instances default to `restore:false`; creation
never schedules background work or changes operating-system autostart settings.
