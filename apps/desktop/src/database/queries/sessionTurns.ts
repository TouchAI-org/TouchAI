// Copyright (c) 2026. 千诚. Licensed under GPL v3

import { asc, count, desc, eq, sql } from 'drizzle-orm';

import { storage } from '@/platform/native/storage';

import { type DatabaseExecutor, db } from '../index';
import { models, providers, sessionTurns } from '../schema';
import type {
    SessionTurnCreateData,
    SessionTurnEntity,
    SessionTurnUpdateData,
    SessionTurnUsagePatch,
} from '../types';
import { type ModelWithProvider, modelWithProviderSelection } from './models';

export interface SessionTurnHistoryRow {
    id: number;
    session_id: number | null;
    model_id: number | null;
    model_name: string | null;
    provider_name: string | null;
    task_id: string;
    execution_mode: SessionTurnEntity['execution_mode'];
    prompt_snapshot_json: string;
    prompt_message_id: number | null;
    response_message_id: number | null;
    status: SessionTurnEntity['status'];
    error_message: string | null;
    duration_ms?: number | null;
    created_at: string;
    updated_at: string;
}

/**
 * 创建会话轮次。
 */
export const createSessionTurn = async (
    turnDraft: SessionTurnCreateData,
    database: DatabaseExecutor = db
): Promise<SessionTurnEntity> => {
    // Resolve the association and names in the same INSERT. Configuration may
    // disappear after a caller captured its model object, but the call still exists.
    const modelId = turnDraft.model_id;
    const createdTurn = await database
        .insert(sessionTurns)
        .values({
            ...turnDraft,
            model_id:
                modelId === null
                    ? null
                    : sql`(SELECT ${models.id} FROM ${models} WHERE ${models.id} = ${modelId})`,
            model_name:
                turnDraft.model_name ??
                sql`(SELECT ${models.name} FROM ${models} WHERE ${models.id} = ${modelId})`,
            provider_name:
                turnDraft.provider_name ??
                sql`(SELECT ${providers.name} FROM ${models} JOIN ${providers} ON ${providers.id} = ${models.provider_id} WHERE ${models.id} = ${modelId})`,
        })
        .returning()
        .get();

    if (!createdTurn || createdTurn.id === undefined) {
        throw new Error('Failed to create session turn');
    }

    return createdTurn;
};

/**
 * 更新会话轮次。
 */
export const updateSessionTurn = async ({
    id,
    turnPatch,
    usagePatch,
    database = db,
}: {
    id: number;
    turnPatch: SessionTurnUpdateData;
    usagePatch?: SessionTurnUsagePatch;
    database?: DatabaseExecutor;
}): Promise<void> => {
    await database
        .update(sessionTurns)
        .set({ ...turnPatch, ...usagePatch })
        .where(eq(sessionTurns.id, id))
        .run();
};

export const appendSessionTurnInputSnapshot = async ({
    id,
    messageId,
    inputSnapshotJson,
    database = db,
}: {
    id: number;
    messageId: number;
    inputSnapshotJson: string;
    database?: DatabaseExecutor;
}): Promise<SessionTurnEntity> => {
    const turn = await database
        .update(sessionTurns)
        .set({
            prompt_snapshot_json: sql`json_set(${sessionTurns.prompt_snapshot_json}, ${`$.messageInputSnapshots."${messageId}"`}, json(${inputSnapshotJson}))`,
        })
        .where(eq(sessionTurns.id, id))
        .returning()
        .get();
    if (!turn) {
        throw new Error('Failed to save session turn input snapshot');
    }
    return turn;
};

/**
 * 写回轮次的用量与行为信号聚合列。
 *
 * 与 `updateSessionTurn` 分开是因为这里的值可以是 SQL 表达式
 * （从 attempts 汇总），不能套用手写的 `SessionTurnUpdateData`。
 */
export const updateSessionTurnUsage = async ({
    id,
    usagePatch,
    database = db,
}: {
    id: number;
    usagePatch: SessionTurnUsagePatch;
    database?: DatabaseExecutor;
}): Promise<void> => {
    if (Object.keys(usagePatch).length === 0) {
        return;
    }
    await database
        .update(sessionTurns)
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        .set(usagePatch as any)
        .where(eq(sessionTurns.id, id))
        .run();
};

/**
 * 查找会话最近一次轮次所使用的模型与服务商。
 */
export const findLatestModelBySessionId = async ({
    sessionId,
}: {
    sessionId: number;
}): Promise<ModelWithProvider | null> => {
    const result = await db
        .select(modelWithProviderSelection)
        .from(sessionTurns)
        .leftJoin(models, eq(models.id, sessionTurns.model_id))
        .leftJoin(providers, eq(providers.id, models.provider_id))
        .where(eq(sessionTurns.session_id, sessionId))
        .orderBy(desc(sessionTurns.created_at), desc(sessionTurns.id))
        .limit(1)
        .get();

    if (!result || result.id === null || result.id === undefined) {
        return null;
    }

    return result as ModelWithProvider;
};

/** The operation of the most recent turn, used to describe a model switch. */
export const findLatestTurnOperationBySessionId = async (
    sessionId: number
): Promise<'language' | 'image' | undefined> => {
    const result = await db
        .select({ prompt_snapshot_json: sessionTurns.prompt_snapshot_json })
        .from(sessionTurns)
        .where(eq(sessionTurns.session_id, sessionId))
        .orderBy(desc(sessionTurns.created_at), desc(sessionTurns.id))
        .limit(1)
        .get();
    if (!result) return undefined;
    try {
        const snapshot = JSON.parse(result.prompt_snapshot_json) as { operation?: unknown };
        return snapshot.operation === 'image' || snapshot.operation === 'language'
            ? snapshot.operation
            : undefined;
    } catch {
        return undefined;
    }
};

/**
 * 查询会话内所有轮次元数据，供历史回放还原 turn 级状态使用。
 */
export const findSessionTurnsBySessionId = async (
    sessionId: number
): Promise<SessionTurnHistoryRow[]> => {
    return db
        .select({
            id: sessionTurns.id,
            session_id: sessionTurns.session_id,
            model_id: sessionTurns.model_id,
            model_name: sessionTurns.model_name,
            provider_name: sessionTurns.provider_name,
            task_id: sessionTurns.task_id,
            execution_mode: sessionTurns.execution_mode,
            prompt_snapshot_json: sessionTurns.prompt_snapshot_json,
            prompt_message_id: sessionTurns.prompt_message_id,
            response_message_id: sessionTurns.response_message_id,
            status: sessionTurns.status,
            error_message: sessionTurns.error_message,
            duration_ms: sessionTurns.duration_ms,
            created_at: sessionTurns.created_at,
            updated_at: sessionTurns.updated_at,
        })
        .from(sessionTurns)
        .where(eq(sessionTurns.session_id, sessionId))
        .orderBy(asc(sessionTurns.created_at), asc(sessionTurns.id))
        .all();
};

/**
 * 统计会话轮次数量。
 */
export const countSessionTurns = async (): Promise<number> => {
    const result = await db.select({ count: count() }).from(sessionTurns).get();
    return result?.count || 0;
};

/**
 * 删除所有会话轮次。
 */
export const deleteAllSessionTurns = async (): Promise<void> => {
    await storage.clearHistory('turns');
};
