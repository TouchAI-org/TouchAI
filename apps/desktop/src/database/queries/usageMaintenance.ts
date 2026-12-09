import { sql } from 'drizzle-orm';

import rollupSql from '@/database/artifacts/storage/rollup.sql?raw';

import { db } from '../index';

/**
 * 把回合级用量汇总成按天 × 模型 × 供应商的持久聚合。
 *
 * 幂等：同一区间重复执行只会覆盖同名行的数值。
 * 这是明细被清理后唯一还能回答「去年同期花了多少」的数据。
 */
export async function rollupUsageDaily(): Promise<void> {
    await db.run(sql.raw(rollupSql));
}

/**
 * 清理超过保留期的调用明细。
 *
 * 只删 `llm_call` 片段：回合级聚合、日汇总、对话正文都不受影响。
 * `retentionDays <= 0` 时不做任何事。
 *
 * 用 `RETURNING` 而不是 `rowsAffected`：代理驱动只回传 `rows`，
 * 不转递受影响行数，返回行数才是可靠的计数。
 *
 * @returns 实际删除的片段数
 */
export async function pruneUsageDetail(retentionDays: number): Promise<number> {
    if (!Number.isFinite(retentionDays) || retentionDays <= 0) {
        return 0;
    }

    const days = Math.floor(retentionDays);
    const removed = await db.all<{ id: number }>(sql`
        DELETE FROM message_parts
        WHERE type = 'llm_call'
          AND created_at < datetime('now', ${`-${days} days`})
        RETURNING id
    `);

    return removed?.length ?? 0;
}
