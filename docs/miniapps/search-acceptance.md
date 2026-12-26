# Search integration (#229)

- Given enabled applications with declared search contributions, querying the shared
  launcher shows their entries beside other providers and runs their registered action.
- Given an editor selection, only selected text and selected attachment identifiers
  are captured on activation. Model tags, unselected attachments, native paths and
  the query itself are excluded. Providers receive input kind hints only.
- Given the same query with a changed input selection, input-dependent results are
  refreshed. A prior result cannot use a newer selection silently.
- Given required parameters or a conversation target, launch waits for an inline
  form. Escape, hidden search surface, query replacement or unmount cancels it.
  Paste and keyboard input in that form are owned by the form.
- Given launch review temporarily disables the search editor, its content and
  selected input remain unchanged. Disabling/re-enabling alone must not publish
  a new input version and cancel the launch that requested review.
- Given a keyboard-activated result that needs review, the first available form
  control receives focus. Escape works immediately without another pointer click.
- Given permission changes or disabled applications in another window, stale
  results are invalidated before their native catalog refresh finishes.
- Given a transient catalog failure, the host removes incomplete registrations;
  starting again can recover without duplicate providers or listeners.
- Given a native E2E search fixture with file results alongside Miniapp contributions,
  searching displays the fixture through the shared immutable result contract;
  hiding and reopening the surface retains the query and results without a second
  completed analytics interaction.
- Given the shared renderer no longer exposes a global prompt action, native
  conversation expansion is exercised through the existing test-only E2E bridge.
  The native suite must not depend on a removed guest-facing global.
- Given the earlier desktop group closed Settings through WebDriver, Miniapp
  authoring uses a fresh desktop session and isolated profile. It cannot reuse the
  driver's closed handle for the application's retained Settings window.
