// Copyright (c) 2026. Qian Cheng. Licensed under GPL v3.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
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
import {
    miniappAnswerPrompt,
    miniappCancelPrompt,
    miniappModelCredential,
    miniappToolCommand,
    startMiniappModel,
} from '../support/miniapp-model.js';
import { writeMiniappPackage } from '../support/miniapp-package.js';

const appName = 'Miniapp acceptance 229';
const runtimeRoot = resolveE2eRuntimeDirectory(path.resolve('../../..'));
const screenshotRoot = path.join(runtimeRoot, 'miniapps');

// Independent incognito WebViews are outside the main WebDriver environment.
// Use OS accessibility, keeping the production runtime and isolation intact.
function nativeTool(expectedCount, extra = [], increments = true) {
    const report = execFileSync(
        'powershell.exe',
        [
            '-NoProfile',
            '-NonInteractive',
            '-File',
            fileURLToPath(new URL('../support/native-miniapp-tool.ps1', import.meta.url)),
            '-ApplicationPath',
            resolveE2eAppBinaryPath(process.env.TOUCHAI_CARGO_TARGET_DIR),
            '-ScreenshotPath',
            path.join(screenshotRoot, `native-tool-${expectedCount}.png`),
            '-ExpectedCount',
            String(expectedCount),
            ...extra,
        ],
        { encoding: 'utf8', windowsHide: true, timeout: 60000 }
    );
    assertVisible(
        JSON.parse(report).saved === expectedCount + (increments ? 1 : 0),
        'The explicit action was not persisted through native storage.'
    );
}

async function launchToolFromSearch() {
    await browser.execute(() => window.__TAURI_INTERNALS__.invoke('show_search_window'));
    await callE2eBridge('setSearchQuery', 'acceptance229');
    const result = await $(
        `//button[@data-slot="result-item"][.//span[@data-slot="result-item-label" and normalize-space(.)="${appName}"]]`
    );
    await result.waitForDisplayed();
    await result.click();
    await browser.waitUntil(
        async () =>
            (
                await browser.execute(() =>
                    window.__TAURI_INTERNALS__.invoke('plugin:window|get_all_windows')
                )
            ).some((label) => label.startsWith('miniapp-')),
        { timeoutMsg: 'Search activation did not create a native Miniapp window.' }
    );
}

const manifest = {
    manifestVersion: 1,
    id: 'local.acceptance-229',
    name: appName,
    version: '1.0.0',
    hostApi: '^1.0.0',
    requires: { 'ui.components': '^1.0.0' },
    runtime: { kind: 'html' },
    data: { schemaVersion: 1 },
    permissions: ['storage:instance', 'files:read', 'files:export', 'surface:open', 'ai:request'],
    contributes: {
        entries: [
            {
                id: 'main',
                title: appName,
                defaultMode: 'standalone_tool',
                modes: {
                    standalone_tool: { entry: 'index.html', instancePolicy: 'reuse' },
                    desktop_widget: {
                        entry: 'index.html',
                        instancePolicy: 'reuse',
                        sizePresets: ['square-small'],
                    },
                    conversation_app: { entry: 'index.html', instancePolicy: 'per_invocation' },
                },
            },
        ],
        search: [
            {
                id: 'open',
                entryId: 'main',
                mode: 'standalone_tool',
                keywords: ['acceptance229'],
                accepts: [],
            },
        ],
    },
};
const source = `<!doctype html><html><head><meta charset="utf-8"></head><body>
<main id="app"></main>
<script>
touchai.ui.mount('#app',({h,Button,Input})=>()=>h('div',{class:'p-4 space-y-2'},[h("h1",{},["Miniapp acceptance 229 · 中文"]),
h("output",{"id":"status"},["Loading"]),
h(Button,{"id":"save","variant":"outline"},()=>"Save count"),
h(Input,{"aria-label":"Retained input","variant":"filled","modelValue":"fresh"}),
h("p",{"id":"theme"},[]),
h("p",{"id":"mode"},[]),
h(Button,{"id":"open-widget","variant":"outline"},()=>"Open desktop_widget"),
h(Button,{"id":"open-conversation","variant":"outline"},()=>"Open conversation_app"),
h("p",{"id":"surface-status"},[]),
h(Button,{"id":"read-file","variant":"outline"},()=>"Read selected file"),
h(Button,{"id":"export-file","variant":"outline"},()=>"Export file"),
h("p",{"id":"file-status"},[]),
h(Button,{"id":"ai-answer","variant":"outline"},()=>"Request AI answer"),
h(Button,{"id":"ai-wait","variant":"outline"},()=>"Request AI cancellation"),
h(Button,{"id":"ai-cancel","variant":"outline"},()=>"Cancel AI"),
h("output",{"id":"ai-status"},["AI ready"])]));

(async()=>{
 const theme=value=>{document.getElementById('theme').textContent='Theme '+value.locale+' '+value.mode+' '+value.reducedMotion;};
 theme(touchai.theme.getSnapshot());touchai.theme.subscribe(theme);
 const status=document.getElementById('status');const button=document.getElementById('save');
 if(!touchai.storage){status.textContent='Preview without storage';button.disabled=true;return;}
 let state=await touchai.storage.read();status.textContent='Saved '+(state.value?.count||0);
 document.getElementById('mode').textContent='Mode '+touchai.mode;
 let aiController;
 for(const [id,prompt] of [['ai-answer','${miniappAnswerPrompt}'],['ai-wait','${miniappCancelPrompt}']]){
 document.getElementById(id).addEventListener('click',async()=>{
 aiController=new AbortController();document.getElementById('ai-status').textContent='AI waiting';
 try{const result=await touchai.ai.request({prompt},{signal:aiController.signal});
 document.getElementById('ai-status').textContent='AI '+result.text;
 }catch(error){document.getElementById('ai-status').textContent='AI '+error.message;}});}
 document.getElementById('ai-cancel').addEventListener('click',()=>aiController?.abort());
 for(const [id,mode] of [['open-widget','desktop_widget'],['open-conversation','conversation_app']]){
 document.getElementById(id).addEventListener('click',async()=>{try{
 const result=await touchai.surface.open({entryId:'main',mode});
 document.getElementById('surface-status').textContent=result.opened?'Opened '+mode:'Not opened';
 }catch(error){document.getElementById('surface-status').textContent=error.message;}});}
 document.getElementById('read-file').addEventListener('click',async()=>{try{
   const files=await touchai.files.select();if(!files)return;
   const chunk=await touchai.files.read({handle:files[0].handle});
   document.getElementById('file-status').textContent='Read '+new TextDecoder().decode(Uint8Array.from(atob(chunk.data),c=>c.charCodeAt(0)));
   await touchai.files.release({handle:files[0].handle});
 }catch(error){document.getElementById('file-status').textContent=error.message;}});
 document.getElementById('export-file').addEventListener('click',async()=>{try{
   const saved=await touchai.files.export({name:'miniapp-acceptance.txt',data:'miniapp-export-229中文',encoding:'utf8'});
   document.getElementById('file-status').textContent=saved?'Exported':'Cancelled';
 }catch(error){document.getElementById('file-status').textContent=error.message;}});
 button.addEventListener('click',async()=>{button.disabled=true;try{
   state=await touchai.storage.write({count:(state.value?.count||0)+1},{expectedGeneration:state.generation});
   status.textContent='Saved '+state.value.count;
 }catch(error){status.textContent=error.message;}finally{button.disabled=false;}});
})().catch(error=>document.getElementById('status').textContent=error.message);
</script></body></html>`;

