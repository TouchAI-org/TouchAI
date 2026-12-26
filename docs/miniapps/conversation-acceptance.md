# Conversation Miniapps (#229)

The versioned reference uses the existing message_parts table; no SQL DDL is
added. Its `miniapp` part keeps a plain content summary and a validated reference
in data. File checkpoints are durable before a database part may reference them.
This is the concrete reference format described in #229, continued by the user.

- Given an existing conversation, when a registered conversation entry is inserted,
  native code resolves its stable session identity from the database, validates
  the entry and parameters, and writes an initial immutable checkpoint before
  returning the reference. Retrying the same invocation returns that checkpoint.
- Given a saved checkpoint, later state writes do not alter its parameters,
  bindings or initial state. A copied reference with changed fields is rejected.
- Given a historical message, loading or virtual scrolling displays its summary
  without starting guest code. Only an explicit Continue action attaches it.
- Given one reply containing Markdown, OpenUI, an HTML artifact and a saved
  Miniapp reference, each uses its own renderer. OpenUI actions remain disabled
  during streaming; artifact code waits for completion; reading the reference
  does not attach the persistent Miniapp. Legacy widget records use the same
  isolated artifact frame and cannot call the previous global host bridge.
- Given a persisted part, native attach derives the conversation from the actual
  message/session join, verifies the referenced checkpoint and retained code,
  and rejects a reference transplanted into a different conversation.
- Given a missing package, unsupported reference version or revoked grant, history
  remains readable and Continue shows an error. It never runs another revision.
- Given a native view awaiting attachment, changing/unmounting the message discards
  the late response and releases that view. Disabling the app unmounts the frame.
- Given a newly inserted reference in the visible conversation, refresh waits for
  any active response to settle. Switching conversations while that read is pending
  must discard the old result; the selected conversation and model stay unchanged.
- Given an enabled tool in the launcher, main may list installed metadata and open
  declared surfaces, but installation, enabling and code mutations remain Settings
  operations. Remote/opaque origins and Miniapp windows get neither authority.

Import/export readers must preserve the new part and its ordinary text summary.
The independent `.db` backup still cannot include the external checkpoint files;
complete bundle backup remains a separate acceptance requirement.
# Live insertion and refresh

- Given validated parameters, when a target conversation changes, then the valid
  parameter result remains available and only the invocation identity is renewed.
  Empty conversation lists and failed reads are visible and retryable.
- Given a saved insertion, when its conversation is visible, then history refreshes
  without changing the selected model. A refresh that finishes after switching
  conversations must not overwrite the new conversation; streaming defers refresh.
- Given an active historical view, when its app is disabled, then the view closes
  immediately and its immutable summary and parameters remain visible.
- Given an isolated native E2E profile containing a real SQLite conversation, the
  user publishes a conversation app, reviews its permissions, rejects an attempted
  fixed-parameter override and inserts valid parameters through Settings. Opening
  that session through history shows the saved reference; Continue executes the
  original app, publishes a result and preserves form state through history refresh.
  Closing and continuing again retains stored state and fixed parameters. Only the
  empty session is seeded; insertion, publication and replay use production paths.

## History lookup budget

Given a database with 100 sessions, 100,000 messages and 5,000 Miniapp references,
when retrying an invocation in one session, the lookup must traverse that session's
messages and their existing message-part index. It must not repeatedly scan all
Miniapp parts for each message. Measure the query plan with the real migrations;
do not add an index or change the schema for this lookup. The local SQLite probe
is a query measurement, not release or native end-to-end acceptance.
