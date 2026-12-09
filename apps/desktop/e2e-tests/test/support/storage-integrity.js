import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readFile, rm, stat, utimes, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import {
    createDataManagementFixture,
    dismissFinishedOperation,
    openDataManagementSection,
} from './data-management.js';
import {
    callE2eBridge,
    SETTINGS_WINDOW_DEFAULT_SIZE,
    switchToWindowContaining,
    useInterfaceLanguage,
    waitForE2eBridge,
    waitForTestIdDisplayed,
} from './desktop.js';

const require = createRequire(import.meta.resolve('webdriverio'));
const { fromBuffer } = require('yauzl');

export { dismissFinishedOperation };

export const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');
export const fileDigest = async (filename) => digest(await readFile(filename));
export const normalizedPath = (filename) => path.resolve(filename.replace(/^\\\\\?\\/, ''));

export function inspectDatabase(appRoot) {
    let currentRoot = appRoot;
    const runtimeRoot = path.dirname(path.resolve(appRoot));
    function access(readOnly, operation) {
        const database = new DatabaseSync(path.join(currentRoot, 'data/touchai.db'), { readOnly });
        try {
            database.exec('PRAGMA busy_timeout=5000; PRAGMA foreign_keys=ON');
            return operation(database);
        } finally {
            database.close();
        }
    }
    return {
        get appRoot() {
            return currentRoot;
        },
        get databasePath() {
            return path.join(currentRoot, 'data/touchai.db');
        },
        useRoot(root) {
            const nextRoot = normalizedPath(root);
            assert.ok(
                nextRoot.startsWith(runtimeRoot + path.sep),
                'Relocation must stay in this isolated test runtime'
            );
            currentRoot = nextRoot;
        },
        query: (sql, ...bindings) =>
            access(true, (database) => database.prepare(sql).all(...bindings)),
        execute: (sql, ...bindings) =>
            access(false, (database) => database.prepare(sql).run(...bindings)),
        script: (sql) => access(false, (database) => database.exec(sql)),
    };
}

export async function assertIntegrity(database) {
    assert.deepEqual(database.query('PRAGMA foreign_key_check'), []);
    assert.equal(database.query('PRAGMA integrity_check')[0].integrity_check, 'ok');
}

export async function invokeStorage(command, args = {}) {
    const response = await browser.execute(
        async (name, parameters) => ({
            result: await window.__TAURI_INTERNALS__.invoke(name, parameters),
        }),
        command,
        args
    );
    return response.result;
}

export async function openIntegritySettings() {
    await waitForE2eBridge(30_000);
    await useInterfaceLanguage();
    await callE2eBridge('openSettingsWindow');
    await switchToWindowContaining('/settings');
    await browser.setWindowSize(...SETTINGS_WINDOW_DEFAULT_SIZE);
    await browser.setTimeout({ script: 75_000 });
    await invokeStorage('plugin:window|set_focus', { label: 'settings' });
    await openDataManagementSection();
    await browser.execute(() => {
        const internals = window.__TAURI_INTERNALS__;
        if (window.__storageIntegrityDialogs) return;
        const original = window.fetch.bind(window);
        const state = { savePath: null, openPath: null, restartRequests: 0, commands: [] };
        window.__storageIntegrityDialogs = state;
        const commands = new Map([
            [internals.convertFileSrc('plugin:dialog|save', 'ipc'), () => state.savePath],
            [internals.convertFileSrc('plugin:dialog|open', 'ipc'), () => state.openPath],
            [
                internals.convertFileSrc('plugin:process|restart', 'ipc'),
                () => {
                    state.restartRequests++;
                    return null;
                },
            ],
        ]);
        window.fetch = (resource, options) => {
            const url = String(resource);
            const selected = commands.get(url);
            if (selected) {
                state.commands.push(new URL(url).pathname);
                return Promise.resolve(
                    new Response(JSON.stringify(selected()), {
                        headers: { 'Content-Type': 'application/json', 'Tauri-Response': 'ok' },
                    })
                );
            }
            return original(resource, options);
        };
    });
}

export async function restartIntegrityApp(database) {
    const previous = browser.sessionId;
    await browser.reloadSession();
    assert.notEqual(browser.sessionId, previous);
    await openIntegritySettings();
    await dismissFinishedOperation();
    const location = await invokeStorage('storage_get_location');
    database.useRoot(location.currentPath);
    const activeData = await invokeStorage('get_app_directory_path', { directory: 'DATA' });
    assert.equal(normalizedPath(activeData), path.join(database.appRoot, 'data'));
    await assertIntegrity(database);
    return location;
}

