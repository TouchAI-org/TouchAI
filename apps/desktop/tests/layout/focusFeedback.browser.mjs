import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { FONT_EXPECTED_SHA256, sha256OfFile } from '../../e2e-tests/e2e-font.js';
import { widgetScrollbarsPlugin } from '../../scripts/widget-scrollbars-plugin.ts';

// #804: Given real product controls, pointer/keyboard focus must never draw an
// enclosing outline or ring. Keyboard focus stays visible and controls still work.
const root = fileURLToPath(new URL('../..', import.meta.url)).replaceAll('\\', '/');
process.chdir(root);
const require = createRequire(`${root}/package.json`);
const { build } = await import(pathToFileURL(require.resolve('vite')).href);
const { default: vue } = await import(pathToFileURL(require.resolve('@vitejs/plugin-vue')).href);
const { default: tailwind } = await import(
    pathToFileURL(require.resolve('@tailwindcss/vite')).href
);
const { default: icons } = await import(pathToFileURL(require.resolve('unplugin-icons/vite')).href);
const { chromium, expect } = require('@playwright/test');
const outputDirectory = process.env.TOUCHAI_LAYOUT_OUTPUT;
assert.ok(outputDirectory, 'Set TOUCHAI_LAYOUT_OUTPUT to an existing external scratch location');
await mkdir(outputDirectory, { recursive: true });
const fontPath = process.env.TOUCHAI_LAYOUT_FONT;
assert.ok(fontPath, 'Set TOUCHAI_LAYOUT_FONT to the local product font');
assert.equal(sha256OfFile(fontPath), FONT_EXPECTED_SHA256);
const font = await readFile(fontPath);
const fixture = (
    await readFile(new URL('./focusFeedback.vue.tpl', import.meta.url), 'utf8')
).replaceAll('../../src', `${root}/src`);
const modules = {
    'focus:entry': `import{createApp}from'vue';import App from'focus:fixture.vue';import '${root}/src/styles/tailwind.css';import '${root}/src/components/ui/image-preview/style.css';createApp(App).mount('#app');`,
    'focus:fixture.vue': fixture,
    // The public tool API is the sandbox/network boundary; the renderer and CSS are real.
    'focus:widget-api': `export const SHOW_WIDGET_ALLOWED_RESOURCE_HOSTS=[];export const SHOW_WIDGET_DRAFT_MIN_INTERVAL_MS=80;export const isShowWidgetResourceUrlAllowed=()=>false;`,
};
const entry = `${outputDirectory}/focus-entry.ts`;
await writeFile(entry, modules['focus:entry']);
const result = await build({
    root,
    configFile: false,
    logLevel: 'warn',
    define: { 'process.env.NODE_ENV': '"production"' },
    plugins: [
        {
            name: 'focus-feedback-fixture',
            enforce: 'pre',
            resolveId(id) {
                return id === '@/app/api/tools/widgets'
                    ? 'focus:widget-api'
                    : id.startsWith('focus:')
                      ? id
                      : null;
            },
            load(id) {
                return modules[id] ?? null;
            },
        },
        icons({ compiler: 'vue3' }),
        tailwind(),
        widgetScrollbarsPlugin(),
        vue(),
    ],
    resolve: {
        dedupe: ['vue', 'motion-v'],
        alias: {
            '@': `${root}/src`,
            '@components': `${root}/src/components`,
            '@composables': `${root}/src/composables`,
        },
    },
    build: {
        write: false,
        minify: false,
        lib: { entry, name: 'FocusFeedback', formats: ['iife'] },
    },
});
const output = (Array.isArray(result) ? result[0] : result).output;
const bundle = output.find((file) => file.type === 'chunk').code;
const css = output
    .filter((file) => file.type === 'asset' && file.fileName.endsWith('.css'))
    .map((file) => file.source)
    .join('\n');
