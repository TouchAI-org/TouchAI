import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { after, before, test } from 'node:test';

const require = createRequire(new URL('../../desktop/package.json', import.meta.url));
const { chromium } = require('@playwright/test');
const url = process.env.TOUCHAI_SITE_TEST_URL || 'http://127.0.0.1:4321/';
const labels = ['复制即问', '截图即问', '引用文件', '读当前网页'];
const answers = ['过去 12 个月付过的钱', '6 月见顶', '销售数据-11月.xlsx', '混合办公成了默认选项'];
let browser;
before(async () => {
    browser = await chromium.launch({ headless: true });
});
after(async () => browser?.close());

async function visit(options = {}) {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, ...options });
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.route('https://fonts.googleapis.com/**', (route) => route.fulfill({ body: '' }));
    await page.route('https://api.github.com/**', (route) =>
        route.fulfill({ json: { stargazers_count: 63, forks_count: 26 } })
    );
    await page.goto(url, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(
        () => getComputedStyle(document.querySelector('.demo')).opacity === '1'
    );
    return { page, errors };
}

async function geometry(page) {
    return page.locator('.demo').evaluate((demo) => {
        const track = demo.parentElement;
        return {
            start:
                track.getBoundingClientRect().top +
                scrollY -
                parseFloat(getComputedStyle(demo).top || '0'),
            distance: track.offsetHeight - demo.offsetHeight,
            position: getComputedStyle(demo).position,
        };
    });
}

for (const width of [1440, 390]) {
    test(`user scrolls the ${width}px showcase and reads all four pinned examples before continuing`, async () => {
        const { page, errors } = await visit({ viewport: { width, height: 900 } });
        try {
            const range = await geometry(page);
            assert.equal(
                range.position,
                'sticky',
                'The showcase stays on screen during its four intervals'
            );
            assert.ok(range.distance >= 2 * 900, 'Each case has a reading interval');
            const initialHeight = await page.locator('#stage').evaluate((panel) => {
                return panel.getBoundingClientRect().height / panel.offsetHeight;
            });
            assert.ok(
                initialHeight > 0.8 && initialHeight < 0.99,
                'The initial perspective is visible without compressing the panel too far'
            );
            let pinnedTop;
            for (const index of [0, 1, 2, 3, 2, 1, 0]) {
                await page.evaluate(
                    (top) => scrollTo({ top, behavior: 'instant' }),
                    range.start + (range.distance * (index + 0.45)) / 4
                );
                await page.waitForFunction(
                    (label) =>
                        document
                            .querySelector('[role="tab"][aria-selected="true"]')
                            .textContent.trim() === label,
                    labels[index]
                );
                await page.waitForFunction(() => {
                    const demo = document.querySelector('.demo');
                    return (
                        Math.abs(
                            document.querySelector('#stage').getBoundingClientRect().top -
                                parseFloat(getComputedStyle(demo).top)
                        ) < 2
                    );
                });
                assert.ok((await page.locator('#taConvo').textContent()).includes(answers[index]));
                const layout = await page.evaluate(() => {
                    const stage = document.querySelector('#stage').getBoundingClientRect();
                    const tabs = document.querySelector('[role="tablist"]').getBoundingClientRect();
                    return {
                        top: stage.top,
                        bottom: stage.bottom,
                        tabsTop: tabs.top,
                        tabsBottom: tabs.bottom,
                        height: innerHeight,
                        navBottom: document.querySelector('#nav').getBoundingClientRect().bottom,
                        overflow: document.documentElement.scrollWidth > innerWidth,
                    };
                });
                pinnedTop ??= layout.top;
                assert.ok(
                    Math.abs(layout.top - pinnedTop) < 2,
                    'The panel does not move between cases'
                );
                assert.ok(layout.top >= layout.navBottom);
                assert.ok(
                    layout.tabsTop > layout.bottom,
                    'The entire tab group sits below the panel'
                );
                assert.ok(layout.tabsBottom < layout.height, 'The controls fit inside the screen');
                const above = layout.top - layout.navBottom;
                const below = layout.height - layout.tabsBottom;
                assert.ok(
                    Math.abs(above - below) < 2,
                    `The pinned panel and tabs have equal clearance: ${above}px above, ${below}px below`
                );
                assert.equal(layout.overflow, false);
            }
            await page.evaluate(
                (top) => scrollTo({ top, behavior: 'instant' }),
                range.start + range.distance + 240
            );
            await page.waitForFunction(
                () =>
                    document.querySelector('#stage').getBoundingClientRect().top < 0 &&
                    document.querySelectorAll('[role="tab"]')[3].getAttribute('aria-selected') ===
                        'true'
            );
            assert.equal(
                await page
                    .getByRole('tab', { name: labels[3], exact: true })
                    .getAttribute('aria-selected'),
                'true'
            );
            assert.deepEqual(errors, []);
        } finally {
            await page.close();
        }
    });
}

