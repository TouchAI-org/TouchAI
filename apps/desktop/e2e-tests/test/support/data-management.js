import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import path from 'node:path';

import { waitForTestIdDisplayed } from './desktop.js';

const HISTORY_SELECTORS = {
    sessions: 'storage-database-sessions',
    sessionTurns: 'storage-database-turns',
    modelUsage: 'storage-row-part-model_usage',
};

export async function openDataManagementSection() {
    await dismissFinishedOperation();
    await (await waitForTestIdDisplayed('settings-nav-general')).click();
    await waitForTestIdDisplayed('settings-general-section');
    await (await waitForTestIdDisplayed('settings-nav-data-management')).click();
    await waitForTestIdDisplayed('settings-storage-section');
    await (await waitForTestIdDisplayed('settings-storage-cleanup')).waitForEnabled();
}

export async function expectDataStatistics(expected) {
    const reply = await requestDataManagement({ operation: 'stats' });
    assert.equal(reply.ok, true);
    assert.deepEqual(reply.result, expected);
    await waitForTestIdDisplayed('settings-storage-total');
}

export async function clearHistory(category, confirm = true) {
    assert.ok(Object.hasOwn(HISTORY_SELECTORS, category), 'Choose a known history category.');
    await dismissFinishedOperation();
    await (await waitForTestIdDisplayed('settings-storage-refresh')).click();
    const button = await waitForTestIdDisplayed('settings-storage-cleanup');
    await button.waitForEnabled();
    await button.click();
    const dialog = await $('[role="dialog"]:has([data-testid="storage-cleanup-cancel"])');
    await dialog.waitForDisplayed();
    const unused = await $('[data-testid="storage-choice-unused"]');
    if ((await unused.isExisting()) && (await unused.getAttribute('aria-checked')) === 'true')
        await unused.click();
    let target = await $(`[data-testid="${HISTORY_SELECTORS[category]}"]`);
    if (!(await target.isExisting()) && category === 'modelUsage') {
        await (await waitForTestIdDisplayed('storage-row-usage_stats-expand')).click();
        target = await waitForTestIdDisplayed(HISTORY_SELECTORS[category]);
    }
    await target.click();
    await (
        await waitForTestIdDisplayed(confirm ? 'storage-cleanup-confirm' : 'storage-cleanup-cancel')
    ).click();
    await dialog.waitForDisplayed({ reverse: true });
    if (confirm) await dismissFinishedOperation(true);
}

export async function dismissFinishedOperation(wait = false) {
    const current = async () => {
        const response = await browser.execute(async () => ({
            result: await window.__TAURI_INTERNALS__.invoke('data_operation_status'),
        }));
        return response.result;
    };
    if (wait)
        await browser.waitUntil(
            async () => {
                const status = await current();
                return status && !['running', 'cancelling'].includes(status.state);
            },
            { timeout: 70_000 }
        );
    const status = await current();
    if (!status || ['running', 'cancelling', 'restart_required'].includes(status.state)) return;
    const action = await $('[data-testid="data-operation-action"]');
    if (await action.isExisting()) {
        await action.waitForDisplayed();
        await action.click();
        await action.waitForExist({ reverse: true });
    } else
        await browser.execute(
            (id) => window.__TAURI_INTERNALS__.invoke('data_operation_acknowledge', { id }),
            status.id
        );
}

export async function requestDataManagement(command) {
    console.info(`[data management] ${command.operation} requested`);
    const reply = await browser.execute(async (operation) => {
        const internals = window.__TAURI_INTERNALS__;
        if (internals?.metadata?.currentWindow?.label !== 'settings') {
            throw new Error('Data management requests must originate in the Settings window.');
        }
        const requestId = crypto.randomUUID();
        const event = 'data-management:reply';
        let settle;
        const completion = new Promise((resolve) => {
            settle = resolve;
        });
        const callbackId = internals.transformCallback(({ payload }) => {
            if (payload?.requestId === requestId) settle(payload);
        });
        let eventId;
        let timer;
        try {
            eventId = await internals.invoke('plugin:event|listen', {
                event,
                target: { kind: 'Window', label: 'settings' },
                handler: callbackId,
            });
            timer = setTimeout(() => settle(null), 65_000);
            await internals.invoke('plugin:event|emit_to', {
                target: { kind: 'AnyLabel', label: 'main' },
                event: 'data-management:request',
                payload: {
                    requestId,
                    createdAt: Date.now(),
                    from: 'settings',
                    command: operation,
                },
            });
            const reply = await completion;
            if (reply === null) {
                const status = await internals.invoke('data_operation_status');
                throw new Error(
                    `Main did not confirm ${operation.operation} within 65s. Native status: ${JSON.stringify(
                        status && {
                            id: status.id,
                            kind: status.kind,
                            state: status.state,
                            phase: status.phase,
                        }
                    )}`
                );
            }
            return reply;
        } finally {
            clearTimeout(timer);
            try {
                if (eventId !== undefined) {
                    window.__TAURI_EVENT_PLUGIN_INTERNALS__.unregisterListener(event, eventId);
                    await internals.invoke('plugin:event|unlisten', { event, eventId });
                }
            } finally {
                internals.unregisterCallback(callbackId);
            }
        }
    }, command);
    console.info(`[data management] ${command.operation}: ${reply.ok ? 'completed' : reply.code}`);
    return reply;
}

