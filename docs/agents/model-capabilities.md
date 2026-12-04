# Model capabilities migration

## Scope and delivery

The maintainer approved this design and waived a separate issue/RFC issue in the
implementation conversation. The implementation is a three-PR stack:

1. Models/Core: SDK 7, typed API operations, neutral media and Agent contracts.
2. Desktop: connection policy, application APIs, assets, persistence and replay.
3. UI: capability-aware selection, ordered multimodal replies and generation.

PR 1 changes no database schema, persisted JSON shape, retention policy or UI.
Any such change in PR 2 still requires explicit approval. Knowledge indexing and
offline inference are owned by other contributors, not this stack.

| Stack layer | GitHub base | Deliverable and acceptance | Migration difficulty |
| --- | --- | --- | --- |
| PR 1 · Models and Core | `main` | SDK 7 adapters, typed results, scoped cancellation, media publication and replay contracts. Existing chat hosts can upgrade independently. | Medium for API operations. High for preserving output order through the Agent loop. |
| PR 2 · Desktop APIs | `stack/model-capabilities-01-core` | Bind each purpose to an operation, connection and model. Main checks privacy and lease validity on each request, publishes original assets, resolves replay projections and records usage. Test restarts, connection changes and old sessions. | Highest. Asset identity, writes and crash recovery span storage and execution. |
| PR 3 · UI | `stack/model-capabilities-02-desktop` | Settings filter by purpose and capability. Conversation and history render ordered parts from the same projection. Generation exposes progress, cancellation and access to the original. Test keyboard access and minimum window size. | Medium once the Desktop contracts land. |

Branch each child from its parent head and review its GitHub diff against that branch. After squash-merging a parent, carry the child's own commits onto the new base and update the child's GitHub base.

```mermaid
flowchart TB
  subgraph UI[PR 3 · UI]
    Settings[Connection and purpose settings]
    Chat[Conversation, history and generated images]
  end
  subgraph Desktop[PR 2 · Desktop main window]
    API[Injected application APIs]
    Bind[Purpose binding and model descriptor]
    Policy[Connection lease, credentials, privacy and usage]
    Assets[Original assets, replay projection and persistence]
  end
  subgraph Foundation[PR 1 · Platform-neutral packages]
    Core[Agent Core · existing turn loop]
    Language[Language stream]
    Typed[Decision / Embedding / Rerank / Image]
    SDK[Connection-bound SDK 7 adapters]
  end
  KB[Knowledge workflow · separate owner]
  Settings --> API
  Chat --> API
  KB -->|injected embedding and rerank| API
  API --> Bind --> Policy
  Policy -->|chat turn| Core --> Language
  Policy -->|standalone request| Typed
  Language --> SDK
  Typed --> SDK
  Core -->|publish bytes| Assets
  Assets -->|opaque reference| Core
  Assets -->|authorized replay bytes| Language
```

### Design references

