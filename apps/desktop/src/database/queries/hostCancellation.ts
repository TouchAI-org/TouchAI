import { db } from '@database';
import { sessionTurnAttempts, sessionTurns, type SqlValue } from '@database/schema';
import { and, eq, inArray, sql } from 'drizzle-orm';

import { native } from '@/platform/native/index';

/** Hand the complete status transaction to native before the renderer disappears. */
export async function persistHostUnloadCancellation(turnId: number, taskId: string): Promise<void> {
    const activeTurn = and(
        eq(sessionTurns.id, turnId),
        eq(sessionTurns.task_id, taskId),
        inArray(sessionTurns.status, ['pending', 'streaming'])
    );
    const queries = [
        db
            .update(sessionTurnAttempts)
            .set({
                status: 'cancelled',
                error_message: 'Cancelled by user',
                finished_at: sql`datetime('now')`,
            })
            .where(
                and(
                    inArray(
                        sessionTurnAttempts.turn_id,
                        db.select({ id: sessionTurns.id }).from(sessionTurns).where(activeTurn)
                    ),
                    inArray(sessionTurnAttempts.status, ['pending', 'streaming'])
                )
            ),
        db
            .update(sessionTurns)
            .set({ status: 'cancelled', error_message: 'Cancelled by user' })
            .where(activeTurn),
    ];
    await native.database.batch(
        queries.map((query) => {
            const { sql, params } = query.toSQL();
            // These Drizzle statements bind only numeric ids and status/task strings.
            return { sql, params: params as SqlValue[], method: 'run' as const };
        }),
        { atomic: true }
    );
}
