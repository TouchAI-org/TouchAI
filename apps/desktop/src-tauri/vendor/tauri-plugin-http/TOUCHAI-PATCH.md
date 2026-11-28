# HTTP resource lifetime patch

This directory contains `tauri-plugin-http` 2.9.0 from crates.io, under its
original MIT or Apache-2.0 license. Archive SHA-256:
`c278945f30912c8c32728265c66d16ca1b139509c4874d00579f5c8c5276605a`.
The registry metadata and standalone upstream lockfile are omitted; the app's
Cargo lockfile resolves its dependencies. Three whitespace-only lines in the
upstream changelog are trimmed for the repository's whitespace check.

TouchAI issue: https://github.com/TouchAI-org/TouchAI/issues/859

Source modifications are confined to `src/commands.rs`. Cancelling
before `fetch_send` starts must remove the request and unused abort receiver
as well as the abort sender. Otherwise each such cancellation retains two
native resources until the webview closes. An active send already owns its
receiver and request reference, so signalling cancellation still wakes it and
its normal cleanup remains valid.

Response resources also signal outstanding body reads when closed. Upstream
only removed the resource-table entry; a pending read kept its own reference
and socket until the server sent data or closed. The patch uses Tokio's existing
watch channel and async mutex to interrupt pending and queued reads on resource
close and serialize mutable response access.
It preserves pull-driven streaming without a background reader or added buffer.

The regression is `../../tests/http_resources.rs`. It exercises completed,
discarded and failed responses, cancellation before sending, during a send and
during a stalled body read, raw request/response bytes, and scope denial through
the real plugin handlers.
Remove this patch and return to the registry dependency when an upstream
release passes those tests. HTTP scopes, redirect/proxy/TLS/cookie behavior,
streaming and JavaScript code are otherwise upstream 2.9.0.
