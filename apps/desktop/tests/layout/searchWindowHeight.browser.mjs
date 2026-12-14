import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

import {
    FONT_EXPECTED_SHA256,
    resolveVerifiedFontFile,
    sha256OfFile,
} from '../../e2e-tests/e2e-font.js';
import { createSearchWindowHeightPlugins } from './searchWindowHeight.vite.mjs';
// Browser layout regression: use the production template, CSS, messages and geometry owner.
// Native IPC and unrelated message renderers are isolated; this is not desktop E2E.
const root = fileURLToPath(new URL('../..', import.meta.url))
    .replaceAll('\\', '/')
    .replace(/\/$/, '');
const base = process.env.TOUCHAI_LAYOUT_OUTPUT;
const outputGrowthOnly = process.argv.includes('--output-growth');
const imageSettingsOnly = process.argv.includes('--image-settings');
assert.ok(base, 'Set TOUCHAI_LAYOUT_OUTPUT to an external scratch directory');
const require = createRequire(`${root}/package.json`);
const { build } = await import(pathToFileURL(require.resolve('vite')).href);
const { chromium, expect } = require('@playwright/test');
const view = await readFile(`${root}/src/views/SearchView/index.vue`, 'utf8');
const template = view.slice(view.indexOf('<template>'));
const surfaceStyle = view.slice(
    view.indexOf('    const searchSurfaceStyle ='),
    view.indexOf('    const pageContentMaxHeight =')
);
const contentMeasurement = view.slice(
    view.indexOf('    function collapsingQuickSearchHeight()'),
    view.indexOf('    function cancelSessionExpansion()')
);
const contentStyles = view.slice(
    view.indexOf('    const pageContentMaxHeight ='),
    view.indexOf('    const {\n        startDragging:')
);
const fixtureSource = await readFile(
    new URL('./searchWindowHeight.vue.tpl', import.meta.url),
    'utf8'
);
const fixture =
    fixtureSource
        .replaceAll('../../src', root + '/src')
        .replace('/* __SURFACE_STYLE__ */', surfaceStyle)
        .replace(
            '/* __CONVERSATION_RESIZE__ */',
            view.slice(
                view.indexOf('    function handleConversationContentResize()'),
                view.indexOf('    function handleSkillInputActiveChange(')
            )
        )
        .replace('/* __CONTENT_STYLES__ */', contentStyles)
        .replace('/* __MEASURE_CONTENT__ */', contentMeasurement) + template;

