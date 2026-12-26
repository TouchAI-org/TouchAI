# Scoped bearer credentials (#229)

The existing Windows SDK bindings own Credential Manager access. No application
file, package, parameter, guest message, export or log contains a saved token.
Credentials are scoped to the native app UUID, immutable revision and exact
declared HTTPS origin. They are not TouchAI's own provider credentials.

- Given a declared origin, Settings can save or remove a bearer token explicitly.
  Readback exposes only origin, configured state and an opaque change version.
  A stale application generation, revision or credential version rejects the save.
- Given a saved token, an authorized HTTP call injects it into Authorization only
  after public DNS validation, before connection to that exact origin. Guest code
  cannot select an unrelated credential, supply headers or read the stored token.
  Redirects remain disabled. Network disable, archive, pause and detach still apply.
- Given a copied app or newly published revision, it has no inherited credential.
  Settings must configure that revision explicitly. Preview has no authority.
- Given an unavailable OS credential vault, fail visibly with a stable code;
  never fall back to plain text. Credential Manager's encrypted blob contains a
  versioned record and host-generated CAS UUID, with no SQL/file-schema change.
- Given invalid or oversized input, reject before writing; a failed save leaves
  the previous credential usable. Token values and raw OS errors are never logged.

First implementation supports RFC 6750 bearer tokens (up to 2,048 ASCII bytes) on
Windows, where the Miniapp runtime is currently available. Other authentication
schemes and platforms require their own adapter. An approved remote service can
return arbitrary response content; this contract prevents direct vault reads,
not deliberate token reflection by that service.
# Restore isolation

Credential keys also bind the native application directory identity (volume,
file identity and creation time). A copied or restored application, even under
the same app/revision UUIDs on the same machine, requires local credential setup.
Reopening or editing the original directory keeps its credentials. No credential
namespace, token or vault blob is exported with code or data; no SQL or new JSON
shape is required. Moving data by copying directories intentionally resets this
authority. An unavailable native directory identity fails closed.
