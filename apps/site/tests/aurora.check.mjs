import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { after, before, test } from 'node:test';

const require = createRequire(new URL('../../desktop/package.json', import.meta.url));
const { chromium } = require('@playwright/test');
const url = process.env.TOUCHAI_SITE_TEST_URL || 'http://127.0.0.1:4321/';
let browser;

before(async () => {
    browser = await chromium.launch({
        headless: true,
        args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
    });
});
after(async () => browser?.close());

async function visit(options = {}, initialize, destination = url) {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, ...options });
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.route('https://api.github.com/**', (route) =>
        route.fulfill({ json: { stargazers_count: 63, forks_count: 26 } })
    );
    await page.route('https://fonts.googleapis.com/**', (route) => route.fulfill({ body: '' }));
    await page.addInitScript(() => {
        // Exercise the shader on CI's software GPU; production may decline that device.
        const getContext = HTMLCanvasElement.prototype.getContext;
        HTMLCanvasElement.prototype.getContext = function (kind, options, ...args) {
            return getContext.call(
                this,
                kind,
                kind === 'webgl2' ? { ...options, failIfMajorPerformanceCaveat: false } : options,
                ...args
            );
        };
        const getParameter = WebGL2RenderingContext.prototype.getParameter;
        WebGL2RenderingContext.prototype.getParameter = function (parameter) {
            const debug = this.getExtension('WEBGL_debug_renderer_info');
            return debug && parameter === debug.UNMASKED_RENDERER_WEBGL
                ? 'Test hardware renderer'
                : getParameter.call(this, parameter);
        };
        // Observe the real GPU boundary, including whether it draws while out of view.
        window.auroraDraws = 0;
        window.auroraAlpha = 0;
        const draw = WebGL2RenderingContext.prototype.drawArrays;
        WebGL2RenderingContext.prototype.drawArrays = function (...args) {
            draw.apply(this, args);
            window.auroraDraws++;
            window.auroraLastReduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
            const pixel = new Uint8Array(4);
            this.readPixels(1, this.canvas.height - 2, 1, 1, this.RGBA, this.UNSIGNED_BYTE, pixel);
            window.auroraAlpha = pixel[3];
            window.auroraFirstAlpha ??= pixel[3];
        };
    });
    if (initialize) await page.addInitScript(initialize);
    await page.goto(destination, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => document.documentElement.classList.contains('js'));
    return { page, errors };
}

async function settledDraws(page) {
    await page.waitForTimeout(150);
    return page.evaluate(() => window.auroraDraws);
}

for (const width of [1440, 390]) {
    test(`user sees the aurora behind usable navigation when opening a ${width}px screen`, async () => {
        const { page, errors } = await visit({
            viewport: { width, height: width === 390 ? 844 : 900 },
            hasTouch: width === 390,
            isMobile: width === 390,
        });
        try {
            await page.locator('#hero-aurora canvas').waitFor();
            assert.equal(await page.locator('#hero-aurora canvas').count(), 1);
            await page.waitForFunction(() => window.auroraAlpha > 0);
            const layout = await page.evaluate(() => {
                const effect = document.querySelector('#hero-aurora');
                const rect = effect.getBoundingClientRect();
                const canvas = effect.querySelector('canvas');
                const links = [...document.querySelectorAll('#nav a, .hero-cta a')];
                return {
                    top: rect.top,
                    width: rect.width,
                    hidden: effect.getAttribute('aria-hidden'),
                    overflow: document.documentElement.scrollWidth > innerWidth,
                    pixelRatio: canvas.width / rect.width,
                    clickable: links.every((link) => {
                        const r = link.getBoundingClientRect();
                        return link.contains(
                            document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)
                        );
                    }),
                };
            });
            assert.equal(layout.top, 0);
            assert.equal(layout.width, width);
            assert.equal(layout.hidden, 'true');
            assert.equal(layout.overflow, false);
            assert.ok(layout.pixelRatio <= 1);
            assert.equal(layout.clickable, true);
            assert.equal(await page.getByRole('button', { name: '暂停背景动画' }).count(), 0);
            const drawing = await settledDraws(page);
            await page.waitForFunction((count) => window.auroraDraws > count, drawing);
            const screenshots = process.env.TOUCHAI_SITE_SCREENSHOTS;
            if (screenshots) {
                await mkdir(screenshots, { recursive: true });
                await page.waitForTimeout(2800);
                await page.screenshot({ path: join(screenshots, `hero-${width}.png`) });
            }
            await page.locator('#nav a[href="#download"]').click();
            await page.waitForFunction(() => scrollY > 100);
            const navigation = await page.locator('#nav').evaluate((nav) => ({
                color: getComputedStyle(nav).backgroundColor,
                image: getComputedStyle(nav).backgroundImage,
            }));
            assert.equal(navigation.color, 'rgba(0, 0, 0, 0)');
            assert.match(navigation.image, /linear-gradient/);
            await page.locator('#nav .brand').click();
            await page.waitForFunction(() => scrollY < 1);
            await page.keyboard.press('Control+k');
            assert.equal(await page.locator('#pal').evaluate((element) => element.hidden), false);
            await page.locator('#palInput').press('Escape');
            assert.deepEqual(errors, []);
        } finally {
            await page.close();
        }
    });
}

