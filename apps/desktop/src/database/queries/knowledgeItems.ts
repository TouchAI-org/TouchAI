// Copyright (c) 2026. 千诚. Licensed under GPL v3

import { and, desc, eq, isNull, or, sql } from 'drizzle-orm';

import { type DatabaseExecutor, db } from '../index';
import { type KnowledgeItem, knowledgeItems, type NewKnowledgeItem } from '../schema';

export const DEFAULT_KNOWLEDGE_SEARCH_LIMIT = 20;
export const MAX_KNOWLEDGE_SEARCH_LIMIT = 100;

function normalizeSearchLimit(limit?: number): number {
    if (typeof limit !== 'number' || !Number.isFinite(limit)) {
        return DEFAULT_KNOWLEDGE_SEARCH_LIMIT;
    }

    return Math.max(1, Math.min(Math.trunc(limit), MAX_KNOWLEDGE_SEARCH_LIMIT));
}

/**
 * `%`, `_` and `\` are LIKE wildcards; user input must match literally.
 */
function escapeLikePattern(value: string): string {
    return value.replace(/[\\%_]/g, '\\$&');
}

/**
 * Find an item by its business identity.
 */
export async function findKnowledgeItemByIdentity(
    siteInstance: string,
    objectKey: string,
    targetKey: string,
    database: DatabaseExecutor = db
): Promise<KnowledgeItem | undefined> {
    return database
        .select()
        .from(knowledgeItems)
        .where(
            and(
                eq(knowledgeItems.site_instance, siteInstance),
                eq(knowledgeItems.object_key, objectKey),
                eq(knowledgeItems.target_key, targetKey)
            )
        )
        .limit(1)
        .get();
}

/**
 * Find an item by primary key.
 */
export async function getKnowledgeItem(
    id: string,
    database: DatabaseExecutor = db
): Promise<KnowledgeItem | undefined> {
    return database.select().from(knowledgeItems).where(eq(knowledgeItems.id, id)).limit(1).get();
}

/**
 * Keyword search.
 *
 * A blank query returns the most recently saved items. `id` breaks saved_at ties so the
 * order stays stable.
 */
export async function searchKnowledgeItems(
    query: string,
    limit?: number,
    database: DatabaseExecutor = db
): Promise<KnowledgeItem[]> {
    const searchLimit = normalizeSearchLimit(limit);
    const trimmed = query.trim();
    const recentFirst = [desc(knowledgeItems.saved_at), desc(knowledgeItems.id)];

    if (!trimmed) {
        return database
            .select()
            .from(knowledgeItems)
            .orderBy(...recentFirst)
            .limit(searchLimit)
            .all();
    }

    const pattern = `%${escapeLikePattern(trimmed.toLowerCase())}%`;
    const matches = or(
        sql`lower(${knowledgeItems.title}) LIKE ${pattern} ESCAPE '\\'`,
        sql`lower(coalesce(${knowledgeItems.body}, '')) LIKE ${pattern} ESCAPE '\\'`,
        sql`lower(coalesce(${knowledgeItems.note}, '')) LIKE ${pattern} ESCAPE '\\'`,
        sql`lower(${knowledgeItems.open_url}) LIKE ${pattern} ESCAPE '\\'`,
        sql`lower(coalesce(${knowledgeItems.author}, '')) LIKE ${pattern} ESCAPE '\\'`
    )!;

    return database
        .select()
        .from(knowledgeItems)
        .where(matches)
        .orderBy(...recentFirst)
        .limit(searchLimit)
        .all();
}

/**
 * Every saved item, newest first, for a full index rebuild. This is intentionally
 * uncapped: the indexer, not a UI limit, owns the batch size.
 */
export async function listKnowledgeItems(
    database: DatabaseExecutor = db
): Promise<KnowledgeItem[]> {
    return database
        .select()
        .from(knowledgeItems)
        .orderBy(desc(knowledgeItems.saved_at), desc(knowledgeItems.id))
        .all();
}

/**
 * Delete by primary key and report whether a row was actually removed.
 */
export async function deleteKnowledgeItem(
    id: string,
    database: DatabaseExecutor = db
): Promise<boolean> {
    const removed = await database
        .delete(knowledgeItems)
        .where(eq(knowledgeItems.id, id))
        .returning({ id: knowledgeItems.id })
        .all();
    return removed.length > 0;
}

// One UPDATE keeps two editors from overwriting each other; a moved note updates no row.
export async function updateKnowledgeItemNote(
    id: string,
    note: string | null,
    expectedNote: string | null,
    database: DatabaseExecutor = db
): Promise<KnowledgeItem | undefined> {
    const unchanged =
        expectedNote === null
            ? isNull(knowledgeItems.note)
            : eq(knowledgeItems.note, expectedNote);

    return database
        .update(knowledgeItems)
        .set({ note, updated_at: sql`(datetime('now'))` })
        .where(and(eq(knowledgeItems.id, id), unchanged))
        .returning()
        .get();
}

/**
 * Insert only when the business identity is free, then read back the row that exists.
 *
 * A conflict returns the existing item and never overwrites its body, note or author.
 */
export async function insertKnowledgeItemIfAbsent(
    input: NewKnowledgeItem,
    database: DatabaseExecutor = db
): Promise<{ item: KnowledgeItem; created: boolean }> {
    const inserted = await database
        .insert(knowledgeItems)
        .values(input)
        .onConflictDoNothing({
            target: [
                knowledgeItems.site_instance,
                knowledgeItems.object_key,
                knowledgeItems.target_key,
            ],
        })
        .returning()
        .get();

    if (inserted) {
        return { item: inserted, created: true };
    }

    const existing = await findKnowledgeItemByIdentity(
        input.site_instance,
        input.object_key,
        input.target_key,
        database
    );
    if (!existing) {
        throw new Error('Knowledge item vanished after an identity conflict');
    }

    return { item: existing, created: false };
}