export async function openCleanup() {
    await dismissFinishedOperation();
    await (await waitForTestIdDisplayed('settings-storage-refresh')).click();
    const button = await waitForTestIdDisplayed('settings-storage-cleanup');
    await button.waitForEnabled();
    await button.click();
    const unused = await $('[data-testid="storage-choice-unused"]');
    if ((await unused.isExisting()) && (await unused.getAttribute('aria-checked')) !== 'false')
        await unused.click();
}

export async function finishCleanup(confirm = true) {
    const button = await waitForTestIdDisplayed(
        confirm ? 'storage-cleanup-confirm' : 'storage-cleanup-cancel'
    );
    await button.waitForEnabled();
    await button.click();
    await $('[data-testid="storage-cleanup-cancel"]').waitForExist({ reverse: true });
    if (confirm) await dismissFinishedOperation(true);
    await (await waitForTestIdDisplayed('settings-storage-cleanup')).waitForEnabled();
}

export async function backupThroughUi(action, filename, groupsToDisable = []) {
    await dismissFinishedOperation();
    await browser.execute(
        (operation, selectedPath) => {
            const state = window.__storageIntegrityDialogs;
            state[operation === 'export' ? 'savePath' : 'openPath'] = selectedPath;
            state.restartRequests = 0;
        },
        action,
        filename
    );
    const row = await $(`[data-settings-search-target="${action}-settings"]`);
    await row.scrollIntoView();
    await (await row.$('button')).click();
    await $(
        '[role="dialog"][data-state="open"] [role="checkbox"][aria-label="Settings"]'
    ).waitForDisplayed();
    const dialog = await $('[role="dialog"][data-state="open"]');
    for (const name of groupsToDisable) {
        await (await dialog.$(`[role="checkbox"][aria-label="${name}"]`)).click();
    }
    const buttons = await dialog.$$('button');
    const confirm = buttons[buttons.length - 1];
    assert.equal(await confirm.getText(), action === 'export' ? 'Export' : 'Import');
    await confirm.waitForEnabled();
    await confirm.click();
    if (action === 'import') {
        await browser.waitUntil(
            () => browser.execute(() => window.__storageIntegrityDialogs.restartRequests > 0),
            {
                timeout: 70_000,
                timeoutMsg: 'Import must complete through the UI and request restart.',
            }
        );
    } else {
        await dismissFinishedOperation(true);
        await browser.waitUntil(
            async () => {
                try {
                    return (
                        (await stat(filename)).size > 0 &&
                        !(await $('[role="dialog"][data-state="open"]').isExisting())
                    );
                } catch (error) {
                    if (error.code === 'ENOENT') return false;
                    throw error;
                }
            },
            {
                timeout: 70_000,
                timeoutMsg: 'Export must publish the archive and finish its progress dialog.',
            }
        );
    }
}

export async function moveThroughUi(destination, confirm = true) {
    await dismissFinishedOperation();
    await browser.execute(() => {
        window.__storageIntegrityDialogs.restartRequests = 0;
    });
    const input = await waitForTestIdDisplayed('settings-data-location-input');
    await input.scrollIntoView();
    await input.setValue(destination);
    await browser.keys('Enter');
    const dialog = await $('[role="alertdialog"][data-state="open"]');
    await dialog.waitForDisplayed();
    const buttons = await dialog.$$('button');
    await buttons[confirm ? buttons.length - 1 : buttons.length - 2].click();
    await dialog.waitForExist({ reverse: true });
}

