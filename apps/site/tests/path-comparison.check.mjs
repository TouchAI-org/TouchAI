import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { after, before, test } from 'node:test';

const require = createRequire(new URL('../../desktop/package.json', import.meta.url));
const { chromium, expect } = require('@playwright/test');
const url = process.env.TOUCHAI_SITE_TEST_URL || 'http://127.0.0.1:4321/';
let browser;
before(async () => {
    browser = await chromium.launch();
});
after(() => browser?.close());

async function visit(options = {}) {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, ...options });
    await page.route('https://**/*', (route) => route.abort());
    await page.goto(url, { waitUntil: 'domcontentloaded' });
    const comparison = page.getByRole('group', { name: '两种提问路径的步骤对比' });
    return {
        page,
        comparison,
        usual: comparison.getByRole('article', { name: '通常的路径' }),
        touch: comparison.getByRole('article', { name: '用 TouchAI' }),
    };
}

// A crossfade keeps both elements mounted. Measure the ink that actually reaches the screen.
async function opacity(locator) {
    if (!(await locator.count())) return 0;
    return locator.evaluate((element) => {
        if (!element.getClientRects().length) return 0;
        let alpha = 1;
        for (let layer = element; layer; layer = layer.parentElement) {
            const style = getComputedStyle(layer);
            if (style.visibility === 'hidden') return 0;
            alpha *= Number(style.opacity);
        }
        return alpha;
    });
}

const painted = (locator, timeout = 5000) =>
    expect.poll(() => opacity(locator), { timeout, intervals: [60] });
const caption = (card, label) => card.getByRole('listitem').filter({ hasText: label });
const total = (card, number) => card.getByText(new RegExp(`^${number}\\s*步$`));

test('user watches each path finish, sees its total, then sees both start again together', async () => {
    const { page, comparison, usual, touch } = await visit();
    try {
        await comparison.scrollIntoViewIfNeeded();
        await expect(comparison.getByRole('button')).toHaveCount(0);
        await expect(page.getByText('摩擦', { exact: true })).toHaveCount(0);
        await expect(comparison.getByText(/省掉的六步/)).toHaveCount(0);
        await painted(caption(usual, '切到浏览器')).toBeGreaterThan(0.85);
        await painted(total(touch, 3)).toBeLessThan(0.05);
        await painted(caption(touch, '复制')).toBeGreaterThan(0.85);
        const question = '这条对我方意味着什么？';
        await painted(touch.getByText(question, { exact: true })).toBeGreaterThan(0.85);
        await painted(touch.getByText('已提问', { exact: true })).toBeGreaterThan(0.85);
        await painted(total(touch, 3)).toBeGreaterThan(0.95);
        await painted(caption(usual, '复制内容')).toBeGreaterThan(0.85);
        assert.ok((await opacity(total(usual, 9))) < 0.05);
        await painted(usual.getByText(question, { exact: true }), 6500).toBeGreaterThan(0.85);
        await painted(total(usual, 9)).toBeGreaterThan(0.95);
        assert.ok((await opacity(total(touch, 3))) > 0.95);
        for (const card of [usual, touch]) {
            const heading = await card.getByRole('heading', { level: 3 }).boundingBox();
            const glass = await card.locator('.path-result').boundingBox();
            assert.ok(heading.y + heading.height <= glass.y, 'The heading stays above the glass');
        }
        await painted(total(usual, 9)).toBeLessThan(0.05);
        await expect
            .poll(
                async () =>
                    Math.min(
                        ...(await Promise.all([
                            opacity(caption(usual, '切到浏览器')),
                            opacity(caption(touch, '复制')),
                        ]))
                    ),
                { timeout: 4500, intervals: [50] }
            )
            .toBeGreaterThan(0.85);
    } finally {
        await page.close();
    }
});

test('user leaves the phone comparison and returns to the same action before its centered result', async () => {
    const { page, comparison, usual, touch } = await visit({
        viewport: { width: 390, height: 844 },
    });
    try {
        await comparison.scrollIntoViewIfNeeded();
        const secondStep = caption(usual, '打开 AI 网页');
        await painted(secondStep).toBeGreaterThan(0.9);
        await page.evaluate(() => scrollTo({ top: 0, behavior: 'instant' }));
        await expect(comparison).not.toBeInViewport();
        await page.waitForTimeout(1800);
        assert.ok((await opacity(secondStep)) > 0.9);
        await comparison.scrollIntoViewIfNeeded();
        const result = total(touch, 3);
        await painted(result).toBeGreaterThan(0.95);
        const scene = await touch.locator('.path-scene').boundingBox();
        assert.deepEqual(await touch.locator('.path-result').boundingBox(), scene);
        const text = await result.boundingBox();
        assert.ok(Math.abs(scene.x + scene.width / 2 - text.x - text.width / 2) < 4);
        assert.ok(Math.abs(scene.y + scene.height / 2 - text.y - text.height / 2) < 4);
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    } finally {
        await page.close();
    }
});

for (const options of [{ reducedMotion: 'reduce' }, { javaScriptEnabled: false }]) {
    const mode = options.reducedMotion ? 'reduced motion' : 'JavaScript disabled';
    test(`user with ${mode} reads both complete paths without waiting for playback`, async () => {
        const { page, comparison, usual, touch } = await visit(options);
        try {
            await comparison.scrollIntoViewIfNeeded();
            await expect(usual.getByRole('listitem')).toHaveCount(9);
            await expect(touch.getByRole('listitem')).toHaveCount(3);
            for (const row of await comparison.getByRole('listitem').all())
                await expect(row).toBeVisible();
            await expect(touch.getByText('Enter', { exact: true })).toBeVisible();
            await expect(comparison.getByRole('button')).toHaveCount(0);
        } finally {
            await page.close();
        }
    });
}
