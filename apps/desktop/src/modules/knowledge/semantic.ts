// Copyright (c) 2026. 千诚. Licensed under GPL v3

import type { KnowledgeItemSnapshot } from './contracts';
import { chunkKnowledgeItem, knowledgeFingerprint } from './indexing';
import { decodeKnowledgeSemanticIndex } from './semanticCodec';

const MAX_BATCH = 16;
const CHECKPOINT_CHUNKS = 512;

export interface KnowledgeEmbeddingPort {
    embed(texts: readonly string[]): Promise<readonly (readonly number[])[]>;
}

export interface KnowledgeSemanticChunk {
    itemId: string;
    title: string;
    openUrl: string;
    siteInstance: string;
    savedAt: string;
    chunkIndex: number;
    field: 'body' | 'note';
    start: number;
    end: number;
    text: string;
    fingerprint: string;
    vector: readonly number[];
}

export interface KnowledgeSemanticIndex {
    modelId: string;
    dimension: number;
    builtAt: string;
    chunks: readonly KnowledgeSemanticChunk[];
}

export interface KnowledgeSemanticHit {
    entry: {
        id: string;
        title: string;
        openUrl: string;
        siteInstance: string;
        savedAt: string;
        match: {
            field: 'body' | 'note';
            start: number;
            end: number;
            source: 'semantic';
        };
    };
    score: number;
}

/** Build state of the semantic index, as shown on the settings index row. */
export type KnowledgeIndexPhase = 'idle' | 'building' | 'paused' | 'failed' | 'ready';

export interface KnowledgeIndexProgress {
    phase: KnowledgeIndexPhase;
    modelId: string | null;
    done: number;
    total: number;
}

/** A partially resolved index plus the number of chunks the finished index will hold. */
export type KnowledgeIndexBatch = (
    index: KnowledgeSemanticIndex,
    total: number
) => void | Promise<void>;

type ChunkInput = Pick<KnowledgeSemanticChunk, 'itemId' | 'text'>;

// A chunk position is not an identity, so the whole inference input gates reuse instead.
type ReusedVectors = Map<string, Map<string, readonly number[]>>;

function rememberVector(
    reusable: ReusedVectors,
    chunk: ChunkInput,
    vector: readonly number[]
): void {
    const byText = reusable.get(chunk.itemId) ?? new Map<string, readonly number[]>();
    byText.set(chunk.text, vector);
    reusable.set(chunk.itemId, byText);
}

function reusedVector(reusable: ReusedVectors, chunk: ChunkInput): readonly number[] | undefined {
    return reusable.get(chunk.itemId)?.get(chunk.text);
}

function assertVector(vector: readonly number[], dimension?: number): number {
    if (vector.length === 0 || vector.some((value) => !Number.isFinite(value))) {
        throw new Error('knowledge_embedding_invalid');
    }
    if (dimension !== undefined && vector.length !== dimension) {
        throw new Error('knowledge_embedding_dimension_mismatch');
    }
    return vector.length;
}

/**
 * Build a read-only semantic index. Inference is batched so the native worker never holds
 * more than 16 chunks at once; the first vector fixes the dimension for the whole index.
 * `onBatch` checkpoints every CHECKPOINT_CHUNKS inferences so a finished part is reusable.
 */
