// Copyright (c) 2026. 千诚. Licensed under GPL v3

import {
    KNOWLEDGE_COVERAGES,
    KNOWLEDGE_OPEN_PRECISIONS,
    type KnowledgeCoverage,
    KnowledgeError,
    KnowledgeErrorCode,
    type KnowledgeItemInput,
    type KnowledgeItemRecordInput,
    type KnowledgeItemSnapshot,
    type KnowledgeOpenPrecision,
    type KnowledgeSaveResult,
    type KnowledgeStore,
} from './contracts';
import { notifyKnowledgeChanged } from './semantic';

const DEFAULT_NEW_ID = () => crypto.randomUUID();

export interface KnowledgeServiceOptions {
    newId?: () => string;
    onItemRemoved?: (id: string) => void;
}

export interface KnowledgeService {
    saveItem(input: KnowledgeItemInput): Promise<KnowledgeSaveResult>;
    getItem(id: string): Promise<KnowledgeItemSnapshot>;
    updateNote(
        id: string,
        note: string | null,
        expectedNote: string | null
    ): Promise<KnowledgeItemSnapshot>;
    searchItems(query: string, limit?: number): Promise<KnowledgeItemSnapshot[]>;
    listItems(): Promise<KnowledgeItemSnapshot[]>;
    removeItem(id: string): Promise<boolean>;
}

function requiredText(field: string, value: unknown): string {
    const trimmed = typeof value === 'string' ? value.trim() : '';
    if (!trimmed) {
        throw new KnowledgeError(KnowledgeErrorCode.InvalidInput, `${field} is required`);
    }

    return trimmed;
}

function optionalText(value: unknown): string | null {
    return typeof value === 'string' ? value : null;
}

// Spaces carry no note, but typed line breaks and padding inside a real note stay as written.
function nullableNote(field: string, value: unknown): string | null {
    if (value === null) return null;
    if (typeof value !== 'string') {
        throw new KnowledgeError(
            KnowledgeErrorCode.InvalidInput,
            `${field} must be text or null, got ${typeof value}`
        );
    }

    return value.trim() ? value : null;
}

// A CAS token is matched byte for byte: '' and padding are stored values, not absence.
function casToken(field: string, value: unknown): string | null {
    if (value === null) return null;
    if (typeof value !== 'string') {
        throw new KnowledgeError(
            KnowledgeErrorCode.InvalidInput,
            `${field} must be text or null, got ${typeof value}`
        );
    }

    return value;
}

function optionalBytes(value: unknown): number | null {
    if (value === null || value === undefined) return null;
    if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
        throw new KnowledgeError(
            KnowledgeErrorCode.InvalidInput,
            'original_bytes must be a non-negative integer'
        );
    }
    return value;
}

function optionalSha256(value: unknown): string | null {
    const text = optionalText(value);
    if (text === null) return null;
    if (!/^[a-f0-9]{64}$/u.test(text)) {
        throw new KnowledgeError(
            KnowledgeErrorCode.InvalidInput,
            'original_sha256 must be 64 lowercase hexadecimal characters'
        );
    }
    return text;
}

function assertCoverage(value: unknown): KnowledgeCoverage {
    if (!KNOWLEDGE_COVERAGES.includes(value as KnowledgeCoverage)) {
        throw new KnowledgeError(
            KnowledgeErrorCode.UnsupportedCoverage,
            `coverage must be one of ${KNOWLEDGE_COVERAGES.join(', ')}`
        );
    }

    return value as KnowledgeCoverage;
}

function assertOpenPrecision(value: unknown): KnowledgeOpenPrecision {
    if (!KNOWLEDGE_OPEN_PRECISIONS.includes(value as KnowledgeOpenPrecision)) {
        throw new KnowledgeError(
            KnowledgeErrorCode.UnsupportedOpenPrecision,
            `open_precision must be one of ${KNOWLEDGE_OPEN_PRECISIONS.join(', ')}`
        );
    }

    return value as KnowledgeOpenPrecision;
}

/**
 * Validate and normalize one save request.
 *
 * Only source and identity fields are required. A missing body, author or note stays null
 * instead of an empty string standing in for real content.
 */
function normalizeInput(input: KnowledgeItemInput): KnowledgeItemInput {
    return {
        site_instance: requiredText('site_instance', input?.site_instance),
        object_key: requiredText('object_key', input?.object_key),
        target_key: requiredText('target_key', input?.target_key),
        title: requiredText('title', input?.title),
        open_url: requiredText('open_url', input?.open_url),
        coverage: assertCoverage(input?.coverage),
        open_precision: assertOpenPrecision(input?.open_precision),
        author: optionalText(input?.author),
        body: optionalText(input?.body),
        body_origin: optionalText(input?.body_origin),
        content_hash: optionalText(input?.content_hash),
        note: optionalText(input?.note),
        selector_kind: optionalText(input?.selector_kind),
        selector_value: optionalText(input?.selector_value),
        original_path: optionalText(input?.original_path),
        original_mime: optionalText(input?.original_mime),
        original_bytes: optionalBytes(input?.original_bytes),
        original_sha256: optionalSha256(input?.original_sha256),
    };
}

/**
 * The knowledge module: validation and duplicate handling only, with storage injected as a
 * `KnowledgeStore`.
 *
 * Saving the same identity again returns the stored item without overwriting its body or
 * note. Saving after a delete is a new item, told apart by the generated id.
 */
export function createKnowledgeService(
    store: KnowledgeStore,
    options: KnowledgeServiceOptions = {}
): KnowledgeService {
    const newId = options.newId ?? DEFAULT_NEW_ID;
    const onItemRemoved = options.onItemRemoved;

    return {
        async saveItem(input: KnowledgeItemInput): Promise<KnowledgeSaveResult> {
            const normalized = normalizeInput(input);
            const existing = await store.findByIdentity(
                normalized.site_instance,
                normalized.object_key,
                normalized.target_key
            );
            if (existing) {
                return { item: existing, created: false };
            }

            const record: KnowledgeItemRecordInput = { ...normalized, id: newId() };
            const saved = await store.insertIfAbsent(record);
            if (saved.created) notifyKnowledgeChanged();
            return saved;
        },

        async getItem(id: string): Promise<KnowledgeItemSnapshot> {
            const item = await store.getById(id);
            if (!item) {
                throw new KnowledgeError(
                    KnowledgeErrorCode.NotFound,
                    `knowledge item ${id} is missing`
                );
            }

            return item;
        },

        async updateNote(
            id: string,
            note: string | null,
            expectedNote: string | null
        ): Promise<KnowledgeItemSnapshot> {
            const itemId = requiredText('id', id);
            const expected = casToken('expectedNote', expectedNote);
            const updated = await store.updateNote(itemId, nullableNote('note', note), expected);
            if (updated) {
                notifyKnowledgeChanged();
                return updated;
            }

            const current = await store.getById(itemId);
            if (!current) {
                throw new KnowledgeError(
                    KnowledgeErrorCode.NotFound,
                    `knowledge item ${itemId} is missing`
                );
            }

            throw new KnowledgeError(
                KnowledgeErrorCode.Conflict,
                `knowledge item ${itemId} note changed since it was read`
            );
        },

        async searchItems(query: string, limit?: number): Promise<KnowledgeItemSnapshot[]> {
            return store.search(query, limit);
        },

        async listItems(): Promise<KnowledgeItemSnapshot[]> {
            return store.listAll();
        },

        async removeItem(id: string): Promise<boolean> {
            const removed = await store.remove(id);
            if (removed) {
                notifyKnowledgeChanged();
                onItemRemoved?.(id);
            }
            return removed;
        },
    };
}