const nativeDescribe = process.platform === 'win32' ? describe : describe.skip;
nativeDescribe('user installs complete Miniapp packages in native Settings', () => {
    let mainHandle;
    let settingsHandle;
    let model;
    let exportedBackupPath;
    let sharedControlStyles;

    before(async () => {
        await waitForE2eBridge();
        await useInterfaceLanguage();
        await useProductFont();
        mainHandle = await browser.getWindowHandle();
        await callE2eBridge('setSearchQuery', '');
        await callE2eBridge('setConversation', []);
        await callE2eBridge('openSettingsWindow');
        settingsHandle = await switchToWindowContaining('/settings');
        await waitForTestIdDisplayed('settings-view');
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

    after(async () => {
        await model?.close();
        for (const handle of [settingsHandle]) {
            if (handle && (await browser.getWindowHandles()).includes(handle)) {
                await browser.switchToWindow(handle);
                await browser.closeWindow();
            }
        }
        if (mainHandle && (await browser.getWindowHandles()).includes(mainHandle))
            await browser.switchToWindow(mainHandle);
    });

    afterEach(async function () {
        if (this.currentTest?.state !== 'failed') return;
        const diagnostics = await browser.execute(async () => ({
            path: location.pathname,
            windows: await window.__TAURI_INTERNALS__.invoke('plugin:window|get_all_windows'),
            alerts: [...document.querySelectorAll('[role="alert"]')].map((element) =>
                element.textContent?.slice(0, 200)
            ),
            viewport: { width: innerWidth, height: innerHeight, scrollY },
            conversationApps: [
                ...document.querySelectorAll('[data-testid="miniapp-conversation"]'),
            ].map((element) => ({
                text: element.textContent?.slice(0, 300),
                rect: element.getBoundingClientRect().toJSON(),
                frames: [...element.querySelectorAll('iframe')].map((frame) => ({
                    rect: frame.getBoundingClientRect().toJSON(),
                    visibility: getComputedStyle(frame).visibility,
                    display: getComputedStyle(frame).display,
                })),
            })),
        }));
        console.info('Miniapp native acceptance diagnostics:', JSON.stringify(diagnostics));
        await browser.saveScreenshot(path.join(screenshotRoot, `native-failure-${Date.now()}.png`));
    });

    function choosePackageFile(filename) {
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
                path.join(screenshotRoot, 'package-picker.png'),
                '-DialogTitle',
                '*',
                '-SelectedFilePath',
                filename,
            ],
            { encoding: 'utf8', windowsHide: true, timeout: 60000 }
        );
    }
    async function importPackage(declaration, html) {
        fs.mkdirSync(screenshotRoot, { recursive: true });
        const filename = writeMiniappPackage(
            path.join(screenshotRoot, 'application-' + crypto.randomUUID() + '.miniapp'),
            declaration,
            { 'index.html': html }
        );
        await (await waitForTestIdDisplayed('miniapp-import')).click();
        choosePackageFile(filename);
        await browser.waitUntil(async () =>
            (await $('body').getText()).includes('Package imported')
        );
    }
    async function updatePackage(card, declaration, html) {
        await importPackage(declaration, html);
        await card.$('[role="combobox"][aria-label="Select update package"]').click();
        await $('//*[@role="option"][contains(.,"' + declaration.version + '")]').click();
        await card.$('[data-testid="miniapp-update"]').click();
        await browser.waitUntil(async () => (await card.getText()).includes(declaration.version));
    }

    it('user given a complete package when importing and enabling then can search the tool and persist an explicit action with TouchAI controls', async () => {
        await (await waitForTestIdDisplayed('settings-nav-miniapps')).click();
        await waitForTestIdDisplayed('settings-miniapps-section');
        sharedControlStyles = await browser.execute(() => {
            const properties = [
                'fontSize',
                'borderRadius',
                'backgroundColor',
                'paddingTop',
                'paddingRight',
            ];
            const read = (selector) => {
                const style = getComputedStyle(document.querySelector(selector));
                return Object.fromEntries(
                    properties.map((property) => [property, style[property]])
                );
            };
            const font = document.createElement('span').style;
            font.fontFamily = getComputedStyle(document.documentElement).getPropertyValue(
                '--font-sans'
            );
            return {
                fontFamily: font.fontFamily,
                button: read('[data-testid="miniapp-import"]'),
                input: read('[data-testid="settings-miniapps-section"] input[type="search"]'),
            };
        });
        assertVisible(
            !(await $('[data-testid="miniapp-create"]').isExisting()),
            'Settings exposes a source workspace.'
        );
        await importPackage(manifest, source);
        const imported = await $('//summary[.//span[normalize-space(.)="' + appName + '"]]');
        await imported.click();
        await imported.parentElement().$('[data-testid="miniapp-install"]').click();
        const card = await waitForTestIdDisplayed('miniapp-installed-card');
        assertVisible(
            (await card.getText()).includes(appName),
            'The whole package was not installed.'
        );
        await card.$('[data-testid="miniapp-enable"]').click();
        await card.$('[data-testid="miniapp-enable-confirm"]').click();
        await card.$('[data-testid="miniapp-disable"]').waitForDisplayed();

        fs.mkdirSync(screenshotRoot, { recursive: true });
        await browser.saveScreenshot(path.join(screenshotRoot, 'native-settings.png'));
        await browser.switchToWindow(mainHandle);
        await launchToolFromSearch();
        const fileRoot = fs.mkdtempSync(
            path.join(process.env.TOUCHAI_TEST_TEMP ?? os.tmpdir(), 'miniapp-files-')
        );
        const inputPath = path.join(fileRoot, 'input.txt');
        const exportPath = path.join(fileRoot, 'output.txt');
        fs.writeFileSync(inputPath, 'miniapp-input-229中文', 'utf8');
        nativeTool(0, ['-InputFilePath', inputPath, '-ExportFilePath', exportPath]);
        assertVisible(
            fs.readFileSync(exportPath, 'utf8') === 'miniapp-export-229中文',
            'Native export did not preserve the UTF-8 bytes.'
        );
        await launchToolFromSearch();
        nativeTool(1, ['-KeepOpen', '-SetInput', 'retained-through-theme']);
        await browser.execute(() => {
            document.documentElement.dataset.theme = 'dark';
            document.documentElement.lang = 'zh-CN';
            document.documentElement.toggleAttribute('data-reduced-motion', true);
        });
        nativeTool(
            2,
            [
                '-SkipIncrement',
                '-ExpectedTheme',
                'Theme zh-CN dark true',
                '-ExpectedInput',
                'retained-through-theme',
            ],
            false
        );
        await browser.execute(() => {
            delete document.documentElement.dataset.theme;
            document.documentElement.lang = 'en-US';
            document.documentElement.removeAttribute('data-reduced-motion');
        });
    });

    it('user given an installed app with saved data when exporting and importing its package then receives identical code without private state', async () => {
        await browser.switchToWindow(settingsHandle);
        const app = (
            await browser.execute(() => window.__TAURI_INTERNALS__.invoke('miniapp_list_installed'))
        ).apps.find((app) => app.record.displayName === appName);
        const card = await $(
            `//section[@data-testid="miniapp-installed-card"][.//h3[normalize-space(.)="${appName}"]]`
        );
        const filename = path.join(screenshotRoot, 'exported.miniapp');
        await card.$('[data-testid="miniapp-export"]').click();
        choosePackageFile(filename);
        await browser.waitUntil(async () =>
            (await $('body').getText()).includes('Application package exported')
        );
        assertVisible(
            fs.statSync(filename).isFile(),
            'Export did not produce a single package file.'
        );
        const entries = JSON.parse(
            execFileSync(
                'powershell.exe',
                [
                    '-NoProfile',
                    '-NonInteractive',
                    '-Command',
                    'Add-Type -AssemblyName System.IO.Compression.FileSystem; $archive=[IO.Compression.ZipFile]::OpenRead($env:TOUCHAI_PACKAGE_TARGET); try { ConvertTo-Json -InputObject @($archive.Entries | ForEach-Object FullName) -Compress } finally { $archive.Dispose() }',
                ],
                {
                    encoding: 'utf8',
                    windowsHide: true,
                    env: { ...process.env, TOUCHAI_PACKAGE_TARGET: filename },
                }
            )
        );
        assertVisible(
            JSON.stringify(entries.sort()) === JSON.stringify(['app/index.html', 'manifest.json']),
            'Export included private state or omitted code.'
        );
        await (await waitForTestIdDisplayed('miniapp-import')).click();
        choosePackageFile(filename);
        await browser.waitUntil(async () =>
            (await $('body').getText()).includes('Package imported')
        );
        const catalog = await browser.execute(() =>
            window.__TAURI_INTERNALS__.invoke('miniapp_inspect_packages')
        );
        const packages = catalog.packages.filter((item) => item.manifest.id === manifest.id);
        assertVisible(
            packages.length >= 3 &&
                packages.every((item) => item.digest === app.record.activeRevision),
            'Reimport changed the code digest.'
        );
        assertVisible(
            (await $$('[data-testid="miniapp-installed-card"]')).length === 1,
            'Import silently installed another app.'
        );
    });

    it('user given an enabled application when importing an incomplete package then sees an error and keeps the installed application unchanged', async () => {
        const before = await browser.execute(() =>
            window.__TAURI_INTERNALS__.invoke('miniapp_list_installed')
        );
        const filename = path.join(screenshotRoot, 'incomplete.miniapp');
        fs.writeFileSync(filename, Buffer.from('PK\u0003\u0004'));
        await (await waitForTestIdDisplayed('miniapp-import')).click();
        choosePackageFile(filename);
        const error = await $('[data-sonner-toast]');
        await error.waitForDisplayed();
        assertVisible(
            (await error.getText()).includes('Invalid or incomplete package'),
            'The invalid package did not produce an actionable error.'
        );
        const after = await browser.execute(() =>
            window.__TAURI_INTERNALS__.invoke('miniapp_list_installed')
        );
        assertVisible(
            JSON.stringify(after.apps) === JSON.stringify(before.apps),
            'A rejected package changed the installed application or grants.'
        );
        await browser.saveScreenshot(path.join(screenshotRoot, 'package-invalid-preserved.png'));
    });

    it('user given a completed artifact when saving it as a conversation app then receives an installed disabled application', async () => {
        await browser.switchToWindow(mainHandle);
        await browser.execute(() => window.__TAURI_INTERNALS__.invoke('show_search_window'));
        await callE2eBridge('setSearchQuery', '');
        const html = '<span id="converted-value">42</span>';
        const content = `\`\`\`touchai-artifact\n${html}\n\`\`\``;
        await callE2eBridge('setConversation', [
            {
                id: 'artifact-acceptance-229',
                role: 'assistant',
                content,
                timestamp: 1,
                parts: [{ id: 'artifact-text', type: 'text', content }],
            },
        ]);
        const convert = await waitForTestIdDisplayed('miniapp-artifact-convert');
        await browser.saveScreenshot(path.join(screenshotRoot, 'artifact-before.png'));
        await convert.click();
        await $('input[aria-label="Application name"]').setValue('Converted artifact 229');
        await (await waitForTestIdDisplayed('miniapp-artifact-mode-conversation_app')).click();
        await browser.saveScreenshot(path.join(screenshotRoot, 'artifact-convert.png'));
        await (await waitForTestIdDisplayed('miniapp-artifact-save')).click();
        await browser.waitUntil(() =>
            browser.execute(() =>
                [...document.querySelectorAll('[role="status"]')].some((status) =>
                    status.textContent.includes('Application saved')
                )
            )
        );
        await browser.switchToWindow(settingsHandle);
        await (await waitForTestIdDisplayed('miniapps-refresh')).click();
        const card = await $(
            '//section[@data-testid="miniapp-installed-card"][.//h3[normalize-space(.)="Converted artifact 229"]]'
        );
        await card.waitForDisplayed();
        assertVisible(
            (await card.getText()).includes('Disabled'),
            'Saving enabled execution without review.'
        );
        assertVisible(
            !(await card.$('[data-testid="miniapp-edit-source"]').isExisting()),
            'Saving requires a source editor.'
        );
        await browser.saveScreenshot(path.join(screenshotRoot, 'artifact-saved-application.png'));
    });

    it('user given fixed conversation parameters when inserting and continuing then publishes a result and retains state on reopening', async () => {
        const sessionTitle = 'Miniapp conversation acceptance 229';
        const seeded = await browser.execute(
            async (title) =>
                window.__TAURI_INTERNALS__.invoke('database_query', {
                    request: {
                        sql: 'INSERT INTO sessions (session_id, title, model) VALUES (?, ?, ?) RETURNING id',
                        params: ['miniapp-conversation-229', title, ''],
                        method: 'all',
                    },
                }),
            sessionTitle
        );
        assertVisible(
            seeded.rows.length === 1,
            'The isolated conversation fixture was not created.'
        );
        const catalog = await browser.execute(() =>
            window.__TAURI_INTERNALS__.invoke('miniapp_list_installed')
        );
        const installed = catalog.apps.find(
            (app) => app.record.displayName === 'Converted artifact 229'
        );
        const declaration = structuredClone(installed.package.manifest);
        declaration.version = '1.1.0';
        declaration.permissions = ['storage:instance', 'conversation:result'];
        declaration.contributes.entries[0].parameters = {
            schema: {
                type: 'object',
                additionalProperties: false,
                properties: {
                    currency: { type: 'string' },
                    termMonths: { type: 'integer' },
                    principal: { type: 'number' },
                },
                required: ['currency', 'termMonths', 'principal'],
            },
        };
        declaration.requires = { ...declaration.requires, 'ui.components': '^1.0.0' };
        const html = `<!doctype html><html><meta charset="utf-8"><body><main id="app"></main>
<script>
touchai.ui.mount('#app',({h,Button,Input})=>()=>h('div',{class:'p-4 space-y-2'},[
h('p',{id:'parameters'}),h(Input,{'aria-label':'Conversation form',modelValue:'fresh',variant:'filled'}),
h(Button,{id:'publish',variant:'outline'},()=>'Publish result'),
h('output',{id:'status'},'Loading'),h('p',{id:'published'})]));
(async()=>{
const p=touchai.parameters;document.getElementById('parameters').textContent=p.currency+' '+p.principal+' / '+p.termMonths;
let state=await touchai.storage.read();const status=document.getElementById('status');status.textContent='Saved '+(state.value?.count||0);
document.getElementById('publish').addEventListener('click',async()=>{
state=await touchai.storage.write({count:(state.value?.count||0)+1},{expectedGeneration:state.generation});
await touchai.conversation.publish({submissionId:crypto.randomUUID(),text:'Published '+p.currency+' '+p.principal+' / '+p.termMonths});
status.textContent='Saved '+state.value.count;document.getElementById('published').textContent='Published';
});})().catch(error=>document.getElementById('status').textContent=error.message);</script></body></html>`;
        const card = await $(
            '//section[@data-testid="miniapp-installed-card"][.//h3[normalize-space(.)="Converted artifact 229"]]'
        );
        await updatePackage(card, declaration, html);
        await card.waitForDisplayed();
        await card.$('[data-testid="miniapp-enable"]').click();
        await card.$('[data-testid="miniapp-enable-confirm"]').click();
        await card.$('[data-testid="miniapp-disable"]').waitForDisplayed();
        await card.$('summary').click();
        await card.$('[data-testid="miniapp-entry-check"]').click();
        const args = await card.$('input[aria-label="Arguments (JSON)"]');
        await card
            .$('input[aria-label="Fixed parameters (JSON)"]')
            .setValue(JSON.stringify({ currency: 'CNY', termMonths: 360 }));
        await args.setValue(JSON.stringify({ principal: 1000, currency: 'USD' }));
        await card.$('[data-testid="miniapp-validate-entry"]').click();
        const validate = await card.$('[data-testid="miniapp-validate-entry"]');
        await browser.waitUntil(
            async () => (await validate.getAttribute('data-action-state')) === 'failed'
        );
        assertVisible(
            (await args.getValue()) === JSON.stringify({ principal: 1000, currency: 'USD' }),
            'Validation discarded the submitted parameters.'
        );
        await args.setValue(JSON.stringify({ principal: 1000 }));
        await card.$('[data-testid="miniapp-validate-entry"]').click();
        await card.$('[data-testid="miniapp-resolved-parameters"]').waitForDisplayed();
        await card.$('[data-testid="miniapp-presets-toggle"]').click();
        await card.$('input[aria-label="Preset name"]').setValue('CNY 360 months');
        await card.$('[data-testid="miniapp-preset-save"]').click();
        await card.$('[data-testid="miniapp-preset-choice"]').waitForDisplayed();
        await card.$('form').$('button=Close').click();
        await card.$('[data-testid="miniapp-entry-check"]').click();
        await card.$('[data-testid="miniapp-presets-toggle"]').click();
        await card.$('[data-testid="miniapp-preset-choice"]').click();
        assertVisible(
            JSON.parse(await card.$('input[aria-label="Fixed parameters (JSON)"]').getValue())
                .currency === 'CNY',
            'Reopening the saved preset lost its fixed parameters.'
        );
        await card.$('[data-testid="miniapp-validate-entry"]').click();
        await card.$('[data-testid="miniapp-resolved-parameters"]').waitForDisplayed();
        await card.$('button=Choose conversation').click();
        const choose = await card.$('[role="combobox"][aria-label="Choose conversation"]');
        await choose.waitForDisplayed();
        await choose.click();
        await $(`//*[@role="option"][contains(.,"${sessionTitle}")]`).click();
        await card.$('[data-testid="miniapp-insert-conversation"]').click();
        await browser.waitUntil(async () =>
            (await card.getText()).includes('Saved to the selected conversation')
        );
        await browser.switchToWindow(mainHandle);
        await browser.execute(() => window.__TAURI_INTERNALS__.invoke('show_search_window'));
        await $('button[aria-label="Open session history"]').click();
        const history = await $(
            `//button[contains(@class,"history-session-row")][contains(.,"${sessionTitle}")]`
        );
        await history.waitForDisplayed();
        await history.click();
        const conversation = await waitForTestIdDisplayed('miniapp-conversation');
        assertVisible(
            !(await conversation.$('iframe').isExisting()),
            'History executed the app before Continue.'
        );
        await conversation.$('[data-testid="miniapp-continue"]').click();
        const frame = await conversation.$('iframe');
        await frame.waitForDisplayed();
        await browser.switchFrame(frame);
        await browser.waitUntil(async () => (await $('#status').getText()) === 'Saved 0');
        const appControlStyles = await browser.execute(() => {
            const properties = [
                'fontSize',
                'borderRadius',
                'backgroundColor',
                'paddingTop',
                'paddingRight',
            ];
            const read = (selector) => {
                const style = getComputedStyle(document.querySelector(selector));
                return Object.fromEntries(
                    properties.map((property) => [property, style[property]])
                );
            };
            const fontFamily = getComputedStyle(document.querySelector('#publish')).fontFamily;
            if (getComputedStyle(document.querySelector('input')).fontFamily !== fontFamily)
                throw new Error('Shared controls did not inherit the same TouchAI font');
            return { fontFamily, button: read('#publish'), input: read('input') };
        });
        assertVisible(
            JSON.stringify(appControlStyles) === JSON.stringify(sharedControlStyles),
            'The app controls diverged from the TouchAI Settings primitives: ' +
                JSON.stringify({ host: sharedControlStyles, app: appControlStyles })
        );
        fs.writeFileSync(
            path.join(screenshotRoot, 'shared-controls.json'),
            JSON.stringify({ host: sharedControlStyles, app: appControlStyles }, null, 2)
        );
        assertVisible(
            (await $('#parameters').getText()) === 'CNY 1000 / 360',
            'Fixed parameters were not preserved.'
        );
        await $('input[aria-label="Conversation form"]').setValue('retained-after-publication');
        await browser.keys('Tab');
        assertVisible(
            await $('#publish').isFocused(),
            'Keyboard navigation did not reach the shared button.'
        );
        await browser.keys('Enter');
        await browser.waitUntil(async () => (await $('#published').getText()) === 'Published');
        await browser.switchFrame(null);
        await browser.waitUntil(async () =>
            (await $('body').getText()).includes('Published CNY 1000 / 360')
        );
        await browser.switchFrame(frame);
        assertVisible(
            (await $('input[aria-label="Conversation form"]').getValue()) ===
                'retained-after-publication',
            'Result publication replaced the current app.'
        );
        await browser.switchFrame(null);
        await browser.saveScreenshot(
            path.join(runtimeRoot, 'miniapps', 'conversation-published.png')
        );
        await conversation.$('[data-testid="miniapp-close"]').click();
        await conversation.$('[data-testid="miniapp-continue"]').click();
        const reopened = await conversation.$('iframe');
        await reopened.waitForDisplayed();
        await browser.switchFrame(reopened);
        await browser.waitUntil(async () => (await $('#status').getText()) === 'Saved 1');
        assertVisible(
            (await $('#parameters').getText()) === 'CNY 1000 / 360',
            'Reopening changed fixed parameters.'
        );
        await browser.switchFrame(null);
        await conversation.$('[data-testid="miniapp-close"]').click();
    });

    it('user given an open application when scrolling and becoming idle then sees the shared scrollbar without shifting its content', async () => {
        const conversation = await waitForTestIdDisplayed('miniapp-conversation');
        await conversation.$('[data-testid="miniapp-continue"]').click();
        const frame = await conversation.$('iframe');
        await frame.waitForDisplayed();
        await browser.switchFrame(frame);
        try {
            await browser.waitUntil(async () => (await $('#status').getText()) === 'Saved 1');
            const initial = await browser.execute(() => {
                const root = document.createElement('section');
                root.id = 'scrollbar-acceptance';
                root.style.cssText = 'height:100px;overflow:auto';
                const content = document.createElement('p');
                content.style.height = '300px';
                content.textContent = 'Retained scroll content';
                root.append(content);
                document.body.append(root);
                return {
                    width: root.clientWidth,
                    thumb: getComputedStyle(root, '::-webkit-scrollbar-thumb').backgroundColor,
                };
            });
            assertVisible(initial.thumb === 'rgba(0, 0, 0, 0)', 'An idle scrollbar was visible.');
            const active = await browser.execute(async () => {
                const root = document.querySelector('#scrollbar-acceptance');
                await new Promise((resolve) => {
                    root.addEventListener('scroll', resolve, { once: true });
                    root.scrollTo(0, 50);
                });
                return {
                    width: root.clientWidth,
                    top: root.scrollTop,
                    thumb: getComputedStyle(root, '::-webkit-scrollbar-thumb').backgroundColor,
                };
            });
            assertVisible(
                active.top === 50 && active.thumb !== 'rgba(0, 0, 0, 0)',
                'Scrolling did not reveal the shared scrollbar.'
            );
            await browser.waitUntil(() =>
                browser.execute(
                    () =>
                        getComputedStyle(
                            document.querySelector('#scrollbar-acceptance'),
                            '::-webkit-scrollbar-thumb'
                        ).backgroundColor === 'rgba(0, 0, 0, 0)'
                )
            );
            const settled = await browser.execute(() => ({
                width: document.querySelector('#scrollbar-acceptance').clientWidth,
                top: document.querySelector('#scrollbar-acceptance').scrollTop,
            }));
            assertVisible(
                initial.width === active.width &&
                    active.width === settled.width &&
                    settled.top === 50,
                'Scrollbar visibility moved or resized the content.'
            );
            fs.writeFileSync(
                path.join(screenshotRoot, 'shared-scrollbars.json'),
                JSON.stringify({ initial, active, settled }, null, 2)
            );
        } finally {
            await browser.switchFrame(null);
            await conversation.$('[data-testid="miniapp-close"]').click();
        }
    });

    it('user given an installed tool with saved state when importing an update and rolling back then retains its identity and original instance data', async () => {
        await browser.switchToWindow(settingsHandle);
        const card = await $(
            `//section[@data-testid="miniapp-installed-card"][.//h3[normalize-space(.)="${appName}"]]`
        );
        const declaration = { ...manifest, version: '1.1.0' };
        await updatePackage(
            card,
            declaration,
            source.replace(
                'const theme=value=>',
                "const revision=document.createElement('p');revision.textContent='Updated revision';document.body.appendChild(revision);const theme=value=>"
            )
        );
        assertVisible(
            (await $$('[data-testid="miniapp-installed-card"]')).length === 2,
            'Updating created a duplicate installed application.'
        );
        await card.$('[data-testid="miniapp-enable"]').click();
        await card.$('[data-testid="miniapp-enable-confirm"]').click();
        await card.$('[data-testid="miniapp-enable-confirm"]').waitForExist({ reverse: true });
        await browser.switchToWindow(mainHandle);
        await callE2eBridge('clearSessionToIdle');
        await launchToolFromSearch();
        nativeTool(0, ['-ExpectedContent', 'Updated revision']);
        await browser.switchToWindow(settingsHandle);
        await card.$('[role="combobox"][aria-label="Select retained version"]').click();
        await $('//*[@role="option"][contains(.,"1.0.0")]').click();
        await card.$('[data-testid="miniapp-rollback"]').click();
        await browser.waitUntil(async () =>
            (await card.$('div > span').getText()).includes('1.0.0')
        );
        await browser.saveScreenshot(path.join(screenshotRoot, 'native-rollback.png'));
        await browser.switchToWindow(mainHandle);
        await launchToolFromSearch();
        nativeTool(2);
    });

    it('user given installed revisions and a saved conversation when exporting from Data Management then receives their code state and history in one backup', async () => {
        await browser.switchToWindow(settingsHandle);
        await (await waitForTestIdDisplayed('settings-nav-data-management')).click();
        const backupRoot = fs.mkdtempSync(
            path.join(process.env.TOUCHAI_TEST_TEMP ?? os.tmpdir(), 'miniapp-backup-')
        );
        const backupPath = path.join(backupRoot, 'acceptance.touchai');
        const exportButton = await $('[data-settings-search-target="export-settings"] button');
        await exportButton.waitForEnabled();
        await exportButton.click();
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
                path.join(screenshotRoot, 'backup.png'),
                '-DialogTitle',
                'Export data backup',
                '-SelectedFilePath',
                backupPath,
            ],
            { encoding: 'utf8', windowsHide: true, timeout: 60000 }
        );
        await browser.waitUntil(async () =>
            (await $('body').getText()).includes('Database exported:')
        );
        const report = execFileSync(
            'powershell.exe',
            [
                '-NoProfile',
                '-NonInteractive',
                '-File',
                fileURLToPath(new URL('../support/verify-miniapp-backup.ps1', import.meta.url)),
                '-BackupPath',
                backupPath,
            ],
            { encoding: 'utf8', windowsHide: true, timeout: 15000 }
        );
        assertVisible(JSON.parse(report).complete, 'The native backup was incomplete.');
        exportedBackupPath = backupPath;
        fs.writeFileSync(
            path.join(screenshotRoot, 'backup-fixture.json'),
            JSON.stringify({ backupPath }),
            'utf8'
        );
        await browser.saveScreenshot(path.join(screenshotRoot, 'native-backup-exported.png'));
    });

    it('user given an installed tool when opening a widget and selecting a conversation then both surfaces start with independent state', async () => {
        await browser.switchToWindow(mainHandle);
        await callE2eBridge('clearSessionToIdle');
        await launchToolFromSearch();
        nativeTool(
            3,
            [
                '-KeepOpen',
                '-SkipIncrement',
                '-ExpectedMode',
                'standalone_tool',
                '-OpenSurface',
                'desktop_widget',
                '-WaitForSurface',
            ],
            false
        );
        nativeTool(0, ['-SkipIncrement', '-ExpectedMode', 'desktop_widget'], false);
        nativeTool(
            3,
            [
                '-KeepOpen',
                '-SkipIncrement',
                '-ExpectedMode',
                'standalone_tool',
                '-OpenSurface',
                'conversation_app',
            ],
            false
        );
        const review = await waitForTestIdDisplayed('miniapp-launch-review');
        const choose = await review.$('[role="combobox"][aria-label="Choose conversation"]');
        await choose.waitForDisplayed();
        await choose.click();
        await $('//*[@role="option"][contains(.,"Miniapp conversation acceptance 229")]').click();
        await review.$('button=Insert into conversation').click();
        await review.waitForExist({ reverse: true });
        nativeTool(
            3,
            [
                '-SkipIncrement',
                '-ExpectedMode',
                'standalone_tool',
                '-ExpectedContent',
                'Opened conversation_app',
            ],
            false
        );
        await browser.execute(() => window.__TAURI_INTERNALS__.invoke('show_search_window'));
        await callE2eBridge('setSearchQuery', '');
        const searchEditor = await $('[data-testid="search-editor-host"] .ProseMirror');
        await searchEditor.click();
        await browser.keys(['Control', 'h']);
        await browser.keys(['NULL']);
        const history = await $(
            '//button[contains(@class,"history-session-row")][contains(.,"Miniapp conversation acceptance 229")]'
        );
        await history.waitForDisplayed();
        await history.click();
        await browser.waitUntil(
            async () => (await $$('[data-testid="miniapp-conversation"]')).length === 2,
            {
                timeoutMsg: 'The selected history did not finish loading both Miniapp references.',
            }
        );
        const apps = await $$('[data-testid="miniapp-conversation"]');
        assertVisible(
            apps.length === 2,
            'Cross-surface insertion did not retain both conversation applications.'
        );
        const inserted = apps[apps.length - 1];
        await inserted.$('[data-testid="miniapp-continue"]').click();
        const frame = await inserted.$('iframe');
        await frame.waitForDisplayed();
        await browser.switchFrame(frame);
        await browser.waitUntil(async () => (await $('#status').getText()) === 'Saved 0');
        assertVisible(
            (await $('#mode').getText()) === 'Mode conversation_app',
            'The handoff opened the wrong registered mode.'
        );
        await browser.switchFrame(null);
        await browser.saveScreenshot(path.join(screenshotRoot, 'native-surface-conversation.png'));
        await inserted.$('[data-testid="miniapp-close"]').click();
    });

    async function query(sql, params = []) {
        return browser.execute(
            (request) => window.__TAURI_INTERNALS__.invoke('database_query', { request }),
            { sql, params, method: 'all' }
        );
    }

    function confirmAi(prompt, allow) {
        const report = execFileSync(
            'powershell.exe',
            [
                '-NoProfile',
                '-NonInteractive',
                '-File',
                fileURLToPath(new URL('../support/native-miniapp-tool.ps1', import.meta.url)),
                '-ApplicationPath',
                resolveE2eAppBinaryPath(process.env.TOUCHAI_CARGO_TARGET_DIR),
                '-ScreenshotPath',
                path.join(screenshotRoot, `native-ai-${allow ? 'approved' : 'denied'}.png`),
                '-DialogTitle',
                `TouchAI · ${appName}`,
                '-ConfirmationButton',
                allow ? 'Allow this request' : 'Cancel',
                '-ExpectedPrompt',
                prompt,
                '-ExpectedModel',
                'Miniapp model 229',
                '-ForbiddenText',
                miniappModelCredential,
            ],
            { encoding: 'utf8', windowsHide: true, timeout: 60000 }
        );
        assertVisible(JSON.parse(report).completed, 'The native AI review was not completed.');
    }

    it('user given a configured model when declining the native AI review then receives a denial without starting a task', async () => {
        await browser.switchToWindow(mainHandle);
        model = await startMiniappModel();
        const provider = await query(
            'INSERT INTO providers (name, driver, api_endpoint, api_key, logo) VALUES (?, ?, ?, ?, ?) RETURNING id',
            [
                'Miniapp provider 229',
                'openai-compatible',
                model.endpoint,
                miniappModelCredential,
                'test',
            ]
        );
        await query('UPDATE models SET is_default = 0');
        await query(
            'INSERT INTO models (provider_id, name, model_id, is_default, tool_call) VALUES (?, ?, ?, 1, 1)',
            [provider.rows[0].id, 'Miniapp model 229', 'miniapp-model-229']
        );
        const configured = await query(
            'UPDATE built_in_tools SET config_json = ? WHERE tool_id = ? RETURNING id',
            [JSON.stringify({ approvalMode: 'always' }), 'bash']
        );
        assertVisible(
            configured.rows.length === 1,
            'The isolated tool approval policy was not configured.'
        );
        await callE2eBridge('clearSessionToIdle');
        await launchToolFromSearch();
        nativeTool(3, ['-KeepOpen', '-SkipIncrement', '-ClickButton', 'Request AI answer'], false);
        confirmAi(miniappAnswerPrompt, false);
        nativeTool(3, ['-KeepOpen', '-SkipIncrement', '-ExpectedContent', 'AI AI_DENIED'], false);
        assertVisible(
            model.requests.length === 0,
            'A denied Miniapp request reached the provider.'
        );
        assertVisible(
            (await query('SELECT count(*) AS n FROM session_turns')).rows[0].n === 0,
            'A denied request created a task.'
        );
    });

    it('user given an approved AI request when separately approving its tool then receives only the final answer and retains the source form', async () => {
        await callE2eBridge('setSearchQuery', 'unsent-miniapp-editor-229');
        nativeTool(
            3,
            [
                '-KeepOpen',
                '-SkipIncrement',
                '-SetInput',
                'retained-during-ai',
                '-ClickButton',
                'Request AI answer',
            ],
            false
        );
        confirmAi(miniappAnswerPrompt, true);
        await browser.waitUntil(() => model.requests.length === 1);
        assertVisible(
            (await $('[data-testid="search-editor-host"] .ProseMirror').getText()).includes(
                'unsent-miniapp-editor-229'
            ),
            'The AI request cleared the current editor.'
        );
        await browser.execute(() => window.__TAURI_INTERNALS__.invoke('show_search_window'));
        await callE2eBridge('setSearchQuery', '');
        await $('[data-testid="search-editor-host"] .ProseMirror').click();
        await browser.keys(['Control', 'h']);
        await browser.keys(['NULL']);
        const history = await $(
            `//button[contains(@class,"history-session-row")][contains(.,"${miniappAnswerPrompt}")]`
        );
        await history.waitForDisplayed();
        await history.click();
        const approval = await waitForTestIdDisplayed('ask-user-panel');
        assertVisible(
            (await approval.getText()).includes(miniappToolCommand),
            'The task did not show its separate command approval.'
        );
        const approve = await approval.$('[role="radio"][data-proximity-index="0"]');
        await approve.waitForEnabled();
        await browser.saveScreenshot(path.join(screenshotRoot, 'native-ai-tool-approval.png'));
        await approve.click();
        await browser.waitUntil(() => model.requests.length === 2 || model.failures.length > 0);
        assertVisible(
            model.failures.length === 0,
            'The real task did not complete the fixture tool exchange.'
        );
        nativeTool(
            3,
            [
                '-KeepOpen',
                '-SkipIncrement',
                '-ExpectedContent',
                'AI Final answer 229',
                '-ExpectedInput',
                'retained-during-ai',
            ],
            false
        );
        const turns = await query('SELECT status, execution_mode FROM session_turns');
        assertVisible(
            turns.rows.length === 1 &&
                turns.rows[0].status === 'completed' &&
                turns.rows[0].execution_mode === 'background',
            'The AI answer did not finish its durable background task.'
        );
        const tool = await query(
            "SELECT data FROM message_parts WHERE type='tool_call' AND tool_call_id=?",
            ['miniapp-tool-229']
        );
        assertVisible(
            tool.rows.length === 1 && JSON.parse(tool.rows[0].data).approval_state === 'approved',
            'The tool was not approved through the normal task path.'
        );
        assertVisible(
            !JSON.stringify(model.requests).includes('Published CNY 1000 / 360'),
            'The model inherited the source conversation.'
        );
    });

    it('user given an approved AI request waiting on its provider when cancelling in the Miniapp then closes the connection and records a cancelled task', async () => {
        nativeTool(
            3,
            ['-KeepOpen', '-SkipIncrement', '-ClickButton', 'Request AI cancellation'],
            false
        );
        confirmAi(miniappCancelPrompt, true);
        await browser.waitUntil(() => model.requests.length === 3);
        nativeTool(3, ['-KeepOpen', '-SkipIncrement', '-ClickButton', 'Cancel AI'], false);
        nativeTool(
            3,
            [
                '-KeepOpen',
                '-SkipIncrement',
                '-ExpectedContent',
                'AI AI_CANCELLED',
                '-ExpectedInput',
                'retained-during-ai',
            ],
            false
        );
        await browser.waitUntil(() => model.cancellationObserved, {
            timeoutMsg: 'The cancelled provider connection remained open.',
        });
        await browser.waitUntil(
            async () =>
                (await query("SELECT count(*) AS n FROM session_turns WHERE status='cancelled'"))
                    .rows[0].n === 1
        );
        assertVisible(
            model.failures.length === 0 && model.requests.length === 3,
            'Cancellation retried or failed the provider exchange.'
        );
        nativeTool(3, ['-SkipIncrement', '-ExpectedContent', 'AI AI_CANCELLED'], false);
    });

    it('user given newer local instances and tasks when importing an older bundle then sees the conflict and retains current data', async () => {
        await browser.switchToWindow(settingsHandle);
        await (await waitForTestIdDisplayed('settings-nav-data-management')).click();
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
                path.join(screenshotRoot, 'native-restore-conflict-dialog.png'),
                '-DialogTitle',
                'Import data backup',
                '-SelectedFilePath',
                exportedBackupPath,
            ],
            { encoding: 'utf8', windowsHide: true, timeout: 60000 }
        );
        await browser.waitUntil(async () =>
            (await $('body').getText()).includes('Existing Miniapp data differs from this backup')
        );
        assertVisible(
            (await query('SELECT count(*) AS n FROM session_turns')).rows[0].n === 2,
            'Conflicting restore removed newer tasks.'
        );
        assertVisible(
            (
                await query('SELECT count(*) AS n FROM models WHERE model_id = ?', [
                    'miniapp-model-229',
                ])
            ).rows[0].n === 1,
            'Conflicting restore changed model configuration.'
        );
        await browser.saveScreenshot(path.join(screenshotRoot, 'native-restore-conflict.png'));
        await browser.switchToWindow(mainHandle);
        await callE2eBridge('clearSessionToIdle');
        // Opening the approved task selected its model. Clear that selection through
        // the normal keyboard action before returning to non-model search.
        await browser.execute(() => window.__TAURI_INTERNALS__.invoke('show_search_window'));
        await callE2eBridge('setSearchQuery', '');
        await $('[data-testid="search-editor-host"] .ProseMirror').click();
        await browser.keys('Backspace');
        await launchToolFromSearch();
        nativeTool(3, ['-SkipIncrement'], false);
    });
});
