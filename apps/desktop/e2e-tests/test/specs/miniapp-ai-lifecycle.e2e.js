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
import { miniappModelCredential, startMiniappModel } from '../support/miniapp-model.js';
import { packMiniappFixture } from '../support/miniapp-package.js';

const fixture = fileURLToPath(
    new URL('../../../../../docs/miniapps/examples/controlled-ai', import.meta.url)
);
const runtime = resolveE2eRuntimeDirectory(path.resolve('../../..'));
const artifacts = path.join(runtime, 'miniapps/ai-lifecycle');
const nativeDescribe = process.platform === 'win32' ? describe : describe.skip;

nativeDescribe('user requests AI from real imported Miniapp surfaces', () => {
    let main;
    let settings;
    let model;
    let appName;
    let card;
    let conversation;
    let sequence = 0;

    function native(extra, keepOpen = true) {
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
                    ...(keepOpen ? ['-KeepOpen'] : []),
                    ...extra,
                ],
                { encoding: 'utf8', windowsHide: true, timeout: 60000 }
            )
        );
    }

    async function query(sql, params = []) {
        return browser.execute(
            (request) => window.__TAURI_INTERNALS__.invoke('database_query', { request }),
            { sql, params, method: 'all' }
        );
    }

    function approve(mode, action) {
        assertVisible(
            native([
                '-DialogTitle',
                `TouchAI · ${appName}`,
                '-ConfirmationButton',
                'Allow this request',
                '-ExpectedPrompt',
                `Explain miniapp-lifetime-229 ${mode} ${action}`,
                '-ExpectedModel',
                'Miniapp model 229',
                '-ForbiddenText',
                miniappModelCredential,
            ]).completed,
            'The real AI confirmation did not complete.'
        );
    }

    async function guest(action) {
        const frame = await conversation.$('iframe');
        await frame.waitForDisplayed();
        await browser.switchFrame(frame);
        try {
            await action();
        } finally {
            await browser.switchFrame(null);
        }
    }

    async function request(mode, action) {
        const index = model.requests.length;
        const cancelledBefore = (
            await query("SELECT count(*) AS n FROM session_turns WHERE status='cancelled'")
        ).rows[0].n;
        if (mode === 'conversation_app') await guest(async () => (await $(`#${action}`)).click());
        else
            native([
                '-ExpectedMode',
                mode,
                '-ClickButton',
                action === 'answer' ? 'Request answer' : 'Request pending',
            ]);
        approve(mode, action);
        await browser.waitUntil(() => model.requests.length > index || model.failures.length > 0);
        assertVisible(
            model.failures.length === 0 && model.requests.length === index + 1,
            'The real task did not issue exactly one expected provider request.'
        );
        return { index, cancelledBefore };
    }

    async function cancelled({ index, cancelledBefore }) {
        await browser.waitUntil(() => model.cancelledRequests.includes(index), {
            timeoutMsg: 'Source lifetime ended but its provider connection remained open.',
        });
        await browser.waitUntil(
            async () =>
                (await query("SELECT count(*) AS n FROM session_turns WHERE status='cancelled'"))
                    .rows[0].n ===
                cancelledBefore + 1
        );
        assertVisible(
            model.requests.length === index + 1 && model.failures.length === 0,
            'Cancellation replayed or corrupted the provider request.'
        );
    }

    async function install(mode) {
        appName = `Controlled AI 229 ${mode}`;
        const directory = fs.mkdtempSync(path.join(process.env.TOUCHAI_TEST_TEMP, 'miniapp-ai-'));
        fs.cpSync(fixture, directory, { recursive: true });
        const declaration = JSON.parse(
            fs.readFileSync(path.join(directory, 'manifest.json'), 'utf8')
        );
        declaration.id += `-${mode}`;
        declaration.name = appName;
        declaration.contributes.entries[0].title = appName;
        declaration.contributes.entries[0].defaultMode = mode;
        fs.writeFileSync(path.join(directory, 'manifest.json'), JSON.stringify(declaration));
        const html = path.join(directory, 'app/index.html');
        fs.writeFileSync(
            html,
            fs.readFileSync(html, 'utf8').replace('Controlled AI 229 ·', `${appName} ·`)
        );
        await browser.switchToWindow(settings);
        await (await waitForTestIdDisplayed('settings-nav-miniapps')).click();
        await (await waitForTestIdDisplayed('miniapp-import')).click();
        assertVisible(
            native([
                '-DialogTitle',
                '*',
                '-SelectedFilePath',
                packMiniappFixture(
                    directory,
                    path.join(artifacts, `extension-${Date.now()}.miniapp`)
                ),
            ]).completed,
            'The real package picker did not complete.'
        );
        const imported = await $(`//summary[.//span[normalize-space(.)="${appName}"]]`);
        await imported.waitForDisplayed();
        await imported.click();
        await imported.parentElement().$('[data-testid="miniapp-install"]').click();
        card = await $(
            `//section[@data-testid="miniapp-installed-card"][.//h3[normalize-space(.)="${appName}"]]`
        );
        await card.waitForDisplayed();
        await card.$('[data-testid="miniapp-enable"]').click();
        await card.$('[data-testid="miniapp-enable-confirm"]').click();
        await card.$('[data-testid="miniapp-disable"]').waitForDisplayed();
        await card.$('summary').click();
        await card.$('[data-testid="miniapp-entry-check"]').click();
        await card.$('[data-testid="miniapp-validate-entry"]').click();
        await card.$('[data-testid="miniapp-resolved-parameters"]').waitForDisplayed();
        if (mode === 'conversation_app') {
            const title = 'AI source conversation 229';
            await query('INSERT INTO sessions(session_id,title,model) VALUES(?,?,?)', [
                'ai-source-229',
                title,
                '',
            ]);
            await card.$('button=Choose conversation').click();
            await card.$('[role="combobox"][aria-label="Choose conversation"]').click();
            await $(`//*[@role="option"][contains(.,"${title}")]`).click();
            await card.$('[data-testid="miniapp-insert-conversation"]').click();
            await browser.waitUntil(async () =>
                (await card.getText()).includes('Saved to the selected conversation')
            );
            await browser.switchToWindow(main);
            await browser.execute(() => window.__TAURI_INTERNALS__.invoke('show_search_window'));
            await $('[data-testid="search-editor-host"] .ProseMirror').click();
            await browser.keys(['Control', 'h']);
            await browser.keys(['NULL']);
            const history = await $(
                `//button[contains(@class,"history-session-row")][contains(.,"${title}")]`
            );
            await history.waitForDisplayed();
            await history.click();
            conversation = await waitForTestIdDisplayed('miniapp-conversation');
            await conversation.$('[data-testid="miniapp-continue"]').click();
            await guest(async () => {
                await browser.waitUntil(
                    async () => (await $('#mode').getText()) === 'Mode conversation_app'
                );
            });
        } else {
            await card.$('[data-testid="miniapp-open-window"]').click();
            native(['-ExpectedMode', mode, '-ExpectedContent', 'AI ready']);
            await browser.switchToWindow(main);
        }
    }

    before(async () => {
        fs.mkdirSync(artifacts, { recursive: true });
        await waitForE2eBridge();
        await useInterfaceLanguage();
        main = await browser.getWindowHandle();
        model = await startMiniappModel();
        const provider = await query(
            'INSERT INTO providers(name,driver,api_endpoint,api_key,logo) VALUES(?,?,?,?,?) RETURNING id',
            [
                'Miniapp provider 229',
                'openai-compatible',
                model.endpoint,
                miniappModelCredential,
                'test',
            ]
        );
        await query('UPDATE models SET is_default=0');
        await query(
            'INSERT INTO models(provider_id,name,model_id,is_default,tool_call) VALUES(?,?,?,1,0)',
            [provider.rows[0].id, 'Miniapp model 229', 'miniapp-model-229']
        );
        await callE2eBridge('openSettingsWindow');
        settings = await switchToWindowContaining('/settings');
    });

    afterEach(async function () {
        if (this.currentTest?.state !== 'failed') return;
        await browser.switchFrame(null);
        console.info('AI lifetime diagnostics', {
            text: await $('body').getText(),
            requests: model?.requests.length,
            cancelled: model?.cancelledRequests,
            failures: model?.failures,
        });
        await browser.saveScreenshot(path.join(artifacts, `failure-${Date.now()}.png`));
    });
    after(async () => {
        await model?.close();
    });

    it('user given an imported widget when approving an answer and closing a pending request then receives final text and a cancelled durable task', async () => {
        await install('desktop_widget');
        await request('desktop_widget', 'answer');
        native([
            '-ExpectedMode',
            'desktop_widget',
            '-ExpectedContent',
            'AI Final lifetime answer 229',
        ]);
        const index = await request('desktop_widget', 'wait');
        native(['-ExpectedMode', 'desktop_widget', '-ExpectedContent', 'AI waiting'], false);
        await cancelled(index);
    });

    it('user given an imported conversation application when closing and later revoking approved requests then both provider connections close without replay', async () => {
        await install('conversation_app');
        await request('conversation_app', 'answer');
        await guest(async () => {
            await browser.waitUntil(
                async () => (await $('#result').getText()) === 'AI Final lifetime answer 229'
            );
        });
        let index = await request('conversation_app', 'wait');
        await conversation.$('[data-testid="miniapp-close"]').click();
        await conversation.$('iframe').waitForExist({ reverse: true });
        await cancelled(index);
        await conversation.$('[data-testid="miniapp-continue"]').click();
        index = await request('conversation_app', 'wait');
        await browser.switchToWindow(settings);
        await card.$('[data-testid="miniapp-disable"]').click();
        await card.$('[data-testid="miniapp-enable"]').waitForDisplayed();
        await browser.switchToWindow(main);
        await cancelled(index);
        await conversation.$('iframe').waitForExist({ reverse: true });
    });

    it('user given a pending standalone AI request when the trusted task host reloads then the source remains open and the provider is cancelled without replay', async () => {
        await install('standalone_tool');
        const index = await request('standalone_tool', 'wait');
        await browser.refresh();
        await waitForE2eBridge();
        await cancelled(index);
        native(['-ExpectedMode', 'standalone_tool', '-ExpectedContent', 'AI AI_CANCELLED'], false);
    });
});
