import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { after, before, test } from 'node:test';

const require = createRequire(new URL('../../desktop/package.json', import.meta.url));
const { chromium } = require('@playwright/test');
const url = process.env.TOUCHAI_SITE_TEST_URL || 'http://127.0.0.1:4321/';
const headline = '让AI离你再近一点';
let browser;

before(async () => {
    browser = await chromium.launch({ headless: true });
});
after(async () => browser?.close());

async function visit(options = {}, prepare, waitUntil = 'domcontentloaded', target = url) {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, ...options });
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.route('https://fonts.googleapis.com/**', (route) => route.fulfill({ body: '' }));
    await page.route('https://api.github.com/**', (route) =>
        route.fulfill({ json: { stargazers_count: 63, forks_count: 26 } })
    );
    await page.addInitScript(() => {
        window.headingShifts = 0;
        new PerformanceObserver((list) => {
            for (const entry of list.getEntries()) {
                if (!entry.hadRecentInput) window.headingShifts += entry.value;
            }
        }).observe({ type: 'layout-shift', buffered: true });
    });
    if (prepare) await prepare(page);
    await page.goto(target, { waitUntil });
    return { page, errors };
}

const visibleHeading = () => {
    const heading = document.querySelector('h1');
    return [...heading.querySelectorAll('span')].every((element) => {
        const style = getComputedStyle(element);
        return style.opacity === '1' && ['none', 'blur(0px)'].includes(style.filter);
    });
};

for (const width of [1440, 390]) {
    for (const delayed of [false, true]) {
        test(`user opens the ${width}px homepage with ${delayed ? 'a delayed' : 'a ready'} headline module and sees the slogan lead overlapping entrances`, async () => {
            let release;
            const ready = new Promise((resolve) => {
                release = resolve;
            });
            const { page, errors } = await visit(
                { viewport: { width, height: 900 } },
                async (page) => {
                    await page.addInitScript(() => {
                        const selectors = [
                            '#hero-aurora',
                            '.nav-in',
                            '.hero-sub',
                            '.hero-cta',
                            '.demo',
                        ];
                        const timing = {
                            starts: {},
                            headingEnd: null,
                            done: false,
                            backgroundHeights: [],
                        };
                        window.heroEntranceTiming = timing;
                        const sample = (now) => {
                            const pieces = [...document.querySelectorAll('h1 .blur-text-piece')];
                            if (pieces.length) {
                                const styles = pieces.map((piece) => getComputedStyle(piece));
                                if (styles.some((style) => Number(style.opacity) > 0.01)) {
                                    timing.starts.slogan ??= now;
                                }
                                if (
                                    styles.every(
                                        (style) =>
                                            style.opacity === '1' &&
                                            ['none', 'blur(0px)'].includes(style.filter)
                                    )
                                )
                                    timing.headingEnd ??= now;
                            }
                            let settledGroups = 0;
                            for (const selector of selectors) {
                                const element = document.querySelector(selector);
                                if (!element) continue;
                                const opacity = Number(getComputedStyle(element).opacity);
                                if (selector === '#hero-aurora' && opacity > 0.01)
                                    timing.backgroundHeights.push(
                                        element.getBoundingClientRect().height
                                    );
                                if (opacity > 0.01) timing.starts[selector] ??= now;
                                if (opacity === 1) settledGroups++;
                            }
                            timing.done =
                                timing.headingEnd !== null && settledGroups === selectors.length;
                            if (!timing.done) requestAnimationFrame(sample);
                        };
                        requestAnimationFrame(sample);
                    });
                    if (delayed) {
                        await page.route('**/*', async (route) => {
                            if (
                                route.request().resourceType() === 'script' &&
                                /BlurText\.(?:astro|js)/.test(route.request().url())
                            )
                                await ready;
                            await route.fallback();
                        });
                    }
                },
                'commit'
            );
            try {
                if (delayed) {
                    await page.locator('h1').waitFor({ state: 'attached' });
                    await page.waitForTimeout(800);
                }
                release();
                await page.waitForFunction(() => window.heroEntranceTiming.done, null, {
                    timeout: 6000,
                });
                const { starts, headingEnd, backgroundHeights } = await page.evaluate(
                    () => window.heroEntranceTiming
                );
                assert.ok(
                    backgroundHeights[0] < backgroundHeights.at(-1) * 0.8,
                    'The background grows from the top instead of appearing at full height'
                );
                assert.ok(
                    backgroundHeights.every(
                        (height, index) => !index || height >= backgroundHeights[index - 1] - 1
                    ),
                    'The background never shrinks back to replay its entrance'
                );
                const groups = ['#hero-aurora', '.nav-in', '.hero-sub', '.hero-cta', '.demo'];
                for (const [index, selector] of groups.entries()) {
                    assert.ok(
                        starts[selector] > starts.slogan,
                        `${selector} follows the slogan: ${JSON.stringify(starts)}`
                    );
                    if (index)
                        assert.ok(
                            starts[selector] >= starts[groups[index - 1]],
                            'Groups appear in reading order'
                        );
                    assert.ok(
                        starts[selector] < headingEnd,
                        `${selector} overlaps the slogan's entrance`
                    );
                }
                assert.ok(starts['.demo'] > starts['.nav-in'], 'The groups are staggered');
                assert.deepEqual(errors, []);
            } finally {
                release();
                await page.close();
            }
        });
    }
}

