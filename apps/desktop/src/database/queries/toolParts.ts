// Copyright (c) 2026. 千诚. Licensed under GPL v3
import { and, desc, eq, getTableColumns, type SQL, sql } from 'drizzle-orm';

import { type DatabaseExecutor, db } from '../index';
import { messageParts, messages, type ToolLogKind } from '../schema';
import type {
    BuiltInToolLogEntity,
    BuiltInToolLogUpdateData,
    McpToolLogEntity,
    McpToolLogUpdateData,
    MessagePartEntity,
} from '../types';
import { nextMessagePartSortOrder } from './messageParts';

type ToolPartIdentity = 'id' | 'tool_call_id' | 'session_id' | 'message_id' | 'created_at';
/** The JSON payload stored by tool_call parts, not a flattened message or log reference. */
export type ToolCallPartData = {
    toolCallId: string;
    /** Rejected names with no canonical tool identity must survive replay unchanged. */
    requestedName?: string;
} & (
    | (Omit<McpToolLogEntity, ToolPartIdentity> & { toolKind: 'mcp' })
    | (Omit<BuiltInToolLogEntity, ToolPartIdentity> & { toolKind: 'builtin' })
);

export function readToolCallData(part: Pick<MessagePartEntity, 'data'>): ToolCallPartData {
    return JSON.parse(part.data) as ToolCallPartData;
}

export function getToolCallName(data: ToolCallPartData): string {
    if (typeof data.requestedName === 'string') return data.requestedName;
    return data.toolKind === 'builtin'
        ? `builtin__${data.tool_id}`
        : `mcp__${data.server_id}__${data.tool_name}`;
}

function toolPayload(data: Record<string, unknown>): Record<string, unknown> {
    const payload = { ...data };
    for (const key of ['message_id', 'session_id', 'tool_call_id', 'created_at'])
        delete payload[key];
    if (typeof data.tool_call_id === 'string') payload.toolCallId = data.tool_call_id;
    return payload;
}

export type ToolPartEntity = McpToolLogEntity | BuiltInToolLogEntity;

const toolPartReturning = {
    ...getTableColumns(messageParts),
    session_id: sql<number | null>`(
        SELECT ${messages.session_id} FROM ${messages} WHERE ${messages.id} = ${messageParts.message_id}
    )`.as('session_id'),
};

export async function findToolParts(
    kind: ToolLogKind,
    condition?: SQL,
    options?: { limit?: number; offset?: number }
): Promise<ToolPartEntity[]> {
    const query = db
        .select({ part: messageParts, session_id: messages.session_id })
        .from(messageParts)
        .innerJoin(messages, eq(messages.id, messageParts.message_id))
        .where(and(eq(messageParts.type, 'tool_call'), eq(messageParts.tool_kind, kind), condition))
        .orderBy(desc(messageParts.created_at), desc(messageParts.id));
    const rows = options
        ? await query
              .limit(options.limit ?? 100)
              .offset(options.offset ?? 0)
              .all()
        : await query.all();
    return rows.map(({ part, session_id }) => toToolPartEntity(part, session_id));
}

function toToolPartEntity(part: MessagePartEntity, sessionId: number | null): ToolPartEntity {
    return {
        ...JSON.parse(part.data),
        id: part.id,
        tool_call_id: part.tool_call_id!,
        session_id: sessionId,
        message_id: part.message_id,
        created_at: part.created_at,
    } as ToolPartEntity;
}

/**
 * 日志列表的轻量投影。
 *
 * 列表只需要展示字段与输入摘要，不再把完整 input/output JSON 拉进内存；
 * 完整正文由 `findToolPartById` 在用户展开时按需读取。
 */
export interface ToolPartSummaryRow {
    id: number;
    tool_call_id: string | null;
    tool_name: string;
    session_id: number | null;
    message_id: number;
    created_at: string;
    status: string;
    duration_ms: number | null;
    server_id: number | null;
    input_preview: string | null;
    output_length: number;
}

/** 按日志主键读取完整工具调用记录。 */
export async function findToolPartById(
    kind: ToolLogKind,
    id: number
): Promise<ToolPartEntity | undefined> {
    const row = await db
        .select({ part: messageParts, session_id: messages.session_id })
        .from(messageParts)
        .innerJoin(messages, eq(messages.id, messageParts.message_id))
        .where(
            and(
                eq(messageParts.id, id),
                eq(messageParts.type, 'tool_call'),
                eq(messageParts.tool_kind, kind)
            )
        )
        .get();

    return row ? toToolPartEntity(row.part, row.session_id) : undefined;
}