const nativeState = {
    defaults: { width: 750, height: 60 },
    currentWidth: 750,
    currentHeight: 60,
    heightMode: 'auto',
    monitorHost: true,
};
await writeFile(
    `${base}/probe-entry.ts`,
    "import {createApp} from 'vue';import {createPinia} from 'pinia';import App from 'probe:fixture.vue';import '" +
        root +
        "/src/styles/tailwind.css';const app=createApp(App);app.use(createPinia());app.mount('#probe');"
);
const modules = {
    'probe:fixture.vue': fixture,
    'probe:quicksearch': `import{defineComponent,h}from'vue';export default defineComponent({setup(_,{expose}){expose({getContentHeight:()=>520});return()=>h('div',{style:{height:'520px'}},'Search results')}});`,
    'probe:searchbar': `import{defineComponent,h}from'vue';export default defineComponent({props:{conversation:Boolean},setup(_,{slots}){return()=>[h('div',{'data-testid':'search-bar',style:{height:'60px',background:'var(--color-background-primary)'}},'Input'),slots.results?.({skillPicker:null,selectSkill:()=>{}})]}});`,
    'probe:presentation': `let s=${JSON.stringify(nativeState)};s.currentWidth=s.defaults.width=window.probeWidth;window.commits=[];const noop=async()=>{};const unlisten=async()=>()=>{};const api={outerPosition:async()=>({x:0,y:0}),innerSize:async()=>({width:innerWidth,height:innerHeight}),scaleFactor:async()=>1,onMoved:unlisten,onResized:unlisten,onScaleChanged:unlisten,isMaximized:async()=>false,maximize:noop,unmaximize:noop,currentMonitor:async()=>({workArea:{position:{x:0,y:0},size:{width:1920,height:1000}},scaleFactor:1}),getSearchWindowState:async()=>s,setSearchWindowDefaults:noop,setSearchWindowMinSize:noop,setSearchWindowAllowHeightOverride:noop,resetSearchWindowBounds:async()=>{s.currentHeight=60},commitSearchPanelResize:async p=>{window.commits.push({t:performance.now(),height:p.to.height});if(window.rejectResizes)throw new Error('resize unavailable');await new Promise(r=>setTimeout(r,24));if(p.auto&&p.respectManualOverride!==false&&s.heightMode==='manual_override')return s;return s={...s,currentWidth:p.to.width,currentHeight:p.to.height,heightMode:p.auto?'auto':'manual_override'}},resizeWindowHeight:noop};export const useSearchWindowApi=()=>api;`,
    'probe:analytics': `export const useProductAnalyticsApi=()=>({runResultAction:async(_action,run)=>run()});`,
    'probe:settings': `import{ref}from'vue';const state={outputScrollBehavior:ref('follow_output'),initialize:async()=>{}};export const useSettingsStore=()=>state;`,
    'probe:privacy': `export const usePrivacyStore=()=>({privacyFilterSettings:{enabled:false}});`,
    'probe:log': `export const log=console;`,
    'probe:notification': `export const notify=async()=>{};`,
    'probe:clipboard': `export const writeClipboardText=async()=>{};`,
    'probe:empty': `import{defineComponent,h}from'vue';export default defineComponent({props:['content'],setup(p){return()=>h('div',{style:{whiteSpace:'pre-wrap'}},p.content)}});`,
};
const aliases = {
    '@/app/api/windows/presentation': 'probe:presentation',
    '@/app/api/analytics/product': 'probe:analytics',
    '@/stores/settings': 'probe:settings',
    '@/stores/privacy': 'probe:privacy',
    '@/app/api/diagnostics': 'probe:log',
    '@/app/api/windows/notifications': 'probe:notification',
    '@/app/api/windows/clipboard': 'probe:clipboard',
    '@components/MarkdownContent.vue': 'probe:empty',
    '@components/AppIcon.vue': 'probe:empty',
};
const plugin = {
    name: 'height-probe',
    enforce: 'pre',
    resolveId(source) {
        if (source === `${base}/probe-entry.ts`) return `${base}/probe-entry.ts`;
        if (aliases[source]) return aliases[source];
        if (source.startsWith('probe:')) return source;
        if (/\/(WidgetFrame|ToolApprovalHistoryCard)\.vue$/.test(source)) return 'probe:empty';
    },
    load(id) {
        return modules[id] ?? null;
    },
};
const result = await build({
    configFile: false,
    root,
    define: { 'process.env.NODE_ENV': '"production"' },
    plugins: createSearchWindowHeightPlugins(plugin, root),
    worker: { format: 'es' },
    logLevel: 'warn',
    resolve: {
        dedupe: ['vue', 'motion-v', 'pinia'],
        alias: {
            ...aliases,
            '@': `${root}/src`,
            '@composables': `${root}/src/composables`,
            '@components': `${root}/src/components`,
            '@styles': `${root}/src/styles`,
        },
    },
    build: {
        write: false,
        minify: false,
        lib: { entry: `${base}/probe-entry.ts`, formats: ['es'] },
    },
});
const output = (Array.isArray(result) ? result[0] : result).output;
const entry = output.find((f) => f.type === 'chunk' && f.isEntry);
const chunks = new Map(output.filter((f) => f.type === 'chunk').map((f) => [f.fileName, f.code]));
const css = output
    .filter((f) => f.type === 'asset' && f.fileName.endsWith('.css'))
    .map((f) => f.source)
    .join('\n');
const fontFile =
    process.env.TOUCHAI_LAYOUT_FONT ??
    (await resolveVerifiedFontFile({ cacheDirectory: `${base}/fonts` }));
