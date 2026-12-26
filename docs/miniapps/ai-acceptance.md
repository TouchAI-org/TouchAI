# Controlled AI requests (#229)

- Given an attached, enabled app with `ai:request`, when it calls
  `touchai.ai.request({prompt})`, the trusted host shows its local app name,
  the exact prompt and selected model. Every call needs confirmation. Rejection
  returns `AI_DENIED` and starts no task. Draft previews have no AI authority.
- Approval starts a new conversation through `sessionTaskCenter`, with the model
  that was shown in review. It does not read or clear the current editor, inherit
  an existing conversation, or expose provider credentials to the app. Existing
  tool approval and task history remain owned by the conversation runtime.
- The result contains only final response text, bounded to 32 KiB. It contains no
  reasoning, tool records or prior conversation history. It is not executed as
  HTML. Errors return stable codes, never provider credentials or raw exceptions.
- There is one outstanding AI request across apps and at most three requests per
  minute per app. Prompts are at most 8 KiB. Requests expire after three minutes,
  including review; the Miniapp broker does not retry or replay after restart.
  The existing task runtime may apply its normal provider retry policy.
- Closing the source document, disabling or pausing the app, cancelling through
  `AbortSignal`, or a host timeout cancels the task. The trusted host checks native
  authority before starting and at most one second apart while running. Losing
  that check cancels the task; it does not continue on stale authority.
- Native requests are claimed once by the main trusted renderer. Events contain
  no prompt. A late reply, cross-document cancellation, preview or non-main
  command cannot settle another request. Reloading a claimed renderer does not
  repeat a model request. Memory records expire; no SQL structure is added.
- Given the main host closes while a native claim is in flight, when that claim
  resolves, the host cancels the claimed request immediately. No review, model
  request or conversation starts, and the request does not occupy admission
  until its three-minute deadline.

## Native desktop acceptance

- Given an enabled standalone Miniapp and an isolated configured model, when
  the user declines the actual operating-system confirmation, then the app sees
  `AI_DENIED`, the provider receives no request and no task is persisted.
- Given the same app, when the user reviews the exact prompt/model and approves,
  then a real task uses a fresh conversation. A requested tool still requires its
  ordinary separate approval. Only the final answer returns to the Miniapp; the
  existing editor and source conversation stay intact.
- Given an approved request whose provider has not finished, when the Miniapp
  aborts, then the native provider connection closes and SQLite records a
  cancelled turn while the source Miniapp remains open. No final answer is
  delivered after cancellation; closing the source is not needed to finish it.
- Given a native provider read already waiting for a body chunk, when its response
  resource is closed, then the read returns cancellation and the TCP peer observes
  closure within two seconds. Cancelling before the first read also releases the
  connection. Completed responses retain their original bytes and release their
  resources at end of stream.
- Given a real imported widget or conversation application, when its AI request
  is approved, only the final text reaches that surface. Closing the source while
  a later provider response is pending closes that connection and persists a
  cancelled task. Revoking the conversation application's grant does the same.
- Given a standalone application with an approved pending request, when the main
  task host reloads, the provider connection closes without replaying the request.
  The application remains present and receives a cancellation outcome. Its turn
  and active attempt are durably cancelled even if the old renderer cannot finish
  its asynchronous provider unwind. Already completed turns, previous attempts,
  saved output and unrelated tasks retain their data. Both status writes are one
  native transaction; failure leaves both unchanged and reports persistence failure.

These desktop checks use a deterministic loopback model endpoint in an isolated
profile. They do not replace the task center, Miniapp IPC, OS confirmation or
SQLite with mocks. They verify integration, not a live model's answer quality.

The new conversation can use the existing Agent tools under their normal
approval policy. The confirmation states that the final answer is shared with
the requesting Miniapp. Native review and cancellation are covered by the desktop
acceptance group; other surfaces and complete lifetime/release resource acceptance
remain separate gates.

The stalled-provider test reproduced a native `tauri-plugin-http` 2.5.9 defect:
removing a response resource did not interrupt a body read that retained an `Arc`.
The [local dependency patch](../../apps/desktop/src-tauri/vendor/tauri-plugin-http/TOUCHAI-PATCH.md)
preserves the current API, permissions and dependency versions, uses Tokio
mutex/watch to cancel the read, and drops the response on cancellation/EOF/error.
The real TCP regression first failed on the two-second cancellation deadline;
all five response cases and eight upstream scope cases now pass. This shared
provider transport patch must be reviewed when updating the dependency.

The earlier packaged authoring group passes **11/11** in 5m16s
(`native-ai-surface-race-e2e.log`), including denial, tool approval and explicit abort. It uses
WebView2 156.0.4314.58 at 150% DPI and retains the source window through the
socket-close and persisted-cancellation assertions. These functional results
do not establish production isolation or release resource budgets.

The additional real imported lifecycle group passes **3/3** in 4m22.8s
(`ai-lifecycle-driver-options.log`) on WebView2 157.0.4341.60 /150% DPI. It verifies
widget/conversation final-only answers, source close/revoke and independent-window
host reload. Reload first exposed a retained connection, then an unfinished SQLite
status write. Native host authority cancellation plus page-unload abort closes the
connection. The task owner submits its bounded turn/active-attempt status update
through the existing database batch command's optional atomic mode before unload;
SQLx completes the transaction without further renderer callbacks. Completed rows,
other tasks and saved output remain intact. SQLite regression and native rollback
tests fail before their fixes, then pass; the broader task/host regression passes
**303/303**. No persisted format, SQL structure or security scope changed.
