# Miniapp configuration and extension metadata proposal (#229)

Status: implementation and acceptance in progress, 2026-11-20.
The user's continuation followed the status report linking this concrete proposal
and identifying configuration/extensions as unfinished. That continuation is the
implementation direction used here, not a separate literal schema approval or
human review. The [database rule](../agents/product-rules.md#database) applies to
this new persisted JSON record; no SQL tables, indexes or migrations change.

## Product contract

An app can declare one application configuration schema in `contributes.settings`.
Settings renders and edits it without executing package HTML. Entry parameters
remain immutable invocation inputs; configuration is application-wide user input,
and mutable guest state remains separately owned. Fixed parameters are never
replaced by configuration defaults.

The declaration reuses the existing parameter specification:

```json
{
  "contributes": {
    "settings": {
      "schema": {
        "type": "object",
        "additionalProperties": false,
        "properties": {
          "displayCurrency": {
            "type": "string",
            "title": "Display currency",
            "enum": ["CNY", "USD"]
          }
        },
        "required": ["displayCurrency"]
      },
      "defaults": { "displayCurrency": "CNY" }
    }
  }
}
```

This fragment extends the existing manifest; entries remain required. Use the
installed Ajv and Rust `jsonschema` implementations and the existing bounded
schema subset. No remote `$ref`, executable validators, HTML labels or custom
host components. A generated form uses the existing UI primitives. Validation
reports field paths; failure preserves the edited form and prior saved value.
Package titles/descriptions are text and cannot become host instructions.

Configuration contains no credentials. Existing exact-origin native credential
configuration remains the way to enter tokens. Values are readable by the app;
the form must not suggest that a password-shaped field would be secret storage.

## Persistence and compatibility

Use `configuration/<schema-digest>.json` under the existing native app directory:
`{formatVersion:1,generation,schemaDigest,overrides}`. The host computes a digest
of the supported canonical schema; packages cannot choose its path or identity.
Only explicit user overrides are stored. Reads merge that revision's defaults
and validate the result through the same resolver. An incomplete configuration
is reported as needing configuration, never replaced by fabricated values.

Saving requires app ID, active revision, schema digest and expected generation.
Native derives and checks these against the installed package under the existing
management lock. Concurrent edits return a conflict; the UI retains the unsaved
values and offers explicit reload. Missing records start at generation zero.

An identical schema shares overrides across retained revisions. A changed schema
uses a separate record and starts with its declared defaults; old values stay
available for rollback. The user enters and saves values for a changed schema;
copying from a previous schema is not automatic. No automatic coercion,
migration, retention change or pruning. Unknown record versions stay untouched.
Defaults are revision-bound; a package update never writes user overrides.

Configuration remains within the existing 256 KiB JSON and total storage limits,
with at most 32 configuration records per installed app. Adding a 33rd record
reports capacity without deleting one. Existing installation/revision quotas,
no-follow paths, atomic replacement and CAS own the filesystem behavior.

Backup validates and includes configuration records; restored apps remain
disabled and paused. Code-only export/copy omits configuration. Restore conflict
checks include configuration so a backup cannot overwrite newer local choices.
No SQL table, index or migration is required. Older host versions do not support
these manifests; authors declare the required configuration service explicitly.

## SDK and lifecycle

Services are `configuration.read` and `configuration.subscribe`, each
version 1.0.0 and permission-bound to `configuration:read`. Native resolves app
and revision from the attached subject. Guest code cannot choose another app,
save settings, reconfigure credentials, change grants or bypass host review.

`touchai.configuration.read()` returns an immutable effective value and opaque
generation/schema identity. A subscription receives validated replacements,
never patches that callers must reconstruct. A host update event carries only
the affected identity/generation; consumers re-read through native authority.
Allow at most 32 callbacks per document and coalesce duplicate generations.
Detach, pause, disable, revision change and failed initialization release all
listeners; an old callback cannot update a newly attached document.

## Namespaced extension metadata

The top-level `extensions` map contains inert JSON under reverse-domain
keys such as `org.example.catalog`. Limit it to 16 namespaces and 16 KiB total,
using existing depth/node/prototype-key checks. Reserved TouchAI namespaces are
rejected until an explicit host extension contract exists.

The map participates in the immutable package digest and code export. Unknown
namespaces are retained as data and ignored for execution. They cannot register
an entry, override host API compatibility or grant a permission. Host-owned fields
outside this map remain strict; accepting metadata does not accept misspelled
manifest fields.

## Acceptance scenarios recorded before implementation

- Given declared settings, when the user edits and saves through Settings, then
  a new app view reads the validated values without executing code in the form.
- Given two editors, when one saves first, then the stale save keeps both the
  latest persisted value and the second editor's unsaved form recoverable.
- Given running views, when settings change, then each receives one immutable
  replacement without losing its document or altering fixed parameters.
- Given a listener adds another subscription while delivering a replacement,
  when initialization resolves, then the new listener has received the current
  value once and both subscriptions receive subsequent updates.
- Given an updated schema, when a new revision opens, then it cannot silently
  reinterpret old values; rollback recovers the old configuration.
- Given backup, restore, copy and code export, when each completes, then durable
  user configuration follows the stated data scope and no vault secret appears.
- Given revoked authority or a forged identity, when reading/subscribing, then
  native rejects it and late events cannot reactivate the view.
- Given unknown extension metadata, when importing/exporting, then its bytes are
  preserved within bounds and it creates no host capabilities.

Required evidence includes shared TS/Rust fixtures, real native save/conflict/
backup commands, Settings and three-surface update E2E, both locales, and release
P50/P95/memory within the existing 5% regression budget. Do not add these services
to `host.v1.json` before their native implementation and acceptance exist.

## Recorded verification

The production-core checkpoint passes 140 tests, followed by the added
revision-defaults scenario passing with all three configuration cases. The linked
Tauri configuration command test passes with real filesystem state and authority
checks. Guest callback reentrancy first failed before the initial-delivery fix;
the focused lifecycle and integration run then passes 75 tests.

On 2026-11-20, the packaged Windows desktop using WebView2 157.0.4341.60 passes
all three configuration E2E scenarios (`configuration-desktop-review-fixed.log`,
1m19.8s). The real native folder picker imports
`examples/configurable-counter`, Settings saves and grants it, and Search opens
its tool after explicit parameter review. The tool opens a widget and requests
an explicitly selected conversation. All three receive generation 2 exactly
once, retain edited input, and preserve fixed parameters. A second native editor
save causes the stale Settings form to retain 99 and explain the conflict;
explicit reload recovers 50. Disabling closes native views and the conversation
frame. Metadata survives import unchanged. No Miniapp IPC is mocked.

Settings screenshots cover both locales at 968×608 and 1168×748 logical native
window sizes (920×560 and 1120×700 content). Save controls remain accessible and
horizontal overflow is rejected. Screenshots and native captures are under
`e2e-runtime/miniapps/configuration` in the external verification directory.
These are packaged-debug functional checks with the existing E2E browser flags;
they do not establish production isolation or release performance.