assert.equal(sha256OfFile(fontFile), FONT_EXPECTED_SHA256);
const font = await readFile(fontFile);
const browser = await chromium.launch({
    channel:
        process.env.TOUCHAI_LAYOUT_BROWSER ?? (process.platform === 'win32' ? 'msedge' : undefined),
    headless: true,
    args: ['--disable-background-timer-throttling'],
});
const results = [];
try {
    for (const { width, viewportHeight } of [
        { width: 420, viewportHeight: 720 },
        { width: 750, viewportHeight: 720 },
        { width: 420, viewportHeight: 1000 },
        { width: 750, viewportHeight: 1000 },
    ]) {
        for (const reducedMotion of ['no-preference', 'reduce']) {
            if (imageSettingsOnly && (viewportHeight !== 720 || reducedMotion !== 'reduce'))
                continue;
            const page = await browser.newPage({
                viewport: { width: width + 96, height: viewportHeight },
                reducedMotion,
            });
            const errors = [];
            page.on('pageerror', (error) => errors.push(error.message));
            await page.addInitScript((width) => {
                window.probeWidth = width;
            }, width);
            await page.route('https://layout.test/bundle/**', (route) => {
                const name = new URL(route.request().url()).pathname.slice('/bundle/'.length);
                const body = chunks.get(name);
                return body === undefined
                    ? route.abort()
                    : route.fulfill({ body, contentType: 'text/javascript' });
            });
            await page.route('https://layout.test/font.woff2', (route) =>
                route.fulfill({
                    body: font,
                    contentType: 'font/woff2',
                    headers: { 'Access-Control-Allow-Origin': '*' },
                })
            );
            await page.route('https://layout.test/', (route) =>
                route.fulfill({ body: '<div id="probe"></div>', contentType: 'text/html' })
            );
            await page.goto('https://layout.test/');
            await page.setContent(
                `<style>${css} @font-face{font-family:'TouchAI Source Han Serif SC';src:url('https://layout.test/font.woff2') format('woff2');font-weight:200 900;}</style><div id="probe"></div>`
            );
            await page.evaluate(() => document.fonts.load('15px "TouchAI Source Han Serif SC"'));
            await page.addScriptTag({
                type: 'module',
                url: `https://layout.test/bundle/${entry.fileName}`,
            });
            assert.deepEqual(errors, [], 'the search window loads before measuring its layout');
            if (imageSettingsOnly) {
                for (const conversation of [false, true]) {
                    if (conversation) await page.evaluate(() => window.probe.start());
                    await page.evaluate(() => window.probe.setImageSettings(true));
                    const panel = page.locator('[data-slot="result-panel"]').filter({
                        has: page.locator('select, [role="radiogroup"]'),
                    });
                    await panel.waitFor({ state: 'visible' });
                    const getBounds = () => {
                        const card = document.querySelector('[data-testid="search-view-card"]');
                        const input = document.querySelector('[data-testid="search-bar"]');
                        const settings = document.querySelector(
                            '[data-slot="result-panel"]:has(select, [role="radiogroup"])'
                        );
                        const [cardBox, inputBox, panelBox] = [card, input, settings].map(
                            (element) => element.getBoundingClientRect()
                        );
                        return {
                            fits:
                                panelBox.top >= cardBox.top - 1 &&
                                Math.max(panelBox.bottom, inputBox.bottom) <= cardBox.bottom + 1,
                            gap: inputBox.top - panelBox.bottom,
                            rows: Array.from(
                                settings.querySelectorAll('select, [role="radiogroup"]'),
                                (control) => control.getBoundingClientRect().top
                            ),
                        };
                    };
                    await expect.poll(() => page.evaluate(getBounds)).toMatchObject({ fits: true });
                    const bounds = await page.evaluate(getBounds);
                    await page.screenshot({
                        path: `${base}/image-settings-${width}-${conversation ? 'conversation' : 'compact'}.png`,
                    });
                    results.push({ width, conversation, ...bounds });
                    if (!conversation) {
                        const count = panel.getByRole('radiogroup').last();
                        await count.getByRole('radio', { checked: true }).focus();
                        await page.keyboard.down('ArrowRight');
                        try {
                            await expect(
                                count.getByRole('radio', { name: '2', exact: true })
                            ).toBeChecked();
                        } finally {
                            await page.keyboard.up('ArrowRight');
                        }
                    }
                    await page.evaluate(() => window.probe.setImageSettings(false));
                }
                assert.deepEqual(errors, [], 'user opens image settings without renderer failures');
                await page.close();
                continue;
            }
            const start = await page.evaluate(() => window.probe.start());
            if (outputGrowthOnly) {
                const growth = await page.evaluate(() => window.probe.outputGrowth());
                results.push({ width, viewportHeight, reducedMotion, growth });
                assert.equal(growth.short.width, width, 'the card uses the requested width');
                assert.deepEqual(
                    growth.shortDone.open,
                    [true],
                    'user keeps the first finished thought open'
                );
                assert.ok(Math.abs(growth.short.height - growth.shortDone.height) <= 1);
                assert.deepEqual(
                    growth.bothDone.open,
                    [true, true],
                    'user keeps both details when only expanded output fills the window'
                );
                assert.ok(growth.tall.height > growth.short.height);
                assert.deepEqual(
                    growth.full.open,
                    [false, false],
                    'user sees finished details fold once the answer fills the window'
                );
                assert.ok(growth.beforeBurst.height < growth.afterBurst.height);
                assert.deepEqual(growth.afterBurst.open, [false]);
                assert.ok(
                    growth.heightAtFold !== null &&
                        Math.abs(growth.heightAtFold - growth.afterBurst.height) <= 1,
                    `user sees the window finish growing before a burst of text folds the thought: ${JSON.stringify(growth)}`
                );
                assert.ok(
                    growth.minimumDuringFold >= growth.full.height - 1 &&
                        Math.abs(growth.bothDone.height - growth.full.height) <= 1,
                    `user keeps the window at its cap throughout folding: ${JSON.stringify(growth)}`
                );
                assert.deepEqual(
                    errors,
                    [],
                    'user streams and folds output without renderer failures'
                );
                await page.close();
                continue;
            }
            await page.keyboard.press('Enter');
            const conversationFocus = await page.evaluate(() => {
                window.probe.focusConversation();
                const viewport = document.activeElement;
                const style = getComputedStyle(viewport);
                const cardStyle = getComputedStyle(
                    document.querySelector('[data-testid="search-view-card"]')
                );
                return {
                    cardBorders: ['Top', 'Right', 'Bottom', 'Left'].map(
                        (side) => cardStyle[`border${side}Width`]
                    ),
                    scrollerFocused: viewport.matches('[data-slot="message-scroller"] section'),
                    boxShadow: style.boxShadow,
                    outlineWidth: style.outlineWidth,
                    outlineColor: style.outlineColor,
                    outlineStyle: style.outlineStyle,
                };
            });
            await page.screenshot({ path: `${base}/height-${width}-${reducedMotion}-loading.png` });
            assert.ok(
                conversationFocus.scrollerFocused,
                'the conversation retains keyboard scrolling'
            );
            assert.deepEqual(
                conversationFocus.cardBorders,
                ['0px', '0px', '0px', '0px'],
                'the main card keeps its original borderless content box'
            );
            assert.equal(
                conversationFocus.boxShadow,
                'none',
                'submitting from the keyboard does not frame the entire conversation with a focus ring'
            );
            assert.ok(
                conversationFocus.outlineWidth === '0px' ||
                    conversationFocus.outlineStyle === 'none' ||
                    conversationFocus.outlineColor === 'rgba(0, 0, 0, 0)',
                'the conversation has no visible outline'
            );
            const cancel = await page.evaluate(() => window.probe.cancel());
            await page.screenshot({
                path: `${base}/height-${width}-${reducedMotion}-cancelled.png`,
            });
            const approval = await page.evaluate(() => window.probe.approval());
            assert.deepEqual(errors, [], 'user opens a conversation without renderer failures');
            assert.ok(
                approval.approvedFromKeyboard,
                'user can answer an approval from the keyboard'
            );
            assert.ok(
                approval.samples.every(
                    (sample) =>
                        sample.cardScroll === 0 && sample.pageScroll === 0 && sample.toolbar >= 0
                ),
                'user receives approval focus with a stable card and visible toolbar'
            );
            assert.ok(
                approval.bounds.belowToolbar >= 0 &&
                    approval.bounds.aboveEditor >= 0 &&
                    Math.abs(approval.bounds.editorBottom) <= 1,
                `user can see a long approval between the toolbar and the full-width editor: ${JSON.stringify(approval.bounds)}`
            );
            const stream = await page.evaluate(() => window.probe.stream());
            if (viewportHeight === 720) {
                results.push({ width, viewportHeight, reducedMotion, approval, errors });
                await page.close();
                continue;
            }
            const reopened = await page.evaluate(() => window.probe.reopen());
            const tallerInput = await page.evaluate(() => window.probe.resizeInput(160));
            const restoredInput = await page.evaluate(() => window.probe.resizeInput(60));
            const handoff = await page.evaluate(() => window.probe.handoff());
            const failedResize = await page.evaluate(() => window.probe.failResize());
            const manual = await page.evaluate(() => window.probe.manual());
            const manualRemeasure = await page.evaluate(() => window.probe.remeasureManual());
            const maximized = await page.evaluate(() => window.probe.maximize());
            const commits = await page.evaluate(() => window.commits);
            const result = {
                width,
                viewportHeight,
                reducedMotion,
                start,
                conversationFocus,
                cancel,
                reopened,
                tallerInput,
                restoredInput,
                handoff,
                failedResize,
                manual,
                manualRemeasure,
                maximized,
                stream,
                approval,
                commits,
                errors,
            };
            results.push(result);
            assert.ok(
                Math.abs(start.card - cancel.card) <= 1,
                'user cancels before the first answer without a height jump'
            );
            assert.ok(
                stream.every((sample) => sample.toolbar >= 0),
                'user keeps the toolbar visible throughout streaming'
            );
            assert.ok(
                stream.every((sample) => Math.abs(sample.input) <= 1),
                'user keeps the input at the card bottom throughout streaming'
            );
            assert.ok(
                Math.abs(reopened.height - start.card) <= 1,
                'user opens a short conversation without inheriting the previous viewport height'
            );
            assert.ok(
                Math.abs(reopened.card - start.card) <= 1,
                'user opens a short conversation and settles at its measured content height'
            );
            assert.ok(
                Math.abs(tallerInput.card - reopened.card - 100) <= 1 &&
                    Math.abs(restoredInput.card - reopened.card) <= 1,
                'user changes an input row height without clipping conversation content'
            );
            assert.ok(
                Math.abs(handoff.height - start.card) <= 1 &&
                    Math.abs(handoff.card - start.card) <= 1,
                'user submits from results without adding the collapsing list to the conversation height'
            );
            assert.equal(
                manual.card,
                850,
                'user keeps a manual size larger than the automatic limit'
            );
            assert.equal(failedResize.first, 1, 'one failed resize does not start a retry loop');
            assert.equal(
                failedResize.later,
                failedResize.first,
                'unchanged content does not retry a failed native resize'
            );
            assert.ok(
                manualRemeasure.every((sample) => Math.abs(sample.card - 850) <= 1),
                'direct remeasurement preserves manual height throughout animation'
            );
            assert.ok(
                maximized.page > 850 && Math.abs(maximized.input) <= 1,
                'user maximizes with the editor at the bottom of the full viewport'
            );
            await page.close();
        }
    }
} finally {
    await browser.close();
    await writeFile(
        `${base}/${imageSettingsOnly ? 'image-settings' : outputGrowthOnly ? 'output-growth' : 'height-layout'}-results.json`,
        JSON.stringify(results, null, 2)
    );
}
if (imageSettingsOnly) {
    assert.equal(results.length, 4);
    for (const result of results) {
        assert.ok(
            result.fits && result.gap >= -1.5 && result.gap <= 2,
            `user opens image settings above the editor inside the card: ${JSON.stringify(result)}`
        );
        assert.equal(result.rows.length, 3);
        assert.ok(
            result.rows.every((top, index) => index === 0 || top > result.rows[index - 1] + 1),
            `user sees a separate row for each image parameter: ${JSON.stringify(result)}`
        );
    }
    console.log(`PASS: ${results.length} compact and conversation image settings layouts`);
} else {
    console.log(
        `PASS: ${results.length} viewport/width/motion combinations; ${outputGrowthOnly ? 'compact conversation output growth and folding' : 'approval bounds, cancellation, streaming and reopen geometry'}`
    );
}
