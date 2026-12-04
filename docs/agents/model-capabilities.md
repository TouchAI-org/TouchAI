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
- Given an explicitly configured operation model, when a caller requests a
  decision, embedding, rerank or image, then the typed result uses that connection
  and reports unsupported operations instead of substituting a chat model.
- Given native decision questions, when the provider answers or refuses, then
  question identities, probabilities and refusal semantics remain distinguishable.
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

- Decision: TypeSafe AI and OpenAI native decisions; no automatic chat emulation.
- Embedding: OpenAI, Google and OpenAI-compatible endpoints.
- Images: OpenAI, Google and OpenAI-compatible endpoints.
- Rerank: Cohere.
- Language: preserve all existing adapters; normalize native image output.

Adapter support does not assert that every model on an endpoint supports an
operation. Model capabilities must come from explicit metadata or configuration.
Connection discovery is not proof that every operation is available.

### SDK 7.1 refresh

The stack pins `ai` to `7.1.0`, published on 2026-12-03 UTC, together with the
matching OTel integration and the SDK 7 OpenAI, TypeSafe, Google, Anthropic,
OpenAI-compatible and Cohere adapters. This includes Google's optional URL
retrieval-status parsing fix. Existing SDK 6/community adapters keep their
separately tested compatibility path; this refresh does not migrate them blindly.

The 7.1 release overview includes native decisions, provider capability lookup,
batch processing, steering, realtime audio, code mode and low-memory streaming.
Many were already present in 7.0 patch releases. Upgrading does not enable new
product surfaces, automatic retries, chat-emulated decisions or a different Agent
loop. Provider catalogs are advisory, not proof of access through a custom gateway;
the official OpenAI connection uses the SDK lookup for account-returned IDs only.
Custom connections keep their explicit binding and capability rules. The
low-memory facade is not evidence that Desktop media retention is fixed.

[SDK release](https://github.com/vercel/ai/releases/tag/ai%407.1.0) ·
[Native and emulated decisions](https://ai-sdk.dev/docs/ai-sdk-core/decisions)

### Reuse boundaries

| Concern | Upstream reuse | TouchAI-only responsibility or verified gap |
| --- | --- | --- |
| Native decisions | `experimental_decide` and native OpenAI/TypeSafe adapters validate question identity, distributions, score consistency and refusal. | Normalize errors and scope cancellation. Jev 1.13 box exclusion remains: the SDK catalog still advertises box for that release. No parallel decision validator or chat emulation. |
| Capability lookup | `openaiModelCapabilities` supplies endpoint-specific declarations for the official API. | Map to neutral operation names; preserve unknown/custom gateway models and account discovery. No second model-ID capability table. |
| Embedding | `embedMany` owns count/UTF-8-byte batching, scheduling, input dimension validation and batch result counts; `wrapEmbeddingModel` preserves those limits. | Bound application requests; enforce finite, consistent output dimensions. OpenAI adapters still discard wire indexes, so a small middleware restores order and rejects duplicate indexes. |
| Rerank | `rerank` validates integer/range indexes and maps original documents. | Stable application document IDs, duplicate rejection, finite scores and result-count policy. |
| Images and language | `generateImage`, `streamText` and provider adapters own protocols and media decoding. | Host privacy, original publication, ordered durable references and authorized replay are not SDK persistence concerns. |

The operation layer does not reimplement SDK validation that already preserves
the public contract. `streamRetries`, `ToolLoopAgent`, steering and workflow
durability do not replace TouchAI's existing approval, retry and checkpoint owners
without a separate migration. The low-memory facade stays opt-in until a real
consumer-lifetime benchmark demonstrates its benefit and protocol parity.

For OpenAI-compatible image results served by URL, the SDK routes the download through the connection's injected fetch. Only the configured API origin receives connection headers and query parameters. The Desktop host applies its outbound policy to each request, including downloads.

## Calling the API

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