test('user stops background work when scrolling away and resumes it when returning', async () => {
    const { page, errors } = await visit();
    try {
        await page.waitForFunction(() => window.auroraAlpha > 0);
        const dropped = await page.evaluate(async () => {
            const previous = await new Promise((resolve) => {
                // Intersection notifications can arrive well after a synchronous scroll.
                const observer = new IntersectionObserver(([entry]) => {
                    if (entry.isIntersecting) return;
                    observer.disconnect();
                    resolve(window.auroraDraws);
                });
                observer.observe(document.querySelector('#hero-aurora'));
                window.scrollTo({ top: 2000, behavior: 'instant' });
            });
            for (let frame = 0; frame < 12; frame++) await new Promise(requestAnimationFrame);
            return { previous, current: window.auroraDraws };
        });
        assert.equal(dropped.current, dropped.previous);
        await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
        await page.waitForFunction((count) => window.auroraDraws > count, dropped.current);
        assert.deepEqual(errors, []);
    } finally {
        await page.close();
    }
});

test('user lands on downloads without initializing the offscreen background and sees it on returning to the top', async () => {
    const { page, errors } = await visit(
        {},
        () => {
            const getContext = HTMLCanvasElement.prototype.getContext;
            window.auroraContextRequests = 0;
            HTMLCanvasElement.prototype.getContext = function (kind, ...args) {
                if (kind === 'webgl2') window.auroraContextRequests++;
                return getContext.call(this, kind, ...args);
            };
        },
        new URL('#download', url).href
    );
    try {
        await page.locator('#download').waitFor();
        await page.waitForFunction(
            () => document.querySelector('#hero-aurora').getBoundingClientRect().bottom < 0
        );
        // Allow deferred rendering work to run before checking the offscreen budget.
        await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 200)));
        assert.equal(await page.evaluate(() => window.auroraContextRequests), 0);
        await page.locator('#nav .brand').click();
        await page.waitForFunction(() => window.auroraAlpha > 0);
        assert.equal(await page.evaluate(() => window.auroraContextRequests), 1);
        assert.deepEqual(errors, []);
    } finally {
        await page.close();
    }
});

test('user sees continuous color when the shader replaces the initial hero background', async () => {
    const { page, errors } = await visit();
    try {
        await page.waitForFunction(() => window.auroraDraws > 0);
        assert.ok(
            await page.evaluate(() => window.auroraFirstAlpha >= 30),
            'The first shader frame has color instead of clearing the fallback to transparent'
        );
        assert.deepEqual(errors, []);
    } finally {
        await page.close();
    }
});

