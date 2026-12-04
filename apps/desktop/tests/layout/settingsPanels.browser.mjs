import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { FONT_EXPECTED_SHA256, sha256OfFile } from '../../e2e-tests/e2e-font.js';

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
const fontPath = process.env.TOUCHAI_LAYOUT_FONT;
assert.ok(fontPath, 'Set TOUCHAI_LAYOUT_FONT to the local product font');
assert.equal(sha256OfFile(fontPath), FONT_EXPECTED_SHA256);
const font = await readFile(fontPath);
const fixture = (
    await readFile(new URL('./settingsPanels.vue.tpl', import.meta.url), 'utf8')
).replaceAll('../../src', `${root}/src`);
const modules = {
    'settings-panels:entry': `import{createApp}from'vue';import{createPinia}from'pinia';import App from'settings-panels:fixture.vue';import '${root}/src/styles/tailwind.css';import{privacyApiKey,DEFAULT_PRIVACY_FILTER_SETTINGS}from'${root}/src/app/api/privacy';const app=createApp(App);app.provide(privacyApiKey, {         getPrivacyFilterSettings: () => DEFAULT_PRIVACY_FILTER_SETTINGS,         getPrivacyFilterModelId: () => '',         getPrivacyFilterFailureAction: () => 'fallback-rules',         getReviewSnapshot: () => ({ generation: 0, annotations: [] }),         subscribeSettings: () => () => {},         subscribeReview: () => () => {},     });app.use(createPinia()).mount('#app');`,
    'settings-panels:fixture.vue': fixture,
    'settings-panels:skills-api': `export const discoverManageableSkills=async()=>Array.from({length:18},(_,i)=>({name:'Skill '+i,path:'/fixture/'+i,directory:'/fixture',description:'Example skill description',scope:'shared'}));export const readSkillContent=async()=>('Example skill content\\n').repeat(100);export const setUserSkillDisabled=async()=>{};export const openUserSkillDirectory=async()=>{};export const deleteUserSkillDirectory=async()=>{};`,
};
const result = await build({
    root,
    configFile: false,
    logLevel: 'warn',
    define: { 'process.env.NODE_ENV': '"production"' },
    plugins: [
        {
            name: 'settings-panels-fixture',
            enforce: 'pre',
            resolveId: (id) =>
                /(?:@|\/src)\/app\/api\/skills\/catalog(?:\.ts)?$/.test(id)
                    ? 'settings-panels:skills-api'
                    : id.endsWith('settings-panels:entry')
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
const html = `<meta charset="UTF-8"><style>@font-face{font-family:'TouchAI Source Han Serif SC';src:url('https://touchai.test/font.woff2') format('woff2');font-weight:200 900}${css}</style><div id="app"></div><script>${bundle.replaceAll('</script', '<\\/script')}</script>`;
async function render(page) {
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.route('https://touchai.test/font.woff2', (route) =>
        route.fulfill({ contentType: 'font/woff2', body: font })
    );
    await page.setContent(html);
    await page.evaluate(() => document.fonts.ready);
    assert.deepEqual(errors, [], 'The settings fixture must render without runtime errors');
}

async function assertWhiteLogoDisc(badge) {
    const screenshot = await badge.screenshot({ scale: 'css' });
    const [rim, corner] = await badge.page().evaluate(async (data) => {
        const image = new Image();
        image.src = `data:image/png;base64,${data}`;
        await image.decode();
        const context = new OffscreenCanvas(image.width, image.height).getContext('2d');
        context.drawImage(image, 0, 0);
        const pixel = (x, y) => Array.from(context.getImageData(x, y, 1, 1).data);
        return [pixel(image.height / 2, 1), pixel(image.height - 1, 0)];
    }, screenshot.toString('base64'));
    // Fractional positions can antialias the outer pixel of the disc.
    const isWhite = ([r, g, b, a]) => Math.min(r, g, b) >= 253 && a === 255;
    assert.ok(isWhite(rim), `Expected a white backing under the logo, got ${rim}`);
    assert.ok(!isWhite(corner), 'The white backing must stay circular as the name expands');
}

if (process.env.TOUCHAI_LAYOUT_OUTPUT) {
    await writeFile(
        `${process.env.TOUCHAI_LAYOUT_OUTPUT}/settings-panels.html`,
        html.replace('https://touchai.test/font.woff2', pathToFileURL(fontPath).href)
    );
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
                await render(page);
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
                await render(page);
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
                await render(page);
                const panel = page.getByTestId('settings-ai-services-panel');
                const edges = () =>
                    panel.evaluate((el) => {
                        const bounds = el.getBoundingClientRect();
                        const row = el.querySelector('.provider-card').getBoundingClientRect();
                        const input = (
                            el.querySelector('[data-slot="search-field"]') ??
                            el.querySelector('input')
                        ).getBoundingClientRect();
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
        await test(`user given a secondary search at ${width}px when focusing then sees a distinct fill without an added bottom stroke`, async () => {
            const page = await browser.newPage({
                viewport: { width, height: 700 },
                reducedMotion: 'reduce',
            });
            try {
                await render(page);
                const panel = page.getByTestId('settings-ai-services-panel');
                const input = panel.getByRole('textbox');
                await page.getByTestId('settings-search-input').waitFor();
                const before = await input.evaluate((el) => {
                    const field = el.closest('[data-slot="search-field"]') ?? el;
                    return {
                        fill: getComputedStyle(field).backgroundColor,
                        panel: getComputedStyle(el.closest('.settings-side-panel')).backgroundColor,
                    };
                });
                assert.notEqual(
                    before.fill,
                    before.panel,
                    'The editor must remain distinguishable from its panel'
                );
                await input.focus();
                const focused = await input.evaluate((el) => ({
                    top: getComputedStyle(el).borderTopColor,
                    bottom: getComputedStyle(el).borderBottomColor,
                    image: getComputedStyle(el).backgroundImage,
                    icon: !!el.closest('[data-slot="search-field"]')?.querySelector('svg'),
                }));
                assert.equal(focused.top, focused.bottom, 'Focusing must not add a bottom stroke');
                assert.equal(focused.image, 'none');
                assert.equal(focused.icon, true);
                if (process.env.TOUCHAI_LAYOUT_OUTPUT)
                    await page.screenshot({
                        path: `${process.env.TOUCHAI_LAYOUT_OUTPUT}/providers-${width}.png`,
                    });
            } finally {
                await page.close();
            }
        });
        await test(`user given skills at ${width}px when filtering a scrolling list then sees aligned controls and symmetric edges`, async () => {
            const page = await browser.newPage({
                viewport: { width, height: 700 },
                reducedMotion: 'reduce',
            });
            try {
                await render(page);
                await page.evaluate(() => {
                    window.settingsFixture.mode.value = 'skills';
                });
                const list = page.getByTestId('settings-skills-list');
                await list.waitFor();
                const measure = () =>
                    list.evaluate((el) => {
                        const bounds = el.getBoundingClientRect();
                        const row = el.querySelector('section > div').getBoundingClientRect();
                        const field = el.parentElement
                            .querySelector('[data-slot="search-field"]')
                            .getBoundingClientRect();
                        return {
                            left: row.left - bounds.left,
                            right: bounds.right - row.right,
                            width: row.width,
                            field: field.left - row.left,
                        };
                    });
                const before = await measure();
                assert.ok(Math.abs(before.left - before.right) <= 1, JSON.stringify(before));
                assert.equal(before.field, 0);
                const search = page.getByRole('textbox', { name: '搜索技能' });
                const colors = await search.evaluate((el) => ({
                    field: getComputedStyle(el.closest('[data-slot="search-field"]'))
                        .backgroundColor,
                    panel: getComputedStyle(el.closest('.settings-side-panel')).backgroundColor,
                }));
                assert.notEqual(colors.field, colors.panel);
                await search.fill('Skill 17');
                assert.deepEqual(await measure(), before);
                const details = await page.getByTestId('settings-skills-content').evaluate((el) => {
                    const box = el.getBoundingClientRect();
                    const content = el.querySelector('pre').getBoundingClientRect();
                    const header =
                        el.previousElementSibling.firstElementChild.getBoundingClientRect();
                    return {
                        left: content.left - box.left,
                        right: box.right - content.right,
                        header: header.left - content.left,
                    };
                });
                assert.ok(Math.abs(details.left - details.right) <= 1, JSON.stringify(details));
                assert.equal(details.header, 0);
                if (process.env.TOUCHAI_LAYOUT_OUTPUT)
                    await page.screenshot({
                        path: `${process.env.TOUCHAI_LAYOUT_OUTPUT}/skills-${width}.png`,
                    });
            } finally {
                await page.close();
            }
        });
        await test(`user given settings sub tabs at ${width}px when content stops overflowing then keeps symmetric edges and one filter row`, async () => {
            const page = await browser.newPage({
                viewport: { width, height: 700 },
                reducedMotion: 'reduce',
            });
            try {
                await render(page);
                await page.evaluate(() => {
                    window.settingsFixture.mode.value = 'tools';
                });
                const panel = page.getByTestId('tool-details');
                const measure = () =>
                    panel.evaluate((el) => {
                        const viewport = el.querySelector('.settings-scrollbar');
                        const box = viewport.getBoundingClientRect();
                        const row = el.querySelector('[data-content-row]').getBoundingClientRect();
                        const filters = el.querySelector('[data-testid="tool-log-filters"]');
                        const search = filters
                            .querySelector('[data-slot="search-field"]')
                            .getBoundingClientRect();
                        const select = filters
                            .querySelector('[role="combobox"]')
                            .getBoundingClientRect();
                        return {
                            left: row.left - box.left,
                            right: box.right - row.right,
                            width: row.width,
                            filterTop: search.top - select.top,
                            overflow: viewport.scrollWidth - viewport.clientWidth,
                        };
                    });
                await panel.waitFor();
                const before = await measure();
                assert.ok(Math.abs(before.left - before.right) <= 1, JSON.stringify(before));
                assert.equal(before.filterTop, 0);
                assert.equal(before.overflow, 0);
                await page.evaluate(() => {
                    window.settingsFixture.overflowing.value = false;
                });
                assert.deepEqual(await measure(), before);
                assert.equal(
                    await panel
                        .locator('.model-group')
                        .evaluate((el) => getComputedStyle(el).borderBottomWidth),
                    '0px'
                );
                await panel.getByRole('combobox').click();
                assert.equal(await page.getByRole('option').count(), 9);
                await page.getByRole('option', { name: '已拒绝', exact: true }).click();
                assert.equal(await panel.getByRole('combobox').innerText(), '已拒绝');
                if (process.env.TOUCHAI_LAYOUT_OUTPUT)
                    await page.screenshot({
                        path: `${process.env.TOUCHAI_LAYOUT_OUTPUT}/logs-${width}.png`,
                    });
            } finally {
                await page.close();
            }
        });
        await test(`user given short and full search lines at ${width}px when hovering the provider then expands into available space and keeps the duration visible`, async () => {
            const page = await browser.newPage({ viewport: { width, height: 700 } });
            try {
                await render(page);
                await page.evaluate(() => {
                    window.settingsFixture.mode.value = 'badge';
                });
                for (const name of ['short', 'long']) {
                    const line = page.locator(`[data-case="${name}"]`);
                    const badge = line.locator('[data-slot="reveal-badge"]');
                    const read = () =>
                        line.evaluate((el) => {
                            const bounds = el.getBoundingClientRect();
                            const badge = el
                                .querySelector('[data-slot="reveal-badge"]')
                                .getBoundingClientRect();
                            const icon = el
                                .querySelector('[data-slot="reveal-badge"] img')
                                .getBoundingClientRect();
                            const summary = el
                                .querySelector('.tool-call-log-content')
                                .getBoundingClientRect();
                            const time = el
                                .querySelector('.tool-call-log-duration')
                                .getBoundingClientRect();
                            const label = el
                                .querySelector('[data-slot="reveal-badge-label"]')
                                .getBoundingClientRect();
                            return {
                                badgeLeft: badge.left,
                                width: badge.width,
                                icon: icon.left - badge.left,
                                summary: summary.width,
                                timeRight: time.right,
                                iconCenterY: icon.top + icon.height / 2,
                                labelCenterY: label.top + label.height / 2,
                                timeCenterY: time.top + time.height / 2,
                                right: bounds.right,
                            };
                        });
                    const before = await read();
                    await assertWhiteLogoDisc(badge);
                    assert.ok(before.width <= 21, JSON.stringify(before));
                    assert.ok(
                        Math.abs(before.iconCenterY - before.timeCenterY) <= 0.5,
                        `The resting provider logo must align with the log line: ${JSON.stringify(before)}`
                    );
                    await badge.hover();
                    await page.waitForFunction(
                        (name) =>
                            document
                                .querySelector(
                                    `[data-case="${name}"] [data-slot="reveal-badge-label"]`
                                )
                                .getBoundingClientRect().width > 40,
                        name
                    );
                    await page.waitForFunction(
                        (name) =>
                            !document
                                .querySelector(
                                    `[data-case="${name}"] [data-slot="reveal-badge-label"]`
                                )
                                .getAnimations()
                                .some((a) => a.playState === 'running'),
                        name
                    );
                    const after = await read();
                    await assertWhiteLogoDisc(badge);
                    assert.ok(after.width > before.width + 40);
                    assert.equal(after.icon, before.icon);
                    assert.ok(Math.abs(after.iconCenterY - after.timeCenterY) <= 0.5);
                    assert.ok(Math.abs(after.labelCenterY - after.timeCenterY) <= 0.5);
                    assert.ok(after.timeRight <= after.right + 1);
                    if (name === 'short') {
                        assert.equal(after.badgeLeft, before.badgeLeft);
                        assert.equal(after.summary, before.summary);
                    } else {
                        assert.ok(after.badgeLeft < before.badgeLeft);
                        assert.ok(after.summary < before.summary);
                        assert.ok(Math.abs(after.timeRight - before.timeRight) < 1);
                    }
                    await page.mouse.move(0, 0);
                    await page.waitForFunction(
                        (name) =>
                            document
                                .querySelector(`[data-case="${name}"] [data-slot="reveal-badge"]`)
                                .getBoundingClientRect().width <= 21,
                        name
                    );
                    const restored = await read();
                    assert.ok(Math.abs(restored.width - before.width) < 1);
                }
                await page.emulateMedia({ reducedMotion: 'reduce' });
                await page.keyboard.press('Tab');
                const keyboardTrigger = page.locator(
                    '[data-case="short"] .web-search-sources__trigger'
                );
                await keyboardTrigger.focus();
                await page.waitForFunction(
                    () =>
                        document
                            .querySelector('[data-case="short"] [data-slot="reveal-badge-label"]')
                            .getBoundingClientRect().width > 40
                );
                assert.equal(
                    await keyboardTrigger.evaluate((el) => el.matches(':focus-visible')),
                    true
                );
                assert.equal(
                    await keyboardTrigger
                        .locator('[data-slot="reveal-badge"]')
                        .getAttribute('data-expanded'),
                    'true'
                );
                await assertWhiteLogoDisc(keyboardTrigger.locator('[data-slot="reveal-badge"]'));
                if (process.env.TOUCHAI_LAYOUT_OUTPUT)
                    await page.screenshot({
                        path: `${process.env.TOUCHAI_LAYOUT_OUTPUT}/provider-badge-${width}.png`,
                    });
            } finally {
                await page.close();
            }
        });
    }
} finally {
    await browser.close();
}