export async function buildKnowledgeSemanticIndex(
    modelId: string,
    items: readonly KnowledgeItemSnapshot[],
    embedder: KnowledgeEmbeddingPort,
    now: () => string = () => new Date().toISOString(),
    previous?: KnowledgeSemanticIndex,
    signal?: AbortSignal,
    onBatch?: KnowledgeIndexBatch
): Promise<KnowledgeSemanticIndex> {
    signal?.throwIfAborted();
    const pending: Array<Omit<KnowledgeSemanticChunk, 'vector'>> = [];
    for (const item of items) {
        for (const [chunkIndex, chunk] of chunkKnowledgeItem(item).entries()) {
            pending.push({
                itemId: item.id,
                title: item.title,
                openUrl: item.open_url,
                siteInstance: item.site_instance,
                savedAt: item.saved_at,
                chunkIndex,
                field: chunk.field,
                start: chunk.start,
                end: chunk.end,
                text: `${item.title}

${chunk.text}`,
                fingerprint: knowledgeFingerprint(`${item.title}

${chunk.text}`),
            });
        }
    }

    const reusable: ReusedVectors = new Map();
    if (previous?.modelId === modelId) {
        for (const chunk of previous.chunks) rememberVector(reusable, chunk, chunk.vector);
    }
    const missing = pending.filter((chunk) => !reusedVector(reusable, chunk));
    let dimension = previous?.modelId === modelId ? previous.dimension : undefined;
    let resolved = pending.length - missing.length;
    let checkpointed = resolved;
    for (let offset = 0; offset < missing.length; offset += MAX_BATCH) {
        signal?.throwIfAborted();
        const batch = missing.slice(offset, offset + MAX_BATCH);
        const vectors = await embedder.embed(batch.map((chunk) => chunk.text));
        signal?.throwIfAborted();
        if (vectors.length !== batch.length) {
            throw new Error('knowledge_embedding_count_mismatch');
        }
        for (const [index, vector] of vectors.entries()) {
            const chunk = batch[index]!;
            dimension = assertVector(vector, dimension);
            rememberVector(reusable, chunk, vector);
        }
        resolved += vectors.length;
        const checkpointDue = offset === 0 || resolved - checkpointed >= CHECKPOINT_CHUNKS;
        if (onBatch && checkpointDue && offset + MAX_BATCH < missing.length) {
            checkpointed = resolved;
            const chunks = resolveChunks(pending, reusable);
            if (chunks.length && dimension) {
                await onBatch({ modelId, dimension, builtAt: now(), chunks }, pending.length);
            }
        }
    }

    const chunks: KnowledgeSemanticChunk[] = pending.map((chunk) => {
        const vector = reusedVector(reusable, chunk);
        if (!vector) throw new Error('knowledge_embedding_missing');
        return { ...chunk, vector };
    });
    if (chunks.length > 0 && (!dimension || dimension === 0)) {
        throw new Error('knowledge_embedding_dimension_missing');
    }

    return {
        modelId,
        dimension: dimension ?? 0,
        builtAt: now(),
        chunks,
    };
}

/** Chunks that already have a vector, in corpus order; the shape of a partial index. */
function resolveChunks(
    pending: readonly Omit<KnowledgeSemanticChunk, 'vector'>[],
    reusable: ReusedVectors
): KnowledgeSemanticChunk[] {
    const chunks: KnowledgeSemanticChunk[] = [];
    for (const chunk of pending) {
        const vector = reusedVector(reusable, chunk);
        if (vector) chunks.push({ ...chunk, vector });
    }
    return chunks;
}

// A duplicated or moved chunk can share a fingerprint, so every chunk field is compared.
export function knowledgeIndexMatchesCorpus(
    index: KnowledgeSemanticIndex,
    items: readonly KnowledgeItemSnapshot[]
): boolean {
    type ExpectedChunk = {
        title: string;
        openUrl: string;
        siteInstance: string;
        savedAt: string;
        field: 'body' | 'note';
        start: number;
        end: number;
        text: string;
        fingerprint: string;
    };
    const expected = new Map<string, ExpectedChunk>();
    for (const item of items) {
        for (const [chunkIndex, chunk] of chunkKnowledgeItem(item).entries()) {
            const text = `${item.title}\n\n${chunk.text}`;
            expected.set(`${item.id}|${chunkIndex}`, {
                title: item.title,
                openUrl: item.open_url,
                siteInstance: item.site_instance,
                savedAt: item.saved_at,
                field: chunk.field,
                start: chunk.start,
                end: chunk.end,
                text,
                fingerprint: knowledgeFingerprint(text),
            });
        }
    }
    if (expected.size !== index.chunks.length) return false;
    const seen = new Set<string>();
    for (const chunk of index.chunks) {
        const key = `${chunk.itemId}|${chunk.chunkIndex}`;
        const want = expected.get(key);
        // Counting equal does not mean matching: one chunk twice and another missing must fail.
        if (seen.has(key) || !want) return false;
        seen.add(key);
        if (chunk.text !== want.text || chunk.fingerprint !== want.fingerprint) return false;
        if (chunk.field !== want.field || chunk.start !== want.start || chunk.end !== want.end) {
            return false;
        }
        if (
            chunk.title !== want.title ||
            chunk.openUrl !== want.openUrl ||
            chunk.siteInstance !== want.siteInstance ||
            chunk.savedAt !== want.savedAt
        ) {
            return false;
        }
    }
    return true;
}

