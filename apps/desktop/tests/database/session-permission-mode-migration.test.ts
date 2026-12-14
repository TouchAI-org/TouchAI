import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { attachContextBackup } from './contextBackup';
import {
    applyMigrationTag,
    createMigratedDatabase,
    createMigrationFixtureDatabase,
} from './utils/migrations';

describe('user upgrades a saved conversation database', () => {
    it('user restores conversations then keeps their speed and permission choices on new and merged rows', () => {
        const source = createMigratedDatabase();
        const target = createMigratedDatabase();
        try {
            source.exec(`INSERT INTO sessions (session_id, title, model, permission_mode, speed_mode)
                VALUES ('first', 'First', 'fixture-model', 'ask', 'fast'),
                       ('second', 'Second', 'fixture-model', 'accept-edits', 'fast')`);
            target.exec(`INSERT INTO sessions (session_id, title, model, permission_mode, speed_mode)
                VALUES ('first', 'Before', 'fixture-model', 'auto', 'standard')`);
            attachContextBackup(target, source);
            target.exec(readFileSync('src/database/artifacts/import/chat_merge.sql', 'utf8'));
            expect(
                target
                    .prepare(
                        'SELECT session_id, permission_mode, speed_mode FROM sessions ORDER BY session_id'
                    )
                    .all()
            ).toEqual([
                { session_id: 'first', permission_mode: 'ask', speed_mode: 'fast' },
                { session_id: 'second', permission_mode: 'accept-edits', speed_mode: 'fast' },
            ]);
        } finally {
            source.close();
            target.close();
        }
    });

    it('user keeps existing conversations and gets Standard speed after upgrading permissions and speed modes', () => {
        const database = createMigrationFixtureDatabase('0008_long_martin_li');
        try {
            database.exec(`
                INSERT INTO sessions (id, session_id, title, model)
                VALUES (1, 'legacy-session', 'Legacy conversation', 'fixture-model');
            `);

            applyMigrationTag(database, '0009_solid_mariko_yashida');
            applyMigrationTag(database, '0010_steep_dazzler');

            expect(
                database
                    .prepare('SELECT title, permission_mode, speed_mode FROM sessions WHERE id = 1')
                    .get()
            ).toEqual({
                title: 'Legacy conversation',
                permission_mode: null,
                speed_mode: 'standard',
            });
            database
                .prepare('UPDATE sessions SET permission_mode = ? WHERE id = ?')
                .run('accept-edits', 1);
            database.prepare('UPDATE sessions SET speed_mode = ? WHERE id = ?').run('fast', 1);
            expect(
                database
                    .prepare('SELECT permission_mode, speed_mode FROM sessions WHERE id = 1')
                    .get()
            ).toEqual({ permission_mode: 'accept-edits', speed_mode: 'fast' });
        } finally {
            database.close();
        }
    });
});