for (const width of [1440, 390]) {
    test(`user switches examples at ${width}px and sees the white selection slide into its new tab`, async () => {
        const { page } = await visit({ viewport: { width, height: 900 } });
        try {
            const first = page.getByRole('tab', { name: labels[0], exact: true });
            await first.click();
            const path = await page.getByRole('tablist').evaluate((list) => {
                const selected = () => list.querySelector('[aria-selected="true"]');
                const highlight = () => list.querySelector('.tab-indicator') || selected();
                const rect = (element) => {
                    const { x, y, width, height } = element.getBoundingClientRect();
                    return { x, y, width, height };
                };
                const start = rect(highlight());
                const last = list.querySelectorAll('[role="tab"]')[3];
                last.click();
                const animations = list.getAnimations({ subtree: true });
                for (const animation of animations) {
                    animation.pause();
                    animation.currentTime = animation.effect.getComputedTiming().activeDuration / 2;
                }
                const middle = rect(highlight());
                for (const animation of animations) animation.finish();
                return { start, middle, end: rect(highlight()), target: rect(last) };
            });
            assert.ok(path.middle.x > path.start.x + 1 && path.middle.x < path.target.x - 1);
            if (width === 390) {
                assert.ok(path.middle.y > path.start.y + 1 && path.middle.y < path.target.y - 1);
            }
            for (const key of ['x', 'y', 'width', 'height']) {
                assert.ok(Math.abs(path.end[key] - path.target[key]) < 1);
            }
        } finally {
            await page.close();
        }
    });
}

test('user scrolls the first scene into view and sees its composer unfold into the conversation', async () => {
    const { page, errors } = await visit();
    try {
        const initial = await page.locator('#ta').evaluate((surface) => ({
            pending: surface.classList.contains('is-intro-pending'),
            height: surface.getBoundingClientRect().height,
            centerOffset:
                (surface.getBoundingClientRect().top + surface.getBoundingClientRect().bottom) / 2 -
                (surface.closest('#stage').getBoundingClientRect().top +
                    surface.closest('#stage').getBoundingClientRect().height / 2),
            overflow: getComputedStyle(surface).overflow,
            toolbarOpacity: getComputedStyle(surface.querySelector('.ta-toolbar')).opacity,
        }));
        assert.equal(initial.pending, true);
        assert.ok(initial.height < 100, 'The surface starts as a compact input bar');
        assert.ok(
            Math.abs(initial.centerOffset) < 16,
            'The compact surface starts from the centre of the scene'
        );
        assert.equal(initial.overflow, 'hidden');
        assert.equal(initial.toolbarOpacity, '0');

        for (let attempt = 0; attempt < 4; attempt += 1) {
            const pending = await page
                .locator('#ta')
                .evaluate((surface) => surface.classList.contains('is-intro-pending'));
            if (!pending) break;
            await page.evaluate(() => {
                const rect = document.querySelector('#stage').getBoundingClientRect();
                scrollBy({
                    top: Math.max(1, rect.bottom - innerHeight * 0.64),
                    behavior: 'instant',
                });
            });
            await page.waitForTimeout(80);
        }
        await page.waitForFunction(() => {
            const surface = document.querySelector('#ta');
            return (
                !surface.classList.contains('is-intro-pending') &&
                !surface.classList.contains('is-intro-running')
            );
        });

        const expanded = await page.locator('#ta').evaluate((surface) => ({
            height: surface.getBoundingClientRect().height,
            centerOffset:
                (surface.getBoundingClientRect().top + surface.getBoundingClientRect().bottom) / 2 -
                (surface.closest('#stage').getBoundingClientRect().top +
                    surface.closest('#stage').getBoundingClientRect().height / 2),
        }));
        assert.ok(expanded.height > initial.height * 3, 'The surface opens into the conversation');
        assert.ok(
            Math.abs(expanded.centerOffset) < 16,
            'The surface grows symmetrically around its centre'
        );
        assert.equal(
            await page
                .locator('#ta > .ta-toolbar')
                .evaluate((toolbar) => getComputedStyle(toolbar).opacity),
            '1'
        );
        assert.equal(
            await page
                .locator('#ta > .ta-convo')
                .evaluate((panel) => getComputedStyle(panel).opacity),
            '1'
        );
        assert.deepEqual(errors, []);
    } finally {
        await page.close();
    }
});

