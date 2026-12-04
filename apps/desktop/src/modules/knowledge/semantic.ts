// Copyright (c) 2026. 千诚. Licensed under GPL v3

import type { KnowledgeItemSnapshot } from './contracts';
import { chunkKnowledgeItem, knowledgeFingerprint } from './indexing';
import { decodeKnowledgeSemanticIndex } from './semanticCodec';

const MAX_BATCH = 16;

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
 */
export async function buildKnowledgeSemanticIndex(
    modelId: string,
    items: readonly KnowledgeItemSnapshot[],
    embedder: KnowledgeEmbeddingPort,
    now: () => string = () => new Date().toISOString(),
    previous?: KnowledgeSemanticIndex,
    signal?: AbortSignal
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

    const reusable = new Map<string, readonly number[]>();
    if (previous?.modelId === modelId) {
        for (const chunk of previous.chunks) {
            reusable.set(`${chunk.itemId}|${chunk.fingerprint}`, chunk.vector);
        }
    }
    const missing = pending.filter(
        (chunk) => !reusable.has(`${chunk.itemId}|${chunk.fingerprint}`)
    );
    let dimension = previous?.modelId === modelId ? previous.dimension : undefined;
    for (let offset = 0; offset < missing.length; offset += MAX_BATCH) {
        signal?.throwIfAborted();
        const batch = missing.slice(offset, offset + MAX_BATCH);
        const vectors = await embedder.embed(batch.map((chunk) => chunk.text));
        signal?.throwIfAborted();
        if (vectors.length !== batch.length) {
            throw new Error('knowledge_embedding_count_mismatch');
        }
        for (const [index, vector] of vectors.entries()) {
            dimension = assertVector(vector, dimension);
            reusable.set(`${batch[index]!.itemId}|${batch[index]!.fingerprint}`, vector);
        }
    }

    const chunks: KnowledgeSemanticChunk[] = pending.map((chunk) => {
        const vector = reusable.get(`${chunk.itemId}|${chunk.fingerprint}`);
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

const invalidationListeners = new Set<() => void>();

/** Tell every live reader that saved items changed and invalidate in-flight evidence. */
export function notifyKnowledgeChanged(): void {
    for (const listener of invalidationListeners) listener();
}

export interface KnowledgeSemanticReader {
    warm(): Promise<void>;
    search(
        query: string,
        limit: number,
        signal: AbortSignal
    ): Promise<KnowledgeSemanticHit['entry'][]>;
    invalidate(): void;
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
    let building: Promise<void> | null = null;
    let controller: AbortController | null = null;
    let generation = 0;
    let disposed = false;
    const reportedFailures = new Set<'build' | 'query'>();

    function reportFailure(stage: 'build' | 'query') {
        if (reportedFailures.has(stage)) return;
        reportedFailures.add(stage);
        source.reportFailure?.(stage);
    }

    async function build(signal: AbortSignal) {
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
        const index = await buildKnowledgeSemanticIndex(
            modelId,
            items,
            { embed: (texts) => source.embed(modelId, texts) },
            undefined,
            previous,
            signal
        );
        signal.throwIfAborted();
        await source.saveIndex(modelId, index);
        signal.throwIfAborted();
        return index.chunks.length ? { index, modelId } : null;
    }

    async function buildUntilCurrent() {
        try {
            while (!disposed && ready === undefined) {
                const current = new AbortController();
                controller = current;
                try {
                    const result = await build(current.signal);
                    if (current.signal.aborted) continue;
                    ready = result;
                    reportedFailures.delete('build');
                } catch (error) {
                    // Native inference and disk writes already in progress must settle before the next build.
                    if (current.signal.aborted) continue;
                    reportFailure('build');
                    throw error;
                }
            }
        } finally {
            controller = null;
            building = null;
        }
    }

    function ensure() {
        if (disposed || ready !== undefined) return Promise.resolve();
        return (building ??= Promise.resolve().then(buildUntilCurrent));
    }

    const invalidate = () => {
        if (disposed) return;
        generation++;
        controller?.abort();
        ready = undefined;
        void ensure().catch(() => undefined);
    };
    invalidationListeners.add(invalidate);

    return {
        async warm() {
            await ensure();
        },
        async search(query, limit, signal) {
            const trimmed = query.trim();
            if (!trimmed || signal.aborted || disposed) return [];
            if (ready === undefined) {
                // ensure reports a failed build; a later query can retry while keywords remain usable.
                void ensure().catch(() => undefined);
                return [];
            }
            const current = ready;
            if (!current) return [];
            const epoch = generation;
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
            }
        },
        invalidate,
        dispose() {
            if (disposed) return;
            disposed = true;
            controller?.abort();
            ready = null;
            invalidationListeners.delete(invalidate);
        },
    };
}
