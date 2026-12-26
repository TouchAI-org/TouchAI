# Response cancellation patch for Miniapp #229

This is the Rust portion of the already installed `tauri-plugin-http` **2.5.9**,
copied from its crates.io archive, upstream revision
`5c7668b6bb7c9a509f394d584568b3a922161e50` (`plugins/http`). Upstream Apache-2.0
and MIT licenses and notices are retained. The original manifest is included;
Cargo uses the registry-normalized manifest without changing dependencies/features.
The app's existing lockfile pins every dependency. Its HTTP package entry loses
only the registry source/checksum because it now resolves this local patch.

The actual Miniapp AI cancellation acceptance exposed a retained provider SSE
connection: `fetch_cancel_body` removed the resource, but a pending `chunk()` held
an `Arc` and continued waiting indefinitely. The upstream commands at revision
`2fbd56342730f2fe7067dfa3c00760fae2bb201f` still had this behavior when checked on
2026-11-11. A frontend stream wrapper cannot drop that native reference.

The patch uses the existing Tokio mutex/watch primitives to serialize reads and
signal resource closure. A pending read then drops the response and returns the
existing cancellation error. An idle response drops immediately. End-of-stream
and read errors release the response resource. This also removes the previous
unchecked mutable alias of the shared response. IPC methods, payloads, body byte
framing, URL/permission policy, cookies and TLS settings are unchanged.

`build.rs` additionally embeds TouchAI's existing Common Controls v6 manifest in
Windows test executables; without it, a GUI-linked dependency test exits before
running with `STATUS_ENTRYPOINT_NOT_FOUND`. No new manifest is introduced.

Run the real TCP/command tests against the app's exact lockfile, from the repo:

```sh
cargo test --manifest-path apps/desktop/src-tauri/Cargo.toml --package tauri-plugin-http --lib --locked
```

The app's existing Tauri test and Tokio features also support these tests; no new
dev dependency, workspace, feature or separately resolved lockfile is needed.
The native Miniapp desktop suite additionally checks AbortSignal → task runtime →
provider socket closure and persisted cancellation with the production JS plugin.

Replace this directory and `[patch.crates-io]` entry with a reviewed upstream
release once it passes the same stalled-read and desktop regressions. Until then,
updating the HTTP plugin requires reviewing this small cancellation delta and
rerunning those tests. This is a shared provider transport change, not a new
Miniapp network permission or alternate HTTP implementation.
