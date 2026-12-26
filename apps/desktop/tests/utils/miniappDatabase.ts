import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import type { DatabaseSync as Database, SQLInputValue } from 'node:sqlite';

import { interceptTauriInvoke } from './tauri';

const { DatabaseSync } = createRequire(import.meta.url)(
    'node:sqlite'
) as typeof import('node:sqlite');

/** Exercise production Drizzle queries across the IPC boundary against real migrations. */
export function miniappDatabase(afterQuery?: (sql: string, result: unknown) => unknown) {
    const database: Database = new DatabaseSync(':memory:');
    database.exec('PRAGMA foreign_keys = ON');
    const journal = JSON.parse(readFileSync('src/database/drizzle/meta/_journal.json', 'utf8')) as {
        entries: { tag: string }[];
    };
    for (const entry of journal.entries)
        database.exec(readFileSync(`src/database/drizzle/${entry.tag}.sql`, 'utf8'));
    type Request = { sql: string; params: SQLInputValue[]; method: string };
    const query = (request: Request) => {
        const statement = database.prepare(request.sql);
        if (request.method !== 'run') {
            const result = {
                rows: statement.all(...request.params),
                rowsAffected: 0,
                lastInsertId: null,
            };
            return afterQuery ? afterQuery(request.sql, result) : result;
        }
        const result = statement.run(...request.params);
        return {
            rows: [],
            rowsAffected: Number(result.changes),
            lastInsertId: Number(result.lastInsertRowid),
        };
    };
    interceptTauriInvoke((call, next) => {
        if (call.cmd === 'database_batch') {
            const { requests, atomic } = call.payload as { requests: Request[]; atomic?: boolean };
            if (atomic) database.exec('BEGIN IMMEDIATE');
            try {
                const results = requests.map(query);
                if (atomic) database.exec('COMMIT');
                return results;
            } catch (error) {
                if (atomic) database.exec('ROLLBACK');
                throw error;
            }
        }
        if (call.cmd === 'database_tx_begin') {
            database.exec('BEGIN IMMEDIATE');
            return 'miniapp-test';
        }
        if (call.cmd === 'database_tx_commit') {
            database.exec('COMMIT');
            return null;
        }
        if (call.cmd === 'database_tx_rollback') {
            database.exec('ROLLBACK');
            return null;
        }
        if (!['database_query', 'database_tx_query'].includes(call.cmd)) return next();
        return query((call.payload as { request: Request }).request);
    });
    return database;
}
