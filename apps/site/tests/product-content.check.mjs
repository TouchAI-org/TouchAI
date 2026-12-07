import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { after, before, test } from 'node:test';

const require = createRequire(new URL('../../desktop/package.json', import.meta.url));
const { chromium } = require('@playwright/test');
const url = process.env.TOUCHAI_SITE_TEST_URL || 'http://127.0.0.1:4321/';
let browser;

before(async () => {
    browser = await chromium.launch({ headless: true });
});
after(async () => browser?.close());

for (const [label, id] of [
    ['联网搜索', 'search'],
    ['隐私保护', 'privacy'],
    ['知识库', 'knowledge'],
]) {
    test(`user searches for ${label} in the website palette and reaches its section`, async () => {
        const page = await browser.newPage({
            viewport: { width: 390, height: 844 },
            reducedMotion: 'reduce',
        });
        await page.route('https://fonts.googleapis.com/**', (route) => route.fulfill({ body: '' }));
        await page.route('https://api.github.com/**', (route) =>
            route.fulfill({ json: { stargazers_count: 63, forks_count: 26 } })
        );
        try {
            await page.goto(url, { waitUntil: 'networkidle' });
            await page.waitForFunction(() => document.documentElement.dataset.siteReady === 'true');
            await page.keyboard.press('Control+k');
            await page.locator('#palInput').fill(label);
            const option = page.getByRole('option').filter({ hasText: label });
            assert.equal(await option.count(), 1);
            await page.locator('#palInput').press('Enter');
            assert.equal(await page.locator('#pal').isVisible(), false);
            await page.waitForFunction((id) => {
                const bounds = document.getElementById(id)?.getBoundingClientRect();
                return bounds && bounds.top >= 0 && bounds.top < innerHeight / 4;
            }, id);
        } finally {
            await page.close();
        }
    });
}
