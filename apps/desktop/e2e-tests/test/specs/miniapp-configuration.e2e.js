// Copyright (c) 2026. Qian Cheng. Licensed under GPL v3.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { resolveE2eAppBinaryPath, resolveE2eRuntimeDirectory } from '../../wdio.paths.js';
import {
    assertVisible,
    callE2eBridge,
    switchToWindowContaining,
    useInterfaceLanguage,
    useProductFont,
    waitForE2eBridge,
    waitForTestIdDisplayed,
} from '../support/desktop.js';
import { packMiniappFixture } from '../support/miniapp-package.js';

const appName = 'Configurable extension 229';
const runtimeRoot = resolveE2eRuntimeDirectory(path.resolve('../../..'));
const screenshots = path.join(runtimeRoot, 'miniapps/configuration');
const fixture = fileURLToPath(
    new URL('../../../../../docs/miniapps/examples/configurable-counter', import.meta.url)
);
let screenshot = 0;
function native(extra) {
    return JSON.parse(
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
                path.join(screenshots, `native-${++screenshot}.png`),
                '-AppName',
                appName,
                '-SkipIncrement',
                '-KeepOpen',
                ...extra,
            ],
            { encoding: 'utf8', windowsHide: true, timeout: 60000 }
        )
    );
}
const nativeDescribe = process.platform === 'win32' ? describe : describe.skip;
nativeDescribe('user installs a real configurable extension package', () => {
    let main;
    let settings;
    let installed;
    async function captureSettings(stage) {
        for (const locale of ['en-US', 'zh-CN']) {
            await browser.switchToWindow(main);
            await useInterfaceLanguage(locale);
            await browser.switchToWindow(settings);
            const save = await $('[data-testid="miniapp-configuration-save"]');
            await browser.waitUntil(
                async () =>
                    (await save.getText()) === (locale === 'en-US' ? 'Save settings' : '保存设置')
            );
            for (const [width, height] of [
                [968, 608],
                [1168, 748],
            ]) {
                await browser.execute(
                    async (width, height) => {
                        await window.__TAURI_INTERNALS__.invoke('plugin:window|set_size', {
                            label: 'settings',
                            value: { Logical: { width, height } },
                        });
                    },
                    width,
                    height
                );
                await browser.waitUntil(() =>
                    browser.execute((width) => Math.abs(innerWidth - width) <= 2, width)
                );
                await $('[data-testid="miniapp-configuration-form"]').scrollIntoView({
                    block: 'start',
                });
                assertVisible(
                    await save.isClickable(),
                    'Configuration save is clipped at the supported window size.'
                );
                assertVisible(
                    await browser.execute(() => {
                        const form = document.querySelector(
                            '[data-testid="miniapp-configuration-form"]'
                        );
                        return (
                            form.scrollWidth <= form.clientWidth + 1 &&
                            document.documentElement.scrollWidth <= innerWidth
                        );
                    }),
                    'Configuration overflows horizontally.'
                );
                await browser.saveScreenshot(
                    path.join(screenshots, `${stage}-${locale}-${width}.png`)
                );
            }
        }
        await browser.switchToWindow(main);
        await useInterfaceLanguage();
        await browser.switchToWindow(settings);
    }
    before(async () => {
        fs.mkdirSync(screenshots, { recursive: true });
        await waitForE2eBridge();
        await useInterfaceLanguage();
        await useProductFont();
        main = await browser.getWindowHandle();
        await callE2eBridge('setSearchQuery', '');
        await callE2eBridge('setConversation', []);
        await callE2eBridge('openSettingsWindow');
        settings = await switchToWindowContaining('/settings');
        await (await waitForTestIdDisplayed('settings-nav-miniapps')).click();
        await browser.waitUntil(() =>
            browser.execute(() =>
                [...document.fonts].some(
                    (face) =>
                        face.family === 'TouchAI Source Han Serif SC' && face.status === 'loaded'
                )
            )
        );
        await useProductFont();
    });
    afterEach(async function () {
        if (this.currentTest?.state !== 'failed') return;
        console.info(
            'Configuration E2E failure:',
            await browser.execute(() => document.body.innerText.slice(-5000))
        );
        await browser.saveScreenshot(path.join(screenshots, `failure-${Date.now()}.png`));
    });
    after(async () => {
        if (settings && (await browser.getWindowHandles()).includes(settings)) {
            await browser.switchToWindow(settings);
            await browser.closeWindow();
        }
        if (main && (await browser.getWindowHandles()).includes(main))
            await browser.switchToWindow(main);
    });
    it('user given a application package when importing and configuring through Settings then the native tool reads the saved value and retains extension metadata', async () => {
        await (await waitForTestIdDisplayed('miniapp-import')).click();
        assertVisible(
            native([
                '-DialogTitle',
                '*',
                '-SelectedFilePath',
                packMiniappFixture(
                    fixture,
                    path.join(screenshots, `extension-${Date.now()}.miniapp`)
                ),
            ]).completed,
            'Native package picker did not complete.'
        );
        const importedPackage = await $(`//summary[.//span[normalize-space(.)="${appName}"]]`);
        await importedPackage.waitForDisplayed();
        await importedPackage.click();
        await (await waitForTestIdDisplayed('miniapp-install')).click();
        const card = await waitForTestIdDisplayed('miniapp-installed-card');
        await card.$('[data-testid="miniapp-configure"]').click();
        const form = await waitForTestIdDisplayed('miniapp-configuration-form');
        await captureSettings('defaults');
        await form.$('input[aria-label="Target"]').setValue('25');
        await form.$('[data-testid="miniapp-configuration-save"]').click();
        await form.$('[role="status"]').waitForDisplayed();
        assertVisible(
            (await form.getText()).includes('Saved'),
            'The settings form did not confirm the native save.'
        );
        await captureSettings('saved');
        installed = await browser.execute(
            async () => (await window.__TAURI_INTERNALS__.invoke('miniapp_list_installed')).apps[0]
        );
        const sourceManifest = JSON.parse(
            fs.readFileSync(path.join(fixture, 'manifest.json'), 'utf8')
        );
        assertVisible(
            JSON.stringify(installed.package.manifest.extensions) ===
                JSON.stringify(sourceManifest.extensions),
            'Import changed inert extension metadata.'
        );
        await card.$('[data-testid="miniapp-enable"]').click();
        await card.$('[data-testid="miniapp-enable-confirm"]').click();
        await card.$('[data-testid="miniapp-disable"]').waitForDisplayed();
        await browser.saveScreenshot(path.join(screenshots, 'settings-saved.png'));
        await browser.switchToWindow(main);
        await browser.execute(() => window.__TAURI_INTERNALS__.invoke('show_search_window'));
        await callE2eBridge('setSearchQuery', 'configuration229');
        const result = await $(
            `//button[@data-slot="result-item"][.//span[@data-slot="result-item-label" and normalize-space(.)="${appName}"]]`
        );
        await result.waitForDisplayed();
        await $(
            '[data-testid="quick-search-handoff-shell"].quick-search-handoff-shell--open'
        ).waitForDisplayed();
        await result.waitForClickable();
        await result.click();
        const review = await waitForTestIdDisplayed('miniapp-launch-review');
        await review.$('button[type="submit"]').click();
        await review.waitForExist({ reverse: true });
        native([
            '-ExpectedMode',
            'standalone_tool',
            '-ExpectedContent',
            'Configuration CNY 25 false generation 1 updates 1',
            '-SetInput',
            'tool retained',
        ]);
    });
    it('user given three running surfaces when changing configuration then all receive one replacement while fixed parameters and unsaved inputs remain', async () => {
        await browser.switchToWindow(main);
        await browser.execute(() =>
            window.__TAURI_INTERNALS__.invoke('database_query', {
                request: {
                    sql: 'INSERT INTO sessions (session_id, title, model) VALUES (?, ?, ?)',
                    params: ['configuration-229', 'Configuration conversation 229', ''],
                    method: 'run',
                },
            })
        );
        native([
            '-ExpectedMode',
            'standalone_tool',
            '-OpenSurface',
            'desktop_widget',
            '-WaitForSurface',
        ]);
        native([
            '-ExpectedMode',
            'desktop_widget',
            '-ExpectedContent',
            'Configuration CNY 25 false generation 1 updates 1',
            '-SetInput',
            'widget retained',
        ]);
        native(['-ExpectedMode', 'standalone_tool', '-OpenSurface', 'conversation_app']);
        const review = await waitForTestIdDisplayed('miniapp-launch-review');
        await review.$('[role="combobox"][aria-label="Choose conversation"]').click();
        await $('//*[@role="option"][contains(.,"Configuration conversation 229")]').click();
        await review.$('button=Insert into conversation').click();
        await review.waitForExist({ reverse: true });
        native(['-ExpectedMode', 'standalone_tool', '-ExpectedContent', 'Opened conversation_app']);
        await browser.execute(() => window.__TAURI_INTERNALS__.invoke('show_search_window'));
        await callE2eBridge('setSearchQuery', '');
        await $('[data-testid="search-editor-host"] .ProseMirror').click();
        await browser.keys(['Control', 'h']);
        await browser.keys(['NULL']);
        const history = await $(
            '//button[contains(@class,"history-session-row")][contains(.,"Configuration conversation 229")]'
        );
        await history.waitForDisplayed();
        await history.click();
        await (await waitForTestIdDisplayed('miniapp-continue')).click();
        const frame = await $('[data-testid="miniapp-conversation"] iframe');
        await frame.waitForDisplayed();
        await browser.switchFrame(frame);
        await browser.waitUntil(async () => (await $('#status').getText()) === 'Saved 0');
        await $('input[aria-label="Retained input"]').setValue('conversation retained');
        assertVisible(
            (await $('#fixed').getText()) === 'Fixed across configuration',
            'Conversation fixed parameter was not bound.'
        );
        await browser.switchFrame(null);
        await browser.switchToWindow(settings);
        await (await waitForTestIdDisplayed('miniapp-configure')).click();
        const form = await waitForTestIdDisplayed('miniapp-configuration-form');
        await form.$('input[aria-label="Target"]').setValue('42');
        await form.$('[role="combobox"][aria-label="Display currency"]').click();
        await $('//*[@role="option"][normalize-space(.)="USD"]').click();
        await form.$('[role="switch"][aria-label="Compact"]').click();
        await form.$('[data-testid="miniapp-configuration-save"]').click();
        await form.$('[role="status"]').waitForDisplayed();
        for (const [mode, input] of [
            ['standalone_tool', 'tool retained'],
            ['desktop_widget', 'widget retained'],
        ])
            native([
                '-ExpectedMode',
                mode,
                '-ExpectedContent',
                'Configuration USD 42 true generation 2 updates 2',
                '-ExpectedInput',
                input,
            ]);
        await browser.switchToWindow(main);
        await browser.switchFrame(frame);
        await browser.waitUntil(
            async () =>
                (await $('#configuration').getText()) ===
                'Configuration USD 42 true generation 2 updates 2'
        );
        assertVisible(
            (await $('input').getValue()) === 'conversation retained',
            'Configuration replaced the conversation document.'
        );
        assertVisible(
            (await $('#fixed').getText()) === 'Fixed across configuration',
            'Configuration overwrote fixed parameters.'
        );
        await browser.switchFrame(null);
        await browser.saveScreenshot(path.join(screenshots, 'conversation-updated.png'));
    });
    it('user given another saved editor when submitting stale edits then sees a conflict and can recover without losing either value', async () => {
        await browser.switchToWindow(settings);
        const form = await waitForTestIdDisplayed('miniapp-configuration-form');
        await form.$('input[aria-label="Target"]').setValue('99');
        await browser.execute(async (app) => {
            const current = await window.__TAURI_INTERNALS__.invoke('miniapp_read_configuration', {
                appId: app.record.appId,
                revisionId: app.record.activeRevision,
            });
            await window.__TAURI_INTERNALS__.invoke('miniapp_save_configuration', {
                request: {
                    appId: current.appId,
                    revisionId: current.revisionId,
                    schemaDigest: current.schemaDigest,
                    expectedGeneration: current.generation,
                    overrides: { currency: 'USD', target: 50, compact: true },
                },
            });
        }, installed);
        await form.$('[data-testid="miniapp-configuration-save"]').click();
        const save = await form.$('[data-testid="miniapp-configuration-save"]');
        await browser.waitUntil(
            async () => (await save.getAttribute('data-action-state')) === 'failed'
        );
        assertVisible((await save.getText()) === 'Retry', 'The save action did not expose retry.');
        assertVisible(
            (await save.getAttribute('aria-description'))?.includes('input is preserved'),
            'A stale save did not explain that the edit was preserved.'
        );
        assertVisible(
            (await form.$('input[aria-label="Target"]').getValue()) === '99',
            'A conflict discarded the user input.'
        );
        await form.$('[data-testid="miniapp-configuration-reload"]').click();
        await browser.waitUntil(
            async () => (await form.$('input[aria-label="Target"]').getValue()) === '50'
        );
        await browser.saveScreenshot(path.join(screenshots, 'settings-conflict-recovered.png'));
        const card = await waitForTestIdDisplayed('miniapp-installed-card');
        await card.$('[data-testid="miniapp-disable"]').click();
        await browser.waitUntil(
            async () =>
                !(
                    await browser.execute(() =>
                        window.__TAURI_INTERNALS__.invoke('plugin:window|get_all_windows')
                    )
                ).some((label) => label.startsWith('miniapp-'))
        );
        await browser.switchToWindow(main);
        await browser.waitUntil(
            async () => !(await $('[data-testid="miniapp-conversation"] iframe').isExisting())
        );
    });
});