export async function createIntegrityProject(database) {
    const base = await createDataManagementFixture(database);
    const files = [];
    async function save(relative, content, days = 1) {
        const absolute = path.join(database.appRoot, relative);
        await mkdir(path.dirname(absolute), { recursive: true });
        await writeFile(absolute, content);
        const modified = new Date(Date.now() - days * 86400_000);
        await utimes(absolute, modified, modified);
        const file = { relative, hash: digest(content), bytes: content.length };
        files.push(file);
        return file;
    }
    const token = path.basename(base.directory);
    const clipboardTimestamp = Date.now();
    const shared = await save(
        `cache/clipboard/${clipboardTimestamp}0.png`,
        Buffer.alloc(32_768, 37)
    );
    const external = path.join(path.dirname(database.appRoot), `${token}-外部原件.txt`);
    const externalBytes = Buffer.from(
        '外部原件必须保留\nExternal original must remain readable\n'.repeat(128)
    );
    await writeFile(external, externalBytes);
    const attachments = [];
    for (const [name, content, type, origin] of [
        [
            '共享截图.png',
            Buffer.alloc(32_768, 37),
            'image',
            path.join(database.appRoot, shared.relative),
        ],
        ['项目附件.txt', externalBytes, 'file', external],
    ]) {
        const hash = digest(content);
        const file = await save(
            `cache/attachments/${type === 'image' ? 'images' : 'files'}/${hash.slice(0, 3)}/${hash}`,
            content
        );
        database.execute(
            'INSERT INTO attachments(hash,type,original_name,origin_path,size) VALUES(?,?,?,?,?)',
            hash,
            type,
            name,
            origin,
            content.length
        );
        const [row] = database.query('SELECT id FROM attachments WHERE hash=?', hash);
        attachments.push({ ...file, id: row.id, type, name, origin });
    }
    const sessions = base.sessionKeys.map(
        (key) => database.query('SELECT id FROM sessions WHERE session_id=?', key)[0].id
    );
    const messageIds = sessions.map(
        (id) =>
            database.query("SELECT id FROM messages WHERE session_id=? AND role='user'", id)[0].id
    );
    for (const messageId of messageIds) {
        database.execute(
            "INSERT INTO message_parts(message_id,type,content,data,sort_order) VALUES(?,'attachment','',?,1)",
            messageId,
            JSON.stringify({ attachmentId: attachments[0].id, originPath: attachments[0].origin })
        );
    }
    database.execute(
        "INSERT INTO message_parts(message_id,type,content,data,sort_order) VALUES(?,'attachment','',?,2)",
        messageIds[0],
        JSON.stringify({ attachmentId: attachments[1].id, originPath: external })
    );
    database.execute(
        "UPDATE message_parts SET content=? WHERE type='text' AND message_id=?",
        '保留正文：项目需求\nUnicode: café / 日本語 / العربية',
        messageIds[0]
    );
    const [turn] = database.query('SELECT * FROM session_turns WHERE task_id=?', base.taskKey);
    const prompt = {
        ...JSON.parse(turn.prompt_snapshot_json),
        attachments: attachments.map((file, order) => ({
            alias: `A${order + 1}`,
            order,
            mimeType: file.type === 'image' ? 'image/png' : 'text/plain',
            attachmentId: file.id,
            hash: file.hash,
            type: file.type,
            name: file.name,
            originPath: file.origin,
        })),
    };
    database.execute(
        'UPDATE session_turns SET prompt_snapshot_json=?,input_tokens=120,output_tokens=30,total_cost_micros=250000,created_at=? WHERE id=?',
        JSON.stringify(prompt),
        '2026-01-01 00:00:00',
        turn.id
    );
    database.execute(
        "INSERT INTO session_turn_attempts(turn_id,attempt_index,status,checkpoint_json,delivery_manifest_json,input_tokens,output_tokens) VALUES(?,1,'completed',?,'{}',120,30)",
        turn.id,
        JSON.stringify({
            attachments: prompt.attachments.map((attachment) => {
                const saved = { ...attachment };
                delete saved.attachmentId;
                return saved;
            }),
        })
    );
    for (let position = 0; position < 3; position++) {
        database.execute(
            'INSERT INTO session_pending_messages(id,session_id,position,prompt,payload_json) VALUES(?,?,?,?,?)',
            `${token}-${position}`,
            sessions[1],
            position,
            `排队任务 ${position}`,
            JSON.stringify({
                attachments: [
                    {
                        hash: attachments[0].hash,
                        type: 'image',
                        name: attachments[0].name,
                        originPath: attachments[0].origin,
                    },
                ],
            })
        );
    }
    database.script(
        await readFile(
            new URL('../../../src/database/artifacts/storage/rollup.sql', import.meta.url),
            'utf8'
        )
    );
    database.execute(
        'INSERT INTO quick_search_click_stats(query_norm,path_norm,click_count) VALUES(?,?,5)',
        token,
        external
    );
    const logs = [];
    for (const [name, days] of [
        ['old-remove', 50],
        ['old-keep', 45],
        ['recent', 1],
    ]) {
        logs.push(await save(`logs/${token}-${name}.log`, Buffer.alloc(8192, days), days));
    }
    const crash = await save(`logs/crashes/${token}.txt`, Buffer.alloc(4096, 11), 50);
    const unused = await save(
        `cache/clipboard/${clipboardTimestamp}1.png`,
        Buffer.alloc(12_288, 53),
        50
    );
    const browserCache = await save(
        'data/browser-data/Default/Cache/Cache_Data/integrity-page',
        Buffer.alloc(4096, 17)
    );
    const browserPreferences = await save(
        'data/browser-data/Default/Preferences',
        Buffer.from('{"fixture":"keep settings"}')
    );
    const skill = await save(
        'skills/integrity-project/SKILL.md',
        Buffer.from(
            '---\nname: integrity-project\ndescription: Integrity fixture\n---\nKeep project notes'
        )
    );
    await save(
        'skills/.system/integrity-system/SKILL.md',
        Buffer.from(
            '---\nname: integrity-system\ndescription: System fixture\n---\nProtected system skill'
        )
    );
    await assertIntegrity(database);
    return {
        ...base,
        files,
        attachments,
        shared,
        unused,
        logs,
        crash,
        browserCache,
        browserPreferences,
        skill,
        external,
        externalHash: digest(externalBytes),
        async assertFiles(expected = files) {
            for (const file of expected)
                assert.equal(
                    await fileDigest(path.join(database.appRoot, file.relative)),
                    file.hash,
                    file.relative
                );
            assert.equal(await fileDigest(external), digest(externalBytes));
        },
        snapshot() {
            return projectSnapshot(database, base.sessionKeys, base.taskKey, base.settingKey);
        },
        async dispose() {
            await base.dispose();
            await rm(external, { force: true });
            database.execute('DELETE FROM quick_search_click_stats WHERE query_norm=?', token);
            for (const attachment of attachments)
                database.execute('DELETE FROM attachments WHERE hash=?', attachment.hash);
            for (const file of files) {
                const absolute = path.resolve(database.appRoot, file.relative);
                assert.ok(absolute.startsWith(path.resolve(database.appRoot) + path.sep));
                await rm(absolute, { force: true });
            }
        },
    };
}

