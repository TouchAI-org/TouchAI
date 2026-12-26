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
    waitForE2eBridge,
    waitForTestIdDisplayed,
} from '../support/desktop.js';
import { packMiniappFixture } from '../support/miniapp-package.js';

const appName = 'Selected files 229';
const runtimeRoot = resolveE2eRuntimeDirectory(path.resolve('../../..'));
const artifacts = path.join(runtimeRoot, 'miniapps/search-files');
const fixture = fileURLToPath(
    new URL('../../../../../docs/miniapps/examples/selected-files', import.meta.url)
);
const source = path.join(artifacts, 'report.txt');
const unselected = path.join(artifacts, 'private.txt');
const original = 'Original 输入229';
let sequence = 0;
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
                path.join(artifacts, `native-${++sequence}.png`),
                '-AppName',
                appName,
                '-SkipIncrement',
                ...extra,
            ],
            { encoding: 'utf8', windowsHide: true, timeout: 60000 }
        )
    );
}

const nativeDescribe = process.platform === 'win32' ? describe : describe.skip;
nativeDescribe('user passes selected Search attachments to an imported extension', () => {
    let main;
    let settings;
    let card;

    before(async () => {
        fs.mkdirSync(artifacts, { recursive: true });
        fs.writeFileSync(source, original);
        fs.writeFileSync(unselected, 'Unselected private fixture');
        await waitForE2eBridge();
        await useInterfaceLanguage();
        main = await browser.getWindowHandle();
        await callE2eBridge('openSettingsWindow');
        settings = await switchToWindowContaining('/settings');
        await (await waitForTestIdDisplayed('settings-nav-miniapps')).click();
        await (await waitForTestIdDisplayed('miniapp-import')).click();
        assertVisible(
            native([
                '-DialogTitle',
                '*',
                '-SelectedFilePath',
                packMiniappFixture(
                    fixture,
                    path.join(artifacts, `extension-${Date.now()}.miniapp`)
                ),
            ]).completed,
            'The real extension package was not selected.'
        );
        const imported = await $(`//summary[.//span[normalize-space(.)="${appName}"]]`);
        await imported.waitForDisplayed();
        await imported.click();
        await (await waitForTestIdDisplayed('miniapp-install')).click();
        card = await waitForTestIdDisplayed('miniapp-installed-card');
        await card.$('[data-testid="miniapp-enable"]').click();
        await card.$('[data-testid="miniapp-enable-confirm"]').click();
        await card.$('[data-testid="miniapp-disable"]').waitForDisplayed();
    });

    afterEach(async function () {
        if (this.currentTest?.state !== 'failed') return;
        console.info(
            'Search file acceptance:',
            await browser.execute(() => {
                const editor = document.querySelector('.ProseMirror');
                const selection = window.getSelection();
                return {
                    text: document.body.innerText,
                    editor: editor?.innerHTML,
                    selectedText: selection?.toString(),
                    selection: selection?.rangeCount
                        ? selection.getRangeAt(0).cloneContents().textContent
                        : null,
                    panel: document.querySelector('[data-testid="quick-search-panel"]')?.outerHTML,
                };
            })
        );
        await browser.saveScreenshot(path.join(artifacts, `failure-${Date.now()}.png`));
    });
    it('user given two real file tags when selecting one and reopening its saved tool then reads only the original selected bytes until releasing the handle', async () => {
        await browser.switchToWindow(main);
        await browser.execute(() => window.__TAURI_INTERNALS__.invoke('show_search_window'));
        const editor = await $('[data-testid="search-editor-host"] .ProseMirror');
        await editor.click();
        for (const [index, file] of [unselected, source].entries()) {
            await browser.execute(
                (text) => window.__TAURI_INTERNALS__.invoke('write_clipboard_text', { text }),
                `"${file}"`
            );
            await browser.keys(['Control', 'v']);
            await browser.keys(['NULL']);
            await browser.waitUntil(
                async () => (await $$('[data-attachment-tag]')).length === index + 1
            );
            await browser.keys([' ']);
        }
        await browser.keys(['files229']);
        await browser.keys(['Home']);
        await browser.keys(['ArrowRight', 'ArrowRight']);
        await browser.keys(['Shift', 'ArrowRight']);
        await browser.keys(['NULL']);
        await browser.waitUntil(
            async () => {
                const selected = await $$('[data-attachment-tag].search-tag-range-selected');
                return (
                    selected.length === 1 && (await selected[0].getText()).includes('report.txt')
                );
            },
            { timeoutMsg: 'Keyboard selection did not select only the report tag.' }
        );
        const result = await $(
            `//button[@data-slot="result-item"][.//span[@data-slot="result-item-label" and normalize-space(.)="${appName}"]]`
        );
        await result.waitForDisplayed();
        await result.waitForClickable();
        await result.click();
        native([
            '-ExpectedContent',
            'Selection 1 text absent',
            '-ExpectedAdditionalContent',
            `report.txt: ${original}`,
        ]);
        fs.writeFileSync(source, 'Changed source after launch');
        await browser.switchToWindow(settings);
        await card.$('button=Saved instances').click();
        const saved = await card.$('article');
        await saved.waitForDisplayed();
        await saved.$('button=Open application').click();
        native([
            '-ExpectedContent',
            `report.txt: ${original}`,
            '-ClickButton',
            'Release files',
            '-ExpectedClickResult',
            'Released: FILE_UNAVAILABLE',
        ]);
        await browser.saveScreenshot(path.join(artifacts, 'saved-instance.png'));
    });
});
