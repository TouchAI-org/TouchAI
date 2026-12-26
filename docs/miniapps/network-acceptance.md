# Scoped HTTP (#229)

The SDK exposes `touchai.network.request({url, method?, body?})` through the
authenticated native instance. Manifest `network.origins` lists at most 16 exact
canonical HTTPS origins; Settings displays them with `network:request` before
enabling that revision. No wildcard, credentials, IP literal, nondefault port or
local destination is accepted. This is a new Miniapp broker capability within the
requested external-interaction scope, not a browser CSP or global Tauri scope change.

- Given an approved instance, requests can use GET or POST only for an exact
  declared origin. GET has no body; POST accepts a bounded UTF-8 body. No arbitrary
  request headers, cookies, host credentials or redirects are forwarded.
- Before connection, resolve DNS with a deadline, reject any nonpublic address,
  and pin the validated addresses for this request. Proxies are disabled. Native
  HTTP uses the existing reqwest implementation and its TLS validation.
- Bound request/response sizes, concurrency and total elapsed time. A stalled,
  oversized, non-UTF-8 or redirected response produces a stable error. No endpoint,
  request body or response body is logged.
- Disabled, paused, closed, preview or ungranted instances cannot initiate a
  request. Revalidate after DNS and before returning data; closing/revoking the
  instance cancels in-flight HTTP work. The OS DNS resolver cannot be force-cancelled;
  its two-slot admission permit remains held until it actually returns, even if
  the caller times out or closes, so abandoned lookups cannot accumulate. Permission belongs to the retained revision,
  and a new version never inherits an expanded network origin list.
- A successful response includes HTTP status, bounded body, content type, source
  Date when supplied and a host receipt timestamp. HTTP errors are distinguishable
  from transport failures. Applications must show stale/error state when refresh
  fails and must not infer server-confirmed resets from a local countdown.

Settings may configure a bearer credential for this exact app, revision and
origin through [the system-vault broker](credentials-acceptance.md). Native code
injects it after DNS validation; no credential read API is exposed to guests.
Local-network connections and unattended schedules have separate contracts.