export function projectSnapshot(database, sessionKeys, taskKey, settingKey) {
    const query = (sql, ...args) => JSON.parse(JSON.stringify(database.query(sql, ...args)));
    const attachmentHashes = new Map(
        query('SELECT id,hash FROM attachments').map((row) => [row.id, row.hash])
    );
    const metadata = (sql, ...args) =>
        query(sql, ...args).map((row) => ({
            ...row,
            value: JSON.parse(row.value, (key, value) => {
                if (key === 'originPath' || key === 'origin_path') return '<verified-file-content>';
                if (key === 'attachmentId' && value !== null) {
                    assert.ok(attachmentHashes.has(value), 'Saved attachment IDs must resolve');
                    return attachmentHashes.get(value);
                }
                return value;
            }),
        }));
    return {
        sessions: query(
            'SELECT session_id,title,model,message_count FROM sessions WHERE session_id IN (?,?) ORDER BY session_id',
            ...sessionKeys
        ),
        parts: query(
            `SELECT sessions.session_id,messages.role,parts.type,parts.content,parts.sort_order,attachments.hash
            FROM message_parts parts JOIN messages ON messages.id=parts.message_id JOIN sessions ON sessions.id=messages.session_id
            LEFT JOIN attachments ON attachments.id=parts.attachment_id WHERE sessions.session_id IN (?,?) ORDER BY sessions.session_id,messages.role,parts.sort_order`,
            ...sessionKeys
        ),
        queue: query(
            `SELECT sessions.session_id,pending.position,pending.prompt,pending.payload_version FROM session_pending_messages pending
            JOIN sessions ON sessions.id=pending.session_id WHERE sessions.session_id IN (?,?) ORDER BY sessions.session_id,pending.position`,
            ...sessionKeys
        ),
        turns: query(
            `SELECT turns.task_id,turns.status,turns.input_tokens,turns.output_tokens,turns.total_cost_micros,
            prompt.role AS prompt_role,response.role AS response_role FROM session_turns turns
            LEFT JOIN messages prompt ON prompt.id=turns.prompt_message_id LEFT JOIN messages response ON response.id=turns.response_message_id WHERE task_id=?`,
            taskKey
        ),
        attempts: query(
            `SELECT attempt_index,status,input_tokens,output_tokens FROM session_turn_attempts WHERE turn_id IN (SELECT id FROM session_turns WHERE task_id=?)`,
            taskKey
        ),
        metadata: {
            queue: metadata(
                'SELECT position,payload_json AS value FROM session_pending_messages WHERE session_id IN (SELECT id FROM sessions WHERE session_id IN (?,?)) ORDER BY position',
                ...sessionKeys
            ),
            prompts: metadata(
                'SELECT task_id,prompt_snapshot_json AS value FROM session_turns WHERE task_id=?',
                taskKey
            ),
            attempts: metadata(
                'SELECT attempt_index,checkpoint_json AS value FROM session_turn_attempts WHERE turn_id IN (SELECT id FROM session_turns WHERE task_id=?) ORDER BY attempt_index',
                taskKey
            ),
        },
        usage: query('SELECT * FROM usage_daily_rollups ORDER BY day,model_name,provider_name'),
        settings: query('SELECT key,value FROM settings WHERE key=?', settingKey),
        providers: query(
            'SELECT name,driver,api_endpoint,api_key,enabled FROM providers ORDER BY name'
        ),
        models: query(
            'SELECT providers.name AS provider,models.name,models.model_id,models.is_default FROM models JOIN providers ON providers.id=models.provider_id ORDER BY providers.name,models.model_id'
        ),
        tools: query('SELECT tool_id,enabled FROM built_in_tools ORDER BY tool_id'),
    };
}

