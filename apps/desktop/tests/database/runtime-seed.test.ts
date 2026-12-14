import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { createMigratedDatabase } from './utils/migrations';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const runtimeSeedPath = path.resolve(__dirname, '../../src/database/artifacts/runtime/seed.sql');

describe('when the app starts for the first time', () => {
    it('user starts with the built-in Magpie provider and gets the OpenAI driver', async () => {
        const database = createMigratedDatabase();
        try {
            database.exec(await readFile(runtimeSeedPath, 'utf8'));

            expect(
                database.prepare("SELECT * FROM providers WHERE name = 'Magpie'").get()
            ).toMatchObject({
                driver: 'openai',
                api_endpoint: 'http://127.0.0.1:3425/v1',
                logo: 'magpie.png',
                is_builtin: 1,
            });
        } finally {
            database.close();
        }
    });

    it('user gets a language chosen from their system instead of a hard-coded default', async () => {
        const seedSql = await readFile(runtimeSeedPath, 'utf8');

        expect(seedSql).not.toMatch(/SELECT\s+'language'\s*,/i);
    });

    it('user sees the web discovery and browser control tools available', async () => {
        const seedSql = await readFile(runtimeSeedPath, 'utf8');

        expect(seedSql).toContain("SELECT 'web_search', 'WebSearch'");
        expect(seedSql).toContain("SELECT 'web_fetch', 'WebFetch'");
        expect(seedSql).toContain("SELECT 'browser', 'Browser'");
        expect(seedSql).not.toContain("SELECT 'browser_session'");
        expect(seedSql).not.toContain("SELECT 'browser_observe'");
        expect(seedSql).not.toContain("SELECT 'browser_act'");
    });

    it('user gets shell execution settings without storing a per-tool permission mode', async () => {
        const seedSql = await readFile(runtimeSeedPath, 'utf8');

        expect(seedSql).toMatch(/SELECT\s+'bash',\s+'Bash',[\s\S]*?,\s+1,\s+'high'/);
        expect(seedSql).toContain('"timeoutMs":120000');
        expect(seedSql).toContain('\'{"timeoutMs":120000,"maxOutputChars":12000}\'');
    });
});

describe('given an existing Magpie provider', () => {
    it('user upgrades the built-in provider once and keeps connection details and later driver choices', async () => {
        const database = createMigratedDatabase();
        try {
            database.exec(`INSERT INTO providers
                (name, driver, api_endpoint, api_key, config_json, logo, enabled, is_builtin)
                VALUES ('Magpie', 'openai-compatible', 'http://magpie.local:3425/v1',
                    'test-key', '{"headers":{"X-Client":"TouchAI"}}', 'magpie.png', 1, 1)`);
            const readProvider = () =>
                database
                    .prepare(
                        "SELECT id, name, driver, api_endpoint, api_key, config_json, logo, enabled, is_builtin FROM providers WHERE name = 'Magpie'"
                    )
                    .get();
            const original = readProvider();
            const seed = await readFile(runtimeSeedPath, 'utf8');

            database.exec(seed);
            expect(readProvider()).toEqual({ ...original, driver: 'openai' });

            database.exec(
                "UPDATE providers SET driver = 'openai-compatible' WHERE name = 'Magpie'"
            );
            database.exec(seed);
            expect(readProvider()).toEqual(original);
        } finally {
            database.close();
        }
    });

    it.each([
        { name: 'Magpie', driver: 'openai-compatible', builtin: 0 },
        { name: 'Magpie', driver: 'anthropic-compatible', builtin: 1 },
        { name: 'Other gateway', driver: 'openai-compatible', builtin: 1 },
    ])(
        'user keeps an explicitly different provider when upgrading ($name, $driver, $builtin)',
        async ({ name, driver, builtin }) => {
            const database = createMigratedDatabase();
            try {
                const inserted = database
                    .prepare(
                        `INSERT INTO providers
                (name, driver, api_endpoint, logo, is_builtin) VALUES (?, ?, ?, ?, ?)`
                    )
                    .run(name, driver, 'http://gateway.local/v1', 'custom.png', builtin);
                const readProvider = () =>
                    database
                        .prepare('SELECT * FROM providers WHERE id = ?')
                        .get(inserted.lastInsertRowid);
                const original = readProvider();

                database.exec(await readFile(runtimeSeedPath, 'utf8'));

                expect(readProvider()).toEqual(original);
            } finally {
                database.close();
            }
        }
    );
});
