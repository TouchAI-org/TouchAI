import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = fileURLToPath(new URL('../..', import.meta.url)).replaceAll('\\', '/');
process.chdir(root);
const require = createRequire(`${root}/package.json`);
const { build } = await import(pathToFileURL(require.resolve('vite')).href);
const { default: vue } = await import(pathToFileURL(require.resolve('@vitejs/plugin-vue')).href);
const { default: tailwind } = await import(
    pathToFileURL(require.resolve('@tailwindcss/vite')).href
);
const { default: icons } = await import(pathToFileURL(require.resolve('unplugin-icons/vite')).href);
const { chromium } = require('@playwright/test');
const fixture = (
    await readFile(new URL('./settingsPanels.vue.tpl', import.meta.url), 'utf8')
).replaceAll('../../src', `${root}/src`);
const modules = {
    'settings-panels:entry': `import{createApp}from'vue';import{createPinia}from'pinia';import App from'settings-panels:fixture.vue';import '${root}/src/styles/tailwind.css';createApp(App).use(createPinia()).mount('#app');`,
    'settings-panels:fixture.vue': fixture,
};
const result = await build({
    root,
    configFile: false,
    logLevel: 'warn',
    define: { 'process.env.NODE_ENV': '"production"' },
    plugins: [
        {
            name: 'settings-panels-fixture',
            resolveId: (id) =>
                id.endsWith('settings-panels:entry')
                    ? 'settings-panels:entry'
                    : id.startsWith('settings-panels:')
                      ? id
                      : null,
            load: (id) => modules[id] ?? null,
        },
        icons({ compiler: 'vue3' }),
        tailwind(),
        vue(),
    ],
    resolve: {
        dedupe: ['vue', 'pinia'],
        alias: {
            '@': `${root}/src`,
            '@components': `${root}/src/components`,
            '@composables': `${root}/src/composables`,
            '@assets': `${root}/src/assets`,
            '@product-config': `${root}/product.json`,
        },
    },
    build: {
        write: false,
        minify: false,
        lib: { entry: 'settings-panels:entry', name: 'SettingsPanels', formats: ['iife'] },
    },
});
const output = (Array.isArray(result) ? result[0] : result).output;
const bundle = output.find((file) => file.type === 'chunk').code;
const css = output
    .filter((file) => file.type === 'asset' && file.fileName.endsWith('.css'))
    .map((file) => file.source)
    .join('\n');
const html = `<meta charset="UTF-8"><style>${css}</style><div id="app"></div><script>${bundle.replaceAll('</script', '<\\/script')}</script>`;
if (process.env.TOUCHAI_LAYOUT_OUTPUT) {
    await writeFile(`${process.env.TOUCHAI_LAYOUT_OUTPUT}/settings-panels.html`, html);
}
const browser = await chromium.launch({
    channel: process.platform === 'win32' ? 'msedge' : undefined,
    headless: true,
    ignoreDefaultArgs: ['--hide-scrollbars'],
});
try {
    for (const width of [920, 1120]) {
        await test(`user given settings at ${width}px when focusing navigation then keeps the selected fill and visible keyboard feedback`, async () => {
            const page = await browser.newPage({
                viewport: { width, height: 700 },
                reducedMotion: 'reduce',
            });
            try {
                await page.setContent(html);
                const current = page.getByTestId('settings-nav-general');
                await current.click();
                const background = await current.evaluate(
                    (el) => getComputedStyle(el).backgroundColor
                );
                await page.keyboard.press('Tab');
                await page.keyboard.press('Shift+Tab');
                const focused = await current.evaluate((el) => ({
                    keyboard: el.matches(':focus-visible'),
                    fill: getComputedStyle(el).backgroundColor,
                    overlay: getComputedStyle(el).backgroundImage,
                    feedback: getComputedStyle(el.querySelector('.settings-sidebar-nav-label'))
                        .textDecorationLine,
                }));
                assert.equal(focused.keyboard, true);
                assert.equal(focused.fill, background);
                assert.equal(
                    focused.overlay,
                    'none',
                    'Keyboard focus must not darken the selected row'
                );
                assert.equal(focused.feedback, 'underline');
            } finally {
                await page.close();
            }
        });
        await test(`user given a collapsed sidebar at ${width}px when focusing a navigation icon then sees an underline without a darker fill`, async () => {
            const page = await browser.newPage({
                viewport: { width, height: 700 },
                reducedMotion: 'reduce',
            });
            try {
                await page.setContent(html);
                await page.getByTestId('settings-sidebar-resizer').click();
                await page
                    .locator('[data-testid="settings-sidebar"][data-collapsed="true"]')
                    .waitFor();
                const current = page.getByTestId('settings-nav-general');
                await current.click();
                const background = await current.evaluate(
                    (el) => getComputedStyle(el).backgroundColor
                );
                await page.keyboard.press('Tab');
                await page.keyboard.press('Shift+Tab');
                const focused = await current.evaluate((el) => {
                    const underline = getComputedStyle(el, '::after');
                    return {
                        keyboard: el.matches(':focus-visible'),
                        fill: getComputedStyle(el).backgroundColor,
                        overlay: getComputedStyle(el).backgroundImage,
                        content: underline.content,
                        width: parseFloat(underline.width),
                        border: underline.borderBottomStyle,
                    };
                });
                assert.equal(focused.keyboard, true);
                assert.equal(focused.fill, background);
                assert.equal(focused.overlay, 'none');
                assert.notEqual(focused.content, 'none');
                assert.ok(focused.width > 0);
                assert.equal(focused.border, 'solid');
            } finally {
                await page.close();
            }
        });
        await test(`user given a scrolling provider list at ${width}px when filtering then keeps equal edges and aligned controls`, async () => {
            const page = await browser.newPage({
                viewport: { width, height: 700 },
                reducedMotion: 'reduce',
            });
            try {
                await page.setContent(html);
                const panel = page.getByTestId('settings-ai-services-panel');
                const edges = () =>
                    panel.evaluate((el) => {
                        const bounds = el.getBoundingClientRect();
                        const row = el.querySelector('.provider-card').getBoundingClientRect();
                        const input = el.querySelector('input').getBoundingClientRect();
                        const refresh = el
                            .querySelector('[data-settings-search-target="model-database"]')
                            .getBoundingClientRect();
                        return {
                            left: row.left - bounds.left,
                            right:
                                bounds.right -
                                row.right -
                                parseFloat(getComputedStyle(el).borderRightWidth),
                            input: input.left - row.left,
                            refresh: refresh.right - row.right,
                            width: row.width,
                        };
                    });
                const before = await edges();
                assert.ok(Math.abs(before.left - before.right) <= 1, JSON.stringify(before));
                assert.equal(before.input, 0);
                assert.equal(before.refresh, 0);
                await panel.getByRole('textbox').fill('OpenAI');
                assert.equal(await panel.locator('.provider-card').count(), 1);
                assert.deepEqual(await edges(), before);
            } finally {
                await page.close();
            }
        });
    }
} finally {
    await browser.close();
}