test('user sees no headline flash before a delayed animation script starts', async () => {
    let release;
    const ready = new Promise((resolve) => {
        release = resolve;
    });
    const { page, errors } = await visit(
        {},
        async (page) => {
            await page.route('**/*', async (route) => {
                if (route.request().resourceType() === 'script') await ready;
                await route.fallback();
            });
        },
        'commit'
    );
    try {
        await page.locator('h1').waitFor({ state: 'attached' });
        const initiallyHidden = await page.locator('h1').evaluate(async (heading) => {
            await new Promise(requestAnimationFrame);
            await new Promise(requestAnimationFrame);
            return [...heading.querySelectorAll('.blur-text-piece')].every(
                (piece) => getComputedStyle(piece).opacity === '0'
            );
        });
        assert.equal(initiallyHidden, true, 'The first paint must not show the finished headline');
        assert.equal(
            await page
                .locator('#hero-aurora')
                .evaluate((element) => getComputedStyle(element).opacity),
            '0',
            'The background waits for the slogan instead of flashing before it'
        );
        release();
        await page.waitForFunction(
            () =>
                [...document.querySelectorAll('h1 span')].some((piece) =>
                    getComputedStyle(piece).filter.startsWith('blur(')
                ),
            null,
            { timeout: 5000 }
        );
        await page.waitForFunction(visibleHeading, null, { timeout: 5000 });
        assert.deepEqual(errors, []);
    } finally {
        release();
        await page.close();
    }
});

test('user still sees the entrance when a stylesheet takes longer to load', async () => {
    const { page, errors } = await visit({}, async (page) => {
        await page.route('https://fonts.googleapis.com/**', async (route) => {
            await new Promise((resolve) => setTimeout(resolve, 3200));
            await route.fulfill({ body: '' });
        });
    });
    try {
        await page.waitForFunction(
            () =>
                [...document.querySelectorAll('h1 span')].some((piece) =>
                    getComputedStyle(piece).filter.startsWith('blur(')
                ),
            null,
            { timeout: 2500 }
        );
        await page.waitForFunction(visibleHeading, null, { timeout: 5000 });
        assert.deepEqual(errors, []);
    } finally {
        await page.close();
    }
});

