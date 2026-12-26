# Theme integration (#229)

- Given an application using `touchai.ui.mount`, the host provides the compiled
  TouchAI Button, Input, Switch and Badge primitives with the same token and motion
  sources. The bundle remains inside the guest document. It loads before app code,
  needs no CDN or template compiler, and grants no host capability.
- Given shared controls holding user input, theme updates change their semantic
  tokens without replacing controls or losing input. Unmount and page exit release
  Vue roots; duplicate targets, foreign documents and more than eight mounts fail.
- Given any registered surface or a saved draft preview, opening it supplies the
  resolved public CSS aliases plus a versioned, immutable theme snapshot with mode,
  locale, reduced-motion preference and revision. No private CSS token is exported.
- Given a running form, changing host theme, language or reduced motion updates the
  snapshot and notifies subscribers without navigating or replacing the document.
  The application keeps its classes, language attribute and layout. Shared
  controls use TouchAI typography and semantic tokens.
- Given a legacy document that does not bind host variables, it can still read
  theme metadata. This compatibility path is not the authoring UI contract:
  newly generated applications use the shared controls and tokens.
- Given malformed metadata, unsafe CSS, another frame or a stale nonce, the whole
  update is rejected and the previous snapshot/styles remain intact.
- Given duplicate updates, removed subscriptions or page exit, no duplicate or
  later callback is delivered. Each document permits at most 32 subscriptions.
- Given an Artifact using the shared frame without a custom theme source, its
  existing theme message contract remains unchanged. Miniapp supplies its own
  versioned envelope through an optional shared-frame theme source.

The transport is ephemeral; this adds no persisted data shape. Native validates
the bounded envelope before attaching/updating. Guest validation additionally uses
the engine's CSS parser. Native theme/focus and release performance remain separate
acceptance gates; DOM tests alone do not establish them.
