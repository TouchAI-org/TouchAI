# Stock and reset monitors

This importable package has two entries. Each registers a square widget, a search
tool and a conversation app, sharing the same HTML and native background worker.
It contains no quotes, reset events, credentials or simulated live service.

Before import, replace `https://api.example.com` in `manifest.json` with the exact
HTTPS origin of your configured service. Supply its full URL as `endpoint` when
opening an entry, and save a parameter preset for reuse. Use the Settings vault
for a bearer token if the service requires one. Never put a secret in the URL,
source code, parameters or exported package. Endpoints requiring other auth
schemes need a service adapter; the package does not bypass the native broker.

The stock endpoint must return a JSON object with a finite numeric `price`.
Optional symbol, currency and source timestamp fields remain visible in Source
data. The `threshold` parameter triggers one notification when `price >= threshold`
becomes true; the initial matching reading also notifies. Values are displayed
without an assumed currency or unit.

The reset endpoint must return a JSON object with boolean `resetConfirmed`.
Optional `resetAt` is an ISO 8601 timestamp displayed as an expectation. Only a
true server field confirms a reset; passing the expected time does not. The
service must return false again between distinct reset events to rearm this
transition rule. There is no guessed Tibo URL or undocumented account API here.

Package `manifest.json` and `app/` together at the root of a ZIP file and give it
the `.miniapp` extension; do not include the enclosing `monitors` directory. The
interface uses TouchAI's shared Button and Input components through `touchai.ui`.

Import the complete file, install, review permissions, open an entry, then enable Background
monitoring for its saved instance. Polling continues with the window closed while
TouchAI remains running. Each conversation instance needs its own opt-in. Pause,
disable and exit stop it. Data remains visible during errors, becomes stale after
three minutes, and is preserved by backup; restored monitors are off.

The Refresh button reads the retained native result. It does not trigger an extra
network request or reset the background interval. The detailed data stays collapsed
in tools/conversations and is omitted from the compact widget. All service content
is inserted as text, including JSON with HTML-like strings.
