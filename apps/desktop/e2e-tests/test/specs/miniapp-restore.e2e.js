// Copyright (c) 2026. Qian Cheng. Licensed under GPL v3.

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

import { resolveE2eAppBinaryPath, resolveE2eRuntimeDirectory } from '../../wdio.paths.js';
import {
    assertVisible,
    callE2eBridge,
    switchToWindowContaining,
    useInterfaceLanguage,
    waitForE2eBridge,
    waitForTestIdDisplayed,
} from '../support/desktop.js';
import { waitForRelaunchDebugger } from '../support/windows-relaunch.js';

const runtimeRoot = resolveE2eRuntimeDirectory(path.resolve('../../..'));
const screenshots = path.join(runtimeRoot, 'miniapps');
const nativeDescribe = process.platform === 'win32' ? describe : describe.skip;

nativeDescribe('user restores a complete Miniapp backup into a fresh desktop profile', () => {
    afterEach(async function () {
        if (this.currentTest?.state !== 'failed') return;
        try {
            console.info(
                'Miniapp restore diagnostics:',
                JSON.stringify(
                    await browser.execute(() => ({
                        path: location.pathname,
                        text: document.body.innerText.slice(-4000),
                    }))
                )
            );
            await browser.saveScreenshot(
                path.join(screenshots, `native-restore-failure-${Date.now()}.png`)
            );
        } catch (error) {
            console.info('Restore renderer diagnostics unavailable after restart:', error.message);
        }
    });
    it('user given an exported bundle when importing through native Settings then receives disabled recoverable applications and their original history', async () => {
        const { backupPath } = JSON.parse(
            fs.readFileSync(path.join(screenshots, 'backup-fixture.json'), 'utf8')
        );
        assertVisible(
            fs.statSync(backupPath).isFile(),
            'The preceding export did not produce the fixture.'
        );
        await waitForE2eBridge();
        await useInterfaceLanguage();
        const dataRoot = await browser.execute(() =>
            window.__TAURI_INTERNALS__.invoke('get_app_directory_path', { directory: 'data' })
        );
        const relative = path.relative(
            fs.realpathSync.native(runtimeRoot),
            fs.realpathSync.native(dataRoot)
        );
        assertVisible(
            relative && !relative.startsWith('..') && !path.isAbsolute(relative),
            'Restore must use the isolated E2E data directory.'
        );
        const initial = await browser.execute(() =>
            window.__TAURI_INTERNALS__.invoke('miniapp_read_catalog')
        );
        assertVisible(initial.apps.length === 0, 'The restore profile was not empty.');
        const debuggerAddress = browser.capabilities['ms:edgeOptions']?.debuggerAddress;
        assertVisible(debuggerAddress, 'The native driver did not report its debugger address.');
        const debuggerBefore = await fetch(`http://${debuggerAddress}/json/version`).then(
            (response) => response.json()
        );
        await callE2eBridge('openSettingsWindow');
        await switchToWindowContaining('/settings');
        await (await waitForTestIdDisplayed('settings-nav-data-management')).click();
        // A real read transaction overlaps the native import, as background usage
        // and metadata work can. The import must drain it without a user retry.
        const backgroundTransaction = await browser.execute(() =>
            window.__TAURI_INTERNALS__.invoke('database_tx_begin', { behavior: 'deferred' })
        );
        try {
            await $('[data-settings-search-target="import-settings"] button').click();
            await $('button*=Overwrite settings and import conversations').click();
            execFileSync(
                'powershell.exe',
                [
                    '-NoProfile',
                    '-NonInteractive',
                    '-File',
                    fileURLToPath(new URL('../support/native-miniapp-tool.ps1', import.meta.url)),
                    '-ApplicationPath',
                    resolveE2eAppBinaryPath(process.env.TOUCHAI_CARGO_TARGET_DIR),
                    '-ScreenshotPath',
                    path.join(screenshots, 'native-restore-dialog.png'),
                    '-DialogTitle',
                    'Import data backup',
                    '-SelectedFilePath',
                    backupPath,
                ],
                { encoding: 'utf8', windowsHide: true, timeout: 60000 }
            );
            await browser.waitUntil(
                () =>
                    fs.existsSync(path.join(dataRoot, 'miniapps')) &&
                    fs
                        .readdirSync(path.join(dataRoot, 'miniapps'))
                        .some((name) => /^[a-f0-9-]{36}$/u.test(name))
            );
            const errors = await browser.execute(async () => {
                await new Promise((resolve) => setTimeout(resolve, 250));
                return Array.from(
                    document.querySelectorAll('[data-sonner-toast][data-type="error"]'),
                    (alert) => alert.textContent
                );
            });
            assertVisible(
                errors.length === 0,
                `Restore rejected a background read: ${errors.join('; ')}`
            );
        } finally {
            await browser.execute(
                (txId) => window.__TAURI_INTERNALS__.invoke('database_tx_rollback', { txId }),
                backgroundTransaction
            );
        }
        let importStatus;
        await browser.waitUntil(async () => {
            importStatus = await browser.execute(() => ({
                complete: document.body.innerText.includes('Import complete'),
                errors: Array.from(
                    document.querySelectorAll('[data-sonner-toast][data-type="error"]'),
                    (alert) => alert.textContent
                ),
            }));
            return importStatus.complete || importStatus.errors.length > 0;
        });
        assertVisible(
            importStatus.complete,
            `The native restore failed: ${importStatus.errors.join('; ')}`
        );
        await browser.saveScreenshot(path.join(screenshots, 'native-restore-complete.png'));

        // Native has committed the import before showing its restart countdown.
        // Read actual files/SQLite independently; no IPC or dialog is substituted.
        const appRoot = path.join(dataRoot, 'miniapps');
        const applications = fs
            .readdirSync(appRoot, { withFileTypes: true })
            .filter((entry) => entry.isDirectory() && /^[a-f0-9-]{36}$/u.test(entry.name));
        assertVisible(applications.length === 2, 'Restore lost an installed application.');
        const counts = [];
        for (const app of applications) {
            const root = path.join(appRoot, app.name);
            const activation = JSON.parse(fs.readFileSync(path.join(root, 'app.json'), 'utf8'));
            assertVisible(
                !activation.enabled &&
                    activation.grants.permissions.length === 0 &&
                    (activation.retainedGrants ?? []).length === 0,
                'Restore retained execution authority.'
            );
            for (const instance of fs.readdirSync(path.join(root, 'instances'))) {
                const instanceRoot = path.join(root, 'instances', instance);
                const preferences = JSON.parse(
                    fs.readFileSync(path.join(instanceRoot, 'preferences.json'), 'utf8')
                );
                assertVisible(
                    preferences.paused && !preferences.restore,
                    'Restore automatically resumed an instance.'
                );
                counts.push(
                    JSON.parse(fs.readFileSync(path.join(instanceRoot, 'state.json'), 'utf8')).value
                        .count
                );
            }
        }
        assertVisible(
            counts.includes(3) && counts.includes(1),
            'Restore lost persisted instance values.'
        );
        const database = new DatabaseSync(path.join(dataRoot, 'touchai.db'), { readOnly: true });
        try {
            const references = database
                .prepare("SELECT data FROM message_parts WHERE type='miniapp'")
                .all();
            assertVisible(
                references.length === 1,
                'Restore lost or duplicated the saved conversation reference.'
            );
            const reference = JSON.parse(references[0].data);
            assertVisible(
                reference.fixedBindings.currency === 'CNY' &&
                    reference.fixedBindings.termMonths === 360,
                'Restore changed fixed conversation parameters.'
            );
            const instanceRoot = path.join(
                appRoot,
                reference.appId,
                'instances',
                reference.instanceId
            );
            const checkpoint = JSON.parse(
                fs.readFileSync(path.join(instanceRoot, 'checkpoints', 'initial.json'), 'utf8')
            );
            assertVisible(
                checkpoint.checkpointId === reference.checkpointId,
                'Restored history no longer resolves to its checkpoint.'
            );
            assertVisible(
                fs.readdirSync(path.join(instanceRoot, 'results')).length === 1,
                'Restore lost the immutable published result.'
            );
        } finally {
            database.close();
        }

        const restarted = await waitForRelaunchDebugger(
            path.dirname(dataRoot),
            new URL(debuggerBefore.webSocketDebuggerUrl).pathname
        ).catch((error) => {
            fs.writeFileSync(
                path.join(screenshots, `native-restore-restart-${Date.now()}.json`),
                JSON.stringify({ message: error.message, cause: error.cause?.message }, null, 2)
            );
            throw error;
        });
        await browser.reloadSession({
            hostname: '127.0.0.1',
            browserName: 'webview2',
            'wdio:enforceWebDriverClassic': true,
            'ms:edgeOptions': { debuggerAddress: restarted.debuggerAddress },
        });
        await waitForE2eBridge();
        const restartedRoot = await browser.execute(() =>
            window.__TAURI_INTERNALS__.invoke('get_app_directory_path', { directory: 'data' })
        );
        assertVisible(
            fs.realpathSync.native(restartedRoot) === fs.realpathSync.native(dataRoot),
            'Relaunch did not reopen the restored data directory.'
        );
        const main = await browser.getWindowHandle();
        const restoredCatalog = await browser.execute(() =>
            window.__TAURI_INTERNALS__.invoke('miniapp_read_catalog')
        );
        assertVisible(
            restoredCatalog.apps.length === 2 &&
                restoredCatalog.apps.every((app) => !app.record.enabled),
            'Relaunch changed restored execution authority.'
        );
        await useInterfaceLanguage();
        await callE2eBridge('openSettingsWindow');
        await switchToWindowContaining('/settings');
        await (await waitForTestIdDisplayed('settings-nav-miniapps')).click();
        const card = await $(
            '//section[@data-testid="miniapp-installed-card"][.//h3[normalize-space(.)="Converted artifact 229"]]'
        );
        await card.waitForDisplayed();
        await card.$('[data-testid="miniapp-enable"]').click();
        await card.$('[data-testid="miniapp-enable-confirm"]').click();
        await card.$('[data-testid="miniapp-disable"]').waitForDisplayed();
        await card.$('button=Saved instances').click();
        const resume = await card.$('[data-testid="miniapp-instance-pause"]');
        await resume.waitForDisplayed();
        assertVisible(
            (await resume.getText()) === 'Resume',
            'The restored conversation was not paused.'
        );
        await resume.click();
        await browser.waitUntil(
            async () =>
                (await card.$('[data-testid="miniapp-instance-pause"]').getText()) === 'Pause'
        );
        await browser.switchToWindow(main);
        await browser.execute(() => window.__TAURI_INTERNALS__.invoke('show_search_window'));
        await $('[data-testid="search-editor-host"] .ProseMirror').click();
        await browser.keys(['Control', 'h']);
        await browser.keys(['NULL']);
        const history = await $(
            '//button[contains(@class,"history-session-row")][contains(.,"Miniapp conversation acceptance 229")]'
        );
        await history.waitForDisplayed();
        await history.click();
        const conversation = await waitForTestIdDisplayed('miniapp-conversation');
        assertVisible(
            !(await conversation.$('iframe').isExisting()),
            'Restored history executed before Continue.'
        );
        await conversation.$('[data-testid="miniapp-continue"]').click();
        const frame = await conversation.$('iframe');
        await frame.waitForDisplayed();
        await browser.switchFrame(frame);
        await browser.waitUntil(async () => (await $('#status').getText()) === 'Saved 1');
        assertVisible(
            (await $('#parameters').getText()) === 'CNY 1000 / 360',
            'Relaunch lost the original fixed parameters.'
        );
        await $('#publish').click();
        await browser.waitUntil(async () => (await $('#status').getText()) === 'Saved 2');
        await browser.switchFrame(null);
        await browser.saveScreenshot(
            path.join(screenshots, 'native-restore-relaunched-conversation.png')
        );
        await conversation.$('[data-testid="miniapp-close"]').click();
        await conversation.$('[data-testid="miniapp-continue"]').click();
        await browser.switchFrame(await conversation.$('iframe'));
        await browser.waitUntil(async () => (await $('#status').getText()) === 'Saved 2');
        await browser.switchFrame(null);
    });
});
