# Application notifications (#229)

- Given an enabled application with `notifications:send`, an attached production
  guest can call `touchai.notifications.send({body})`. Native code derives the
  application identity and title; a guest cannot impersonate another app or set
  an icon, action, executable, link or OS notification identity.
- Body text is bounded to 1,024 Unicode codepoints / 4,096 UTF-8 bytes. Reject
  blank text and control characters other than line breaks and tabs.
- All instances of one app share three submissions per minute. The bounded
  native budget survives closing and reopening a view and clears expired entries.
- Paused, disabled, archived, preview and detached callers cannot send. Recheck
  authority before the irreversible OS submission. A notification already
  accepted by the OS cannot be unsent by closing the application.
- Windows receives plain text through the existing Windows SDK and the existing
  application notification identity. Return `{queued:true}` only after the OS
  accepts the submission; this does not claim the user has seen it. Disabled OS
  notifications and submission failures produce stable errors without body text.

The installed Tauri notification plugin 2.3.3 discards the asynchronous desktop
delivery error. This adapter therefore follows the application's existing WinRT
notification integration, using the same mature Windows SDK bindings so that
submission errors remain observable. Native desktop display still requires an
installed application and OS acceptance evidence.