/** 按工具类型收集列表摘要，避免读取完整 input/output。 */
export async function findToolPartSummaries(
    kind: ToolLogKind,
    condition?: SQL,
    options?: { limit?: number; offset?: number }
): Promise<ToolPartSummaryRow[]> {
    const toolNameExpression =
        kind === 'builtin'
            ? sql<string | null>`${messageParts.tool_id}`
            : sql<string | null>`json_extract(${messageParts.data}, '$."tool_name"')`;
    const serverIdExpression =
        kind === 'builtin'
            ? sql<number | null>`null`
            : sql<number | null>`${messageParts.server_id}`;

    const query = db
        .select({
            id: messageParts.id,
            message_id: messageParts.message_id,
            session_id: messages.session_id,
            tool_call_id: messageParts.tool_call_id,
            created_at: messageParts.created_at,
            status: sql<string | null>`json_extract(${messageParts.data}, '$."status"')`,
            duration_ms: sql<number | null>`json_extract(${messageParts.data}, '$."duration_ms"')`,
            tool_name: toolNameExpression,
            server_id: serverIdExpression,
            input_preview: sql<
                string | null
            >`substr(coalesce(json_extract(${messageParts.data}, '$."input"'), ''), 1, 200)`,
            output_length: sql<number>`length(coalesce(json_extract(${messageParts.data}, '$."output"'), ''))`,
        })
        .from(messageParts)
        .innerJoin(messages, eq(messages.id, messageParts.message_id))
        .where(and(eq(messageParts.type, 'tool_call'), eq(messageParts.tool_kind, kind), condition))
        .orderBy(desc(messageParts.created_at), desc(messageParts.id));

    const rows = options
        ? await query
              .limit(options.limit ?? 100)
              .offset(options.offset ?? 0)
              .all()
        : await query.all();

    return rows.map((row) => ({
        ...row,
        tool_name: row.tool_name ?? '',
        status: row.status ?? 'pending',
    }));
}
export async function createToolPart(
    kind: ToolLogKind,
    data: Record<string, unknown>
): Promise<ToolPartEntity> {
    return enqueueToolPartWrite(async () => {
        const messageId = data.message_id as number | undefined;
        if (messageId) return insertToolPart(kind, data, messageId, db);

        const sessionId = data.session_id;
        if (typeof sessionId !== 'number') throw new Error('A tool call must belong to a session');
        return db.transaction(async (tx) => {
            const parent = await tx
                .insert(messages)
                .values({ session_id: sessionId, role: 'tool_call' })
                .returning({ id: messages.id })
                .get();
            if (!parent) throw new Error('Failed to create tool message');
            return insertToolPart(kind, data, parent.id, tx);
        });
    });
}

export function createToolPartAudit(
    kind: ToolLogKind,
    data: Record<string, unknown> & { message_id: number }
): Promise<number> {
    return enqueueToolPartWrite(async () => {
        const row = await prepareToolPartInsert(kind, data, data.message_id, db)
            .returning({ id: messageParts.id })
            .get();
        if (!row) throw new Error('Failed to persist tool part');
        return row.id;
    });
}

/** Serialize admissions in the order the current process receives them. */
let toolPartWriteChain: Promise<unknown> = Promise.resolve();

/** 仅供测试：把操作排进与 `createToolPart` 同一个队列。 */
export function enqueueToolPartWrite<T>(operation: () => Promise<T>): Promise<T> {
    const scheduled = toolPartWriteChain.then(operation, operation);
    // 单次失败不能阻断后续写入。
    toolPartWriteChain = scheduled.then(
        () => undefined,
        () => undefined
    );
    return scheduled;
}

async function insertToolPart(
    kind: ToolLogKind,
    data: Record<string, unknown>,
    messageId: number,
    database: DatabaseExecutor
): Promise<ToolPartEntity> {
    const inserted = await prepareToolPartInsert(kind, data, messageId, database)
        .returning(toolPartReturning)
        .get();
    if (!inserted) throw new Error('Failed to persist tool part');
    return toToolPartEntity(inserted, inserted.session_id);
}

function prepareToolPartInsert(
    kind: ToolLogKind,
    data: Record<string, unknown>,
    messageId: number,
    database: DatabaseExecutor
) {
    const { tool_call_id: callId, created_at: createdAt } = data;
    return database.insert(messageParts).values({
        message_id: messageId,
        type: 'tool_call',
        content: '',
        sort_order: nextMessagePartSortOrder(messageId),
        data: JSON.stringify({
            iteration: 1,
            output: null,
            status: 'pending',
            duration_ms: null,
            error_message: null,
            ...(kind === 'builtin'
                ? {
                      approval_state: 'none',
                      approval_summary: null,
                      conversation_semantic_json: null,
                      structured_payload_json: null,
                  }
                : {}),
            ...toolPayload(data),
            toolCallId: callId,
            toolKind: kind,
        }),
        ...(typeof createdAt === 'string' ? { created_at: createdAt } : {}),
    });
}

type ToolPartPatch = McpToolLogUpdateData | BuiltInToolLogUpdateData;

function toolPartUpdate(kind: ToolLogKind, id: number, patch: ToolPartPatch) {
    const set: SQL[] = [];
    const remove: SQL[] = [];
    for (const [key, value] of Object.entries({ ...toolPayload(patch), toolKind: kind })) {
        const path = `$.${JSON.stringify(key)}`;
        const json = JSON.stringify(value);
        if (json === undefined) remove.push(sql`${path}`);
        else set.push(sql`${path}, json(${json})`);
    }
    // A shallow patch keeps explicit nulls. JSON merge patch would delete them.
    const source = remove.length
        ? sql`json_remove(${messageParts.data}, ${sql.join(remove, sql`, `)})`
        : messageParts.data;
    return db
        .update(messageParts)
        .set({
            data: sql`json_set(${source}, ${sql.join(set, sql`, `)})`,
            updated_at: sql`datetime('now')`,
        })
        .where(
            and(
                eq(messageParts.id, id),
                eq(messageParts.type, 'tool_call'),
                eq(messageParts.tool_kind, kind)
            )
        );
}

/** The audit needs a committed acknowledgement without sending the saved payload back. */
export async function saveToolPartAudit(
    kind: ToolLogKind,
    id: number,
    patch: ToolPartPatch & { requestedName?: string }
): Promise<boolean> {
    const row = await toolPartUpdate(kind, id, patch).returning({ id: messageParts.id }).get();
    return row !== undefined;
}

export async function updateToolPart(
    kind: ToolLogKind,
    id: number,
    patch: ToolPartPatch
): Promise<ToolPartEntity | undefined> {
    const updated = await toolPartUpdate(kind, id, patch).returning(toolPartReturning).get();
    return updated ? toToolPartEntity(updated, updated.session_id) : undefined;
}
export const toolData = (field: string) =>
    sql`json_extract(${messageParts.data}, ${'$."' + field + '"'})`;
