// Copyright (c) 2026. 千诚. Licensed under GPL v3

export interface KnowledgeChunk {
    itemId: string;
    field: 'body' | 'note';
    start: number;
    end: number;
    text: string;
}

export interface KnowledgeChunkSource {
    id: string;
    body?: string | null;
    note?: string | null;
}

export const DEFAULT_CHUNK_CHARS = 800;

/**
 * Split saved text on paragraph boundaries, then hard-split an oversized paragraph.
 * Offsets are Unicode code points into the stored field, so a citation can point back
 * to the same saved text later.
 */
export function chunkKnowledgeItem(
    item: KnowledgeChunkSource,
    maxChars = DEFAULT_CHUNK_CHARS
): KnowledgeChunk[] {
    const limit = Math.max(1, Math.floor(maxChars));
    const chunks: KnowledgeChunk[] = [];
    for (const field of ['body', 'note'] as const) {
        const text = item[field];
        if (!text) continue;
        const separators = [...text.matchAll(/\n\s*\n/gu)];
        const segments: Array<[number, number]> = [];
        let cursor = 0;
        for (const separator of separators) {
            segments.push([cursor, separator.index]);
            cursor = separator.index + separator[0].length;
        }
        segments.push([cursor, text.length]);
        for (const [segmentStart, segmentEnd] of segments) {
            const paragraph = text.slice(segmentStart, segmentEnd);
            if (!paragraph.trim()) continue;
            const startCodePoint = [...text.slice(0, segmentStart)].length;
            const paragraphPoints = [...paragraph];
            for (let offset = 0; offset < paragraphPoints.length; offset += limit) {
                chunks.push({
                    itemId: item.id,
                    field,
                    start: startCodePoint + offset,
                    end: startCodePoint + Math.min(offset + limit, paragraphPoints.length),
                    text: paragraphPoints.slice(offset, offset + limit).join(''),
                });
            }
        }
    }
    return chunks;
}

export interface KnowledgeFieldMatch {
    field: 'body' | 'note';
    start: number;
    end: number;
}

function codePointLength(value: string): number {
    let count = 0;
    for (let index = 0; index < value.length; index += 1) {
        const code = value.charCodeAt(index);
        if (code >= 0xd800 && code <= 0xdbff) index += 1;
        count += 1;
    }
    return count;
}

/**
 * Locate the first literal keyword hit in the saved fields. A lowercase compare is only
 * used when it preserves length, so an expansion cannot shift the stored offsets.
 */
export function findKnowledgeMatch(
    body: string | null | undefined,
    note: string | null | undefined,
    query: string
): KnowledgeFieldMatch | null {
    const needle = query.trim();
    if (!needle) return null;
    for (const [field, value] of [
        ['body', body],
        ['note', note],
    ] as const) {
        if (!value) continue;
        let index = value.indexOf(needle);
        if (index < 0) {
            const lowerValue = value.toLowerCase();
            const lowerQuery = needle.toLowerCase();
            if (lowerValue.length === value.length) index = lowerValue.indexOf(lowerQuery);
        }
        if (index < 0) continue;
        const start = codePointLength(value.slice(0, index));
        return { field, start, end: start + codePointLength(needle) };
    }
    return null;
}

/** Stable, dependency-free fingerprint for deciding whether a chunk needs recomputing. */
export function knowledgeFingerprint(text: string): string {
    let hash = 0x811c9dc5;
    for (const character of text) {
        hash ^= character.codePointAt(0) ?? 0;
        hash = Math.imul(hash, 0x01000193) >>> 0;
    }
    return hash.toString(16).padStart(8, '0');
}

/**
 * Reciprocal rank fusion. Both lists are ordered item ids; ties keep the lexical order,
 * then the semantic order, so the result is deterministic.
 */
export function fuseKnowledgeRanks(
    lexical: readonly string[],
    semantic: readonly string[],
    k = 60
): string[] {
    const scores = new Map<string, number>();
    const firstSeen = new Map<string, number>();
    let order = 0;
    for (const [list, weight] of [
        [lexical, 1],
        [semantic, 1],
    ] as const) {
        list.forEach((id, index) => {
            scores.set(id, (scores.get(id) ?? 0) + weight / (k + index + 1));
            if (!firstSeen.has(id)) firstSeen.set(id, order++);
        });
    }
    return [...scores.entries()]
        .sort(([leftId, left], [rightId, right]) => {
            if (right !== left) return right - left;
            return (firstSeen.get(leftId) ?? 0) - (firstSeen.get(rightId) ?? 0);
        })
        .map(([id]) => id);
}