function dot(left: readonly number[], right: readonly number[]): number {
    let total = 0;
    for (let index = 0; index < left.length; index += 1) {
        total += left[index]! * right[index]!;
    }
    return total;
}

/**
 * Cosine ranking with one best chunk per item. Vectors produced by the embedder are
 * normalized, but the dot product still divides by both norms so a foreign index cannot
 * skew ranking.
 */
export function searchKnowledgeSemantic(
    index: KnowledgeSemanticIndex,
    queryVector: readonly number[],
    limit = 20
): KnowledgeSemanticHit[] {
    if (index.dimension === 0 || index.chunks.length === 0) return [];
    assertVector(queryVector, index.dimension);
    const queryNorm = Math.sqrt(dot(queryVector, queryVector));
    if (queryNorm === 0) return [];

    const best = new Map<string, { entry: KnowledgeSemanticHit['entry']; score: number }>();
    for (const chunk of index.chunks) {
        const norm = Math.sqrt(dot(chunk.vector, chunk.vector));
        if (norm === 0) continue;
        const score = dot(queryVector, chunk.vector) / (queryNorm * norm);
        const current = best.get(chunk.itemId);
        if (!current || current.score < score) {
            best.set(chunk.itemId, {
                entry: {
                    id: chunk.itemId,
                    title: chunk.title,
                    openUrl: chunk.openUrl,
                    siteInstance: chunk.siteInstance,
                    savedAt: chunk.savedAt,
                    match: {
                        field: chunk.field,
                        start: chunk.start,
                        end: chunk.end,
                        source: 'semantic' as const,
                    },
                },
                score,
            });
        }
    }

    return [...best.values()]
        .sort(
            (left, right) => right.score - left.score || left.entry.id.localeCompare(right.entry.id)
        )
        .slice(0, Math.max(1, Math.min(Math.trunc(limit), 100)));
}

/**
 * Reciprocal rank fusion of the lexical and semantic lists, keeping the lexical entry as
 * the row the user sees. Items found only semantically need an entry from the caller.
 */
export function fuseKnowledgeEntries(
    lexical: readonly KnowledgeItemSnapshot[],
    semantic: readonly KnowledgeItemSnapshot[],
    limit = 20,
    k = 60
): KnowledgeItemSnapshot[] {
    const entries = new Map<string, { item: KnowledgeItemSnapshot; score: number }>();
    const add = (items: readonly KnowledgeItemSnapshot[]) => {
        items.forEach((item, rank) => {
            const current = entries.get(item.id);
            const score = 1 / (k + rank + 1);
            if (current) current.score += score;
            else entries.set(item.id, { item, score });
        });
    };
    add(lexical);
    add(semantic);
    return [...entries.values()]
        .sort(
            (left, right) => right.score - left.score || left.item.id.localeCompare(right.item.id)
        )
        .slice(0, Math.max(1, Math.min(Math.trunc(limit), 100)))
        .map((entry) => entry.item);
}

export interface KnowledgeSemanticSource {
    resolveModelId(): Promise<string | null>;
    listItems(): Promise<readonly KnowledgeItemSnapshot[]>;
    embed(modelId: string, texts: readonly string[]): Promise<readonly (readonly number[])[]>;
    loadIndex(modelId: string): Promise<Uint8Array | null>;
    saveIndex(modelId: string, index: KnowledgeSemanticIndex): Promise<void>;
    reportFailure?(stage: 'build' | 'query'): void;
}

export type KnowledgeInvalidateReason = 'content' | 'model';

