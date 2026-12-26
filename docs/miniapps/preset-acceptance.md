# Saved launch presets (#229)

- Given an installed entry with parameters, Settings can save a named combination
  of arguments and fixed bindings after native schema validation. Reopening
  Settings or launch review can explicitly select it without executing code.
- Given a saved `CNY`/360-month preset, closing and reopening the native Settings
  entry form reloads its inputs from storage. Selecting it restores fixed and open
  values; a subsequent real conversation invocation retains those fixed values.
- Presets are snapshots of launch inputs, not grants. Selection populates the
  review form; normal launch validation and revision checks still apply. Changes
  to a preset do not mutate running instances or saved conversation references.
- Saving uses a configuration generation and current package revision. Concurrent
  edits, unknown preset IDs, duplicate names for an entry/mode, excessive content,
  and arguments that repeat fixed fields fail without replacing previous data.
- Updates retain preset bytes. Each read validates presets against the current
  manifest; incompatible entries remain visible but cannot be selected until the
  user explicitly edits and saves them against that version.
- Main can read preset metadata. Only trusted Settings can save it. Guests and
  external origins cannot read or write this host configuration.
- Missing records mean an empty list at generation zero. Unknown versions and
  damaged records remain untouched. There are at most 32 presets per installation
  and 256 KiB per record. This first implementation does not prune presets.

`presets.json` is a separate native-owned file beside `app.json`, with
`formatVersion:1`, CAS `generation`, and `presets` containing host-assigned `id`,
`name`, `entryId`, `mode`, `arguments` and `fixedBindings`. It is user configuration
within #229's persistent Miniapp scope, not app-owned SDK state. No SQL migration
or grant change is required.
