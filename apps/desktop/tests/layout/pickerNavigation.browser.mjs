import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { FONT_EXPECTED_SHA256, sha256OfFile } from '../../e2e-tests/e2e-font.js';

// Given a long model/topic list, holding an arrow key must keep the current row
// fully highlighted and visible at the next paint, even beneath a parked pointer.
const root = fileURLToPath(new URL('../..', import.meta.url)).replaceAll('\\', '/');
const outputDirectory = process.env.TOUCHAI_LAYOUT_OUTPUT;
assert.ok(outputDirectory, 'Set TOUCHAI_LAYOUT_OUTPUT to an external scratch directory');
await mkdir(outputDirectory, { recursive: true });
const fontPath = process.env.TOUCHAI_LAYOUT_FONT;
assert.ok(fontPath, 'Set TOUCHAI_LAYOUT_FONT to the verified product font');
assert.equal(sha256OfFile(fontPath), FONT_EXPECTED_SHA256);
const font = await readFile(fontPath);
const require = createRequire(`${root}/package.json`);
const { build } = await import(pathToFileURL(require.resolve('vite')).href);
const { default: vue } = await import(pathToFileURL(require.resolve('@vitejs/plugin-vue')).href);
const { default: tailwind } = await import(
    pathToFileURL(require.resolve('@tailwindcss/vite')).href
);
const { default: icons } = await import(pathToFileURL(require.resolve('unplugin-icons/vite')).href);
const { chromium } = require('@playwright/test');
const fixture = `<script setup>
import { nextTick, onMounted, ref } from 'vue';
import ModelPicker from '${root}/src/views/SearchView/components/ModelDropdownPopup/index.vue';
import TopicPicker from '${root}/src/views/SearchView/components/SessionHistoryPopover/index.vue';
const picker = ref(null);
const kind = new URLSearchParams(location.search).get('kind');
const models = {
 activeModelId: 'model-1', activeProviderId: 1, selectedModelId: 'model-1', selectedProviderId: 1, searchQuery: '',
 models: Array.from({length:40}, (_, i) => ({id:i+1,modelId:'model-'+(i+1),name:'Model '+(i+1),providerId:1,providerName:'Provider',reasoning:1,tool_call:1,modalities:null,attachment:0,open_weights:0}))
};
const topics = {activeSessionId:1,searchQuery:'',isLoading:false,sessions:Array.from({length:40},(_,i)=>({
 id:i+1,session_id:'session-'+(i+1),title:'Topic '+(i+1),last_message_preview:i%2?'A longer conversation preview that wraps onto the next line.':'Preview',
 created_at:'2026-05-20 08:00:00',updated_at:'2026-05-20 09:00:00',last_message_at:'2026-05-20 09:00:00',model:'',provider_id:null,message_count:1,
 status_badge_dismissed_turn_id:null,pending_terminal_status:null,pinned_at:null,archived_at:null,displayStatus:null
}))};
window.pickerSelected = null;
window.pickerNextTick = nextTick;
const select = id => { window.pickerSelected = id; };
onMounted(() => picker.value.handleOverlayShown());
</script>
<template><main class="p-6 font-serif text-text-primary bg-background" @keydown="picker.handleKeyDown($event)">
<div class="t-dropdown" data-motion-state="open">
<ModelPicker v-if="kind==='model'" ref="picker" :data="models" :on-model-select="select" />
<TopicPicker v-else ref="picker" :data="topics" :on-session-open="select" />
</div><span id="active-fill" class="bg-row-active"></span></main></template>`;
const modules = {
    'picker:fixture.vue': fixture,
    'picker:log': 'export const log=console;',
    'picker:windows': 'export const useSearchWindowApi=()=>({openSettingsWindow:async()=>{}});',
};
const aliases = {
    '@/app/api/diagnostics': 'picker:log',
    '@/app/api/windows/presentation': 'picker:windows',
};
const entry = `${outputDirectory}/picker-entry.ts`;
await writeFile(
    entry,
    `import{createApp}from'vue';import App from'picker:fixture.vue';import '${root}/src/styles/tailwind.css';createApp(App).mount('#app');`
);
const built = await build({
    root,
    configFile: false,
    logLevel: 'warn',
    define: { 'process.env.NODE_ENV': '"production"' },
    plugins: [
        {
            name: 'picker-navigation-boundary',
            enforce: 'pre',
            resolveId: (id) => aliases[id] ?? (id.startsWith('picker:') ? id : null),
            load: (id) => modules[id] ?? null,
        },
        icons({ compiler: 'vue3' }),
        tailwind(),
        vue(),
    ],
    resolve: {
        dedupe: ['vue'],
        alias: {
            ...aliases,
            '@': `${root}/src`,
            '@components': `${root}/src/components`,
            '@assets': `${root}/src/assets`,
        },
    },
    build: {
        write: false,
        minify: false,
        lib: { entry, name: 'PickerNavigation', formats: ['iife'] },
    },
});
const assets = (Array.isArray(built) ? built[0] : built).output;
const bundle = assets.find((asset) => asset.type === 'chunk').code;
await writeFile(`${outputDirectory}/picker-bundle.js`, bundle);
const css = assets
    .filter((asset) => asset.type === 'asset' && asset.fileName.endsWith('.css'))
    .map((asset) => asset.source)
    .join('\n');
