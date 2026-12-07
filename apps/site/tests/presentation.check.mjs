import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { after, before, test } from 'node:test';

// Use the monorepo's installed browser test tooling; no browser artifacts are written.
const require = createRequire(new URL('../../desktop/package.json', import.meta.url));
const { chromium } = require('@playwright/test');
const url = process.env.TOUCHAI_SITE_TEST_URL || 'http://127.0.0.1:4321/';
let browser;

before(async () => {
    browser = await chromium.launch({ headless: true });
});

after(async () => {
    await browser?.close();
});

async function withPage(viewport, check) {
    const page = await browser.newPage({ viewport });
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.route('https://fonts.googleapis.com/**', (route) => route.fulfill({ body: '' }));
    await page.route('https://api.github.com/repos/TouchAI-org/TouchAI*', (route) =>
        route.fulfill({
            contentType: 'application/json',
            body: JSON.stringify({ stargazers_count: 63, forks_count: 26 }),
        })
    );
    try {
        await page.goto(url, { waitUntil: 'domcontentloaded' });
        await page.waitForFunction(() => document.documentElement.classList.contains('js'));
        await check(page);
        assert.deepEqual(errors, [], 'The product interface has no page-script errors');
    } finally {
        await page.close();
    }
}

for (const width of [1440, 1024, 768, 390, 320]) {
    test(`user sees flat keyboard hints and an unclipped product window at ${width}px`, async () => {
        await withPage({ width, height: 900 }, async (page) => {
            const keys = await page.locator('[data-slot="kbd"]').evaluateAll((elements) =>
                elements.map((element) => {
                    const style = getComputedStyle(element);
                    return {
                        tag: element.tagName,
                        shadow: style.boxShadow,
                        backgroundImage: style.backgroundImage,
                        transform: style.transform,
                        border: style.borderWidth,
                        weight: style.fontWeight,
                        size: element.dataset.size,
                        height: style.height,
                    };
                })
            );
            assert.ok(keys.length >= 30, 'All static shortcut locations use the shared primitive');
            for (const key of keys) {
                assert.equal(key.tag, 'KBD');
                assert.equal(key.shadow, 'none');
                assert.equal(key.backgroundImage, 'none');
                assert.equal(key.transform, 'none');
                assert.equal(key.border, '0px');
                assert.equal(key.weight, '500');
                if (key.size === 'default') assert.equal(key.height, '20px');
            }

            for (const label of ['复制即问', '截图即问', '引用文件', '读当前网页']) {
                await page.getByRole('tab', { name: label, exact: true }).click();
                const layout = await page.evaluate(() => {
                    const stage = document.querySelector('#stage').getBoundingClientRect();
                    const window = document.querySelector('#ta').getBoundingClientRect();
                    const input = getComputedStyle(document.querySelector('#taInput'));
                    const surface = getComputedStyle(document.querySelector('#ta'));
                    return {
                        overflow: document.documentElement.scrollWidth > innerWidth,
                        inside:
                            window.left >= stage.left &&
                            window.right <= stage.right &&
                            window.top >= stage.top &&
                            window.bottom <= stage.bottom,
                        inputSize: input.fontSize,
                        inputFont: input.fontFamily,
                        radius: surface.borderRadius,
                        edge: surface.borderWidth,
                        answer: document.querySelector('#taConvo .msg-a')?.textContent.trim(),
                    };
                });
                assert.equal(layout.overflow, false);
                assert.equal(layout.inside, true, `The ${label} window stays inside its frame`);
                assert.equal(layout.inputSize, '18px');
                assert.match(layout.inputFont, /Segoe UI/);
                assert.equal(layout.radius, '8px');
                assert.equal(layout.edge, '0px');
                assert.ok(layout.answer, `The ${label} answer is complete immediately`);
            }
        });
    });
}

test('user keeps the selected file example after a minute without automatic playback', async () => {
    await withPage({ width: 1280, height: 800 }, async (page) => {
        const reference = page.getByRole('tab', { name: '引用文件', exact: true });
        await reference.click();
        assert.equal(await reference.locator('use').getAttribute('href'), '#i-at-sign');
        assert.equal((await reference.textContent()).trim(), '引用文件');
        await page.clock.install();
        await page.clock.fastForward(60_000);
        assert.equal(await reference.getAttribute('aria-selected'), 'true');
        assert.match(await page.locator('#taConvo').textContent(), /销售数据-11月.xlsx/);
        assert.equal(await page.locator('#cur, .hud, .card[data-pos]').count(), 0);
    });
});

test('user sees native keyboard hints and regains focus when closing the command palette', async () => {
    await withPage({ width: 390, height: 844 }, async (page) => {
        await page.locator('#nav .brand').focus();
        await page.keyboard.press('Control+k');
        await page.locator('#palInput').fill('帮我整理所有截图');
        const enter = page.locator('#palList kbd[data-slot="kbd"]');
        assert.equal(await enter.textContent(), 'Enter');
        assert.equal(
            await enter.evaluate((element) => getComputedStyle(element).boxShadow),
            'none'
        );
        await page.locator('#palInput').press('Escape');
        assert.equal(await page.locator('#pal').evaluate((element) => element.hidden), true);
        assert.equal(
            await page
                .locator('#nav .brand')
                .evaluate((element) => element === document.activeElement),
            true
        );
    });
});

test('user can still reject an operation and change the chart period', async () => {
    await withPage({ width: 1280, height: 800 }, async (page) => {
        await page.locator('[data-act="deny"]').click();
        assert.match(await page.locator('#run').textContent(), /没有改动任何文件/);
        await page.locator('[data-act="reset"]').click();
        assert.equal(await page.locator('[data-act="allow"]').count(), 1);
        await page.locator('#seg [data-kind="month"]').click();
        assert.match(await page.locator('#widgetTitle').textContent(), /按月/);
        assert.deepEqual(await page.locator('#bars b').allTextContents(), [
            '152',
            '161',
            '158',
            '167',
        ]);
    });
});
