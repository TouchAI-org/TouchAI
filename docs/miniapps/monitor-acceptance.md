# Controlled monitoring (#229)

The background worker polls a declared HTTPS data source; it never runs package
JavaScript, Agent prompts or tools. It reuses the native HTTP policy, vault and
notification boundary. Tokio owns timers and cancellation. Window lifetime and
monitor lifetime are independent; both belong to an explicitly authorized instance.

- An entry may declare one monitor with `urlParameter`, `intervalSeconds`
  (60–86,400) and an optional JSON-pointer alert. The URL comes from the instance's
  validated parameters and must match an exact declared network origin.
- `network:request` and `monitors:run` must both be declared/granted. A monitor is
  off by default; Settings explicitly enables it per instance. A conversation
  instance requires the same opt-in. Restored backups disable monitoring.
- Polling returns bounded JSON with source/fetch times. Readings preserve the last
  successful value on HTTP/parse/network failures and expose the last error/time.
  The app decides its display and marks old readings stale. A countdown cannot
  constitute server-confirmed reset.
- Alerts use one JSON Pointer, `eq`, `gte` or `lte`, and a scalar instance parameter
  value. They notify only on a false-to-true transition; repeated true
  readings do not repeat notifications. The first successful true reading alerts.
  Delivery also needs `notifications:send` and the existing notification budget.
- At most 16 monitor instances run, with one request per instance at once; all
  jobs share the HTTP concurrency and per-app request limits. Failures back off
  up to 15 minutes or the configured interval when it is longer. Sleeping/exit never
  creates catch-up runs. Resume/restart polls once and schedules from completion.
- Pausing/disabling/revoking cancels active work. A response from before a toggle
  cannot overwrite newer state. Closing the HTML view leaves an opted-in monitor
  running; completely exiting TouchAI stops work.
- Persist `monitor.json` separately from app-owned state and immutable instance
  identity. It contains version, generation, enabled preference, bounded reading,
  attempt/error and alert-transition state. No SQL DDL or credential data is added.

Stock/tibo examples must use configured real endpoints and source data. This
contract does not invent a tibo API or report fixture data as a live service.

Implemented: native timer/cancellation, current-authority checks before/after HTTP,
generation-checked completion, masked bearer injection, notification budget,
Settings switch/status, guest read-only API, backup and configurable examples.
Completion/notification holds the shared lifecycle permit. The management boundary
serializes synchronous filesystem transactions within the process, including guest
state, placement and monitoring; its mutex never spans network work or an async
database export. An external process or retained backup snapshot can defer a sample
until the normal next interval, with a visible instance diagnostic; no queued
replay is created.

The application stores an alert transition before submitting its OS notification.
If notification submission fails, the last error is saved and exposed without
undoing the successful measurement or automatically repeating the notification.
Unknown response types are errors, not false reset signals. Service content never
becomes a prompt, code or markup. The example re-arms only after a real false value.

Outstanding acceptance: installed OS notification delivery, live configured
stock/Tibo endpoints, native sleep/resume and release resource measurements.