const browser = await chromium.launch({
    channel: process.platform === 'win32' ? 'msedge' : undefined,
    headless: true,
});
const reports = [];
try {
    for (const width of [420, 750]) {
        for (const reducedMotion of ['no-preference', 'reduce']) {
            for (const kind of ['model', 'topic']) {
                const page = await browser.newPage({
                    viewport: { width, height: 600 },
                    reducedMotion,
                });
                const errors = [];
                page.on('pageerror', (error) => errors.push(error.message));
                page.on('console', (message) => {
                    if (message.type() === 'error') errors.push(message.text());
                });
                try {
                    await page.route('https://touchai.test/**', (route) =>
                        route.request().url().endsWith('/font.woff2')
                            ? route.fulfill({ contentType: 'font/woff2', body: font })
                            : route.fulfill({
                                  contentType: 'text/html',
                                  body: `<style>@font-face{font-family:'TouchAI Source Han Serif SC';src:url('/font.woff2') format('woff2');font-weight:200 900}${css}</style><div id="app"></div>`,
                              })
                    );
                    await page.goto(`https://touchai.test/?kind=${kind}`);
                    await page.addScriptTag({ content: bundle });
                    await page.evaluate(async () => {
                        await document.fonts.ready;
                        await Promise.all(document.getAnimations().map((a) => a.finished));
                    });
                    assert.deepEqual(errors, [], 'picker fixture renders without errors');
                    assert.ok(
                        await page.locator('[data-slot="list-row"]').count(),
                        await page.locator('#app').innerHTML()
                    );
                    const firstRow = await page
                        .locator('[data-slot="list-row"]')
                        .first()
                        .boundingBox();
                    await page.mouse.move(
                        firstRow.x + firstRow.width / 2,
                        firstRow.y + firstRow.height / 2
                    );
                    const samples = await page.evaluate(async () => {
                        const frame = () => new Promise(requestAnimationFrame);
                        const input = document.querySelector('input');
                        const rows = [...document.querySelectorAll('[data-slot="list-row"]')];
                        const list = document.querySelector('.popover-scrollport');
                        const expectedFill = getComputedStyle(
                            document.querySelector('#active-fill')
                        ).backgroundColor;
                        const samples = [];
                        let expected = 0;
                        for (const [key, count] of [
                            ['ArrowDown', 24],
                            ['ArrowUp', 12],
                        ]) {
                            for (let index = 0; index < count; index += 1) {
                                const start = performance.now();
                                input.dispatchEvent(
                                    new KeyboardEvent('keydown', {
                                        key,
                                        repeat: index > 0,
                                        bubbles: true,
                                        cancelable: true,
                                    })
                                );
                                expected += key === 'ArrowDown' ? 1 : -1;
                                await window.pickerNextTick();
                                await frame();
                                const active = rows[expected];
                                const rect = active.getBoundingClientRect();
                                const viewport = list.getBoundingClientRect();
                                samples.push({
                                    key,
                                    expected: expected + 1,
                                    state: active.dataset.state,
                                    fill: getComputedStyle(active).backgroundColor,
                                    expectedFill,
                                    visible:
                                        rect.top >= viewport.top - 1 &&
                                        rect.bottom <= viewport.bottom + 1,
                                    fadedRows: rows.filter(
                                        (row, i) =>
                                            i !== 0 &&
                                            i !== expected &&
                                            getComputedStyle(row).backgroundColor !==
                                                'rgba(0, 0, 0, 0)'
                                    ).length,
                                    elapsed: performance.now() - start,
                                });
                                // Exercise OS-style repeat while CSS feedback would still be in flight.
                                await new Promise((resolve) => setTimeout(resolve, 16));
                            }
                        }
                        input.dispatchEvent(
                            new KeyboardEvent('keydown', {
                                key: 'Enter',
                                bubbles: true,
                                cancelable: true,
                            })
                        );
                        await window.pickerNextTick();
                        return samples;
                    });
                    const name = `${kind}-${width}-${reducedMotion}`;
                    await page.screenshot({ path: `${outputDirectory}/${name}.png` });
                    reports.push({
                        name,
                        selected: await page.evaluate(() => window.pickerSelected),
                        samples,
                    });
                } finally {
                    await page.close();
                }
            }
        }
    }
} finally {
    await browser.close();
    await writeFile(`${outputDirectory}/picker-navigation.json`, JSON.stringify(reports, null, 2));
}
for (const { name, samples, selected } of reports) {
    assert.equal(selected, 13, `${name}: Enter opens the row reached by the held keys`);
    for (const sample of samples) {
        assert.equal(
            sample.state,
            'active',
            `${name}: row ${sample.expected} retains keyboard highlight`
        );
        assert.equal(
            sample.fill,
            sample.expectedFill,
            `${name}: row ${sample.expected} is fully highlighted at the next paint`
        );
        assert.equal(
            sample.visible,
            true,
            `${name}: row ${sample.expected} is visible at the next paint`
        );
        assert.equal(sample.fadedRows, 0, `${name}: old highlights do not trail the current row`);
    }
}
console.log(
    `Passed ${reports.length} picker scenarios (${reports.reduce((sum, r) => sum + r.samples.length, 0)} repeated-key paints).`
);