const invalidationListeners = new Set<(reason: KnowledgeInvalidateReason) => void>();
const indexTasks = new Set<KnowledgeSemanticReader>();
const indexWatchers = new Set<(progress: KnowledgeIndexProgress) => void>();
let indexProgress: KnowledgeIndexProgress = { phase: 'idle', modelId: null, done: 0, total: 0 };

/** Notify readers; a model change keeps the old pairing until the new one is ready. */
export function notifyKnowledgeChanged(reason: KnowledgeInvalidateReason = 'content'): void {
    for (const listener of [...invalidationListeners]) listener(reason);
}

/** The build state the settings index row shows; idle until a reader reports otherwise. */
export function knowledgeIndexProgress(): KnowledgeIndexProgress {
    return { ...indexProgress };
}

/** Follow index build progress; returns the unsubscribe function. */
export function subscribeKnowledgeIndex(
    watcher: (progress: KnowledgeIndexProgress) => void
): () => void {
    indexWatchers.add(watcher);
    return () => indexWatchers.delete(watcher);
}

/** Stop background building after the batch in flight; only the user resumes it. */
export function pauseKnowledgeIndex(): void {
    for (const task of [...indexTasks]) task.pause();
}

/** Resume or retry background building. */
export function resumeKnowledgeIndex(): void {
    for (const task of [...indexTasks]) task.resume();
}

export interface KnowledgeSemanticReader {
    warm(): Promise<void>;
    search(
        query: string,
        limit: number,
        signal: AbortSignal
    ): Promise<KnowledgeSemanticHit['entry'][]>;
    invalidate(reason?: KnowledgeInvalidateReason): void;
    progress(): KnowledgeIndexProgress;
    pause(): void;
    resume(): void;
    dispose(): void;
}

/**
 * Build independently of queries so keyword search never waits for corpus inference.
 * A generation owns its reads and publication; invalidation retires both at once.
 */
