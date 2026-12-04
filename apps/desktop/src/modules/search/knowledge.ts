// Copyright (c) 2026. 千诚. Licensed under GPL v3

import type {
    KnowledgeSearchEntry,
    KnowledgeSearchReader,
    KnowledgeTextMatch,
    SearchAction,
    SearchProvider,
    SearchResult,
} from './contracts';

export interface KnowledgeOpenAction extends SearchAction {
    readonly kind: 'knowledge.open';
    readonly itemId: string;
}

export interface KnowledgeReferenceAction extends SearchAction {
    readonly kind: 'knowledge.reference';
    readonly itemId: string;
}

export interface KnowledgeSearchResult extends SearchResult<
    KnowledgeOpenAction | KnowledgeReferenceAction
> {
    readonly kind: 'knowledge';
    readonly knowledge: KnowledgeSearchEntry;
}

/**
 * One result row per saved item. The host merges this provider with files; the provider
 * itself never decides where a row sits relative to a file.
 */
export function toKnowledgeSearchResult(entry: KnowledgeSearchEntry): KnowledgeSearchResult {
    const open: KnowledgeOpenAction = { kind: 'knowledge.open', itemId: entry.id };
    const reference: KnowledgeReferenceAction = {
        kind: 'knowledge.reference',
        itemId: entry.id,
    };
    return {
        id: entry.id,
        kind: 'knowledge',
        group: 'knowledge',
        label: entry.title,
        description: entry.openUrl,
        primaryAction: open,
        completionAction: reference,
        knowledge: entry,
    };
}

export interface KnowledgeSemanticSearchReader {
    search(query: string, limit: number, signal: AbortSignal): Promise<KnowledgeSearchEntry[]>;
}

/** UTF-16 index for a code point offset; stored evidence always counts code points. */
function utf16IndexAtCodePoint(text: string, codePoint: number): number {
    if (codePoint <= 0) return 0;
    let count = 0;
    let index = 0;
    for (const character of text) {
        if (count === codePoint) return index;
        index += character.length;
        count += 1;
    }
    return index;
}

/** Number of Unicode code points in a stored field. */
export function knowledgeTextLength(text: string): number {
    let count = 0;
    for (let index = 0; index < text.length; index += 1) {
        const code = text.charCodeAt(index);
        if (code >= 0xd800 && code <= 0xdbff) index += 1;
        count += 1;
    }
    return count;
}

/** Slice by stored code point offsets, never by UTF-16 units. */
export function knowledgeTextSlice(text: string, start: number, end: number): string {
    if (!text) return '';
    const from = Math.max(0, Math.min(Math.trunc(start), knowledgeTextLength(text)));
    const to = Math.max(from, Math.min(Math.trunc(end), knowledgeTextLength(text)));
    return text.slice(utf16IndexAtCodePoint(text, from), utf16IndexAtCodePoint(text, to));
}

export interface KnowledgeTextParts {
    before: string;
    hit: string;
    after: string;
}

/** Split saved text into the highlighted hit and the text around it. */
export function knowledgeMatchParts(
    text: string | null,
    match: KnowledgeTextMatch | undefined,
    field: 'body' | 'note' = 'body'
): KnowledgeTextParts | null {
    if (!text || !match || match.field !== field) return null;
    const start = Math.max(0, Math.min(Math.trunc(match.start), knowledgeTextLength(text)));
    const end = Math.max(start, Math.min(Math.trunc(match.end), knowledgeTextLength(text)));
    if (end <= start) return null;
    return {
        before: knowledgeTextSlice(text, 0, start),
        hit: knowledgeTextSlice(text, start, end),
        after: knowledgeTextSlice(text, end, knowledgeTextLength(text)),
    };
}

export interface KnowledgeExcerpt {
    text: string;
    start: number;
    end: number;
}

/**
 * The paragraph around a hit, capped so a citation stays a passage rather than a whole
 * long article. Offsets remain code points into the same stored field.
 */
export function knowledgeMatchExcerpt(
    text: string | null,
    match: KnowledgeTextMatch | undefined,
    maxChars = 1_200
): KnowledgeExcerpt | null {
    if (!text) return null;
    const total = knowledgeTextLength(text);
    const hitStart = Math.max(0, Math.min(Math.trunc(match?.start ?? 0), total));
    const hitEnd = Math.max(hitStart, Math.min(Math.trunc(match?.end ?? hitStart), total));
    if (hitEnd <= hitStart) return null;

    let start = 0;
    let end = total;
    for (const separator of text.matchAll(/\n\s*\n/gu)) {
        const separatorStart = knowledgeTextLength(text.slice(0, separator.index));
        const separatorEnd = separatorStart + knowledgeTextLength(separator[0]);
        if (separatorEnd <= hitStart) start = separatorEnd;
        else if (separatorStart >= hitEnd) {
            end = separatorStart;
            break;
        }
    }
    while (start < hitStart && /\s/u.test(knowledgeTextSlice(text, start, start + 1))) start += 1;
    while (end > hitEnd && /\s/u.test(knowledgeTextSlice(text, end - 1, end))) end -= 1;

    const limit = Math.max(1, Math.trunc(maxChars));
    if (end - start > limit) {
        const before = Math.floor((limit - (hitEnd - hitStart)) / 2);
        start = Math.max(start, hitStart - Math.max(0, before));
        end = Math.min(end, start + limit);
    }
    return { text: knowledgeTextSlice(text, start, end), start, end };
}

function mergeKnowledgeEntries(
    lexical: readonly KnowledgeSearchEntry[],
    semantic: readonly KnowledgeSearchEntry[],
    limit: number,
    k = 60
): KnowledgeSearchEntry[] {
    const entries = new Map<string, { entry: KnowledgeSearchEntry; score: number }>();
    for (const [list] of [[lexical], [semantic]] as const) {
        list.forEach((entry, rank) => {
            const current = entries.get(entry.id);
            const score = 1 / (k + rank + 1);
            if (current) current.score += score;
            else entries.set(entry.id, { entry, score });
        });
    }
    return [...entries.values()]
        .sort(
            (left, right) => right.score - left.score || left.entry.id.localeCompare(right.entry.id)
        )
        .slice(0, Math.max(1, Math.min(Math.trunc(limit), 100)))
        .map((value) => value.entry);
}

export function createKnowledgeSearchProvider(
    reader: KnowledgeSearchReader,
    semanticReader?: KnowledgeSemanticSearchReader
): SearchProvider<KnowledgeSearchResult> {
    return {
        id: 'knowledge',
        intents: ['launcher', 'file-reference'],
        async search({ query, limit, signal }) {
            if (signal.aborted) return { items: [] };
            const lexical = await reader.search(query.trim(), limit, signal);
            if (signal.aborted) return { items: [] };
            let entries = lexical;
            if (semanticReader) {
                const semantic = await semanticReader.search(query.trim(), limit, signal);
                if (signal.aborted) return { items: [] };
                entries = mergeKnowledgeEntries(lexical, semantic, limit);
            }
            const items = entries.map(toKnowledgeSearchResult);
            return {
                items,
                total: items.length,
                totals: { knowledge: items.length },
            };
        },
    };
}
