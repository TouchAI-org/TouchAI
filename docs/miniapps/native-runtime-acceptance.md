# Native Miniapp continuation (#229)

Acceptance scenarios recorded before implementation:

- Given the same package parameter declaration, when a caller supplies defaults,
  open arguments and fixed bindings, then Rust and TypeScript produce the same
  values or stable rejection code. Explicit null, unknown fields and fixed-field
  overrides are rejected before execution. Schema evaluation never retrieves a
  file or network resource.
- Given a package selected from inspection, when its bytes change before preview,
  then preparation rejects the stale digest. A successful preparation returns the
  exact bytes it hashed, with no second file read or installation side effect.
- Given an inspected entry, when the user checks its parameters in Settings, then
  the native validator resolves them and shows field errors without executing HTML.
  An unregistered entry or surface cannot be selected by crafting an IPC request.
- Given untrusted HTML, native execution is enabled only after actual WebView
  evidence proves command, navigation and resource isolation. Browser iframe tests
  alone do not meet this criterion.
- Given the real shared SearchSession, when the user presses Enter, pages results,
  cancels preparation or changes a package, then only the current declared action
  may launch. Tab never launches a Miniapp. Cancellation settles preparation even
  if native I/O has not returned; its bounded work slot stays occupied until it
  actually settles. A native launch already committed retains its success outcome.
- Given the supported Chrome 105 runtime, when the user activates a Miniapp, then
  cancellation works without relying on the newer AbortSignal.any API.
- Given an unknown native error name, when entry validation fails, then Settings
  shows its localized generic error without resolving inherited object properties.
- Given Unicode parameter names, when native preparation returns fixed fields,
  then their order matches JavaScript's UTF-16 sort, including non-BMP characters.
- Given a host-served response with an enforced Connection-Allowlist, when the
  same native adversarial fixture attempts HTTP, navigation, preconnect and WebRTC,
  then independent TCP/UDP observers must receive no guest traffic. This new
  exploratory candidate preserves the failing data-URL candidates; an unsupported
  engine must fail the probe, not silently ignore the response policy.
- Given a real local Tauri parent and a sandboxed remote-origin Miniapp iframe,
  when the guest tries native IPC, parent DOM access, navigation and WebRTC, then
  only the trusted parent's control command may execute and the observers remain
  empty. The same fixture must also run without process-wide proxy arguments,
  because a conversation shares a browser environment with normal host requests.
- Given a native retained HTML package, when preparing a runtime document, then
  the SDK runs before package scripts, the complete document and its attributes
  remain intact, and invocation strings cannot break out of the bootstrap data.
  Host-owned response headers apply sandbox and connection policy to every HTML
  response. Package-controlled markup cannot remove those headers.
- Given an optional native-document adapter on the shared frame, when the frame
  mounts, then it uses the native URL and identity without a srcdoc attribute.
  Theme/lifecycle messages retain their existing behavior. Only the matching
  frame and nonce can reach the supplied request adapter; ordinary Artifact
  callers get no native-document or RPC capability implicitly.
- Given implemented storage and theme services, when a package requires their
  supported version, then installation and search preflight agree on compatibility.
  Unknown services and unsupported major versions still fail before installation.
- Given two attachments owned by the same webview, when a native message names
  another attachment's nonce, then its actual source URL cannot authorize that
  request. Closing an owner during preparation must prevent late attachment.
- Given a native mutation that has committed, when window cleanup fails, then the
  user receives an explicit uncertain outcome and can refresh the saved record.
  Revocation always removes every attachment before closing any window.

Persisted installation, grant and instance formats remain subject to the existing
explicit-approval rule. This continuation does not turn package folder names into
installed identities. No database or security allowlist is widened.