- LobeHub separates its model runtime and model definitions. TouchAI uses operation ports for invocation and model descriptors for discovery and selection. [Runtime](https://github.com/lobehub/lobehub/tree/HEAD/packages/model-runtime) · [Model definitions](https://github.com/lobehub/lobehub/tree/HEAD/packages/model-bank)
- Cherry Studio exposes provider configuration, image generation and knowledge workflows as distinct product surfaces. The TouchAI design lets each purpose select its own model on a shared connection. [Cherry Studio](https://github.com/CherryHQ/cherry-studio)
- Dify providers implement distinct LLM, text embedding and rerank contracts. The TouchAI knowledge workflow receives embedding and rerank operations and owns its index lifecycle. [Dify model plugins](https://github.com/langgenius/dify-official-plugins/tree/main/models)

## PR 1 acceptance scenarios

- Given an existing chat connection, when SDK 7 sends trusted host messages and
  receives reasoning or tool calls, then the previous conversation behavior,
  credential isolation and cancellation remain intact.
- Given a supported WebView without native signal aggregation, when SDK requests
  complete or cancel, then replies remain usable, cancellation stays isolated and
  SDK-owned signal listeners are released with the request lifetime.
- Given an explicitly configured operation model, when a caller requests a
  decision, embedding, rerank or image, then the typed result uses that connection
  and reports unsupported operations instead of substituting a chat model.
- Given native decision questions, when the provider answers or refuses, then
  question identities, probabilities and refusal semantics remain distinguishable.
- Given explicit emulated mode and a language model, when structured output returns,
  then the SDK validates and maps answers, the result reports `emulated` and
  `EMULATED_DECISION`, and no native distribution is invented. Native remains the
  default; unsupported models, refusal and rate limits never trigger fallback.
  The same reasoning policy and stateless Responses options apply as for chat.
- Given an OpenAI decision binding, when boolean, choice and score questions share
  text, JSON and image state, then the native `/decisions` endpoint receives the
  configured credentials and returns each answer by ID, independent of wire order.
  Unsupported box questions fail before transmission; invalid answers and provider
  failures never fall back to chat. Cancelling one call leaves other calls usable.
- Given a Google reply with URL context metadata, when retrieval status is absent
  or null, then its text still reaches the caller instead of failing validation.
- Given the official OpenAI model list, when the account returns catalogued IDs,
  then SDK capability metadata separates language, decision, embedding and image
  purposes without a local model-name table. Unknown IDs remain configurable.
  Custom gateway IDs do not inherit official capabilities merely by matching names.
- Given embedding inputs, when vectors return, then their count, order, finite
  values and configured dimensions are validated before the caller receives them.
- Given an image-producing language model and a media-capable host, when text and
  images interleave, then ordered output and checkpoints retain stable references,
  not image bytes; a pure-image completion succeeds.
- Given a host without media support, when an image arrives, then the call fails
  explicitly rather than silently dropping the image.
- Given cancellation, disposal or an uncertain generation failure, when an
  operation is interrupted, then no implicit retry or provider substitution occurs.
- Given an OpenAI file with a provider-reported expiry, when the same attachment
  is used after that expiry, then the connection uploads it again rather than
  replaying a stale reference. Upload purpose, bytes and cancellation stay intact.
- Given a Google file still processing, when 10 seconds elapse, then upload waits
  within a 60-second processing budget with 2-second polls, and cancellation stops
  further lookups. Permanent HTTP refusal disables repeated upload attempts on
  this connection. Credentials are not copied to another origin's upload session.
- Given a catalogued official effort model, when its requested effort is unsupported,
  then the SDK chooses the lower supported effort without changing the default `max`.
  Explicit gateway overrides and fixed thinking budgets retain their prior behavior;
  unsupported official `ultra` fails instead of silently changing the request.
- Given a correction before output, when the live queue notifies Core, then the
  current request aborts and the durable delivery barrier runs before another
  request. After any text, reasoning or tool-input output, delivery waits for the
  completed step and tool results. At most five early interruptions occur per
  turn; further corrections wait. Existing UI, retry and queue storage remain.

## Ownership

Models owns protocol adapters and platform-neutral operation contracts. Core owns
the existing language-driven Agent loop. The host owns credentials, outbound
privacy policy, asset publication, storage, replay projection and usage records.
An operation does not require a conversation or an Agent task.

SDK types are implementation details, never the durable message format. Offline
implementations can implement the same operation ports without HTTP or the SDK.
Knowledge workflows receive embedding/rerank ports through composition; they own
document versions, embedding-space compatibility, indexes and rebuild decisions.

## Initial API coverage

- Decision: TypeSafe AI and OpenAI native decisions. Explicit SDK-backed emulation
  uses OpenAI, OpenAI-compatible, Anthropic, Anthropic-compatible or Google language
  models; no automatic fallback. Emulation supports boolean, choice and score,
  not box or non-image files, and its estimates are not native distributions.
- Embedding: OpenAI, Google and OpenAI-compatible endpoints.
- Images: OpenAI, Google and OpenAI-compatible endpoints.
- Rerank: Cohere.
- Language: preserve all existing adapters; normalize native image output.

Adapter support does not assert that every model on an endpoint supports an
operation. Model capabilities must come from explicit metadata or configuration.
Connection discovery is not proof that every operation is available.

### SDK 7.1 refresh

Supported older WebViews do not provide `AbortSignal.any`, while SDK 7.1 now
aggregates an internal stream-retry signal even with retries disabled. Models
feature-detects the static method at its request boundary and installs the small
`any-signal` 4.2.0 adapter only when absent. Native implementations remain intact;
the first already-aborted reason is preserved. Every Models request aborts its
owned lifetime in `finally`, releasing the library's signal listeners. The
dependency is Apache-2.0 OR MIT, has no runtime dependencies or install scripts,
and avoids a second handwritten abort aggregator. This does not widen browser,
network or permission support.

The stack pins `ai` to `7.1.0`, published on 2026-12-03 UTC, together with the
matching OTel integration and the SDK 7 OpenAI, TypeSafe, Google, Anthropic,
OpenAI-compatible and Cohere adapters. This includes Google's optional URL
retrieval-status parsing fix. Existing SDK 6/community adapters keep their
separately tested compatibility path; this refresh does not migrate them blindly.

The 7.1 release overview includes native decisions, provider capability lookup,
batch processing, steering, realtime audio, code mode and low-memory streaming.
Many were already present in 7.0 patch releases. Upgrading does not enable new
product surfaces, automatic retries, automatic chat fallback or a different Agent
loop. Provider catalogs are advisory, not proof of access through a custom gateway;
the official OpenAI connection uses the SDK lookup for account-returned IDs only.
Custom connections keep their explicit binding and capability rules. The
low-memory facade is not evidence that Desktop media retention is fixed.

[SDK release](https://github.com/vercel/ai/releases/tag/ai%407.1.0) ·
[Native and emulated decisions](https://ai-sdk.dev/docs/ai-sdk-core/decisions)

### Reuse boundaries

| Concern | Upstream reuse | TouchAI-only responsibility or verified gap |
| --- | --- | --- |
| Decisions | `experimental_decide`, native OpenAI/TypeSafe adapters and the SDK `Experimental_DecisionLanguageModel` validate and map answers. | Normalize errors, scope cancellation and require explicit emulation. Jev 1.13 box exclusion remains: the SDK catalog still advertises box for that release. No parallel prompts/schema validator. |
| Capability lookup | `openaiModelCapabilities` supplies endpoint-specific declarations for the official API. | Map to neutral operation names; preserve unknown/custom gateway models and account discovery. No second model-ID capability table. |
| Embedding | `embedMany` owns count/UTF-8-byte batching, scheduling, input dimension validation and batch result counts; `wrapEmbeddingModel` preserves those limits. | Bound application requests; enforce finite, consistent output dimensions. OpenAI adapters still discard wire indexes, so a small middleware restores order and rejects duplicate indexes. |
| Rerank | `rerank` validates integer/range indexes and maps original documents. | Stable application document IDs, duplicate rejection, finite scores and result-count policy. |
| Images and language | `generateImage`, `streamText` and provider adapters own protocols and media decoding. | Host privacy, original publication, ordered durable references and authorized replay are not SDK persistence concerns. |

The operation layer does not reimplement SDK validation that already preserves
the public contract. `streamRetries`, `ToolLoopAgent`, steering and workflow
durability do not replace TouchAI's existing approval, retry and checkpoint owners
without a separate migration. The low-memory facade stays opt-in until a real
consumer-lifetime benchmark demonstrates its benefit and protocol parity.

The approved steering change adopts SDK timing, not `ToolLoopAgent` or an SDK
in-memory queue. Core owns each external tool step and durable injection, while
Models owns a single model call. Passing an SDK steering object across these
owners would create a second delivery lifecycle, so Core enforces the small
pre-output boundary and receives queue notifications. Pending messages remain
in the existing durable queue until its delivery barrier commits.

### Existing functionality audit

This audit compares the installed 7.1 sources with existing TouchAI owners, not
just the newly added model operations. Reuse a protocol implementation where the
contract matches; do not replace a product policy merely because the SDK has a
similarly named API.

| Existing owner | SDK capability checked | Decision and migration gate |
| --- | --- | --- |
| `providers/attachments.ts`: OpenAI uploads | `uploadFile` + `createOpenAI().files()` | Reuse now. SDK owns multipart encoding, response validation and reported expiry. Keep connection-bound fetch/cache, `user_data` purpose, fallback classification and cancellation. No provider-retention override is sent. |
| Same owner: Google uploads | `uploadFile` + `createGoogleGenerativeAI().files()` | Reused with the approved 2 s / 60 s processing policy. A thin fetch adapter retains numeric HTTP status because SDK init/finalize errors omit it. Preserve connection-level suppression, metadata expiry and active-file checks; SDK owns resumable transfer and cancellable polling. Credentials are not copied to a cross-origin upload URL. |
| `encoding/reasoning/*` | Top-level `reasoning` and provider capability catalogs | Reused for catalogued official effort models. SDK rounds unsupported levels down first; explicit gateway encoding and fixed/range budgets remain local. Default is still `max`; unsupported official `ultra` fails. Chat and emulation share this policy, stateless Responses options and explicit overrides. |
| `streaming/stream.ts` and `responsesStream.ts` | `streamText`, `extractReasoningMiddleware`, `parsePartialJson` | SDK already decodes standard streams. Keep the neutral projection and signed metadata. Tag-extraction middleware cannot replace the nonstandard `response.reasoning_text.delta` gateway rewrite; the OpenAI adapter still only handles summary events. Tool-argument fallback requires gateway regression parity before deletion. Desktop widget partial JSON already uses SDK parsing. |
| `providers/base.ts` stream lifetime | `experimental_streamTextLowMemory` | Candidate for measured single-consumer optimization, not a proven leak fix. It still collects content when tools, tool choice or OTel integrations require it; TouchAI uses those paths. Validate early return, error, cancellation, usage, signatures and actual native memory before switching. |
| `encoding/cache.ts` | Provider cache options, `promptCacheKey` | SDK already owns wire encoding. Local breakpoint placement, canonical tool order and inclusive thinking budget are application cache/context policy, not redundant protocol code. |
| Core `execution/turn.ts`, `task/decisions.ts` | `ToolLoopAgent`, `toolApproval`, tool concurrency | Migration rejected by maintainer. Keep existing durable barriers and task/attempt-bound authorization. Human approvals/questions are not model Decision API calls. |
| Core retry and Desktop pending messages | `streamRetries`, `experimental_createSteering` | Keep Core retries and durable editable queues. Adopt the SDK pre-output interruption boundary, including before the first provider chunk; after output, await the step/tools. Bound early interruptions to five per turn. No second SDK live queue or Agent loop; interrupted usage remains unknown. |
| Core `context/window.ts` | `pruneMessages`, `prepareStep` | Not equivalent. Pruning does not summarize, calibrate token budgets, preserve authorization wording or commit a provenance-linked summary. Reuse pruning only for an explicitly approved transport projection, never as a history rewrite. |
| Desktop native MCP and tools | `@ai-sdk/mcp`, `toolSearch`, code mode, bash/web tools | Separate design. Rust owns stdio processes, trust, cancellation and local tool authorization. Node MCP transports cannot run in the renderer. Tool search could reduce large tool catalogs only after preserving enablement, snapshots and cache ordering. Cloud/provider tools must not bypass local approval or silently send local files elsewhere. |
| `platform/diagnostics/tracing.ts` | `@ai-sdk/otel`, lifecycle callbacks | Model spans already reuse SDK OTel. Keep app/window/tool spans and the WebView async context manager. Maintain content-free tracing, explicit call-scoped integrations and cancellation tests. |
| Desktop projection/history/UI | SDK UI messages and chat transports | Not a replacement for local-first SQLite, main-window ownership and immutable assets. SDK types remain transient; do not persist them or replace cross-window transport without a migration. |

Remaining reuse candidate: measured low-memory streaming (medium). Agent-loop
migration is rejected; MCP and durable history replacement are outside this work,
not prerequisites for adopting the SDK's existing protocol features. The direct
`@ai-sdk/provider-utils` dependency reuses its public experimental Decision adapter
(Apache-2.0); it was already transitive and the lock adds no new resolved package.

### Maintainer decisions

The maintainer approved D1-D7 and D9 on 2026-12-04, with no new steering UI,
the existing durable editable queue, and the default reasoning level still `max`.
D8 is rejected: do not migrate the Agent loop. D10 remains unchanged. D11 already
describes current compatibility and requires no support reduction. D12 now permits
an explicitly selected, labeled emulated Decision mode, never automatic fallback.
These decisions do not assert completed integration or performance verification.

| ID | Observable difference | Approved direction |
| --- | --- | --- |
| D1 | SDK steering interrupts only before output or tool-input start; later corrections wait until the step and tools finish. A stop condition can leave them undelivered. Current immediate messages can stop text/reasoning before tool-call streaming. SDK interrupted calls can still be billed but are omitted from usage and do not consume another step. | Adopt SDK timing with the existing UI and Stop action, not new labels or controls. Bound interrupts, report unknown usage and retain undelivered messages. Core still owns durable delivery and externally executed tools; do not migrate its loop. |
| D2 | SDK `queue()` is a per-generation FIFO with delivered/not-delivered outcomes. TouchAI queues survive restarts, can be edited/reordered/removed, and can select a model for a later task. | Keep the durable editable queue. Adopt SDK-compatible live timing through Core notifications without a second delivery owner. A bare SDK queue would remove existing features; do not replace storage implicitly. |
| D3 | Google processing moves from 500 ms / 20 checks to configurable elapsed-time polling, default 2 s / 5 min. Slow files get more time, but failure becomes less prompt. | Use SDK upload/polling with a 2 s / 60 s processing budget initially; this is a proposed value, not a measured optimum or an upload timeout. Keep cancellation. |
| D4 | Google SDK upload failures do not persist a disabled-upload state, and init/finalize errors lack structured HTTP status. Direct replacement can try a permanently rejected endpoint again on every message. | Keep connection-scoped permanent-error suppression using a thin transport error adapter, not another upload protocol or error-string parser. Preserve safe inline fallback. |
| D5 | Unsupported reasoning levels round up locally but down in SDK. SDK portable levels stop at `max`; `ultra` is only a provider/custom extension. Neither an unsupported `none` nor a local `off` label proves the model can stop reasoning. | Adopt SDK rounding for supported official models; expose only supported levels and keep explicit custom overrides, including `ultra` where actually supported. Leave unknown gateway requests unchanged unless configured. |
| D6 | SDK budget-based reasoning maps levels to output-capacity percentages (default `max`: 95%), unlike local fixed/range budgets. Omitted reasoning uses provider defaults; TouchAI currently defaults to `max` where supported. This can change latency and cost independently of effort rounding. | Reuse SDK effort encoding now while retaining current default, explicit token budgets and inclusive output ceiling. Consider provider-default and percentage budgets only as a separately approved cost/quality change. |
| D7 | SDK stream retry reruns the current step but cannot retract emitted partial output; failed partials are absent from the recovered history. TouchAI resets UI/output to a persisted checkpoint. SDK request retries also differ from Core's five-retry policy and standalone operations' zero retries. | Keep one Core retry owner and current rollback/uncertain-effect semantics. A SDK retry migration needs a failed-attempt UI projection and a deliberate retry/cost policy, not two retry loops. |
| D8 | `ToolLoopAgent` owns tool execution/approval and defaults to 20 steps. TouchAI persists calls before effects, persists results before advancing, and binds approvals to attempts. SDK helpers alone do not establish these guarantees. | Do not migrate Core to the SDK Agent loop. Preserve authorization and crash-recovery guarantees. |
| D9 | SDK `pruneMessages` removes selected old reasoning/tool content; current compaction produces budgeted summaries with provenance and authorization context. | Retain summary compaction. Optional transport-only pruning needs quality tests; never silently rewrite stored history or remove pending approvals. |
| D10 | SDK `toolSearch` exposes deferred tools on later steps instead of sending the whole enabled catalog initially. It saves prompt tokens but can add a search/model round and change cache reuse. Code mode also changes how tools execute. | No change to tool search, code mode, MCP lifecycle or tool permissions in this work. |
| D11 | Official SDK parsing does not cover all custom gateway reasoning events, reasoning field formats or malformed tool-stream fallbacks currently accepted. Strict SDK-only behavior can stop showing reasoning or reject those tool calls. | Reuse official protocols while keeping narrow, tested gateway adapters. Removing gateway compatibility is a product support decision, not mandatory SDK migration work. |
| D12 | SDK offers more Decision providers and language-model-backed decision adapters. Native OpenAI/TypeSafe are currently exposed; Google native decisions require EAP access. Emulated probabilities are not native decision evidence. | Provide an explicitly selected, labeled SDK-backed emulated mode. Keep native as the default and never fall back automatically. Extend native providers when endpoint fixtures and account access can be validated. |

OpenAI file upload, SDK capability lookup and covered operation validation are
protocol reuse, not choices to drop features. Low-memory single-consumer streaming
is a benchmark/parity gate rather than a user-experience choice: it removes replay
and final-content getters, while tools/telemetry can still require collection.
SDK UI transports, OTel and provider cache encoding can be reused without giving
up local SQLite, main-window ownership, original assets, content-free diagnostics
or application cache placement. No database, retention, permission or outbound
credential-scope change is approved by this decision list.

For OpenAI-compatible image results served by URL, the SDK routes the download through the connection's injected fetch. Only the configured API origin receives connection headers and query parameters. The Desktop host applies its outbound policy to each request, including downloads.

## Calling the API

Desktop acceptance: a silent model request is interrupted when the existing queue's
priority action publishes a change, without waiting for its first chunk. The queued
row stays durable until atomic history delivery. Explicit `mode: 'emulated'` uses
the separate `decision-emulated` purpose; an absent native binding never selects
that purpose automatically. Both survive restart using the existing scalar
`model.purpose.*` settings and unchanged binding format. No schema or blob changes.

UI acceptance: the existing purpose selector labels simulated decisions explicitly
in both locales. Choosing it exposes language-compatible connections, saves/reopens
its own binding and does not overwrite native decisions or the chat default. No new
steering indicator, button or queue layout is introduced.

`createModels` accepts explicit driver registrations. Each `createConnection` binds host fetch, credentials and a resource resolver to one connection. Use `listModels({ includeNonLanguage: true })` for operation-aware discovery. The chat picker continues to use the default. For gateways that list only model IDs, supply the intended operation in the purpose binding.

```ts
import { requireModelOperation } from '@touchai/models/contracts';

const embed = requireModelOperation(connection, 'embedding');
const result = await embed({ model: binding.model, purpose: 'document', values: chunks, signal });
// result.vectors[i] belongs to chunks[i]. The knowledge owner checks index compatibility.
```

An absent port raises `UNSUPPORTED_OPERATION`. Standalone operations disable SDK retries. Decision answers retain question IDs. `DECISION_REFUSED` carries refused IDs. Box support depends on the model version. Embedding accepts up to 2,048 texts per request, runs SDK batches sequentially and validates vector dimensions. OpenAI-compatible responses must supply unique input indexes. Google maps query and document to its retrieval task types. Rerank accepts up to 2,048 uniquely identified documents and returns their IDs and relevance scores. Image generation accepts one to four outputs per request and returns original bytes. Usage is optional per unit. `servedModel` requires upstream evidence. [TypeSafe models](https://docs.typesafe.ai/models) · [Cohere rerank](https://docs.cohere.com/v2/reference/rerank) · [SDK 7 migration](https://ai-sdk.dev/docs/migration-guides/migration-guide-7-0)

## Media lifecycle

The prepared turn opts in with `media.publish(media, scope)`. Publication must authorize the attempt, store the original and return its opaque key, name, MIME type and byte count. Progress, terminal output, checkpoints and observer events carry the reference. Mixed results expose ordered parts alongside the legacy text projection. A publication failure terminates the attempt. Automatic retries resume once the intermediate checkpoint commits. The host reconciles writes that finish after cancellation.

Google language replay resolves each assistant image through `ModelsHost.resolveAssistantImage` on the current connection and preserves its position and signature. A missing resolver or incompatible driver raises `UNSUPPORTED_INPUT`. A model switch requires the new binding to authorize the asset. A host without publication support receives `UNSUPPORTED_OUTPUT` when the provider returns an image. Reasoning files also raise this error. PR 2 owns the shipped Desktop adapters and the persistence proposal for maintainer approval.

## Release measurement

Compare cold and warm time to first text, streaming P50/P95 and steady-state memory with `58303807c` on the same release device and WebView. The budget for each metric is at most a 5% regression. In PR 2, measure publication and replay of a full-size generated image. In PR 3, measure rendering and retained memory after the conversation closes.

## Desktop acceptance scenarios

- Given an enabled connection and a purpose binding, when an application requests a
  decision, vectors, ranking or an image, then the main window uses the selected
  destination and records the reported usage. Editing the destination, disabling
  it or cancelling the request prevents subsequent network effects.
- Given privacy protection, when an operation contains sensitive text or an
  uninspectable binary, then transmission stops before the first provider request.
- Given interleaved text and generated images, when a turn streams, checkpoints
  or reloads from SQLite, then the same ordered references resolve to the original
  bytes. A missing file or unavailable replay authorization produces an error.
- Given a standalone image result, when the user saves it, then the exported file
  contains the provider's original bytes. Dismissing the file picker keeps the result.

### Desktop integration

Settings keeps one scalar selection per purpose. Each selection binds an enabled
provider and remote model ID to a digest of the selected endpoint and driver.
The separate discovery query includes non-language models on request. An
ID-only gateway accepts an explicitly entered model ID. Knowledge workflows
can inject `ModelOperationsApi.embedding` and `rerank` from the main window.
The host checks privacy before sending and checks the selection again before
each fetch. A protected input that needs masking or contains binary data is
blocked because changing it would change the resulting vector, decision or image.
Standalone requests record reported tokens and duration in the existing
`session_turns.kind` accounting path. Image counts are available in the result.

Generated raster files use the existing content-addressed original store.
Main asynchronously base64-encodes bytes with FileReader for the existing
Tauri postMessage transport; Rust decodes them off the UI thread and owns
staging, hashing and atomic publication. Raw IPC would become a JSON number
array when the current CSP blocks the custom protocol. This also serves normalized input images and tool media,
without granting renderer access to hidden staging directories. Publication is
main-only, accepts at most 50 MiB per payload, and has no caller-selected output
path. At most 32 accepted requests share a 100 MiB encoded-byte budget and two publication
workers; excess requests fail with `storage_busy`. Existing immutable files are verified before reuse; failure leaves no
attachment row and native temporary files are removed. The database and
filesystem scopes remain unchanged.
Ordered `attachment` message parts refer to those files. Each occurrence has a
host-generated filename. Google continuation signatures use the existing
`attachment_remote_refs` index scoped to attachment, provider, endpoint, model
and occurrence. The empty upstream signature is retained as an empty reference.
The destination must match before a replay can read bytes. A missing receipt or
an incompatible model raises `UNSUPPORTED_INPUT`. A missing original remains
visible as an unavailable image. Existing backup/import remaps both foreign keys.

## UI acceptance scenarios

- Given a purpose in AI Services, when a user picks an enabled compatible provider,
  then they can discover models on demand or enter a remote ID and save the binding.
  Reopening shows the saved selection. Clearing it affects only that purpose.
- Given an operation-only provider, when a user configures it, then its driver is
  available in the provider form and the chat default stays on a language model.
- Given a conversation containing text, an image and more text, when the reply is
  streaming or reopened from history, then the image appears between the two text
  parts. Users can enlarge it, save the original or see that the file is missing.
- Given the main search window at its minimum or default width, when a user opens
  image generation from the keyboard, then they can submit a prompt, cancel, retry
  or export the result. Closing restores the chat draft. Late results from a
  cancelled request leave the current result intact.
- Given a generated original is previewed, when the surface closes, the asset
  changes or decoding fails, then the discarded image releases its source.
  Reopening or retrying resolves the original again; preview cleanup does not
  delete or modify the stored file.