test('user switches examples and sees the previous scene blur out as the next scene sharpens in', async () => {
    const { page, errors } = await visit();
    try {
        const transition = await page.evaluate(() => {
            const tabs = [...document.querySelectorAll('[role="tab"]')];
            tabs[1].click();
            const convo = document.querySelector('#taConvo');
            const ghost = document.querySelector('.convo-ghost');
            const hasBlur = (element) =>
                element
                    .getAnimations()
                    .flatMap((animation) => animation.effect?.getKeyframes?.() ?? [])
                    .some((frame) => String(frame.filter).includes('blur'));
            return {
                selected: tabs[1].getAttribute('aria-selected'),
                hasGhost: Boolean(ghost),
                incomingBlur: hasBlur(convo.firstElementChild),
                outgoingBlur: ghost ? hasBlur(ghost) : false,
            };
        });
        assert.equal(transition.selected, 'true');
        assert.equal(transition.hasGhost, true);
        assert.equal(transition.incomingBlur, true);
        assert.equal(transition.outgoingBlur, true);
        await page.waitForFunction(() => !document.querySelector('.convo-ghost'));
        assert.ok((await page.locator('#taConvo').textContent()).includes(answers[1]));
        assert.deepEqual(errors, []);
    } finally {
        await page.close();
    }
});

test('user chooses an example directly and keeps it until continuing to the next scroll interval', async () => {
    const { page, errors } = await visit();
    try {
        await page.getByRole('tab', { name: labels[2], exact: true }).click();
        await page.waitForTimeout(500);
        assert.equal(
            await page
                .getByRole('tab', { name: labels[2], exact: true })
                .getAttribute('aria-selected'),
            'true'
        );
        await page.clock.install();
        await page.clock.fastForward(60_000);
        assert.equal(
            await page
                .getByRole('tab', { name: labels[2], exact: true })
                .getAttribute('aria-selected'),
            'true'
        );
        await page.clock.resume();
        await page.getByRole('tab', { name: labels[2], exact: true }).press('ArrowRight');
        assert.equal(
            await page
                .getByRole('tab', { name: labels[3], exact: true })
                .evaluate((element) => element === document.activeElement),
            true
        );
        await page.getByRole('tab', { name: labels[3], exact: true }).press('Home');
        assert.equal(
            await page
                .getByRole('tab', { name: labels[0], exact: true })
                .getAttribute('aria-selected'),
            'true'
        );
        const range = await geometry(page);
        await page.evaluate(
            (top) => scrollTo({ top, behavior: 'instant' }),
            range.start + range.distance * 0.4
        );
        await page.waitForFunction(
            () =>
                document.querySelectorAll('[role="tab"]')[1].getAttribute('aria-selected') ===
                'true'
        );
        assert.deepEqual(errors, []);
    } finally {
        await page.close();
    }
});

test('user reduces motion or resizes to a short screen and keeps normal working tabs without a scroll runway', async () => {
    const { page, errors } = await visit({ reducedMotion: 'reduce' });
    try {
        assert.notEqual((await geometry(page)).position, 'sticky');
        await page.getByRole('tab', { name: labels[3], exact: true }).click();
        assert.ok((await page.locator('#taConvo').textContent()).includes(answers[3]));
        await page.emulateMedia({ reducedMotion: 'no-preference' });
        await page.waitForFunction(
            () => getComputedStyle(document.querySelector('.demo')).position === 'sticky'
        );
        await page.setViewportSize({ width: 844, height: 390 });
        await page.waitForFunction(
            () => getComputedStyle(document.querySelector('.demo')).position !== 'sticky'
        );
        await page.getByRole('tab', { name: labels[1], exact: true }).click();
        assert.ok((await page.locator('#taConvo').textContent()).includes(answers[1]));
        assert.ok((await geometry(page)).distance < 2);
        assert.deepEqual(errors, []);
    } finally {
        await page.close();
    }
});

test('user opens the page without JavaScript and reads the initial example with no reserved scroll runway', async () => {
    const { page } = await visit({ javaScriptEnabled: false });
    try {
        const range = await geometry(page);
        assert.notEqual(range.position, 'sticky');
        assert.ok(range.distance < 2);
        assert.ok((await page.locator('#taConvo').textContent()).includes(answers[0]));
    } finally {
        await page.close();
    }
});
