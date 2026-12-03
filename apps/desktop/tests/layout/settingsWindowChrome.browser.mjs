import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = fileURLToPath(new URL('../..', import.meta.url)).replaceAll('\\', '/');
const require = createRequire(`${root}/package.json`);
const { build } = await import(pathToFileURL(require.resolve('vite')).href);
const { default: tailwindcss } = await import(
    pathToFileURL(require.resolve('@tailwindcss/vite')).href
);
const { chromium } = require('@playwright/test');
const view = await readFile(`${root}/src/views/SettingsView/index.vue`, 'utf8');
const frameClass = view.match(/class="([^"]+)"\s+data-testid="settings-view"/)[1];
const shellClass = view.match(/class="([^"]+)"\s+data-testid="settings-window-shell"/)[1];
const titlebar = await readFile(
    `${root}/src/views/SettingsView/components/SettingsWindowTitleBar.vue`,
    'utf8'
);
const titlebarStyle = titlebar.match(/<style scoped>([\s\S]+?)<\/style>/)?.[1] ?? '';
const titlebarClass = titlebar.match(/<header\s+class="([^"]+)"/)[1];
const closeClass = titlebar.match(/data-testid="settings-window-close"[\s\S]+?class="([^"]+)"/)[1];
const sonner = await readFile(`${root}/src/components/ui/sonner/Sonner.vue`, 'utf8');
const sonnerStyle = sonner.match(/<style>([\s\S]+?)<\/style>/)?.[1] ?? '';
const clipClass = view.match(/class="([^"]+)"\s+data-testid="settings-shell-clip"/)[1];
const frameStyle = view
    .match(/<style scoped>([\s\S]+?)<\/style>/)[1]
    .replace(/:global\(([^)]+)\)/g, '$1');
const frameContentClass = view.match(/class="([^"]+)"\s+data-testid="settings-shell-frame"/)[1];
const result = await build({
    root,
    configFile: false,
    logLevel: 'warn',
    plugins: [tailwindcss()],
    build: {
        write: false,
        minify: false,
        cssCodeSplit: true,
        lib: {
            entry: `${root}/src/styles/tailwind.css`,
            name: 'SettingsChrome',
            formats: ['es'],
        },
    },
});
const output = (Array.isArray(result) ? result[0] : result).output;
const css = output
    .filter((file) => file.type === 'asset' && file.fileName.endsWith('.css'))
    .map((file) => file.source)
    .join('\n');
const browser = await chromium.launch({
    channel: process.platform === 'win32' ? 'msedge' : undefined,
    headless: true,
});

/**
 * Computed shadow styles cannot prove that opaque children leave the stroke visible;
 * sample the rendered screenshot instead.
 */
async function pixels(page, points) {
    const screenshot = await page.screenshot({
        omitBackground: true,
        scale: 'css',
        animations: 'disabled',
    });
    return page.evaluate(
        async ({ imageData, samplePoints }) => {
            const image = new Image();
            image.src = `data:image/png;base64,${imageData}`;
            await image.decode();
            const canvas = document.createElement('canvas');
            canvas.width = image.width;
            canvas.height = image.height;
            const context = canvas.getContext('2d');
            context.drawImage(image, 0, 0);
            return samplePoints.map(([left, top]) =>
                Array.from(context.getImageData(left, top, 1, 1).data)
            );
        },
        { imageData: screenshot.toString('base64'), samplePoints: points }
    );
}

function assertWarmBoundary(edge, rim, content) {
    for (const [channel, stroke] of [33, 32, 28].entries()) {
        const expected = Math.round(stroke * 0.07 + content[channel] * 0.93);
        assert.ok(
            Math.abs(edge[channel] - expected) <= 1,
            `The outer stroke must blend once over the content: ${edge} vs ${content}`
        );
        assert.ok(
            rim[channel] > content[channel],
            `The inner rim must catch light independently of the stroke: ${rim} vs ${content}`
        );
    }
}