export function createKnowledgeSemanticReader(
    source: KnowledgeSemanticSource
): KnowledgeSemanticReader {
    type ReadyIndex = { index: KnowledgeSemanticIndex; modelId: string } | null;
    let ready: ReadyIndex | undefined;
    let stale = true;
    let building: Promise<void> | null = null;
    let controller: AbortController | null = null;
    let generation = 0;
    let disposed = false;
    let paused = false;
    let corpusMatches = true;
    let progress: KnowledgeIndexProgress = { phase: 'idle', modelId: null, done: 0, total: 0 };
    const reportedFailures = new Set<'build' | 'query'>();
    // Only the build waits, so yielding inference to queries cannot deadlock.
    let queriesInFlight = 0;
    let queriesDrained: Promise<void> = Promise.resolve();
    let settleQueries: () => void = () => undefined;

    function beginQuery() {
        queriesInFlight += 1;
        if (queriesInFlight === 1) {
            queriesDrained = new Promise<void>((resolve) => {
                settleQueries = resolve;
            });
        }
    }

    function endQuery() {
        queriesInFlight -= 1;
        if (queriesInFlight === 0) settleQueries();
    }

    async function yieldToQueries() {
        while (queriesInFlight > 0) await queriesDrained;
    }

    function reportFailure(stage: 'build' | 'query') {
        if (reportedFailures.has(stage)) return;
        reportedFailures.add(stage);
        source.reportFailure?.(stage);
    }

    function report(patch: Partial<KnowledgeIndexProgress>) {
        progress = { ...progress, ...patch };
        indexProgress = progress;
        for (const watcher of [...indexWatchers]) watcher(progress);
    }

    async function build(signal: AbortSignal) {
        corpusMatches = true;
        const modelId = await source.resolveModelId();
        signal.throwIfAborted();
        if (!modelId) return null;
        const items = await source.listItems();
        signal.throwIfAborted();
        let previous: KnowledgeSemanticIndex | undefined;
        if (items.length) {
            try {
                const stored = await source.loadIndex(modelId);
                if (stored) previous = decodeKnowledgeSemanticIndex(stored);
            } catch {
                previous = undefined;
            }
        }
        signal.throwIfAborted();
        report({
            phase: 'building',
            modelId,
            done: 0,
            total: items.reduce((count, entry) => count + chunkKnowledgeItem(entry).length, 0),
        });
        const index = await buildKnowledgeSemanticIndex(
            modelId,
            items,
            {
                embed: async (texts) => {
                    await yieldToQueries();
                    // The batch may have paused or been replaced while it waited for queries.
                    signal.throwIfAborted();
                    return source.embed(modelId, texts);
                },
            },
            undefined,
            previous,
            signal,
            async (partial, total) => {
                report({ done: partial.chunks.length, total });
                await source.saveIndex(modelId, partial);
            }
        );
        signal.throwIfAborted();
        await source.saveIndex(modelId, index);
        signal.throwIfAborted();
        const current = await source.listItems();
        signal.throwIfAborted();
        // A write during the last save can leave a stale chunk, so the corpus is re-checked first.
        corpusMatches = knowledgeIndexMatchesCorpus(index, current);
        return index.chunks.length ? { index, modelId } : null;
    }

    async function buildUntilCurrent() {
        try {
            while (!disposed && stale) {
                if (paused) return;
                const current = new AbortController();
                controller = current;
                let result: ReadyIndex = null;
                try {
                    result = await build(current.signal);
                } catch (error) {
                    // An abort can reject instead of resolving, so it is handled below.
                    if (!current.signal.aborted) {
                        reportFailure('build');
                        report({ phase: 'failed' });
                        throw error;
                    }
                }
                if (current.signal.aborted) {
                    if (paused) return;
                    continue;
                }
                if (!corpusMatches) continue;
                publish(result);
            }
        } finally {
            controller = null;
            building = null;
        }
    }

    function publish(result: ReadyIndex) {
        ready = result;
        stale = false;
        reportedFailures.delete('build');
        const chunks = result?.index.chunks.length ?? 0;
        report({
            phase: result ? 'ready' : 'idle',
            modelId: result?.modelId ?? null,
            done: chunks,
            total: chunks,
        });
    }

    function ensure() {
        if (disposed || paused || !stale) return Promise.resolve();
        return (building ??= Promise.resolve().then(buildUntilCurrent));
    }

    function invalidate(reason: KnowledgeInvalidateReason = 'content') {
        if (disposed) return;
        generation++;
        controller?.abort();
        stale = true;
        if (reason === 'content') ready = undefined;
        void ensure().catch(() => undefined);
    }

    const reader: KnowledgeSemanticReader = {
        async warm() {
            await ensure();
        },
        async search(query, limit, signal) {
            const trimmed = query.trim();
            if (!trimmed || signal.aborted || disposed) return [];
            // ensure reports a failed build; a later query can retry while keywords remain usable.
            void ensure().catch(() => undefined);
            const current = ready;
            if (!current) return [];
            const epoch = generation;
            beginQuery();
            try {
                const vectors = await source.embed(current.modelId, [trimmed]);
                if (signal.aborted || disposed || epoch !== generation) return [];
                const queryVector = vectors[0];
                if (!queryVector) throw new Error('knowledge_embedding_missing');
                const hits = searchKnowledgeSemantic(current.index, queryVector, limit);
                reportedFailures.delete('query');
                return hits.map((hit) => hit.entry);
            } catch {
                if (!signal.aborted && !disposed && epoch === generation) reportFailure('query');
                return [];
            } finally {
                endQuery();
            }
        },
        invalidate,
        progress: () => ({ ...progress }),
        pause() {
            if (disposed || paused) return;
            // A published index has no unfinished work for resume to bring back.
            if (!stale) return;
            paused = true;
            report({ phase: 'paused' });
            controller?.abort();
        },
        resume() {
            if (disposed) return;
            paused = false;
            void ensure().catch(() => undefined);
        },
        dispose() {
            if (disposed) return;
            disposed = true;
            controller?.abort();
            ready = null;
            if (progress.phase === 'building' || progress.phase === 'paused') {
                report({ phase: 'idle', modelId: null, done: 0, total: 0 });
            }
            invalidationListeners.delete(invalidate);
            indexTasks.delete(reader);
        },
    };
    invalidationListeners.add(invalidate);
    indexTasks.add(reader);
    return reader;
}