export async function readDataStatistics(database) {
    const [counts] = await database.query(`
        SELECT (SELECT count(*) FROM sessions) AS sessions,
               (SELECT count(*) FROM messages) AS messages,
               (SELECT count(*) FROM session_turns) AS sessionTurns
    `);
    return {
        sessions: Number(counts.sessions),
        messages: Number(counts.messages),
        sessionTurns: Number(counts.sessionTurns),
    };
}

export async function readImportNotice(database) {
    const rows = await database.query(
        "SELECT value FROM touchai_meta WHERE key = 'import_success'"
    );
    return rows[0]?.value ?? null;
}

export async function createDataManagementFixture(database) {
    assert.equal(typeof database.query, 'function');
    assert.equal(typeof database.execute, 'function');
    const relativeDatabase = path.relative(database.appRoot, database.databasePath);
    assert.ok(
        relativeDatabase &&
            relativeDatabase !== '..' &&
            !relativeDatabase.startsWith(`..${path.sep}`) &&
            !path.isAbsolute(relativeDatabase),
        'Data management fixtures must use the database inside the isolated E2E app root.'
    );
    const [identity] = await database.query("SELECT value FROM touchai_meta WHERE key = 'app_id'");
    assert.equal(identity?.value, 'touchai', 'The app must initialize the production database.');

    const token = randomUUID();
    const providerName = `RFC710 data ${token}`;
    const modelKey = `rfc710-data-${token}`;
    const sessionKeys = [`${token}-conversation`, `${token}-unrelated`];
    const taskKey = `${token}-completed-turn`;
    const settingKey = `e2e_data_management_${token}`;
    const previousNotice = await readImportNotice(database);
    const previousUsage = await database.query('SELECT * FROM usage_daily_rollups');
    const previousBaseline = await database.query(
        "SELECT value FROM statistics WHERE key='usage_rollup_baseline'"
    );
    const directory = await mkdtemp(path.join(database.appRoot, 'data-management-'));

    async function dispose() {
        try {
            await database.execute(
                'DELETE FROM session_turn_attempts WHERE turn_id IN (SELECT id FROM session_turns WHERE task_id = ?)',
                taskKey
            );
            await database.execute('DELETE FROM session_turns WHERE task_id = ?', taskKey);
            await database.execute(
                `DELETE FROM message_parts WHERE message_id IN (
                    SELECT messages.id FROM messages JOIN sessions ON sessions.id = messages.session_id
                    WHERE sessions.session_id IN (?, ?)
                )`,
                ...sessionKeys
            );
            await database.execute(
                'DELETE FROM messages WHERE session_id IN (SELECT id FROM sessions WHERE session_id IN (?, ?))',
                ...sessionKeys
            );
            await database.execute(
                'DELETE FROM sessions WHERE session_id IN (?, ?)',
                ...sessionKeys
            );
            await database.execute(
                'DELETE FROM models WHERE provider_id IN (SELECT id FROM providers WHERE name = ?)',
                providerName
            );
            await database.execute('DELETE FROM providers WHERE name = ?', providerName);
            await database.execute('DELETE FROM settings WHERE key = ?', settingKey);
            if (previousNotice === null) {
                await database.execute("DELETE FROM touchai_meta WHERE key = 'import_success'");
            } else {
                await database.execute(
                    `INSERT INTO touchai_meta (key, value) VALUES ('import_success', ?)
                     ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
                    previousNotice
                );
            }
        } finally {
            await database.execute('DELETE FROM usage_daily_rollups');
            for (const row of previousUsage) {
                const columns = Object.keys(row);
                await database.execute(
                    `INSERT INTO usage_daily_rollups (${columns.join(',')}) VALUES (${columns.map(() => '?').join(',')})`,
                    ...columns.map((column) => row[column])
                );
            }
            await database.execute("DELETE FROM statistics WHERE key='usage_rollup_baseline'");
            if (previousBaseline.length)
                await database.execute(
                    "INSERT INTO statistics(key,value) VALUES('usage_rollup_baseline',?)",
                    previousBaseline[0].value
                );
            await rm(directory, { recursive: true, force: true });
        }
    }

    try {
        await database.execute(
            `INSERT INTO providers (name, driver, api_endpoint, logo, enabled)
             VALUES (?, 'openai-compatible', 'http://127.0.0.1:1/v1', '', 0)`,
            providerName
        );
        const [provider] = await database.query(
            'SELECT id FROM providers WHERE name = ?',
            providerName
        );
        await database.execute(
            'INSERT INTO models (provider_id, name, model_id) VALUES (?, ?, ?)',
            provider.id,
            modelKey,
            modelKey
        );
        const [model] = await database.query(
            'SELECT id FROM models WHERE provider_id = ? AND model_id = ?',
            provider.id,
            modelKey
        );
        const messageIds = [];
        const sessionIds = [];
        for (const [index, sessionKey] of sessionKeys.entries()) {
            await database.execute(
                `INSERT INTO sessions (session_id, title, model, provider_id, message_count)
                 VALUES (?, ?, ?, ?, ?)`,
                sessionKey,
                index === 0 ? 'Backup conversation' : 'Unrelated saved conversation',
                modelKey,
                provider.id,
                index === 0 ? 2 : 1
            );
            const [session] = await database.query(
                'SELECT id FROM sessions WHERE session_id = ?',
                sessionKey
            );
            sessionIds.push(session.id);
            const roles = index === 0 ? ['user', 'assistant'] : ['user'];
            for (const role of roles) {
                await database.execute(
                    'INSERT INTO messages (session_id, role) VALUES (?, ?)',
                    session.id,
                    role
                );
                const [message] = await database.query(
                    'SELECT id FROM messages WHERE session_id = ? AND role = ?',
                    session.id,
                    role
                );
                messageIds.push(message.id);
                await database.execute(
                    `INSERT INTO message_parts (message_id, type, content, sort_order)
                     VALUES (?, 'text', ?, 0)`,
                    message.id,
                    `${sessionKey} ${role} saved content`
                );
            }
        }
        const promptSnapshot = JSON.stringify({
            id: taskKey,
            createdAt: '2026-01-01T00:00:00.000Z',
            executionMode: 'foreground',
            modelLanguageContext: { locale: 'en-US', label: 'English' },
            fragments: [],
            systemPrompt: '',
            userPrompt: `${sessionKeys[0]} user saved content`,
            attachments: [],
        });
        await database.execute(
            `INSERT INTO session_turns (
                session_id, model_id, task_id, prompt_snapshot_json,
                prompt_message_id, response_message_id, status
             ) VALUES (?, ?, ?, ?, ?, ?, 'completed')`,
            sessionIds[0],
            model.id,
            taskKey,
            promptSnapshot,
            messageIds[0],
            messageIds[1]
        );
        await database.execute(
            'INSERT INTO settings (key, value) VALUES (?, ?)',
            settingKey,
            'exported-value'
        );
    } catch (error) {
        await dispose();
        throw error;
    }

    return {
        directory,
        settingKey,
        sessionKeys,
        taskKey,
        backupPath: path.join(directory, 'backup.zip'),
        corruptPath: path.join(directory, 'corrupt.zip'),
        dispose,
        async history() {
            const sessions = await database.query(
                `SELECT sessions.session_id, sessions.title, sessions.model, sessions.message_count,
                        providers.name AS provider_name
                 FROM sessions LEFT JOIN providers ON providers.id = sessions.provider_id
                 WHERE sessions.session_id IN (?, ?) ORDER BY sessions.session_id`,
                ...sessionKeys
            );
            const messages = await database.query(
                `SELECT sessions.session_id, messages.role, parts.type, parts.content, parts.data, parts.sort_order
                 FROM messages JOIN sessions ON sessions.id = messages.session_id
                 LEFT JOIN message_parts AS parts ON parts.message_id = messages.id
                 WHERE sessions.session_id IN (?, ?) ORDER BY sessions.session_id, messages.role, parts.sort_order`,
                ...sessionKeys
            );
            const turns = await database.query(
                `SELECT sessions.session_id, turns.task_id, turns.status, turns.prompt_snapshot_json,
                        models.model_id AS model_key, providers.name AS provider_name,
                        prompt.content AS prompt_content, response.content AS response_content
                 FROM session_turns AS turns LEFT JOIN sessions ON sessions.id = turns.session_id
                 JOIN models ON models.id = turns.model_id
                 JOIN providers ON providers.id = models.provider_id
                 LEFT JOIN message_parts AS prompt ON prompt.message_id = turns.prompt_message_id
                 LEFT JOIN message_parts AS response ON response.message_id = turns.response_message_id
                 WHERE turns.task_id = ? ORDER BY turns.id`,
                taskKey
            );
            return { sessions, messages, turns };
        },
        async unrelated() {
            const settings = await database.query(
                'SELECT key, value FROM settings WHERE key = ?',
                settingKey
            );
            const providers = await database.query(
                'SELECT name, driver, api_endpoint, enabled FROM providers WHERE name = ?',
                providerName
            );
            const models = await database.query(
                `SELECT name, model_id, is_default FROM models
                 WHERE provider_id IN (SELECT id FROM providers WHERE name = ?)`,
                providerName
            );
            return { settings, providers, models };
        },
    };
}
