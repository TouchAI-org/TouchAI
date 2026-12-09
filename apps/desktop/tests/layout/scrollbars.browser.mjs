import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../..', import.meta.url));
const require = createRequire(`${root}/package.json`);
const { chromium, expect } = require('@playwright/test');
const { build } = require('esbuild');
const output = process.env.TOUCHAI_LAYOUT_OUTPUT;
assert.ok(output, 'Set TOUCHAI_LAYOUT_OUTPUT to an external scratch directory');
await mkdir(output, { recursive: true });
const stylesheet = `${root}/src/components/ui/scroll-area/scrollbars.css`;
const entry = `${root}/src/components/ui/scroll-area/activity.ts`;
const css = await readFile(stylesheet, 'utf8');
const bundle = await build({
    stdin: {
        contents: `import { installScrollbars } from ${JSON.stringify(entry)}; window.disposeScrollbars = installScrollbars(document);`,
        resolveDir: root,
    },
    bundle: true,
    write: false,
    format: 'iife',
    define: { 'process.env.NODE_ENV': '"production"' },
    logLevel: 'silent',
});
const browser = await chromium.launch({ headless: true, ignoreDefaultArgs: ['--hide-scrollbars'] });
const results = [];
try {
    for (const width of [420, 750]) {
        const page = await browser.newPage({ viewport: { width, height: 700 } });
        const errors = [];
        page.on('pageerror', (error) => errors.push(error.message));
        await page.setContent(`<style>
            :root{--spacing:4px;--color-scrollbar-thumb:rgba(99,99,94,.18);--color-scrollbar-thumb-hover:rgba(99,99,94,.38);--spacing-scrollbar-thumb:3px;--spacing-scrollbar-hit:11px;--spacing-scrollbar-inset:4px;--radius-control:10px;--duration-quick-base:150ms;--duration-micro-base:80ms;--motion-duration-scale:1;--scrollbar-hide-delay:300ms}
            body{margin:20px;background:#f7f6f2}#scroll{overflow:auto;width:calc(100vw - 40px);height:240px;background:#fbfbfa;border-radius:12px;box-sizing:border-box}#content{width:1200px;height:1200px;padding:16px;box-sizing:border-box}textarea{display:block;width:80%;height:100px;margin-top:20px}button{margin-top:12px}
            ${css}
            </style><div id="scroll" tabindex="0"><div id="content">const content = 'long code';</div></div><textarea aria-label="Draft">${'draft\n'.repeat(40)}</textarea><button>Outside</button>`);
        await page.addScriptTag({ content: bundle.outputFiles[0].text });
        const scroller = page.locator('#scroll');
        const opacity = () =>
            scroller.evaluate((el) => {
                const canvas = document.createElement('canvas');
                const context = canvas.getContext('2d');
                context.fillStyle = getComputedStyle(
                    el,
                    '::-webkit-scrollbar-thumb'
                ).backgroundColor;
                context.fillRect(0, 0, 1, 1);
                return Math.min(1, context.getImageData(0, 0, 1, 1).data[3] / 46);
            });
        const geometry = () =>
            scroller.evaluate((el) => [
                el.clientWidth,
                el.clientHeight,
                el.scrollWidth,
                el.scrollHeight,
            ]);
        const initial = await geometry();
        assert.equal(await opacity(), 0, 'user sees no scrollbar on an idle region');
        await page.screenshot({ path: `${output}/scrollbars-idle-${width}.png` });
        await scroller.hover({ position: { x: 40, y: 40 } });
        await expect.poll(opacity).toBe(1);
        assert.deepEqual(await geometry(), initial, 'user sees no content shift on hover');
        const thumbWidth = await scroller.evaluate((el) => {
            const track = getComputedStyle(el, '::-webkit-scrollbar');
            const thumb = getComputedStyle(el, '::-webkit-scrollbar-thumb');
            return (
                parseFloat(track.width) -
                parseFloat(thumb.borderLeftWidth) -
                parseFloat(thumb.borderRightWidth)
            );
        });
        assert.equal(thumbWidth, 3, 'user sees a three pixel thumb');
        await page.addStyleTag({
            content:
                '#scroll { scrollbar-width: none !important } #scroll::-webkit-scrollbar { width: 24px !important }',
        });
        assert.equal(
            await scroller.evaluate((el) => getComputedStyle(el, '::-webkit-scrollbar').width),
            '11px',
            'user gets the shared skin even when embedded content has its own scrollbar rules'
        );
        await page.screenshot({ path: `${output}/scrollbars-hover-${width}.png` });
        await scroller.evaluate((el) => el.setAttribute('style', 'color: inherit'));
        assert.equal(
            await opacity(),
            1,
            'user keeps the scrollbar while streamed content replaces inline styles'
        );
        await page.mouse.move(5, 5);
        const graceOpacity = await page.evaluate(async () => {
            await new Promise((resolve) => setTimeout(resolve, 100));
            return Number(
                getComputedStyle(document.getElementById('scroll')).getPropertyValue(
                    '--touchai-scrollbar-opacity'
                )
            );
        });
        assert.equal(graceOpacity, 1, 'user gets a grace period after leaving');
        await expect.poll(opacity).toBe(0);
        assert.deepEqual(await geometry(), initial, 'user sees no content shift after hiding');
        await scroller.focus();
        await page.keyboard.press('ArrowDown');
        await expect.poll(opacity).toBe(1);
        await expect.poll(() => scroller.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
        await page.getByRole('button', { name: 'Outside' }).focus();
        await expect.poll(opacity).toBe(0);
        await scroller.evaluate((el) => {
            el.scrollTop = 0;
        });
        const box = await scroller.boundingBox();
        await page.mouse.move(box.x + box.width - 7, box.y + 14);
        await page.mouse.down();
        await page.mouse.move(box.x + box.width + 5, box.y + 140, { steps: 10 });
        await page.waitForTimeout(500);
        assert.equal(await opacity(), 1, 'user keeps the thumb visible while dragging outside');
        assert.ok(
            await scroller.evaluate((el) => el.scrollTop > 100),
            'user can drag the native scrollbar'
        );
        await page.mouse.up();
        await expect.poll(opacity).toBe(0);
        await scroller.hover();
        await expect.poll(opacity).toBe(1);
        await page.evaluate(() => window.dispatchEvent(new Event('blur')));
        assert.equal(await opacity(), 0, 'user sees no stuck scrollbar after window blur');

        await page.mouse.move(5, 5);
        await scroller.dispatchEvent('pointerover', { pointerType: 'touch' });
        await scroller.dispatchEvent('pointerdown', { pointerType: 'touch' });
        assert.equal(await opacity(), 0, 'user gets no sticky hover from a touch pointer');
        await scroller.evaluate((el) => {
            el.scrollTop += 50;
        });
        await expect.poll(opacity, { intervals: [20] }).toBe(1);
        await scroller.dispatchEvent('pointerup', { pointerType: 'touch' });
        await expect.poll(opacity).toBe(0);
        await page.mouse.move(box.x + 20, box.y + box.height - 7);
        await page.mouse.down();
        await page.mouse.move(box.x + 180, box.y + box.height + 10, { steps: 10 });
        await page.waitForTimeout(450);
        assert.equal(await opacity(), 1, 'user keeps the horizontal thumb visible while dragging');
        assert.ok(
            await scroller.evaluate((el) => el.scrollLeft > 100),
            'user can drag horizontally'
        );
        await page.mouse.up();
        await page.mouse.move(5, 5);
        await expect.poll(opacity).toBe(0);

        await page.emulateMedia({ reducedMotion: 'reduce' });
        await scroller.hover();
        assert.equal(await opacity(), 1, 'user sees immediate feedback with reduced motion');
        await scroller.evaluate((el) => {
            window.detachedScrollport = el;
            el.remove();
        });
        // A returned node under a stationary pointer legitimately receives a new hover.
        await page.mouse.move(5, 5);
        await page.evaluate(() => {
            document.body.prepend(window.detachedScrollport);
        });
        assert.equal(
            await opacity(),
            0,
            'user sees no stale activity when a removed region returns'
        );
        await page.mouse.move(5, 5);
        await page.evaluate(() => window.disposeScrollbars());
        await scroller.hover();
        await scroller.evaluate((el) => {
            el.scrollTop += 20;
        });
        await page.waitForTimeout(200);
        assert.equal(
            await opacity(),
            0,
            'user leaves the surface without lingering activity listeners'
        );
        assert.deepEqual(errors, []);
        results.push({ width, thumbWidth, geometry: initial });
        await page.close();
    }
} finally {
    await browser.close();
    await writeFile(`${output}/scrollbar-results.json`, JSON.stringify(results, null, 2));
}
console.log(`PASS: user scrollbar interaction at ${results.length} window widths`);