test('user sees a still background when the browser requests reduced motion', async () => {
    const { page, errors } = await visit({ reducedMotion: 'reduce' });
    try {
        await page.waitForFunction(() => window.auroraAlpha > 0);
        const initial = await settledDraws(page);
        await page.mouse.move(300, 120);
        await page.waitForTimeout(250);
        assert.equal(await page.evaluate(() => window.auroraDraws), initial);
        assert.equal(await page.getByRole('button', { name: '暂停背景动画' }).count(), 0);
        await page.emulateMedia({ reducedMotion: 'no-preference' });
        await page.waitForFunction((count) => window.auroraDraws > count, initial);
        await page.emulateMedia({ reducedMotion: 'reduce' });
        await page.waitForFunction(() => window.auroraLastReduced === true);
        const stopped = await settledDraws(page);
        await page.waitForTimeout(250);
        assert.equal(await page.evaluate(() => window.auroraDraws), stopped);
        assert.deepEqual(errors, []);
    } finally {
        await page.close();
    }
});

test('user keeps a moving pastel hero and can open the palette when WebGL is unavailable', async () => {
    const { page, errors } = await visit({}, () => {
        const getContext = HTMLCanvasElement.prototype.getContext;
        HTMLCanvasElement.prototype.getContext = function (kind, ...args) {
            return kind === 'webgl2' ? null : getContext.call(this, kind, ...args);
        };
    });
    try {
        assert.equal(await page.locator('#hero-aurora').count(), 1);
        const fallback = await page.locator('#hero-aurora').evaluate((element) => {
            const style = getComputedStyle(element, '::before');
            return { background: style.backgroundImage, opacity: style.opacity };
        });
        assert.match(fallback.background, /gradient/);
        assert.equal(fallback.opacity, '1');
        await page.waitForFunction(() =>
            document
                .querySelector('#hero-aurora')
                .getAnimations({ subtree: true })
                .some((a) => a.playState === 'running')
        );
        const first = await page
            .locator('#hero-aurora')
            .evaluate((element) => getComputedStyle(element, '::before').transform);
        await page.waitForTimeout(300);
        assert.notEqual(
            await page
                .locator('#hero-aurora')
                .evaluate((element) => getComputedStyle(element, '::before').transform),
            first
        );
        await page.evaluate(() => scrollTo({ top: 2000, behavior: 'instant' }));
        await page.waitForFunction(() =>
            document
                .querySelector('#hero-aurora')
                .getAnimations({ subtree: true })
                .every((a) => a.playState !== 'running')
        );
        await page.keyboard.press('Control+k');
        assert.equal(await page.locator('#pal').evaluate((element) => element.hidden), false);
        assert.deepEqual(errors, []);
    } finally {
        await page.close();
    }
});

test('user sees visible color movement and fixed paper texture on a low-powered screen', async () => {
    const { page, errors } = await visit({}, () => {
        Object.defineProperty(navigator, 'hardwareConcurrency', { get: () => 2 });
        Object.defineProperty(navigator, 'deviceMemory', { get: () => 2 });
        const draw = WebGL2RenderingContext.prototype.drawArrays;
        window.auroraSamples = [];
        WebGL2RenderingContext.prototype.drawArrays = function (...args) {
            draw.apply(this, args);
            if (window.auroraSamples.length < 2 || performance.now() - window.lastSample > 1000) {
                const pixel = new Uint8Array(4);
                this.readPixels(
                    Math.floor(this.canvas.width * 0.35),
                    Math.floor(this.canvas.height * 0.75),
                    1,
                    1,
                    this.RGBA,
                    this.UNSIGNED_BYTE,
                    pixel
                );
                window.auroraSamples.push([...pixel]);
                window.lastSample = performance.now();
            }
        };
    });
    try {
        await page.waitForFunction(() => window.auroraSamples.length >= 5);
        const state = await page.locator('#hero-aurora').evaluate((element) => {
            const canvas = element.querySelector('canvas');
            const grain = getComputedStyle(element, '::after');
            return {
                pixels: canvas.width * canvas.height,
                grain: grain.backgroundImage,
                grainAnimation: grain.animationName,
                samples: window.auroraSamples.slice(-3),
            };
        });
        assert.ok(state.pixels <= 100000, 'The low-powered drawing buffer is bounded');
        const cadenceStart = await page.evaluate(() => ({
            draws: window.auroraDraws,
            time: performance.now(),
        }));
        await page.waitForTimeout(2000);
        const cadenceEnd = await page.evaluate(() => ({
            draws: window.auroraDraws,
            time: performance.now(),
        }));
        assert.ok(
            cadenceEnd.draws - cadenceStart.draws <=
                Math.ceil(((cadenceEnd.time - cadenceStart.time) * 24) / 1000) + 2,
            'The low-powered background stays within its 24fps budget'
        );
        assert.match(state.grain, /paper-grain/);
        assert.equal(state.grainAnimation, 'none');
        assert.ok(
            state.samples.some((sample) =>
                sample.some((channel, i) => Math.abs(channel - state.samples[0][i]) >= 2)
            ),
            'Color changes are observable within two seconds'
        );
        assert.deepEqual(errors, []);
    } finally {
        await page.close();
    }
});

