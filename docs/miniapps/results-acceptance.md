# Conversation results (#229)

- An attached `conversation_app` with `conversation:result` can call
  `touchai.conversation.publish({submissionId,text})`. The submission ID is a UUID
  chosen once per result and reused on retries. Text is nonempty, at most 16,384
  Unicode codepoints /32 KiB UTF-8, with no control characters except newlines/tabs.
  No HTML, target conversation, app ID, model or host action can be supplied.
- Native code derives the exact instance, revision, original checkpoint and
  conversation from the current attachment. Preview, standalone apps, paused or
  disabled instances, stale nonces and missing grants cannot publish.
- Native acceptance writes an immutable result under the instance before replying.
  Equal retries return the existing result; a conflicting reuse is rejected.
  At most 64 results are retained per instance under existing storage quotas.
  No automatic deletion or result replacement is performed.
- The trusted conversation host projects accepted results into the original
  message's ordinary text parts using Drizzle and one transaction. The original
  Miniapp reference and current session identity must match; imported/transplanted
  or deleted references cannot redirect a result. Submission IDs are idempotent
  within their original reference. Existing history and initial state are retained.
- Results render as plain text with their source app title. HTML/OpenUI fences
  inside the text do not execute. Search/copy/model context retain readable source
  text. Publication never starts an AI request, changes the current conversation,
  clears a draft or grants another host capability.
- SQLite projection failure leaves the accepted native record available. The
  caller receives a stable projection error and can retry the same submission ID.
  Explicit Continue reconciles retained results without repeating guest execution
  or notification side effects. Ordinary history rendering remains passive.
- A successful SDK return means `{saved:true,submissionId,partId}` after SQLite
  commit. A crash or dropped response is resolved by retrying the same submission
  ID. Once accepted, a result remains valid if the view closes before projection;
  disabling prevents new submissions, not preservation of already accepted data.
- Refreshing the same immutable history reference keeps the currently open guest
  document. A changed reference or explicit stop still detaches it.

Persistent additions: `instances/<uuid>/results/<submission-uuid>.json` contains
`{formatVersion:1,submissionId,checkpointId,sequence,text}`. The bounded sequence
preserves acceptance order even when projections finish out of order. Existing `message_parts` text
data carries versioned Miniapp provenance and the stable invocation identity.
SQLite row IDs are resolved when projecting, not persisted in provenance, so
database import can remap row IDs without changing the result's origin.
No SQL DDL, indexes or migrations change. This extends the #229 persistent
contract under the user's continuing direction; it is not a claim of separate
literal schema approval or human review. Host business projection remains in
the existing Drizzle layer; native owns capability checks and durable acceptance.
