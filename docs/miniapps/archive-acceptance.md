# Reversible application archive (#229)

- Given an enabled application with saved instances and state, when the user
  archives it in Settings, the activation atomically becomes archived and disabled,
  all revision grants are cleared and every running attachment is revoked. Code,
  presets, state and conversation references retain their identities and bytes.
- Given an archived application, search and startup restoration do not run it.
  Enabling it directly is rejected. Settings can inspect, export or restore it.
- Given a restored archive, it is visible in the ordinary management list but
  remains disabled until the user reviews permissions again. Restoring does not
  reopen windows or silently restore an old grant.
- Given stale Settings state or an interrupted operation, generation checks and
  the existing atomic activation record preserve the latest committed choice.

The activation format adds optional `archived:false` for earlier v1 records. The
archive is a reversible activation state, with no file moving, retention change,
data deletion or SQL migration. Older readers that reject the additional field
fail closed and preserve the record. No automatic archive cleanup is introduced.