test('user keeps responsive hero controls when only a software renderer is available', async () => {
    const { page, errors } = await visit({}, () => {
        const getContext = HTMLCanvasElement.prototype.getContext;
        HTMLCanvasElement.prototype.getContext = function (kind, ...args) {
            if (kind === 'webgl2') window.auroraContextAttempted = true;
            return getContext.call(this, kind, ...args);
        };
        const getParameter = WebGL2RenderingContext.prototype.getParameter;
        WebGL2RenderingContext.prototype.getParameter = function (parameter) {
            const debug = this.getExtension('WEBGL_debug_renderer_info');
            return debug && parameter === debug.UNMASKED_RENDERER_WEBGL
                ? 'ANGLE (Google, SwiftShader Device (Subzero), SwiftShader driver)'
                : getParameter.call(this, parameter);
        };
    });
    try {
        await page.waitForFunction(() => window.auroraContextAttempted);
        await page.waitForTimeout(200);
        assert.equal(await page.locator('#hero-aurora').getAttribute('data-ready'), null);
        assert.equal(await page.evaluate(() => window.auroraDraws), 0);
        assert.equal(
            await page
                .locator('#hero-aurora')
                .evaluate((element) => getComputedStyle(element, '::before').opacity),
            '1'
        );
        await page.keyboard.press('Control+k');
        assert.equal(await page.locator('#pal').evaluate((element) => element.hidden), false);
        assert.deepEqual(errors, []);
    } finally {
        await page.close();
    }
});

test('user recovers the background after graphics context loss and component remount', async () => {
    const { page, errors } = await visit();
    try {
        await page.waitForFunction(() => window.auroraAlpha > 0);
        await page.evaluate(() => {
            window.auroraContext = document
                .querySelector('#hero-aurora canvas')
                .getContext('webgl2');
            window.auroraLoss = window.auroraContext.getExtension('WEBGL_lose_context');
            window.auroraLoss.loseContext();
        });
        const lost = await settledDraws(page);
        await page.waitForTimeout(250);
        assert.equal(await page.evaluate(() => window.auroraDraws), lost);
        await page.evaluate(() => window.auroraLoss.restoreContext());
        await page.waitForFunction((count) => window.auroraDraws > count, lost);
        await page.evaluate(() => {
            window.detachedAurora = document.querySelector('#hero-aurora');
            window.detachedAurora.remove();
        });
        const detached = await settledDraws(page);
        await page.waitForTimeout(250);
        assert.equal(await page.evaluate(() => window.auroraDraws), detached);
        await page.evaluate(() => document.querySelector('#top').prepend(window.detachedAurora));
        await page.waitForFunction((count) => window.auroraDraws > count, detached);
        assert.deepEqual(errors, []);
    } finally {
        await page.close();
    }
});