export async function assertAttachmentReferences(database) {
    const attachments = database.query('SELECT * FROM attachments');
    for (const attachment of attachments) {
        const cached = path.join(
            database.appRoot,
            'cache/attachments',
            attachment.type === 'image' ? 'images' : 'files',
            attachment.hash.slice(0, 3),
            attachment.hash
        );
        assert.equal(await fileDigest(cached), attachment.hash);
        assert.equal(await fileDigest(attachment.origin_path), attachment.hash);
    }
    const parts = database.query(`SELECT parts.data,attachments.hash FROM message_parts parts
        JOIN attachments ON attachments.id=parts.attachment_id WHERE parts.type='attachment'`);
    for (const part of parts) {
        const origin = JSON.parse(part.data).originPath;
        if (origin) assert.equal(await fileDigest(origin), part.hash);
    }
    const pending = database.query(
        'SELECT payload_json AS value FROM session_pending_messages UNION ALL SELECT prompt_snapshot_json FROM session_turns UNION ALL SELECT checkpoint_json FROM session_turn_attempts'
    );
    for (const row of pending) {
        for (const attachment of JSON.parse(row.value).attachments ?? []) {
            assert.equal(await fileDigest(attachment.originPath), attachment.hash);
            if (attachment.attachmentId !== undefined && attachment.attachmentId !== null) {
                assert.equal(
                    attachments.find((saved) => saved.id === attachment.attachmentId)?.hash,
                    attachment.hash
                );
            }
        }
    }
    await assertIntegrity(database);
}

export async function inspectArchive(filename, directory) {
    const bytes = await readFile(filename);
    const archive = await new Promise((resolve, reject) =>
        fromBuffer(bytes, { lazyEntries: true }, (error, value) =>
            error ? reject(error) : resolve(value)
        )
    );
    const entries = new Map();
    await new Promise((resolve, reject) => {
        archive.on('error', reject);
        archive.on('end', resolve);
        archive.on('entry', (entry) => {
            if (entry.uncompressedSize > 64 * 1024 * 1024) {
                archive.close();
                reject(new Error('Fixture archive exceeds test budget'));
                return;
            }
            archive.openReadStream(entry, (error, stream) => {
                if (error) {
                    reject(error);
                    return;
                }
                const chunks = [];
                stream.on('error', reject);
                stream.on('data', (chunk) => chunks.push(chunk));
                stream.on('end', () => {
                    entries.set(entry.fileName, Buffer.concat(chunks));
                    archive.readEntry();
                });
            });
        });
        archive.readEntry();
    });
    const manifest = JSON.parse(entries.get('manifest.json').toString());
    assert.equal(manifest.format, 'touchai-full-backup');
    for (const blob of manifest.blobs) {
        const content = entries.get(`blobs/${blob.sha256}`);
        assert.ok(content, `Missing archived blob ${blob.sha256}`);
        assert.equal(content.length, blob.bytes);
        assert.equal(digest(content), blob.sha256);
    }
    const snapshot = path.join(directory, `${path.basename(filename)}.snapshot.db`);
    await writeFile(snapshot, entries.get(`blobs/${manifest.database}`));
    const database = new DatabaseSync(snapshot, { readOnly: true });
    try {
        assert.equal(database.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
        assert.deepEqual(database.prepare('PRAGMA foreign_key_check').all(), []);
        return {
            manifest,
            hash: digest(bytes),
            sessions: database.prepare('SELECT session_id FROM sessions ORDER BY session_id').all(),
            providers: database
                .prepare('SELECT name,api_key,api_endpoint FROM providers ORDER BY name')
                .all(),
            settings: database.prepare('SELECT key,value FROM settings ORDER BY key').all(),
            attachments: database.prepare('SELECT hash FROM attachments ORDER BY hash').all(),
        };
    } finally {
        database.close();
    }
}
