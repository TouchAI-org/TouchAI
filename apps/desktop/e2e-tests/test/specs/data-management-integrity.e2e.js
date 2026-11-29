import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { access, mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { getAgentFixture } from '../support/agent-fixture.js';
import { requestDataManagement } from '../support/data-management.js';
import { waitForTestIdDisplayed } from '../support/desktop.js';
import {
    assertAttachmentReferences,
    assertIntegrity,
    backupThroughUi,
    createIntegrityProject,
    dismissFinishedOperation,
    fileDigest,
    finishCleanup,
    inspectArchive,
    inspectDatabase,
    invokeStorage,
    moveThroughUi,
    normalizedPath,
    openCleanup,
    openIntegritySettings,
    restartIntegrityApp,
} from '../support/storage-integrity.js';

async function expectMissing(filename) {
    await assert.rejects(access(filename), { code: 'ENOENT' });
}

async function expectMutation(command) {
    const reply = await requestDataManagement(command);
    assert.equal(reply.ok, true, JSON.stringify(reply));
    return reply.result;
}

async function clickChoice(testId) {
    const checkbox = await waitForTestIdDisplayed(testId);
    await checkbox.scrollIntoView();
    await checkbox.click();
}

async function assertProgressPlacement() {
    const layout = await browser.execute(() => {
        const dialogs = document.querySelectorAll('[role="dialog"][data-state="open"]');
        const modal = dialogs[0]?.getBoundingClientRect();
        const shell = document.getElementById('settings-modal-root')?.getBoundingClientRect();
        const action = document
            .querySelector('[data-testid="data-operation-action"]')
            ?.getBoundingClientRect();
        return {
            count: dialogs.length,
            buttons: dialogs[0]?.querySelectorAll('button').length,
            horizontal:
                modal && shell ? modal.left + modal.width / 2 - shell.left - shell.width / 2 : null,
            vertical:
                modal && shell ? modal.top + modal.height / 2 - shell.top - shell.height / 2 : null,
            actionHorizontal:
                modal && action
                    ? action.left + action.width / 2 - modal.left - modal.width / 2
                    : null,
        };
    });
    assert.equal(layout.count, 1);
    assert.equal(layout.buttons, 1);
    assert.notEqual(layout.horizontal, null);
    assert.notEqual(layout.vertical, null);
    assert.notEqual(layout.actionHorizontal, null);
    assert.ok(Math.abs(layout.horizontal) < 2, JSON.stringify(layout));
    assert.ok(Math.abs(layout.vertical) < 2, JSON.stringify(layout));
    assert.ok(Math.abs(layout.actionHorizontal) < 2, JSON.stringify(layout));
}

async function openPart(category, part, parent) {
    const expand = `[data-testid="storage-${category}-${part}-expand"]`;
    if (!(await $(expand).isExisting())) await clickChoice(`storage-row-${parent}-expand`);
    await clickChoice(`storage-${category}-${part}-expand`);
    const panel = await waitForTestIdDisplayed(`storage-items-${part}`);
    await browser.waitUntil(async () => (await panel.getAttribute('aria-busy')) === 'false');
    return panel;
}

describe('user given a realistic isolated project manages durable data across desktop restarts', () => {
    let database;
    let project;
    let sourceRoot;
    let movedRoot;
    const results = [];

    before(async () => {
        sourceRoot = getAgentFixture().appRoot;
        database = inspectDatabase(sourceRoot);
        await openIntegritySettings();
        const actual = await invokeStorage('get_app_directory_path', { directory: 'DATA' });
        assert.equal(normalizedPath(actual), path.join(sourceRoot, 'data'));
        assert.equal((await invokeStorage('get_runtime_info')).isE2eTestMode, true);
    });

    beforeEach(async () => {
        const status = await invokeStorage('data_operation_status');
        if (status?.state === 'restart_required') await restartIntegrityApp(database);
        await dismissFinishedOperation();
        project = await createIntegrityProject(database);
    });

    afterEach(async function () {
        if (this.currentTest.state === 'failed') {
            const filename = path.join(sourceRoot, `failure-${Date.now()}`);
            await browser.saveScreenshot(`${filename}.png`);
            const state = await browser.execute(() => ({
                label: window.__TAURI_INTERNALS__?.metadata.currentWindow.label,
                text: document.body.innerText,
                dialogs: document.querySelectorAll('[role="dialog"]').length,
                boundary: window.__storageIntegrityDialogs,
            }));
            await writeFile(`${filename}.json`, JSON.stringify(state, null, 2));
        }
        await assertIntegrity(database);
        await project?.dispose();
        project = undefined;
        results.push({
            scenario: this.currentTest.title,
            state: this.currentTest.state,
            durationMs: this.currentTest.duration,
            activeRoot: database.appRoot,
            integrity: 'ok',
            foreignKeyViolations: 0,
        });
        await writeFile(
            path.join(sourceRoot, 'integrity-results.json'),
            JSON.stringify(results, null, 2)
        );
        console.info(`[storage integrity] ${this.currentTest.state}: ${this.currentTest.title}`);
    });

    after(async () => getAgentFixture().assertHealthy());

    it('user when cancelling scoped cleanup then keeps every row and file byte', async () => {
        const snapshot = project.snapshot();
        await openCleanup();
        await clickChoice('storage-database-sessions');
        await finishCleanup(false);
        assert.deepEqual(project.snapshot(), snapshot);
        await project.assertFiles();
    });

    it('user when reloading settings after an export then recovers its completed result without exporting again', async () => {
        const snapshot = project.snapshot();
        await expectMutation({ operation: 'export', targetPath: project.backupPath });
        const before = await invokeStorage('data_operation_status');
        assert.equal(before.state, 'succeeded');
        const hash = await fileDigest(project.backupPath);
        await browser.refresh();
        await (await waitForTestIdDisplayed('settings-nav-data-management')).click();
        const action = await waitForTestIdDisplayed('data-operation-action');
        assert.equal(await action.getText(), 'Close');
        const recovered = await invokeStorage('data_operation_status');
        assert.equal(recovered.id, before.id);
        assert.equal(recovered.state, before.state);
        assert.equal(await fileDigest(project.backupPath), hash);
        assert.deepEqual(project.snapshot(), snapshot);
        await dismissFinishedOperation();
        await openIntegritySettings();
    });

    it('user when cancelling a real export during compression then keeps the previous backup and all source content', async () => {
        const content = randomBytes(32 * 1024 * 1024);
        const hash = createHash('sha256').update(content).digest('hex');
        const cached = path.join(
            database.appRoot,
            'cache/attachments/files',
            hash.slice(0, 3),
            hash
        );
        assert.ok(cached.startsWith(database.appRoot + path.sep));
        await mkdir(path.dirname(cached), { recursive: true });
        await writeFile(cached, content);
        database.execute(
            "INSERT INTO attachments(hash,type,original_name,origin_path,size) VALUES(?,'file','large-cancellation-fixture',?,?)",
            hash,
            cached,
            content.length
        );
        const attachment = database.query('SELECT id FROM attachments WHERE hash=?', hash)[0];
        const message = database.query(
            'SELECT messages.id FROM messages JOIN sessions ON sessions.id=messages.session_id WHERE sessions.session_id=? LIMIT 1',
            project.sessionKeys[0]
        )[0];
        database.execute(
            "INSERT INTO message_parts(message_id,type,content,data,sort_order) VALUES(?,'attachment','',?,500)",
            message.id,
            JSON.stringify({ attachmentId: attachment.id, originPath: cached })
        );
        await writeFile(project.backupPath, 'previous backup remains intact');
        const before = project.snapshot();
        await browser.execute(async () => {
            const internals = window.__TAURI_INTERNALS__;
            const observation = { phases: [], cancellation: null, callback: null, eventId: null };
            window.__operationCancellationEvidence = observation;
            observation.callback = internals.transformCallback(({ payload }) => {
                if (!payload) return;
                observation.phases.push({
                    phase: payload.phase,
                    state: payload.state,
                    completed: payload.completed,
                    total: payload.total,
                    cancellable: payload.cancellable,
                });
                if (
                    payload.kind === 'export' &&
                    payload.phase === 'compressing' &&
                    payload.state === 'running' &&
                    !observation.cancellation
                ) {
                    observation.cancellation = 'pending';
                    void internals.invoke('data_operation_cancel', { id: payload.id }).then(
                        () => {
                            observation.cancellation = 'accepted';
                        },
                        (error) => {
                            observation.cancellation = { error: String(error) };
                        }
                    );
                }
            });
            observation.eventId = await internals.invoke('plugin:event|listen', {
                event: 'data-operation:changed',
                target: { kind: 'Window', label: 'settings' },
                handler: observation.callback,
            });
        });
        try {
            const reply = await requestDataManagement({
                operation: 'export',
                targetPath: project.backupPath,
            });
            assert.equal(reply.ok, false);
            assert.equal(reply.code, 'storage_operation_cancelled');
            const status = await invokeStorage('data_operation_status');
            assert.equal(status.state, 'cancelled');
            assert.equal(
                await readFile(project.backupPath, 'utf8'),
                'previous backup remains intact'
            );
            assert.equal(await fileDigest(cached), hash);
            assert.deepEqual(project.snapshot(), before);
            await browser.waitUntil(() =>
                browser.execute(
                    () => window.__operationCancellationEvidence.cancellation !== 'pending'
                )
            );
            const evidence = await browser.execute(() => ({
                phases: window.__operationCancellationEvidence.phases,
                cancellation: window.__operationCancellationEvidence.cancellation,
            }));
            await writeFile(
                path.join(sourceRoot, 'operation-cancellation-evidence.json'),
                JSON.stringify(evidence, null, 2)
            );
            assert.equal(evidence.cancellation, 'accepted');
            assert.ok(
                evidence.phases.some((phase) => phase.phase === 'compressing' && phase.total > 0)
            );
            await assertProgressPlacement();
            await browser.saveScreenshot(path.join(sourceRoot, 'operation-cancelled-default.png'));
            await browser.setWindowSize(968, 608);
            await assertProgressPlacement();
            await browser.saveScreenshot(path.join(sourceRoot, 'operation-cancelled-minimum.png'));
            await browser.setWindowSize(1168, 748);
            await dismissFinishedOperation();
        } finally {
            await browser.execute(async () => {
                const evidence = window.__operationCancellationEvidence;
                window.__TAURI_EVENT_PLUGIN_INTERNALS__.unregisterListener(
                    'data-operation:changed',
                    evidence.eventId
                );
                await window.__TAURI_INTERNALS__.invoke('plugin:event|unlisten', {
                    event: 'data-operation:changed',
                    eventId: evidence.eventId,
                });
                window.__TAURI_INTERNALS__.unregisterCallback(evidence.callback);
            });
            database.execute('DELETE FROM message_parts WHERE attachment_id=?', attachment.id);
            database.execute('DELETE FROM attachments WHERE id=?', attachment.id);
            await unlink(cached);
        }
    });

    it('user when cleaning unused files then keeps referenced attachments queued inputs and configuration', async () => {
        const snapshot = project.snapshot();
        const before = await invokeStorage('storage_scan');
        const clipboardBefore = before.categories.find((category) => category.id === 'clipboard');
        assert.ok(clipboardBefore.unusedFileCount > 0);
        await openCleanup();
        await clickChoice('storage-choice-unused');
        await finishCleanup();
        await expectMissing(path.join(database.appRoot, project.unused.relative));
        await project.assertFiles(project.files.filter((file) => file !== project.unused));
        assert.deepEqual(project.snapshot(), snapshot);
        await assertAttachmentReferences(database);
        const after = await invokeStorage('storage_scan');
        const clipboardAfter = after.categories.find((category) => category.id === 'clipboard');
        assert.equal(clipboardAfter.unusedFileCount, 0);
        assert.ok(clipboardAfter.bytes < clipboardBefore.bytes);
    });

    it('user when cleaning browser cache then preserves browser preferences and every unrelated project file', async () => {
        const snapshot = project.snapshot();
        await openCleanup();
        await clickChoice('storage-browser-browser_cache');
        await finishCleanup();
        await expectMissing(path.join(database.appRoot, project.browserCache.relative));
        await project.assertFiles(project.files.filter((file) => file !== project.browserCache));
        assert.deepEqual(project.snapshot(), snapshot);
    });

    it('user when cleaning old activity logs with an exclusion then removes only the matching files', async () => {
        const snapshot = project.snapshot();
        await openCleanup();
        await clickChoice('storage-row-diagnostic_logs-expand');
        await clickChoice('storage-log-activity');
        await clickChoice('storage-range-activity-trigger');
        await clickChoice('storage-range-activity-30');
        const panel = await waitForTestIdDisplayed('storage-items-activity');
        const keep = await panel.$(
            `[role="checkbox"][aria-label="${path.basename(project.logs[1].relative)}"]`
        );
        await keep.waitForDisplayed();
        assert.equal(await keep.getAttribute('aria-checked'), 'true');
        await keep.click();
        await finishCleanup();
        await expectMissing(path.join(database.appRoot, project.logs[0].relative));
        await project.assertFiles(project.files.filter((file) => file !== project.logs[0]));
        assert.deepEqual(project.snapshot(), snapshot);
    });

    it('user when deleting one conversation then retains the shared file and unrelated queued conversation', async () => {
        const snapshot = project.snapshot();
        await openCleanup();
        const panel = await openPart('database', 'sessions');
        const item = await panel.$('[role="checkbox"][aria-label="Backup conversation"]');
        await item.waitForDisplayed();
        await item.click();
        await finishCleanup();
        const after = project.snapshot();
        assert.deepEqual(
            after.sessions,
            snapshot.sessions.filter((session) => session.session_id === project.sessionKeys[1])
        );
        assert.deepEqual(after.queue, snapshot.queue);
        assert.deepEqual(
            after.parts,
            snapshot.parts.filter((part) => part.session_id === project.sessionKeys[1])
        );
        assert.deepEqual(after.settings, snapshot.settings);
        assert.deepEqual(after.providers, snapshot.providers);
        assert.deepEqual(after.usage, snapshot.usage);
        assert.equal(
            await fileDigest(path.join(database.appRoot, project.attachments[0].relative)),
            project.attachments[0].hash
        );
        assert.equal(await fileDigest(project.external), project.externalHash);
        await assertAttachmentReferences(database);
    });

    it('user when deleting a referenced document then keeps conversation text and removes only its file associations', async () => {
        const snapshot = project.snapshot();
        await openCleanup();
        const panel = await openPart('attachments', 'documents', 'attachments');
        const item = await panel.$('[role="checkbox"][aria-label="项目附件.txt"]');
        await item.waitForDisplayed();
        await item.click();
        await finishCleanup();
        const after = project.snapshot();
        assert.deepEqual(after.sessions, snapshot.sessions);
        assert.deepEqual(
            after.parts,
            snapshot.parts.filter((part) => part.hash !== project.attachments[1].hash)
        );
        assert.deepEqual(after.queue, snapshot.queue);
        assert.deepEqual(after.usage, snapshot.usage);
        await expectMissing(path.join(database.appRoot, project.attachments[1].relative));
        await project.assertFiles(
            project.files.filter(
                (file) =>
                    file !== project.attachments[1] &&
                    file.relative !== project.attachments[1].relative
            )
        );
        await assertAttachmentReferences(database);
    });

    it('user when exporting cleaning and restoring twice then retains complete content and usage after restart', async () => {
        const snapshot = project.snapshot();
        await backupThroughUi('export', project.backupPath);
        const exportedStatus = await invokeStorage('data_operation_status');
        assert.equal(exportedStatus, null);
        const archive = await inspectArchive(project.backupPath, project.directory);
        assert.equal(archive.sessions.length, 2);
        assert.deepEqual(
            archive.attachments.map((row) => row.hash).sort(),
            project.attachments.map((file) => file.hash).sort()
        );
        const cleanup = await expectMutation({
            operation: 'cleanup',
            selection: { unused: false, categories: ['database', 'attachments'] },
        });
        assert.equal(cleanup.failedFiles, 0);
        assert.equal(database.query('SELECT count(*) AS count FROM sessions')[0].count, 0);
        for (const file of project.attachments)
            await expectMissing(path.join(database.appRoot, file.relative));
        assert.deepEqual(project.snapshot().settings, snapshot.settings);
        await assertIntegrity(database);
        for (let iteration = 0; iteration < 2; iteration++) {
            await backupThroughUi('import', project.backupPath);
            await restartIntegrityApp(database);
            assert.deepEqual(project.snapshot(), snapshot);
            await assertAttachmentReferences(database);
            assert.equal(await fileDigest(project.backupPath), archive.hash);
            assert.equal(await fileDigest(project.external), project.externalHash);
        }
    });

    it('user when exporting conversations only then excludes preferences and credentials and preserves newer settings on import', async () => {
        const snapshot = project.snapshot();
        await backupThroughUi('export', project.backupPath, ['Settings', 'Tools']);
        const archive = await inspectArchive(project.backupPath, project.directory);
        assert.equal(archive.sessions.length, 2);
        assert.equal(archive.settings.length, 0);
        assert.ok(
            archive.providers.every((provider) => !provider.api_key && !provider.api_endpoint)
        );
        assert.deepEqual(project.snapshot(), snapshot);
        database.execute(
            'UPDATE settings SET value=? WHERE key=?',
            'newer local preference',
            project.settingKey
        );
        const expected = project.snapshot();
        await backupThroughUi('import', project.backupPath);
        await restartIntegrityApp(database);
        assert.deepEqual(project.snapshot(), expected);
        await assertAttachmentReferences(database);
        assert.equal(await fileDigest(project.backupPath), archive.hash);
    });

    it('user when exporting settings only then excludes conversations and files and restores preferences without changing history', async () => {
        const snapshot = project.snapshot();
        await backupThroughUi('export', project.backupPath, ['Data']);
        const archive = await inspectArchive(project.backupPath, project.directory);
        assert.equal(archive.sessions.length, 0);
        assert.equal(archive.attachments.length, 0);
        assert.equal(archive.manifest.files.length, 0);
        assert.equal(archive.manifest.blobs.length, 1);
        assert.ok(
            archive.settings.some(
                (setting) =>
                    setting.key === project.settingKey && setting.value === 'exported-value'
            )
        );
        database.execute(
            'UPDATE settings SET value=? WHERE key=?',
            'local changed value',
            project.settingKey
        );
        await backupThroughUi('import', project.backupPath);
        await restartIntegrityApp(database);
        assert.deepEqual(project.snapshot(), snapshot);
        await project.assertFiles();
        await assertAttachmentReferences(database);
    });

    it('user when exporting only app preferences then restores that leaf without replacing model credentials or conversations', async () => {
        await backupThroughUi('export', project.backupPath, ['Tools', 'Data', 'Model services']);
        const archive = await inspectArchive(project.backupPath, project.directory);
        assert.equal(archive.sessions.length, 0);
        assert.equal(archive.providers.length, 0);
        assert.equal(archive.manifest.files.length, 0);
        assert.ok(archive.settings.some((setting) => setting.key === project.settingKey));
        database.execute(
            "UPDATE providers SET api_key='e2e-newer-credential' WHERE name='E2E Alpha'"
        );
        const expected = project.snapshot();
        database.execute(
            'UPDATE settings SET value=? WHERE key=?',
            'changed preference',
            project.settingKey
        );
        await backupThroughUi('import', project.backupPath);
        await restartIntegrityApp(database);
        assert.deepEqual(project.snapshot(), expected);
        await project.assertFiles();
        await assertAttachmentReferences(database);
    });

    it('user when a backup is corrupt or required content is missing then retains the previous archive and can recover afterward', async () => {
        const snapshot = project.snapshot();
        await expectMutation({ operation: 'export', targetPath: project.backupPath });
        const hash = await fileDigest(project.backupPath);
        await writeFile(project.corruptPath, (await readFile(project.backupPath)).subarray(0, 100));
        const corruptHash = await fileDigest(project.corruptPath);
        const failedImport = await requestDataManagement({
            operation: 'import',
            sourcePath: project.corruptPath,
            mode: 'full',
        });
        assert.equal(failedImport.ok, false);
        assert.equal(failedImport.code, 'DATA_MANAGEMENT_UNCONFIRMED');
        assert.deepEqual(project.snapshot(), snapshot);
        await project.assertFiles();
        assert.equal(await fileDigest(project.corruptPath), corruptHash);
        const cached = path.join(database.appRoot, project.attachments[1].relative);
        const parked = path.join(project.directory, 'parked-required-content');
        await rename(cached, parked);
        try {
            const failedExport = await requestDataManagement({
                operation: 'export',
                targetPath: project.backupPath,
            });
            assert.equal(failedExport.ok, false);
            assert.deepEqual(project.snapshot(), snapshot);
            assert.equal(await fileDigest(project.backupPath), hash);
        } finally {
            await rename(parked, cached);
        }
        await expectMutation({ operation: 'import', sourcePath: project.backupPath, mode: 'full' });
        assert.deepEqual(project.snapshot(), snapshot);
        await assertAttachmentReferences(database);
        assert.equal(await fileDigest(project.backupPath), hash);
    });

    it('user when requesting protected settings or system skill cleanup then receives a failure before any selected log is removed', async () => {
        const snapshot = project.snapshot();
        for (const [category, part, code] of [
            ['database', 'settings', 'storage_settings_protected'],
            ['assets', 'system_skills', 'storage_system_skills_protected'],
        ]) {
            const reply = await requestDataManagement({
                operation: 'cleanup',
                selection: {
                    unused: false,
                    categories: [category, 'logs'],
                    parts: { [category]: [part] },
                },
            });
            assert.equal(reply.ok, false);
            assert.equal(reply.code, code);
            assert.deepEqual(project.snapshot(), snapshot);
            await project.assertFiles();
        }
    });

    it('user when cancelling or choosing an invalid move destination then retains the active installation', async () => {
        const snapshot = project.snapshot();
        const original = await invokeStorage('storage_get_location');
        const candidate = path.join(
            path.dirname(sourceRoot),
            `${path.basename(sourceRoot)}-cancelled`
        );
        await moveThroughUi(candidate, false);
        assert.deepEqual(await invokeStorage('storage_get_location'), original);
        const occupied = path.join(
            path.dirname(sourceRoot),
            `${path.basename(sourceRoot)}-occupied`
        );
        await mkdir(occupied, { recursive: true });
        await writeFile(path.join(occupied, 'keep.txt'), 'existing destination content');
        for (const destination of [path.join(database.appRoot, 'nested-destination'), occupied]) {
            await moveThroughUi(destination);
            const refusal = await $('[role="dialog"] [data-testid="progress-message"]');
            await refusal.waitForDisplayed();
            assert.match(
                await refusal.getText(),
                /Destination cannot be a parent or subfolder|Choose an empty folder/
            );
            assert.deepEqual(await invokeStorage('storage_get_location'), original);
            assert.deepEqual(project.snapshot(), snapshot);
            await project.assertFiles();
            await $('[role="dialog"] [data-testid="data-operation-action"]').click();
            await $('[role="dialog"]').waitForExist({ reverse: true });
        }
        assert.equal(
            await readFile(path.join(occupied, 'keep.txt'), 'utf8'),
            'existing destination content'
        );
    });

    it('user when a scheduled move destination becomes occupied then restarts safely on the unchanged source', async () => {
        const snapshot = project.snapshot();
        const destination = path.join(
            path.dirname(sourceRoot),
            `${path.basename(sourceRoot)}-late-conflict`
        );
        await invokeStorage('storage_schedule_move', { destination });
        await mkdir(destination);
        await writeFile(path.join(destination, 'keep.txt'), 'created after scheduling');
        const location = await restartIntegrityApp(database);
        assert.equal(normalizedPath(location.currentPath), sourceRoot);
        assert.equal(location.pendingPath, null);
        assert.equal(location.notice, 'storage_move_not_empty');
        assert.deepEqual(project.snapshot(), snapshot);
        await project.assertFiles();
        assert.equal(
            await readFile(path.join(destination, 'keep.txt'), 'utf8'),
            'created after scheduling'
        );
        const notice = await waitForTestIdDisplayed('progress-message');
        assert.match(await notice.getText(), /Choose an empty folder/);
        await (await waitForTestIdDisplayed('data-operation-action')).click();
        await $('[role="dialog"]').waitForExist({ reverse: true });
        await invokeStorage('storage_cancel_move');
    });

    it('user when moving to a new location then retains all content and usable references after two native restarts', async () => {
        const snapshot = project.snapshot();
        const oldRoot = database.appRoot;
        movedRoot = path.join(path.dirname(sourceRoot), `${path.basename(sourceRoot)}-迁移目标`);
        await moveThroughUi(movedRoot);
        await browser.waitUntil(() =>
            browser.execute(() => window.__storageIntegrityDialogs.restartRequests === 1)
        );
        const scheduled = await invokeStorage('storage_get_location');
        assert.equal(normalizedPath(scheduled.currentPath), oldRoot);
        assert.equal(normalizedPath(scheduled.pendingPath), movedRoot);
        await project.assertFiles();
        for (let iteration = 0; iteration < 2; iteration++) {
            const location = await restartIntegrityApp(database);
            assert.equal(normalizedPath(location.currentPath), movedRoot);
            assert.equal(location.pendingPath, null);
            assert.equal(location.notice, null);
            assert.equal(location.previousPath, null);
            assert.deepEqual(project.snapshot(), snapshot);
            await project.assertFiles();
            await assertAttachmentReferences(database);
            const managed = database.query(
                "SELECT origin_path FROM attachments WHERE type='image'"
            )[0].origin_path;
            assert.ok(normalizedPath(managed).startsWith(movedRoot + path.sep));
            assert.equal(
                database.query("SELECT origin_path FROM attachments WHERE type='file'")[0]
                    .origin_path,
                project.external
            );
        }
        await expectMissing(path.join(oldRoot, 'data/touchai.db'));
        for (const file of project.files) await expectMissing(path.join(oldRoot, file.relative));
        const movedBackup = path.join(project.directory, 'after-move.zip');
        await backupThroughUi('export', movedBackup);
        const exported = await inspectArchive(movedBackup, project.directory);
        assert.equal(exported.sessions.length, 2);
        assert.equal(exported.attachments.length, 2);
    });
});