test('user keeps readable content when animation scripts arrive after the fallback', async () => {
    let release;
    const ready = new Promise((resolve) => {
        release = resolve;
    });
    const { page, errors } = await visit(
        {},
        async (page) => {
            await page.route('**/*', async (route) => {
                if (route.request().resourceType() === 'script') await ready;
                await route.fallback();
            });
        },
        'commit'
    );
    try {
        await page.locator('h1').waitFor({ state: 'attached' });
        await page.waitForTimeout(3200);
        assert.equal(await page.evaluate(visibleHeading), true);
        release();
        await page.waitForFunction(() => document.documentElement.classList.contains('js'));
        const staysVisible = await page.evaluate(async () => {
            for (let frame = 0; frame < 90; frame++) {
                await new Promise(requestAnimationFrame);
                if (
                    [...document.querySelectorAll('h1 span, .rv, .rise, #hero-aurora')].some(
                        (element) => getComputedStyle(element).opacity !== '1'
                    )
                )
                    return false;
            }
            return true;
        });
        assert.equal(staysVisible, true, 'Late scripts cannot restart a visible entrance');
        assert.deepEqual(errors, []);
    } finally {
        release();
        await page.close();
    }
});

test('user sees page groups enter once and remain visible when returning', async () => {
    const { page, errors } = await visit();
    try {
        const groups = ['.nav-in', '.hero-sub', '.hero-cta', '.demo'];
        await page.waitForFunction(
            (selectors) =>
                selectors.every((selector) => {
                    const element = document.querySelector(selector);
                    return element
                        .getAnimations()
                        .some((animation) => animation.playState === 'running');
                }),
            groups
        );
        for (const selector of ['#action h2', '#moments .moment', '.foot-grid']) {
            await page.locator(selector).first().scrollIntoViewIfNeeded();
            await page.waitForFunction((selector) => {
                const element = document.querySelector(selector);
                return (
                    getComputedStyle(element).opacity === '1' &&
                    element.getAnimations().every((animation) => animation.playState !== 'running')
                );
            }, selector);
        }
        await page.evaluate(() => scrollTo({ top: 0, behavior: 'instant' }));
        assert.equal(
            await page.evaluate(
                (selectors) =>
                    selectors.every((selector) => {
                        const element = document.querySelector(selector);
                        return (
                            getComputedStyle(element).opacity === '1' &&
                            !element.getAnimations().length
                        );
                    }),
                groups
            ),
            true
        );
        assert.deepEqual(errors, []);
    } finally {
        await page.close();
    }
});

for (const width of [1440, 390]) {
    test(`user sees the headline sharpen once without shifting or overflowing at ${width}px`, async () => {
        const { page, errors } = await visit({ viewport: { width, height: 900 } });
        try {
            const heading = page.getByRole('heading', { level: 1, name: headline, exact: true });
            assert.equal(await heading.count(), 1);
            await page.waitForFunction(
                () => {
                    const letters = [...document.querySelectorAll('h1 span')].filter((element) =>
                        getComputedStyle(element).filter.startsWith('blur(')
                    );
                    return (
                        letters.length > 1 &&
                        Number(getComputedStyle(letters[0]).opacity) >
                            Number(getComputedStyle(letters.at(-1)).opacity)
                    );
                },
                null,
                { timeout: 5000 }
            );
            await page.waitForFunction(visibleHeading, null, { timeout: 5000 });
            assert.equal(
                await page.evaluate(() => document.documentElement.scrollWidth > innerWidth),
                false
            );
            assert.equal((await heading.textContent()).replace(/\s+/g, ''), headline);
            assert.equal(
                await heading.evaluate(
                    (element) =>
                        element
                            .getAnimations({ subtree: true })
                            .filter((a) => a.playState === 'running').length
                ),
                0
            );
            assert.equal(await page.evaluate(() => window.headingShifts), 0);
            assert.deepEqual(errors, []);
        } finally {
            await page.close();
        }
    });
}