try {
    await test('user given the settings window when reading cards and controls then sees the original neutral white and grey palette', async () => {
        const page = await browser.newPage({ viewport: { width: 1168, height: 748 } });
        try {
            await page.setContent(`<style>${css}${frameStyle}</style>
                <div class="${frameClass}" data-window-surface="settings">
                    <div data-testid="palette-sidebar" class="bg-canvas-sunken"></div>
                    <div data-testid="palette-surface" class="settings-row-group bg-surface-raised">
                        <h1 data-testid="palette-heading" class="settings-page-title">Settings</h1>
                        <p data-testid="palette-body" class="text-text-primary">Body</p>
                        <button data-testid="palette-selected" class="bg-surface-selected">Selected</button>
                    </div>
                </div>
                <div data-testid="palette-main-window" class="bg-canvas-sunken"></div>`);

            const settingsPalette = await page.evaluate(() => {
                const style = (testId) =>
                    getComputedStyle(document.querySelector(`[data-testid="${testId}"]`));
                const surface = style('palette-surface');
                return {
                    heading: style('palette-heading').color,
                    selected: style('palette-selected').backgroundColor,
                    sidebar: style('palette-sidebar').backgroundColor,
                    surface: surface.backgroundColor,
                    surfaceBorder: surface.borderTopColor,
                    text: style('palette-body').color,
                };
            });
            assert.deepEqual(settingsPalette, {
                heading: 'rgb(10, 10, 10)',
                selected: 'rgb(233, 233, 231)',
                sidebar: 'rgb(244, 244, 242)',
                surface: 'rgb(255, 255, 255)',
                surfaceBorder: 'rgb(229, 229, 229)',
                text: 'rgb(64, 64, 64)',
            });

            const mainWindowBackground = await page
                .getByTestId('palette-main-window')
                .evaluate((element) => getComputedStyle(element).backgroundColor);
            assert.equal(mainWindowBackground, 'rgb(243, 242, 238)');

            await page.evaluate(() => {
                document.documentElement.dataset.windowSurface = 'settings';
            });
            const detachedPortalBackground = await page.evaluate(() => {
                const portal = document.createElement('div');
                portal.className = 'bg-surface-raised';
                document.body.append(portal);
                const background = getComputedStyle(portal).backgroundColor;
                portal.remove();
                return background;
            });
            assert.equal(detachedPortalBackground, 'rgb(255, 255, 255)');
        } finally {
            await page.close();
        }
    });

    for (const [name, width, height] of [
        ['narrow', 420, 700],
        ['desktop', 1120, 700],
    ]) {
        await test(`user given a ${name} settings window when a detached notification host shows a message then the notification stays below the titlebar`, async () => {
            const page = await browser.newPage({ viewport: { width, height } });
            try {
                await page.setContent(`<style>${css}${frameStyle}${titlebarStyle}${sonnerStyle}</style>
                    <div class="${frameClass}" data-window-surface="settings">
                        <div class="${shellClass}" data-testid="settings-window-shell">
                            <div class="${clipClass}">
                                <div class="${frameContentClass}">
                                    <header class="${titlebarClass}"><button aria-label="Close" class="${closeClass}">&#215;</button></header>
                                </div>
                            </div>
                        </div>
                    </div>
                    <ol class="notification-stack" data-sonner-toaster data-x-position="center" data-y-position="top"
                        style="--offset-top:var(--window-notification-top,56px);--mobile-offset-top:var(--window-notification-top,56px);--mobile-offset-right:16px;--mobile-offset-left:16px;--width:min(var(--container-notification),calc(100vw - var(--spacing) * 12));height:1px"></ol>`);
                await page.evaluate(() => {
                    document.documentElement.dataset.windowSurface = 'settings';
                });

                const measure = () =>
                    page.evaluate(() => {
                        const titlebar = document.querySelector('header').getBoundingClientRect();
                        const toaster = document
                            .querySelector('[data-sonner-toaster]')
                            .getBoundingClientRect();
                        return {
                            notificationTop: toaster.top,
                            notificationLeft: toaster.left,
                            notificationRight: toaster.right,
                            titlebarBottom: titlebar.bottom,
                            offset: getComputedStyle(document.documentElement)
                                .getPropertyValue('--window-notification-top')
                                .trim(),
                        };
                    });

                const restored = await measure();
                assert.notEqual(
                    restored.offset,
                    '',
                    'A detached host must inherit the window offset'
                );
                assert.ok(
                    restored.notificationTop >= restored.titlebarBottom + 11.5,
                    `The notification must keep a visual gap below the titlebar: ${JSON.stringify(restored)}`
                );
                assert.ok(restored.notificationLeft >= 23.5);
                assert.ok(restored.notificationRight <= width - 23.5);

                await page.evaluate(() => {
                    document.documentElement.dataset.windowMaximized = 'true';
                });
                const maximized = await measure();
                assert.ok(
                    maximized.notificationTop >= maximized.titlebarBottom + 11.5,
                    `The maximized notification must keep its titlebar clearance: ${JSON.stringify(maximized)}`
                );
                assert.equal(
                    Math.round(maximized.notificationTop),
                    Math.round(maximized.titlebarBottom + 12),
                    `The maximized titlebar clearance stays on the shared spacing rhythm: ${JSON.stringify(maximized)}`
                );
            } finally {
                await page.close();
            }
        });
    }
    for (const [name, width, height] of [
        ['minimum', 968, 608],
        ['default', 1168, 748],
    ]) {
        await test(`user given a ${name} settings window when hovering the close button then red fills the button inside the window edge`, async () => {
            const page = await browser.newPage({
                viewport: { width, height },
                deviceScaleFactor: 1.5,
                reducedMotion: 'reduce',
            });
            try {
                await page.setContent(`<style>${css}${frameStyle}${titlebarStyle}</style>
                    <div class="${frameClass}"><div class="${shellClass}" data-testid="settings-window-shell">
                        <div class="${clipClass}"><div class="${frameContentClass}">
                            <header class="${titlebarClass}"><button aria-label="Close" class="${closeClass}">&#215;</button></header>
                        </div></div>
                    </div></div>`);
                const samples = [
                    [width - 25, 24],
                    [width - 26, 25],
                    [width - 56, 24],
                    [width - 25, 45],
                    [width - 38, 40],
                    [width - 56, 26],
                    [width - 28, 45],
                ];
                const before = await pixels(page, samples);
                const close = page.getByRole('button', { name: 'Close' });
                await close.hover();
                const after = await pixels(page, samples);
                if (process.env.TOUCHAI_LAYOUT_OUTPUT) {
                    await page.screenshot({
                        path: `${process.env.TOUCHAI_LAYOUT_OUTPUT}/settings-close-${name}.png`,
                        omitBackground: true,
                    });
                }
                for (const i of [0, 1]) {
                    assert.ok(before[i][3] < 80, `Opaque corner outside the radius: ${before[i]}`);
                    assert.deepEqual(
                        after[i],
                        before[i],
                        'Hover paint must not extend into the transparent corner'
                    );
                }
                assert.deepEqual(
                    after.slice(2, 4),
                    before.slice(2, 4),
                    'The outer stroke must keep its color as the close button fills'
                );
                for (const point of after.slice(4)) {
                    assert.ok(
                        point[0] - point[1] > 75,
                        `The full button, including its straight edges, must show the hover fill: ${point}`
                    );
                }
                await page.evaluate(() => {
                    document.documentElement.dataset.windowMaximized = 'true';
                });
                await close.hover();
                const [edge, fill] = await pixels(page, [
                    [width - 1, 0],
                    [width - 30, 8],
                ]);
                assert.equal(edge[3], 255, 'The maximized frame has square, opaque corners');
                assert.ok(
                    edge[0] - edge[1] > 75,
                    'Maximized hover fill reaches the square edge with no window stroke'
                );
                assert.ok(
                    fill[0] - fill[1] > 75,
                    `The maximized button still shows hover feedback: ${fill}`
                );
            } finally {
                await page.close();
            }
        });
    }
    for (const [surface, background] of [
        ['light', 'var(--color-canvas-sunken)'],
        ['dark', 'rgb(21 21 21)'],
    ]) {
        for (const [size, width, height] of [
            ['default', 1168, 748],
            ['minimum', 968, 608],
        ]) {
            await test(`user given ${surface} content when opening Settings at ${size} size then sees a warm stroke and inner highlight`, async () => {
                const page = await browser.newPage({ viewport: { width, height } });
                try {
                    await page.setContent(`<style>${css}</style>
                    <div class="${frameClass}"><div class="${shellClass}" data-shell style="background:${background}">
                        <button aria-label="Content" style="display:block;width:100%;height:100%;border:0;background:${background};outline:none"></button>
                    </div></div>`);
                    const [gutter, edge, rim, content] = await pixels(page, [
                        [0, Math.floor(height / 2)],
                        [Math.floor(width / 2), 24],
                        [Math.floor(width / 2), 25],
                        [Math.floor(width / 2), 26],
                    ]);
                    assert.equal(gutter[3], 0, 'The shadow gutter must have no surface border');
                    assertWarmBoundary(edge, rim, content);
                    if (process.env.TOUCHAI_LAYOUT_OUTPUT) {
                        await page.screenshot({
                            path: `${process.env.TOUCHAI_LAYOUT_OUTPUT}/settings-stroke-${size}-${surface}.png`,
                            omitBackground: true,
                        });
                    }
                    await page.evaluate(() => {
                        window.contentClicks = 0;
                        document.querySelector('button').onclick = () => window.contentClicks++;
                    });
                    await page.mouse.click(Math.floor(width / 2), 24);
                    await page.mouse.click(Math.floor(width / 2), 25);
                    assert.equal(await page.evaluate(() => window.contentClicks), 2);
                    await page.evaluate(() => {
                        document.querySelector('button').style.background = 'transparent';
                    });
                    const [uncoveredEdge] = await pixels(page, [[Math.floor(width / 2), 24]]);
                    assert.deepEqual(uncoveredEdge, edge, 'The border must not be painted twice');
                    await page.evaluate(() => {
                        document.documentElement.dataset.windowMaximized = 'true';
                    });
                    const [maximizedEdge, maximizedRim, maximizedContent] = await pixels(page, [
                        [Math.floor(width / 2), 0],
                        [Math.floor(width / 2), 1],
                        [Math.floor(width / 2), 2],
                    ]);
                    assert.deepEqual(maximizedEdge, maximizedContent);
                    assert.deepEqual(maximizedRim, maximizedContent);
                    const chrome = await page.locator('[data-shell]').evaluate((shell) => ({
                        radius: getComputedStyle(shell).borderRadius,
                        shadow: getComputedStyle(shell).boxShadow,
                        stroke: getComputedStyle(shell, '::after').boxShadow,
                    }));
                    assert.deepEqual(chrome, { radius: '0px', shadow: 'none', stroke: 'none' });
                } finally {
                    await page.close();
                }
            });
        }
        await test(`user given opaque ${surface} content when opening the search card then sees the same warm stroke and inner highlight`, async () => {
            const page = await browser.newPage({ viewport: { width: 1168, height: 748 } });
            try {
                await page.setContent(`<style>${css}</style>
                <div class="${frameClass}"><div class="search-view-surface-card search-surface-elevated relative overflow-hidden border-0" style="width:100%;height:100%;background:${background}">
                    <div style="position:absolute;inset:0;background:${background}"></div>
                </div></div>`);
                const [edge, rim, content] = await pixels(page, [
                    [584, 24],
                    [584, 25],
                    [584, 26],
                ]);
                assertWarmBoundary(edge, rim, content);
                const stroke = await page.locator('.search-view-surface-card').evaluate((card) => ({
                    width: getComputedStyle(card).borderWidth,
                    pointerEvents: getComputedStyle(card, '::after').pointerEvents,
                }));
                assert.deepEqual(stroke, { width: '0px', pointerEvents: 'none' });
            } finally {
                await page.close();
            }
        });
    }
} finally {
    await browser.close();
}
