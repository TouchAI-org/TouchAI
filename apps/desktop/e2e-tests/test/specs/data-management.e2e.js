import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readFile, utimes, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { getAgentFixture } from '../support/agent-fixture.js';
import {
    clearHistory,
    createDataManagementFixture,
    dismissFinishedOperation,
    expectDataStatistics,
    openDataManagementSection,
    readDataStatistics,
    readImportNotice,
    requestDataManagement,
} from '../support/data-management.js';
import {
    callE2eBridge,
    closeSettingsWindow,
    SETTINGS_WINDOW_DEFAULT_SIZE,
    switchToWindowContaining,
    switchToWindowWithE2eBridge,
    useInterfaceLanguage,
    waitForE2eBridge,
    waitForTestIdDisplayed,
} from '../support/desktop.js';
import { inspectDatabase, restartIntegrityApp } from '../support/storage-integrity.js';

async function backupDigest(backupPath) {
    const bytes = await readFile(backupPath);
    assert.equal(bytes.subarray(0, 4).toString('hex'), '504b0304');
    return createHash('sha256').update(bytes).digest('hex');
}

describe('user manages independently saved history in Settings with main running', () => {
    // Mocha hooks fail the run; WebdriverIO afterSession errors only log.
    after(async () => getAgentFixture().assertHealthy());

    let database;
    let scenario;
    let mainWindowHandle;
    let settingsWindowHandle;
    let previousScriptTimeout;

    async function expectSuccessfulRequest(command) {
        const reply = await requestDataManagement(command);
        assert.equal(
            reply.ok,
            true,
            `${command.operation} failed: ${reply.code ?? 'missing result'}`
        );
        assert.equal(reply.result, null, 'A completed data mutation must be acknowledged.');
        if (command.operation === 'import') {
            assert.equal(
                await readImportNotice(database),
                JSON.stringify({ type: 'import-success', version: 1, importMode: command.mode })
            );
            await restartIntegrityApp(database);
            settingsWindowHandle = await browser.getWindowHandle();
            await waitForE2eBridge();
            mainWindowHandle = await browser.getWindowHandle();
            await browser.switchToWindow(settingsWindowHandle);
        } else await dismissFinishedOperation();
    }

    before(async () => {
        database = inspectDatabase(getAgentFixture().appRoot);
        await waitForE2eBridge();
        await useInterfaceLanguage();
        mainWindowHandle = await browser.getWindowHandle();
        previousScriptTimeout = (await browser.getTimeouts()).script;
        await browser.setTimeout({ script: 75_000 });
        await callE2eBridge('openSettingsWindow');
        settingsWindowHandle = await switchToWindowContaining('/settings');
        await waitForTestIdDisplayed('settings-view');
        await browser.setWindowSize(...SETTINGS_WINDOW_DEFAULT_SIZE);
        await browser.execute(async () => {
            await window.__TAURI_INTERNALS__.invoke('plugin:window|set_focus', {
                label: 'settings',
            });
        });
        await browser.waitUntil(() => browser.execute(() => document.hasFocus()), {
            timeoutMsg: 'Settings must receive native focus before data management interactions.',
        });
    });

    beforeEach(async () => {
        scenario = await createDataManagementFixture(database);
        await openDataManagementSection();
        await expectDataStatistics(await readDataStatistics(database));
    });

    afterEach(async () => {
        await scenario?.dispose();
        scenario = undefined;
    });

    after(async () => {
        if (settingsWindowHandle) {
            await browser.switchToWindow(settingsWindowHandle);
            for (const testId of ['storage-cleanup-cancel']) {
                const buttons = await $$(
                    `[role="dialog"][data-state="open"] [data-testid="${testId}"]`
                );
                if (buttons.length && (await buttons[0].isDisplayed())) await buttons[0].click();
            }
            await closeSettingsWindow();
        }
        if (mainWindowHandle) await switchToWindowWithE2eBridge(mainWindowHandle);
        if (previousScriptTimeout !== undefined) {
            await browser.setTimeout({ script: previousScriptTimeout });
        }
    });

    it('user given persisted history when opening data management then sees storage and can access the saved counts', async () => {
        const counts = await readDataStatistics(database);
        assert.ok(counts.sessions >= 2 && counts.messages >= 3 && counts.sessionTurns >= 1);
        await expectDataStatistics(counts);
        assert.equal(
            await browser.execute(() => window.__TAURI_INTERNALS__.metadata.currentWindow.label),
            'settings'
        );
    });

    it('user keeps history and unrelated settings when cancelling a clear request', async () => {
        const history = await scenario.history();
        const unrelated = await scenario.unrelated();
        const counts = await readDataStatistics(database);
        await clearHistory('sessions', false);
        await expectDataStatistics(counts);
        assert.deepEqual(await scenario.history(), history);
        assert.deepEqual(await scenario.unrelated(), unrelated);
        assert.deepEqual(await readDataStatistics(database), counts);
    });

    it('user given saved sessions when confirming conversation cleanup then removes their messages and keeps settings', async () => {
        const unrelated = await scenario.unrelated();
        const counts = { ...(await readDataStatistics(database)), sessions: 0, messages: 0 };
        await clearHistory('sessions');
        await expectDataStatistics(counts);
        assert.deepEqual(await readDataStatistics(database), counts);
        const remaining = await scenario.history();
        assert.deepEqual(remaining.sessions, []);
        assert.deepEqual(remaining.messages, []);
        assert.ok(
            remaining.turns.every(
                (turn) => turn.prompt_content === null && turn.response_content === null
            )
        );
        const [parts] = await database.query('SELECT count(*) AS count FROM message_parts');
        assert.equal(
            Number(parts.count),
            0,
            'Message contents must be deleted with their messages.'
        );
        assert.deepEqual(await scenario.unrelated(), unrelated);
        assert.deepEqual(await database.query('PRAGMA foreign_key_check'), []);
    });

    it('user removes conversation records while retaining messages and settings when confirming record cleanup', async () => {
        const history = await scenario.history();
        const unrelated = await scenario.unrelated();
        const counts = { ...(await readDataStatistics(database)), sessionTurns: 0 };
        await clearHistory('sessionTurns');
        await expectDataStatistics(counts);
        assert.deepEqual(await readDataStatistics(database), counts);
        assert.deepEqual(await scenario.history(), { ...history, turns: [] });
        assert.deepEqual(await scenario.unrelated(), unrelated);
        assert.deepEqual(await database.query('PRAGMA foreign_key_check'), []);
    });

    for (const [mode, description] of [
        ['chat_only', 'conversation-only import and preserves newer settings'],
        ['full', 'full import and restores exported settings'],
    ]) {
        it(`user restores cleared history from an exported backup when choosing ${description}`, async () => {
            const history = await scenario.history();
            const unrelated = await scenario.unrelated();
            const counts = await readDataStatistics(database);
            await expectSuccessfulRequest({ operation: 'export', targetPath: scenario.backupPath });
            const exportedDigest = await backupDigest(scenario.backupPath);

            await clearHistory('sessionTurns');
            await expectDataStatistics({ ...counts, sessionTurns: 0 });
            await clearHistory('sessions');
            await expectDataStatistics({ sessions: 0, messages: 0, sessionTurns: 0 });
            assert.deepEqual(await scenario.history(), { sessions: [], messages: [], turns: [] });
            const conflict = await requestDataManagement({
                operation: 'import',
                sourcePath: scenario.backupPath,
                mode,
            });
            assert.equal(conflict.ok, false);
            assert.equal(conflict.code, 'DATABASE_IMPORT_USAGE_CONFLICT');
            assert.deepEqual(await readDataStatistics(database), {
                sessions: 0,
                messages: 0,
                sessionTurns: 0,
            });
            await clearHistory('modelUsage');
            await database.execute(
                'UPDATE settings SET value = ? WHERE key = ?',
                'newer-value',
                scenario.settingKey
            );

            await expectSuccessfulRequest({
                operation: 'import',
                sourcePath: scenario.backupPath,
                mode,
            });
            await expectSuccessfulRequest({
                operation: 'import',
                sourcePath: scenario.backupPath,
                mode,
            });
            assert.deepEqual(
                await scenario.history(),
                history,
                'Import must restore content and turn message links.'
            );
            const restored = await scenario.unrelated();
            assert.deepEqual(restored.providers, unrelated.providers);
            assert.deepEqual(restored.models, unrelated.models);
            assert.equal(
                restored.settings[0]?.value,
                mode === 'full' ? 'exported-value' : 'newer-value'
            );
            assert.deepEqual(await database.query('PRAGMA foreign_key_check'), []);
            assert.equal(
                await backupDigest(scenario.backupPath),
                exportedDigest,
                'Import must preserve its source backup.'
            );
            assert.deepEqual(await readDataStatistics(database), counts);
            await openDataManagementSection();
            await expectDataStatistics(counts);
        });
    }

    it('user keeps saved data after importing a corrupt backup and can explicitly import a valid backup afterward', async () => {
        const history = await scenario.history();
        const unrelated = await scenario.unrelated();
        const counts = await readDataStatistics(database);
        const previousNotice = await readImportNotice(database);
        await writeFile(scenario.corruptPath, 'RFC710 deliberately invalid SQLite backup\n', {
            flag: 'wx',
        });
        const reply = await requestDataManagement({
            operation: 'import',
            sourcePath: scenario.corruptPath,
            mode: 'full',
        });
        assert.equal(reply.ok, false, 'A corrupt backup must never be reported as imported.');
        assert.equal(reply.code, 'DATA_MANAGEMENT_UNCONFIRMED');
        assert.deepEqual(Object.keys(reply).sort(), ['code', 'ok', 'requestId']);
        assert.deepEqual(await scenario.history(), history);
        assert.deepEqual(await scenario.unrelated(), unrelated);
        assert.equal(await readImportNotice(database), previousNotice);
        assert.deepEqual(await readDataStatistics(database), counts);
        await openDataManagementSection();
        await expectDataStatistics(counts);

        await expectSuccessfulRequest({ operation: 'export', targetPath: scenario.backupPath });
        await backupDigest(scenario.backupPath);
        await expectSuccessfulRequest({
            operation: 'import',
            sourcePath: scenario.backupPath,
            mode: 'chat_only',
        });
        assert.deepEqual(await scenario.history(), history);
        assert.deepEqual(await scenario.unrelated(), unrelated);
        assert.deepEqual(await database.query('PRAGMA foreign_key_check'), []);
        assert.deepEqual(await readDataStatistics(database), counts);
        await openDataManagementSection();
        await expectDataStatistics(counts);
    });

    it('user given dated files when inspecting cleanup then sees aligned independent choices and can select one document', async () => {
        const demoFiles = {
            'data/browser-data/Default/Cache/Cache_Data/cached-page': 98304,
            'data/browser-data/Default/Network/Cookies': 8192,
            'data/browser-data/Default/History': 16384,
            'data/browser-data/Default/Preferences': 4096,
            'assets/bin/computer-use-drivers/cua-driver/1.0.0/driver.exe': 32768,
            'assets/bin/computer-use-drivers/cua-driver/2.0.0/driver.exe': 65536,
            'assets/bin/computer-use-drivers/agent-desktop/driver.exe': 65536,
            'skills/project-notes/SKILL.md': 8192,
            'cache/computer-use-trajectories/cua-driver/recording-8eec011a-5a24-4643-9fa6-ec376a4a6ec8/events.json': 16384,
        };
        for (const [relative, size] of Object.entries(demoFiles)) {
            const filePath = path.join(database.appRoot, relative);
            await mkdir(path.dirname(filePath), { recursive: true });
            await writeFile(filePath, Buffer.alloc(size, 1));
        }
        await writeFile(
            path.join(database.appRoot, 'assets/bin/computer-use-drivers/cua-driver/current.json'),
            JSON.stringify({ version: '2.0.0' })
        );
        for (const [index, days] of [1, 14, 50, 100].entries()) {
            const logPath = path.join(database.appRoot, 'logs', `TouchAI_storage-${index}.log`);
            await mkdir(path.dirname(logPath), { recursive: true });
            await writeFile(logPath, Buffer.alloc((index + 1) * 8192, index));
            const modified = new Date(Date.now() - days * 86400000);
            await utimes(logPath, modified, modified);
        }
        const crashPath = path.join(database.appRoot, 'logs', 'crashes', 'cleanup-crash.txt');
        await mkdir(path.dirname(crashPath), { recursive: true });
        await writeFile(crashPath, 'Cleanup crash fixture');
        for (const [index, name] of ['项目方案.pdf', '调研记录.docx', '会议纪要.md'].entries()) {
            const content = Buffer.alloc((index + 1) * 65536, index + 4);
            const hash = createHash('sha256').update(content).digest('hex');
            const filePath = path.join(
                database.appRoot,
                'cache',
                'attachments',
                'files',
                hash.slice(0, 3),
                hash
            );
            await mkdir(path.dirname(filePath), { recursive: true });
            await writeFile(filePath, content);
            await database.execute(
                "INSERT INTO attachments(hash,type,original_name,origin_path,size) VALUES(?,'file',?,?,?)",
                hash,
                name,
                filePath,
                content.length
            );
        }
        await openDataManagementSection();
        await (await waitForTestIdDisplayed('settings-storage-refresh')).click();
        await (await waitForTestIdDisplayed('settings-storage-cleanup')).waitForEnabled();
        const captureRoot = process.env.TOUCHAI_STORAGE_CAPTURE_DIR;
        if (captureRoot) {
            await mkdir(captureRoot, { recursive: true });
            await switchToWindowWithE2eBridge(mainWindowHandle);
            await useInterfaceLanguage('zh-CN');
            await browser.switchToWindow(settingsWindowHandle);
            await browser.execute(async () => document.fonts.ready.then(() => true));
            await browser.saveScreenshot(path.join(captureRoot, 'data-storage.png'));
        }
        await (await waitForTestIdDisplayed('settings-storage-cleanup')).click();
        if (captureRoot)
            await browser.saveScreenshot(path.join(captureRoot, 'cleanup-overview.png'));
        const unused = await $('[data-testid="storage-choice-unused"]');
        if ((await unused.isExisting()) && (await unused.getAttribute('aria-checked')) === 'true')
            await unused.click();
        const logsExpand = await $('[data-testid="storage-row-diagnostic_logs-expand"]');
        if (await logsExpand.isExisting()) await logsExpand.click();
        const activityBranch = await waitForTestIdDisplayed('storage-log-activity');
        const crashBranch = await waitForTestIdDisplayed('storage-log-crashes');
        assert.equal(await activityBranch.getAttribute('aria-checked'), 'false');
        assert.equal(await crashBranch.getAttribute('aria-checked'), 'false');
        assert.equal(await (await $('[data-testid="storage-items-search"]')).isExisting(), false);
        assert.equal(await $('[data-testid="storage-range-activity-trigger"]').isExisting(), false);
        await activityBranch.click();
        await (await waitForTestIdDisplayed('storage-range-activity-trigger')).click();
        const rangePopover = await waitForTestIdDisplayed('storage-range-activity-content');
        await (await waitForTestIdDisplayed('storage-range-activity-30')).click();
        // The calendar also has role="dialog" until its closing animation unmounts it.
        await rangePopover.waitForExist({ reverse: true });
        await (await waitForTestIdDisplayed('storage-cleanup-confirm')).waitForEnabled();
        await (await waitForTestIdDisplayed('storage-items-search')).waitForDisplayed();
        await browser.waitUntil(
            async () => (await $$('[data-testid^="storage-item-"]')).length > 0
        );
        const geometry = await browser.execute(() => {
            const headers = [...document.querySelectorAll('[data-testid^="storage-item-"]')];
            const label = headers[0].parentElement;
            const search = document.querySelector('[data-testid="storage-items-search"]');
            const dialog = document.querySelector('[role="dialog"]');
            const range = document.querySelector('[data-testid="storage-range-activity-trigger"]');
            const subtype = document.querySelector(
                '[data-testid="storage-part-filter-diagnostic_logs-trigger"]'
            );
            const colorProbe = document.createElement('span');
            colorProbe.style.color = 'var(--color-text-heading)';
            colorProbe.style.display = 'none';
            dialog.append(colorProbe);
            const headingColor = getComputedStyle(colorProbe).color;
            colorProbe.remove();
            return {
                leftEdges: headers.map((header) => header.getBoundingClientRect().left),
                rightEdges: headers.map(
                    (header) => header.parentElement.lastElementChild.getBoundingClientRect().right
                ),
                dialogs: document.querySelectorAll('[role="dialog"]').length,
                color: getComputedStyle(label).color,
                headingColor,
                font: getComputedStyle(label).fontFamily,
                searchAlignedWithRange:
                    Math.abs(
                        search.getBoundingClientRect().top +
                            search.getBoundingClientRect().height / 2 -
                            range.getBoundingClientRect().top -
                            range.getBoundingClientRect().height / 2
                    ) < 2,
                searchBeforeFiles:
                    search.getBoundingClientRect().bottom <= headers[0].getBoundingClientRect().top,
                searchInsideDialog: dialog.contains(search),
                hasSubtypeSelect: Boolean(subtype),
                tabs: document.querySelectorAll('[role="tablist"]').length,
                hasBackButton: Boolean(
                    document.querySelector('[data-testid="storage-cleanup-back"]')
                ),
                hasItemSelectAll: Boolean(
                    document.querySelector('[data-testid="storage-items-all"]')
                ),
            };
        });
        assert.ok(geometry.leftEdges.every((edge) => Math.abs(edge - geometry.leftEdges[0]) < 1));
        assert.ok(geometry.rightEdges.every((edge) => Math.abs(edge - geometry.rightEdges[0]) < 1));
        assert.equal(geometry.dialogs, 1);
        assert.equal(geometry.color, geometry.headingColor);
        assert.ok(geometry.font.includes('Source Han Serif'), geometry.font);
        assert.equal(geometry.searchBeforeFiles, true);
        assert.equal(geometry.searchAlignedWithRange, true);
        assert.equal(geometry.searchInsideDialog, true);
        assert.equal(geometry.hasSubtypeSelect, false);
        assert.equal(geometry.tabs, 0);
        assert.equal(geometry.hasBackButton, false);
        assert.equal(geometry.hasItemSelectAll, false);
        if (captureRoot) await browser.saveScreenshot(path.join(captureRoot, 'cleanup-range.png'));
        const selectedFile = (await $$('[data-testid^="storage-item-"]'))[0];
        await selectedFile.click();
        await (await waitForTestIdDisplayed('storage-log-crashes-expand')).click();
        const crashes = await waitForTestIdDisplayed('storage-items-crashes');
        await crashes.waitForDisplayed();
        await browser.waitUntil(
            async () => (await crashes.$$('[data-testid^="storage-item-"]')).length > 0
        );
        assert.equal(
            await (await crashes.$('[data-testid^="storage-item-"]')).getAttribute('aria-checked'),
            'false'
        );
        assert.equal(
            await $('[data-testid="storage-range-activity-trigger"]').getText(),
            captureRoot ? '30 天以前' : 'Older than 30 days'
        );
        await activityBranch.click();
        if ((await activityBranch.getAttribute('aria-checked')) !== 'false')
            await activityBranch.click();
        assert.equal(await $('[data-testid="storage-range-activity-trigger"]').isExisting(), false);
        const attachmentsExpand = await $('[data-testid="storage-row-attachments-expand"]');
        if (await attachmentsExpand.isExisting()) {
            await attachmentsExpand.click();
            await (await waitForTestIdDisplayed('storage-attachments-documents-expand')).click();
        } else {
            await (await waitForTestIdDisplayed('storage-attachments-documents-expand')).click();
        }
        const attachments = await waitForTestIdDisplayed('storage-items-documents');
        await browser.waitUntil(
            async () => (await attachments.$$('[data-testid^="storage-item-"]')).length === 3
        );
        const item = (await attachments.$$('[data-testid^="storage-item-"]'))[0];
        await item.waitForDisplayed();
        await item.click();
        if (captureRoot) {
            await browser.saveScreenshot(path.join(captureRoot, 'cleanup-files.png'));
            await browser.setWindowSize(968, 608);
            await browser.saveScreenshot(path.join(captureRoot, 'cleanup-files-minimum.png'));
            await browser.setWindowSize(...SETTINGS_WINDOW_DEFAULT_SIZE);
        }
        assert.equal(
            await $('[data-testid="storage-attachments-documents"]').getAttribute('aria-checked'),
            'mixed'
        );
        await (await waitForTestIdDisplayed('storage-cleanup-confirm')).click();
        await $('[data-testid="storage-cleanup-cancel"]').waitForExist({ reverse: true });
        await dismissFinishedOperation(true);
        assert.equal(
            (await database.query('SELECT count(*) AS count FROM attachments'))[0].count,
            2
        );
        const remaining = await database.query('SELECT origin_path,size FROM attachments');
        for (const attachment of remaining)
            assert.equal((await readFile(attachment.origin_path)).length, attachment.size);
    });
});