test('user reads a still headline when requesting reduced motion before or during playback', async () => {
    const { page, errors } = await visit({ reducedMotion: 'reduce' });
    try {
        assert.equal(await page.getByRole('heading', { level: 1, name: headline }).count(), 1);
        assert.equal(await page.evaluate(visibleHeading), true);
        await page.emulateMedia({ reducedMotion: 'no-preference' });
        await page.reload({ waitUntil: 'domcontentloaded' });
        await page.waitForFunction(() =>
            [...document.querySelectorAll('h1 span')].some((element) =>
                getComputedStyle(element).filter.startsWith('blur(')
            )
        );
        await page.emulateMedia({ reducedMotion: 'reduce' });
        await page.waitForFunction(visibleHeading, null, { timeout: 5000 });
        assert.equal(
            await page
                .locator('.rv, .rise')
                .evaluateAll((elements) =>
                    elements.every((element) => getComputedStyle(element).opacity === '1')
                ),
            true
        );
        assert.deepEqual(errors, []);
    } finally {
        await page.close();
    }
});

test('user reads the complete heading on a phone when JavaScript is disabled', async () => {
    const { page } = await visit({
        javaScriptEnabled: false,
        viewport: { width: 390, height: 844 },
    });
    try {
        const heading = page.getByRole('heading', { level: 1, name: headline, exact: true });
        assert.equal(await heading.isVisible(), true);
        assert.equal((await heading.textContent()).replace(/\s+/g, ''), headline);
        assert.equal(await page.evaluate(visibleHeading), true);
        assert.equal(
            await page
                .locator('.rise')
                .evaluateAll((elements) =>
                    elements.every((element) => getComputedStyle(element).opacity === '1')
                ),
            true
        );
        assert.equal(
            await page.evaluate(() => document.documentElement.scrollWidth > innerWidth),
            false
        );
    } finally {
        await page.close();
    }
});

test('user opens a section link and returns to a readable hero after the entrance fallback', async () => {
    let release;
    const ready = new Promise((resolve) => {
        release = resolve;
    });
    const { page, errors } = await visit(
        {},
        async (page) => {
            await page.route('**/*', async (route) => {
                if (
                    route.request().resourceType() === 'script' &&
                    /BlurText\.(?:astro|js)/.test(route.request().url())
                )
                    await ready;
                await route.fallback();
            });
        },
        'commit',
        `${url}#download`
    );
    try {
        // Commit the anchor position before the observer can see the transient top viewport.
        await page.locator('#download').waitFor({ state: 'attached' });
        await page
            .locator('#download')
            .evaluate((element) => element.scrollIntoView({ behavior: 'instant' }));
        await page.waitForFunction(() => scrollY > innerHeight);
        release();
        await page.waitForLoadState('domcontentloaded');
        await page.waitForFunction(
            () =>
                !document.documentElement.dataset.blur &&
                getComputedStyle(document.querySelector('.nav-in')).opacity === '1'
        );
        await page.evaluate(() => scrollTo({ top: 0, behavior: 'instant' }));
        const staysVisible = await page.evaluate(async () => {
            for (let frame = 0; frame < 60; frame++) {
                await new Promise(requestAnimationFrame);
                if (
                    [...document.querySelectorAll('h1 span, .rise')].some(
                        (element) => getComputedStyle(element).opacity !== '1'
                    )
                )
                    return false;
            }
            return true;
        });
        assert.equal(staysVisible, true, 'Returning cannot restart an entrance after the fallback');
        assert.deepEqual(errors, []);
    } finally {
        release();
        await page.close();
    }
});

test('user keeps a readable headline when its element is detached during the entrance and restored', async () => {
    const { page, errors } = await visit();
    try {
        await page.waitForFunction(() =>
            [...document.querySelectorAll('h1 span')].some((piece) =>
                getComputedStyle(piece).filter.startsWith('blur(')
            )
        );
        await page.evaluate(() => {
            const element = document.querySelector('touchai-blur-text');
            const parent = element.parentElement;
            element.remove();
            parent.append(element);
        });
        await page.waitForFunction(visibleHeading, null, { timeout: 1000 });
        assert.equal(
            await page
                .locator('h1')
                .evaluate((heading) => heading.getAnimations({ subtree: true }).length),
            0
        );
        assert.deepEqual(errors, []);
    } finally {
        await page.close();
    }
});