const browser = await chromium.launch({
    channel: process.platform === 'win32' ? 'msedge' : undefined,
    headless: true,
});
const reports = [];
const baseline = process.env.TOUCHAI_FOCUS_BASELINE === '1';
function noRing(style, name) {
    assert.ok(
        style.outlineStyle === 'none' || style.outlineWidth === '0px',
        `${name} paints ${style.outlineWidth} ${style.outlineStyle} outline`
    );
    // Retain elevation shadows; reject a visible zero-blur spread used as a ring.
    for (const shadow of style.boxShadow.split(/,(?![^()]*\))/)) {
        if (shadow.includes('rgba(0, 0, 0, 0)')) continue;
        const lengths =
            shadow
                .replace(/rgba?\([^)]*\)/g, '')
                .match(/-?[\d.]+px/g)
                ?.map(parseFloat) ?? [];
        assert.ok(
            !(
                lengths.length >= 4 &&
                lengths[0] === 0 &&
                lengths[1] === 0 &&
                lengths[2] === 0 &&
                lengths[3] > 0
            ),
            `${name} paints a ring: ${shadow}`
        );
    }
}
async function styles(locator) {
    return locator.evaluate(async (el) => {
        // Read the painted focus state, after native/embedded field transitions settle.
        await new Promise(requestAnimationFrame);
        const owner = el.closest('[data-slot="search-field"]') ?? el;
        await Promise.all(
            owner
                .getAnimations({ subtree: true })
                .filter((animation) => animation.effect?.getTiming().iterations !== Infinity)
                .map((animation) => animation.finished.catch(() => {}))
        );
        const s = getComputedStyle(el);
        return {
            outlineStyle: s.outlineStyle,
            outlineWidth: s.outlineWidth,
            boxShadow: s.boxShadow,
            appearance: s.appearance,
            background: s.backgroundColor,
            backgroundImage: s.backgroundImage,
            color: s.color,
            decoration: s.textDecorationLine,
            border: s.borderColor,
            borderTop: s.borderTopColor,
            borderRight: s.borderRightColor,
            borderLeft: s.borderLeftColor,
            borderBottom: s.borderBottomColor,
            labelBackground: el.labels?.[0] ? getComputedStyle(el.labels[0]).backgroundColor : null,
            thumbBackground: el.querySelector('.t-toggle-thumb')
                ? getComputedStyle(el.querySelector('.t-toggle-thumb')).backgroundColor
                : null,
            filter: s.filter,
            imageFilter: el.querySelector('img')
                ? getComputedStyle(el.querySelector('img')).filter
                : null,
            fieldBackground: el.closest('[data-slot="search-field"]')
                ? getComputedStyle(el.closest('[data-slot="search-field"]')).backgroundColor
                : null,
            searchIconColor: el.closest('[data-slot="search-field"]')
                ? getComputedStyle(el.closest('[data-slot="search-field"]').querySelector('svg'))
                      .color
                : null,
        };
    });
}
try {
    for (const width of [420, 750]) {
        await test(`user given product controls at ${width}px when focusing and activating them then sees no enclosing ring and keeps keyboard feedback`, async () => {
            const page = await browser.newPage({
                viewport: { width, height: 1000 },
                reducedMotion: 'reduce',
            });
            page.setDefaultTimeout(15000);
            try {
                await page.route('https://touchai.test/**', (route) =>
                    route.request().url().endsWith('/font.woff2')
                        ? route.fulfill({ contentType: 'font/woff2', body: font })
                        : route.fulfill({
                              contentType: 'text/html',
                              body: `<style>@font-face{font-family:'TouchAI Source Han Serif SC';src:url('/font.woff2') format('woff2');font-weight:200 900}${css}</style><div id="app"></div>`,
                          })
                );
                await page.goto('https://touchai.test/');
                await page.addScriptTag({ content: bundle });
                await page.evaluate(() => document.fonts.ready);
                assert.equal(
                    await page.evaluate(() =>
                        [...document.fonts].some(
                            (face) =>
                                face.family === 'TouchAI Source Han Serif SC' &&
                                face.status === 'loaded'
                        )
                    ),
                    true
                );
                const fileLinks = page.locator('[data-local-files] [data-slot="inline-link"]');
                const fileTypes = [
                    'pdf',
                    'table',
                    'word',
                    'document',
                    'typescript',
                    'javascript',
                    'python',
                    'vue',
                    'rust',
                    'npm',
                    'markdown',
                ];
                await expect(fileLinks).toHaveCount(fileTypes.length);
                for (const [index, type] of fileTypes.entries()) {
                    const icon = fileLinks.nth(index).locator('svg[data-slot="file-icon"]');
                    await expect(icon).toHaveAttribute('data-file-type', type);
                    await expect(icon).toBeVisible();
                    const box = await icon.boundingBox();
                    assert.equal(box.width, 16);
                    assert.equal(box.height, 16);
                    assert.ok(
                        await icon.evaluate((svg) => svg.getBBox().width > 0),
                        `${type} paints its symbol`
                    );
                }
                await page.locator('[data-local-files]').screenshot({
                    path: `${outputDirectory}/local-file-icons-${width}.png`,
                });
                const checkbox = page.locator('[data-case="native-checkbox"]');
                const inkBounds = await page
                    .locator('[data-model-tag] .truncate')
                    .evaluate((label) => {
                        const style = getComputedStyle(label);
                        const context = document.createElement('canvas').getContext('2d');
                        context.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
                        const metrics = context.measureText(label.textContent.trim());
                        const height = label.getBoundingClientRect().height;
                        const baseline =
                            (height -
                                metrics.fontBoundingBoxAscent -
                                metrics.fontBoundingBoxDescent) /
                                2 +
                            metrics.fontBoundingBoxAscent;
                        return {
                            font: style.fontFamily,
                            top: baseline - metrics.actualBoundingBoxAscent,
                            bottom: baseline + metrics.actualBoundingBoxDescent,
                            height,
                        };
                    });
                assert.ok(inkBounds.font.includes('TouchAI Source Han Serif SC'));
                assert.ok(
                    inkBounds.top >= 0 && inkBounds.bottom <= inkBounds.height,
                    JSON.stringify(inkBounds)
                );
                reports.push({ width, name: 'model tag ink bounds', ...inkBounds });
                const tagFontSizes = await page.evaluate(() => {
                    const fontSize = (selector) =>
                        Number.parseFloat(
                            getComputedStyle(document.querySelector(selector)).fontSize
                        );
                    return {
                        skill: fontSize('[data-search-tag-kind="skill"]'),
                        model: fontSize('[data-model-tag] .truncate'),
                    };
                });
                assert.equal(tagFontSizes.skill, tagFontSizes.model);
                assert.equal(tagFontSizes.skill, 16);
                reports.push({ width, name: 'skill tag font size', ...tagFontSizes });
                await page
                    .locator('.search-bar-container')
                    .screenshot({ path: `${outputDirectory}/composer-tags-${width}.png` });
                const editor = page.locator('.tiptap');
                await editor.focus();
                const attachment = page.locator(
                    '[data-attachment-tag] button[data-attachment-content]'
                );
                await attachment.click();
                await expect(page.locator('.pswp[role="dialog"]')).toBeVisible();
                await page.keyboard.press('Escape');
                await expect(page.locator('.pswp[role="dialog"]')).toHaveCount(0);
                await expect(editor).toBeFocused();
                await page.mouse.move(width - 1, 999);
                await expect(attachment.locator('[data-attachment-preview-mark]')).toHaveCSS(
                    'opacity',
                    '0'
                );
                await attachment.focus();
                await page.keyboard.press('Enter');
                await expect(page.locator('.pswp[role="dialog"]')).toBeVisible();
                await page.keyboard.press('Escape');
                await expect(page.locator('.pswp[role="dialog"]')).toHaveCount(0);
                await expect(attachment).toBeFocused();
                await page.keyboard.down('Control');
                const jumpHint = page.locator('[data-jump] [data-slot="shortcut-label"]');
                await expect(jumpHint).toHaveCSS('opacity', '1');
                await expect(jumpHint.locator('kbd')).toHaveText(['Ctrl', 'End']);
                await expect(page.locator('.toolbar-fade-overlay kbd')).toHaveText([
                    'Ctrl',
                    'N',
                    'Ctrl',
                    'H',
                    'F11',
                    'Ctrl',
                    'P',
                ]);
                const toolbarButtons = page.locator('.toolbar-fade-overlay button');
                const innerLeft = await toolbarButtons.nth(1).boundingBox();
                const innerRight = await toolbarButtons.nth(2).boundingBox();
                assert.ok(
                    innerLeft.x + innerLeft.width < innerRight.x,
                    'Separate keycaps must not overlap at compact widths'
                );
                await page
                    .locator('main > section')
                    .first()
                    .screenshot({ path: `${outputDirectory}/shortcut-hints-${width}.png` });
                await page.keyboard.up('Control');
                await expect(jumpHint).toHaveCSS('opacity', '0');
                await checkbox.click();
                noRing(await styles(checkbox), 'clicked checkbox');
                assert.equal(await checkbox.isChecked(), true);
                await page.keyboard.press('Tab');
                await page.keyboard.press('Space');
                assert.equal(
                    await page.locator('[data-case="switch"]').getAttribute('aria-checked'),
                    'true'
                );
                await page.mouse.move(width - 1, 999);
                await page
                    .locator('button[data-attachment-card]')
                    .evaluate((el) => (el.dataset.case = 'image'));
                await page
                    .locator('[data-attachment-kind="files"] > button')
                    .evaluate((el) => (el.dataset.case = 'file-stack'));
                await page
                    .locator('[data-picker="custom"] > button')
                    .evaluate((el) => (el.dataset.case = 'select'));
                await page
                    .locator('[data-picker="searchable"] button')
                    .first()
                    .evaluate((el) => (el.dataset.case = 'searchable-select'));
                for (const [index, locator] of (
                    await page.locator('.ask-user-panel > button').all()
                ).entries())
                    await locator.evaluate((el, i) => (el.dataset.case = `ask-${i}`), index);
                const failures = [];
                for (const locator of await page.locator('[data-case]').all()) {
                    const name = await locator.getAttribute('data-case');
                    await locator.evaluate((el) => el.blur());
                    const before = await styles(locator);
                    const bounds = await locator.boundingBox();
                    await page.keyboard.press('Tab');
                    await locator.focus();
                    const after = await styles(locator);
                    const focused = await locator.evaluate((el) => el.matches(':focus-visible'));
                    reports.push({ width, name, focused, before, after });
                    try {
                        noRing(after, name);
                        if (name !== 'match' && name !== 'markdown-match') {
                            assert.ok(focused, `${name} did not receive keyboard focus`);
                            assert.notDeepEqual(
                                after,
                                before,
                                `${name} has no visible keyboard feedback`
                            );
                        }
                        if (name === 'native-checkbox')
                            assert.notEqual(after.labelBackground, before.labelBackground);
                        if (name === 'switch') {
                            assert.equal(
                                after.background,
                                before.background,
                                'Focus preserves the checked track'
                            );
                            assert.notEqual(after.thumbBackground, before.thumbBackground);
                        }
                        if (['input', 'filled-input', 'number-input'].includes(name)) {
                            assert.equal(after.borderBottom, before.borderBottom);
                            assert.notEqual(
                                after.background,
                                before.background,
                                'The primitive shows focus through its fill'
                            );
                            for (const edge of ['borderTop', 'borderRight', 'borderLeft'])
                                assert.equal(after[edge], before[edge], `Focus preserves ${edge}`);
                        }
                        if (name === 'filled-search') {
                            assert.equal(after.borderBottom, before.borderBottom);
                            assert.notEqual(after.fieldBackground, before.fieldBackground);
                        }
                        if (name === 'bare-search') {
                            assert.equal(after.fieldBackground, before.fieldBackground);
                            assert.equal(after.borderBottom, before.borderBottom);
                            assert.notEqual(after.searchIconColor, before.searchIconColor);
                        }
                        if ((await locator.getAttribute('data-focus-managed')) !== null) {
                            assert.equal(
                                after.backgroundImage,
                                'none',
                                `${name} must not stack the native focus fallback`
                            );
                        }
                        if (name === 'number-input') {
                            assert.equal(
                                await locator.getAttribute('type'),
                                'number',
                                'Numeric keyboard semantics are preserved'
                            );
                            assert.equal(
                                await locator.getAttribute('min'),
                                '0',
                                'The numeric range is preserved'
                            );
                            assert.equal(after.appearance, 'none', 'Native styling is suppressed');
                            for (const pseudo of [
                                '::-webkit-inner-spin-button',
                                '::-webkit-outer-spin-button',
                            ]) {
                                assert.equal(
                                    await locator.evaluate(
                                        (el, selector) => getComputedStyle(el, selector).appearance,
                                        pseudo
                                    ),
                                    'none',
                                    'Native number buttons are suppressed'
                                );
                            }
                        }
                        const next = await locator.boundingBox();
                        assert.equal(next.width, bounds.width);
                        assert.equal(next.height, bounds.height);
                    } catch (error) {
                        failures.push(error.message);
                    }
                    await locator.evaluate((el) => el.blur());
                }
                await page.locator('[data-case="ghost"]').focus();
                await page.keyboard.press('Enter');
                assert.equal(await page.locator('[data-clicks]').textContent(), '1');
                for (const position of [1, 3]) {
                    await page.evaluate((pos) => {
                        const editor = window.focusEditor();
                        editor.commands.focus();
                        editor.commands.setNodeSelection(pos);
                    }, position);
                    const node = page.locator('.ProseMirror-selectednode');
                    await node.waitFor();
                    noRing(await styles(node), 'selected editor tag');
                    const surface = node
                        .locator('[data-slot="badge"], [data-attachment-card]')
                        .first();
                    noRing(await styles(surface), 'selected tag surface');
                    assert.notEqual((await styles(surface)).background, 'rgba(0, 0, 0, 0)');
                }
                await page.keyboard.press('Backspace');
                assert.equal(await page.locator('[data-attachment-tag]').count(), 0);
                await page.keyboard.press('Control+z');
                assert.equal(await page.locator('[data-attachment-tag]').count(), 1);
                const trigger = page.locator('[data-case="searchable-select"]');
                const triggerBefore = await styles(trigger);
                await trigger.click();
                const search = page.locator('[data-picker="searchable"] input');
                await search.waitFor();
                noRing(await styles(trigger), 'open select');
                assert.equal(
                    (await styles(trigger)).border,
                    triggerBefore.border,
                    'Opening does not draw a selected border'
                );
                noRing(await styles(search), 'select filter');
                await page.keyboard.press('ArrowDown');
                noRing(
                    await styles(page.locator('[data-picker="searchable"] [aria-selected="true"]')),
                    'selected option'
                );
                await page.keyboard.press('Enter');
                assert.equal(await trigger.innerText(), 'Option B');
                const code = page.locator('.stream-diffs-vue-code pre');
                await code.waitFor();
                await code.evaluate((el) => (el.tabIndex = 0));
                await page.keyboard.press('Tab');
                await code.focus();
                noRing(await styles(code), 'code Shadow DOM');
                await page.evaluate(() => window.mountFocusWidget());
                await page.evaluate(() => window.scrollTo(0, 0));
                const frame = page.frameLocator('#widget iframe');
                await frame.locator('#widget-check').waitFor();
                for (const target of ['#widget-check', '#widget-action', 'input[type=text]', 'a']) {
                    const locator = frame.locator(target);
                    const before = await styles(locator);
                    await page.keyboard.press('Tab');
                    await locator.focus();
                    const after = await styles(locator);
                    reports.push({ width, name: `widget ${target}`, before, after });
                    try {
                        noRing(after, `widget ${target}`);
                        assert.notDeepEqual(
                            after,
                            before,
                            `widget ${target} has no keyboard feedback`
                        );
                    } catch (error) {
                        failures.push(error.message);
                    }
                    await locator.evaluate((el) => el.blur());
                }
                await checkbox.focus();
                await page.keyboard.press('Space');
                assert.equal(await checkbox.isChecked(), false);
                noRing(await styles(checkbox), 'focused unchecked checkbox');
                await page.screenshot({
                    path: `${outputDirectory}/focus-${baseline ? 'before' : 'after'}-${width}.png`,
                    fullPage: true,
                });
                if (baseline) console.log(JSON.stringify({ width, failures }));
                assert.deepEqual(failures, []);
            } finally {
                await page.close();
            }
        });
    }
} finally {
    await browser.close();
    await writeFile(
        `${outputDirectory}/focus-${baseline ? 'before' : 'after'}.json`,
        JSON.stringify(reports, null, 2)
    );
}
