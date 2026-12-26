# Native navigation isolation probe

This page preserves the early failing candidates. The current production runtime
uses a later Connection-Allowlist design on WebView2 >=156. Its embedded native
probe observed zero TCP/HTTP/UDP and zero guest native commands while exercising
package modules and persistent storage. The independent window storage probe was
separate and did not independently measure network. See the dated
[implementation status](../../implementation-status.md#native-isolation-evidence)
for the exact evidence and remaining G0 gates. The failures below were not rerun
or relabeled as success, and the production adapter does not use their proxy flags.

This is a development diagnostic for #229, independent of the application build.
It is not a product runtime. It deliberately returns a failing exit status when
the proposed container does not enforce its boundary.

Run with an external Cargo target and a dedicated external WebView profile:

```powershell
$env:CARGO_TARGET_DIR = '<scratch>/target/miniapp-isolation'
$env:TOUCHAI_MINIAPP_PROBE_DATA_DIR = '<scratch>/miniapp-isolation-profile'
cargo run --manifest-path docs/miniapps/probes/native-isolation/Cargo.toml --locked
# Windows-only candidate: install an all-sources request filter before loading HTML.
cargo run --manifest-path docs/miniapps/probes/native-isolation/Cargo.toml --locked -- --resource-guard
# Windows-only diagnostic: resource filter plus non-forwarding proxy/engine arguments.
cargo run --manifest-path docs/miniapps/probes/native-isolation/Cargo.toml --locked -- --engine-policy
```

The invisible window loads only the test's inline HTML. Local TCP and UDP listeners
on ephemeral ports observe HTTP requests and WebRTC STUN packets. No external
website or user database is accessed. Use a new profile path for each experiment.
The probe checks actual custom-command execution, opaque-origin localStorage,
fetch, nested frames, images, self-navigation, popups and WebRTC. It denies downloads and
WebView permissions. The native command counter and socket observation are
independent of the guest's reported outcomes. Reporting uses document-title events;
the probe does not grant the guest a reporting IPC command. The fixture is trusted
test code, not an adversary-controlled assertion source.

Observed on Windows on 2026-11-10, Tauri 2.12.4 / Wry 0.57.0 / WebView2 Chromium 156:

- App scripts ran; the native bridge was present.
- Custom-command invocation and localStorage were denied; the native command
  body ran zero times. `fetch` rejected.
- The navigation callback returned false for the outgoing navigation.
- **The listener nevertheless received `GET /probe/navigation`. The isolation
  criterion failed.** This is an HTTP request, not just a speculative TCP connection.

The Windows `--resource-guard` candidate additionally installs
`AddWebResourceRequestedFilterWithRequestSourceKinds("*", ALL, ALL)` while the
window is blank, responds 403 to every resource request, and only then navigates
to the test's data URL. These are the existing `webview2-com` APIs, with no JavaScript
monkeypatch or product CSP/capability change.

- In the initial HTTP-only fixture it intercepted one request: no HTTP bytes were
  observed, but two TCP connections still reached the listener. That narrow result
  was insufficient evidence of network isolation.
- The expanded fixture with WebRTC failed: the HTTP observer received
  `GET /probe/navigation HTTP/1.1` again, the resource callback counted zero, and
  the UDP observer received four packets. Native command execution remained zero.
- The final diagnostic, with the stricter connection criterion, also exited 1:
  two TCP connections, the same HTTP request, four UDP packets and zero native
  command calls. The resource callback counted one on that run; it still did not
  prevent the observed egress.
- The differing resource-event counts mean this candidate has not demonstrated a
  reliable interception boundary. The diagnostic now requires zero TCP connections,
  zero HTTP requests and zero UDP packets. Do not retry it until green or infer a
  specific engine race from these observations alone.

The third `--engine-policy` candidate preserves Wry's default arguments and adds
a host-created non-forwarding loopback proxy, `disable_non_proxied_udp` WebRTC
policy, disabled QUIC/DNS prefetch and host-resolver arguments. It also includes
an explicit preconnect attempt. This isolates a new proposed mechanism; it is not
a retry of the same candidate. The observed result was:

```json
{
  "blockedNavigations": 1,
  "blockedResources": 1,
  "connections": 0,
  "enginePolicy": true,
  "guarded": true,
  "httpRequestSeen": false,
  "nativeCalls": 0,
  "probe": {
    "done": true,
    "ipc": "denied",
    "nativePresent": true,
    "network": "denied",
    "scripts": true,
    "storage": "denied",
    "webrtc": "started"
  },
  "proxyConnections": 3,
  "requests": [],
  "udpPackets": 4
}
```

It exited **1**. Zero target HTTP/TCP traffic does not compensate for four UDP
packets. Proxy connections are expected only to the host's non-forwarding proxy;
the target observer must still see no connections, requests or packets. This
candidate has not proved WebRTC or DNS isolation and is not used in the product.

Microsoft's [NavigationStartingEventArgs documentation](https://learn.microsoft.com/en-us/microsoft-edge/webview2/reference/win32/icorewebview2navigationstartingeventargs?view=webview2-1.0.4314.35)
explicitly states: “For performance reasons, GET HTTP requests may happen, while
the host is responding.” The page was retrieved with normal TLS validation and
the remark checked on 2026-11-10. It supports treating navigation cancellation as
insufficient for network authorization; it does not establish a particular
resource-filter race or explain the UDP behavior.

An earlier blank-window experiment received no initial page-load event. A data-URL
experiment executed the script, but polling with `eval_with_callback` timed out
around the blocked navigation. The title-based diagnostic above captures the actual
boundary result without depending on that callback. This change is in the test
observer, not a retry or workaround in the application.

The failure means neither CSP plus navigation hooks nor this request-filter
candidate is sufficient evidence for a restricted Miniapp container on this stack.
Those candidates were not connected to package execution. Host capability checks remain the
authority for network and external actions. A production design needs an engine-
or OS-enforced network boundary covering WebRTC, preconnections and DNS in addition
to HTTP; replacing guest globals is not a security boundary. Before enabling it,
also validate file/asset/custom protocols and fresh/reused native contexts.
Conversation embedding also needs real subframe IPC identity and navigation tests.
This diagnostic uses a minimal Tauri app; it does not exercise the full production
capability table or establish macOS/Linux isolation, performance or recovery.
