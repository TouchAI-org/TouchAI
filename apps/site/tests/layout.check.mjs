// Browser smoke test against a running site (default: the dev server):
//   pnpm --filter @touchai/site dev & node --test apps/site/tests/layout.check.mjs
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';

const require = createRequire(new URL('../../desktop/package.json', import.meta.url));
const { chromium } = require('@playwright/test');
const url = process.env.TOUCHAI_SITE_TEST_URL ?? 'http://127.0.0.1:4321/';

for (const [name, viewport] of [
    ['desktop', { width: 1440, height: 900 }],
    ['mobile', { width: 390, height: 844 }],
]) {
    test(`${name}: no sideways scroll, hero animates, scenes follow the scroll`, async () => {
        const browser = await chromium.launch();
        try {
            const page = await browser.newPage({ viewport });
            const errors = [];
            page.on('pageerror', (error) => errors.push(error.message));
            await page.goto(url, { waitUntil: 'networkidle' });
            assert.equal(
                await page.evaluate(() => document.documentElement.scrollWidth - innerWidth),
                0
            );

            // The hero is option 1: the input types its own context and question, no buttons below it.
            await page.waitForFunction(
                () => document.querySelector('#hcTyped')?.textContent.length > 0,
                null,
                { timeout: 8000 }
            );
            assert.equal(await page.locator('#top .hero-cta').count(), 0);
            assert.equal(await page.locator('#top a.btn').count(), 0);

            await page.locator('[data-step="action"]').scrollIntoViewIfNeeded();
            await page.mouse.wheel(0, 1);
            await page.waitForFunction(
                () => document.querySelector('#sceneWin')?.dataset.scene === 'action',
                null,
                {
                    timeout: 4000,
                }
            );
            assert.deepEqual(errors, []);
        } finally {
            await browser.close();
        }
    });
}

test('concept prototypes play when SITE_CONCEPTS builds them', async (t) => {
    const browser = await chromium.launch();
    try {
        const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
        const response = await page.goto(new URL('concepts/a/', url).href, {
            waitUntil: 'networkidle',
        });
        if (!response || response.status() !== 200) {
            t.skip('concept pages not built (set SITE_CONCEPTS=1)');
            return;
        }
        assert.match(await page.getAttribute('meta[name="robots"]', 'content'), /noindex/);
        await page.locator('#conceptA').scrollIntoViewIfNeeded();
        await page.waitForFunction(
            () => document.querySelector('#caWin')?.classList.contains('p-sent'),
            null,
            { timeout: 8000 }
        );
    } finally {
        await browser.close();
    }
});

test('hero options: three simple first screens on the same page', async (t) => {
    const browser = await chromium.launch();
    try {
        for (const n of [1, 2, 3]) {
            const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
            const errors = [];
            page.on('pageerror', (error) => errors.push(error.message));
            const response = await page.goto(new URL(`concepts/hero-${n}/`, url).href, {
                waitUntil: 'networkidle',
            });
            if (!response || response.status() !== 200) {
                t.skip('concept pages not built (set SITE_CONCEPTS=1)');
                return;
            }
            assert.match(await page.getAttribute('meta[name="robots"]', 'content'), /noindex/);
            assert.equal(
                await page.evaluate(() => document.documentElement.scrollWidth - innerWidth),
                0
            );
            await page.waitForFunction(
                (variant) => {
                    const win = document.querySelector('#hcWin');
                    return variant === 2
                        ? win.classList.contains('p-sent') &&
                              document.querySelector('#hcTyped').textContent === ''
                        : win.classList.contains('p-ask') &&
                              document.querySelector('#hcTyped').textContent.length > 0;
                },
                n,
                { timeout: 12000 }
            );
            // One window and nothing else on the first screen; the page below is the normal one.
            assert.equal(await page.locator('.hero [data-src]').count(), n === 3 ? 4 : 0);
            await page.locator('#statement').scrollIntoViewIfNeeded();
            assert.ok(await page.locator('#sceneDemo').count());
            assert.deepEqual(errors, []);
            await page.close();
        }
    } finally {
        await browser.close();
    }
});

test('statement is pinned alone; scene 01 tabs follow the scroll; highlights are never black', async () => {
    const browser = await chromium.launch();
    try {
        const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
        await page.goto(url, { waitUntil: 'networkidle' });
        await page.addStyleTag({ content: 'html{scroll-behavior:auto !important}' });
        await page.evaluate(() => {
            const el = document.querySelector('#statementSec');
            scrollTo(
                0,
                el.getBoundingClientRect().top + scrollY + (el.offsetHeight - innerHeight) * 0.4
            );
        });
        await page.waitForTimeout(900);
        const pinned = await page.evaluate(() => {
            const pin = document.querySelector('.statement-pin').getBoundingClientRect();
            return {
                top: Math.round(pin.top),
                height: Math.round(pin.height),
                focus: document.body.classList.contains('is-focus'),
                nav: Number(getComputedStyle(document.querySelector('#nav')).opacity) < 0.05,
                hi: [...document.querySelectorAll('#statement .w--hi.on')].map(
                    (el) => getComputedStyle(el).color
                ),
                icons: document.querySelectorAll('#statement .st-ic').length,
                lit: document.querySelectorAll('#statement .w.on').length,
            };
        });
        assert.deepEqual(
            [pinned.top, pinned.height, pinned.focus, pinned.nav, pinned.icons],
            [0, 900, false, false, 2],
            'the line is pinned and the nav stays'
        );
        assert.deepEqual(
            pinned.hi,
            ['rgb(45, 120, 251)', 'rgb(45, 120, 251)'].slice(0, pinned.hi.length),
            '切换 and 复制粘贴 are brand blue once lit'
        );
        assert.ok(pinned.lit > 0, 'words are lighting up');

        // Tabs count from the moment the scene window pins; the first one keeps a full stage.
        const tabAt = async (fraction) => {
            await page.evaluate((f) => {
                const el = document.querySelector('.step[data-step="context"]');
                const pin = parseFloat(
                    getComputedStyle(document.querySelector('.scene-sticky')).top
                );
                const run = el.offsetHeight - (innerHeight * 0.5 - pin);
                scrollTo({
                    top: el.getBoundingClientRect().top + scrollY - pin + run * f,
                    behavior: 'instant',
                });
            }, fraction);
            await page.waitForTimeout(350);
            return page.evaluate(() => document.querySelector('#sceneDemo').dataset.ctx);
        };
        assert.equal(await tabAt(0.01), 'clip', 'just pinned: still the first tab');
        assert.equal(await tabAt(0.2), 'clip', 'the first tab holds its whole segment');
        assert.equal(await tabAt(0.3), 'shot');
        assert.equal(await tabAt(0.55), 'file');
        assert.equal(await tabAt(0.9), 'web');
        const room = await page.evaluate(() => {
            const win = document.querySelector('#sceneDemo .sx-win').getBoundingClientRect();
            const bubble = document
                .querySelector('#sceneDemo .convo[data-convo="web"] .msg-u')
                .getBoundingClientRect();
            return bubble.top - win.top;
        });
        assert.ok(room >= 16, `space above the first bubble (${room}px)`);
        await page.click('[data-demo="shot"]');
        assert.equal(
            await page.evaluate(() => document.querySelector('#sceneDemo').dataset.ctx),
            'shot'
        );

        const dark = await page.evaluate(() => {
            const lum = (c) => {
                const [r, g, b] = c.match(/[\d.]+/g).map(Number);
                return 0.2126 * r + 0.7152 * g + 0.0722 * b;
            };
            return ['.sx-tabs [aria-pressed="true"]', '.plat[data-recommended] .plat-btn']
                .map((sel) => document.querySelector(sel))
                .filter(Boolean)
                .map((el) => lum(getComputedStyle(el).backgroundColor))
                .filter((l) => l < 140);
        });
        assert.deepEqual(dark, [], 'active states are not dark fills');
    } finally {
        await browser.close();
    }
});

test('Alt Space section: scroll summons over a veil, hiding applies in place', async () => {
    const browser = await chromium.launch();
    try {
        const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
        await page.goto(url, { waitUntil: 'networkidle' });
        await page.addStyleTag({ content: 'html{scroll-behavior:auto !important}' });
        const at = async (fraction) => {
            await page.evaluate((f) => {
                const el = document.querySelector('#altTour');
                const top = el.getBoundingClientRect().top + scrollY;
                scrollTo({ top: top + (el.offsetHeight - innerHeight) * f, behavior: 'instant' });
            }, fraction);
            await page.waitForTimeout(250);
            return page.evaluate(() => {
                const tour = document.querySelector('#altTour');
                const win = document.querySelector('#altWin');
                return {
                    step: tour.dataset.step,
                    summoned: tour.classList.contains('is-summoned'),
                    sent: win.classList.contains('p-sent'),
                    open: win.classList.contains('p-open') && !win.classList.contains('p-close'),
                    docDone: document
                        .querySelector('#altTour .app--doc')
                        .classList.contains('is-done'),
                    windows: [...tour.querySelectorAll('.app')].filter(
                        (el) => getComputedStyle(el).opacity === '1'
                    ).length,
                };
            });
        };
        const arrive = await at(0.01);
        assert.deepEqual(
            [arrive.step, arrive.summoned, arrive.open, arrive.windows],
            ['doc', false, false, 5]
        );
        const answer = await at(0.12);
        assert.deepEqual([answer.summoned, answer.sent, answer.open], [true, true, true]);
        const applied = await at(0.185);
        assert.deepEqual([applied.summoned, applied.open, applied.docDone], [false, false, true]);
        const web = await at(0.32);
        assert.deepEqual([web.step, web.sent, web.docDone], ['web', true, true]);
    } finally {
        await browser.close();
    }
});

test('reduced motion: everything rests in its final, readable state', async () => {
    const browser = await chromium.launch();
    try {
        const page = await browser.newPage({
            viewport: { width: 1440, height: 900 },
            reducedMotion: 'reduce',
        });
        await page.goto(url, { waitUntil: 'networkidle' });
        const state = await page.evaluate(() => ({
            stage: document.querySelector('#hcWin')?.className,
            typed: document.querySelector('#hcTyped')?.textContent,
            unlit: document.querySelectorAll('#statement .w:not(.on)').length,
            hidden: document.querySelectorAll('.rv:not(.in)').length,
        }));
        assert.equal(state.stage, 'hc-win sw p-chip p-ask');
        assert.ok(state.typed.length > 0, 'the question is already typed');
        assert.equal(state.unlit, 0);
        assert.equal(state.hidden, 0);
        assert.equal(
            await page.evaluate(() =>
                document.querySelector('#altWin')?.classList.contains('p-sent')
            ),
            true
        );
    } finally {
        await browser.close();
    }
});

test('scenes use the app components; cards and panels hold their shape', async () => {
    const browser = await chromium.launch();
    try {
        const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
        const errors = [];
        page.on('pageerror', (error) => errors.push(error.message));
        await page.goto(url, { waitUntil: 'networkidle' });
        await page.addStyleTag({ content: 'html{scroll-behavior:auto !important}' });
        const show = async (id) => {
            await page.evaluate((id) => {
                const el = document.querySelector(`.step[data-step="${id}"]`);
                const r = el.getBoundingClientRect();
                scrollTo({
                    top: r.top + scrollY + r.height / 2 - innerHeight / 2,
                    behavior: 'instant',
                });
            }, id);
            await page.waitForFunction(
                (id) => document.querySelector('#sceneWin')?.dataset.scene === id,
                id,
                { timeout: 4000 }
            );
            await page.waitForTimeout(900);
        };
        // The heading sits clear of the first step.
        const gap = await page.evaluate(
            () =>
                document.querySelector('.step-btn').getBoundingClientRect().top -
                document.querySelector('#scenes-title').getBoundingClientRect().bottom
        );
        assert.ok(gap >= 40, `heading and first step are ${gap}px apart`);

        // Scene 01's active conversation is fully shown (tabs crossfade, never leave it blank).
        await page.evaluate(() => {
            const el = document.querySelector('.step[data-step="context"]');
            scrollTo({ top: el.getBoundingClientRect().top + scrollY - 100, behavior: 'instant' });
        });
        await page.waitForTimeout(1500);
        assert.deepEqual(
            await page.evaluate(() => {
                const ctx = document.querySelector('#sceneDemo').dataset.ctx;
                const convo = document.querySelector(`#sceneDemo .convo[data-convo="${ctx}"]`);
                return [
                    convo,
                    convo.querySelector('.msg-u'),
                    convo.querySelector('.msg-a > *'),
                ].map((el) => getComputedStyle(el).opacity);
            }),
            ['1', '1', '1']
        );

        await show('search');
        const card = await page.evaluate(() => {
            const li = document.querySelector('.ws-rail li').getBoundingClientRect();
            const a = document.querySelector('.ws-card');
            const style = getComputedStyle(a);
            return [
                li.width,
                a.getBoundingClientRect().height,
                style.borderTopWidth,
                style.borderRadius,
            ];
        });
        assert.deepEqual(
            card,
            [176, 84, '1px', '10px'],
            'source cards are 176 x 84, hairline (0.5px snaps to a device pixel), radius-control'
        );
        assert.ok(await page.locator('.reveal-badge .rb-ic img').count(), 'engine badge with logo');
        assert.equal(await page.locator('.ws-rail .favicon').count(), 4);
        assert.equal(await page.locator('.il-card').count(), 0, 'no citation hover card');

        await show('knowledge');
        const heights = await page.evaluate(() =>
            ['.kb-list', '.kb-chat'].map((s) =>
                Math.round(document.querySelector(s).getBoundingClientRect().height)
            )
        );
        assert.equal(heights[0], heights[1], 'the two cards are one height');

        await show('action');
        const ask = await page.evaluate(() => {
            // Scene 04's card is the app's AskUserApproval inside its composer overlay (w-4/5).
            const scope = document.querySelector('[data-panel="action"]');
            const panel = scope.querySelector('[role="alertdialog"].composer-panel');
            const ok = scope.querySelector('[data-action="approve"]');
            const overlay = scope.querySelector('.composer-overlay');
            const dock = scope.querySelector('.ask-dock');
            return {
                bottom: getComputedStyle(panel).borderBottomWidth,
                radius: getComputedStyle(panel).borderTopLeftRadius,
                ok: getComputedStyle(ok).backgroundColor,
                title: panel.querySelector('h3').textContent.trim(),
                labels: [...scope.querySelectorAll('[data-action]')].map((b) =>
                    b.textContent.replace(/\s+/g, '')
                ),
                width: Math.round(
                    (overlay.getBoundingClientRect().width / dock.getBoundingClientRect().width) *
                        100
                ),
            };
        });
        assert.deepEqual(
            ask,
            {
                bottom: '0px',
                radius: '12px',
                ok: 'rgb(48, 48, 46)',
                title: '命令执行确认',
                labels: ['拒绝Esc', '批准'],
                width: 80,
            },
            'approval panel: joined to the input, 批准 primary, Esc and Enter keys, w-4/5'
        );

        // Every step pins its title, and the step's own scroll plays the window in stages.
        const stageAt = async (id, f) => {
            await page.evaluate(
                ([id, f]) => {
                    const el = document.querySelector(`.step[data-step="${id}"]`);
                    const r = el.getBoundingClientRect();
                    scrollTo({
                        top: r.top + scrollY - innerHeight / 2 + r.height * f,
                        behavior: 'instant',
                    });
                },
                [id, f]
            );
            await page.waitForTimeout(900);
            return page.evaluate(() => {
                const win = document.querySelector('#sceneWin');
                return [
                    win.dataset.scene,
                    [1, 2, 3].filter((n) => win.classList.contains(`st-${n}`)).length,
                ];
            });
        };
        assert.deepEqual(await stageAt('action', 0.05), ['action', 0]);
        const pinned = await page.evaluate(() =>
            Math.round(
                document
                    .querySelector('.step[data-step="action"] .step-btn')
                    .getBoundingClientRect().top
            )
        );
        await stageAt('action', 0.4);
        const pinnedLater = await page.evaluate(() =>
            Math.round(
                document
                    .querySelector('.step[data-step="action"] .step-btn')
                    .getBoundingClientRect().top
            )
        );
        assert.equal(pinnedLater, pinned, 'the step title stays put while its scene plays');
        assert.deepEqual(await stageAt('action', 0.75), ['action', 3]);
        assert.equal(
            await page.evaluate(
                () => getComputedStyle(document.querySelector('.ask-dock')).opacity
            ),
            '0',
            'approved: the panel has left'
        );
        assert.equal(
            await page.evaluate(
                () =>
                    getComputedStyle(document.querySelector('[data-panel="action"] .msg-a.s3'))
                        .opacity
            ),
            '1',
            'and the result has landed'
        );

        // Privacy (concept 1): cloud card arrives, then the reply lines.
        assert.deepEqual(await stageAt('privacy', 0.05), ['privacy', 0]);
        assert.equal(
            await page.evaluate(
                () => getComputedStyle(document.querySelector('.pv1 .pv-cloud')).opacity
            ),
            '0'
        );
        assert.deepEqual(await stageAt('privacy', 0.75), ['privacy', 3]);
        assert.deepEqual(
            await page.evaluate(() =>
                ['.pv1 .pv-cloud', '.pv1 .pv-cloud .pv-st2', '.pv1 .pv-back'].map(
                    (sel) => getComputedStyle(document.querySelector(sel)).opacity
                )
            ),
            ['1', '1', '1']
        );
        assert.ok((await page.locator('.pv1 .pv-blur').count()) >= 2, 'frosted email/phone blocks');
        assert.deepEqual(errors, []);
    } finally {
        await browser.close();
    }
});

test('Alt Space: the keycap stays up long enough to read, and the window has the #920 toolbar', async () => {
    const browser = await chromium.launch();
    try {
        const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
        await page.goto(url, { waitUntil: 'networkidle' });
        await page.addStyleTag({ content: 'html{scroll-behavior:auto !important}' });
        const top = await page.evaluate(() => {
            const r = document.querySelector('#altTour').getBoundingClientRect();
            return r.top + scrollY;
        });
        // Walk the first app's slice in 40px steps; the keycap must stay up for one long run.
        let run = 0;
        let longest = 0;
        for (let y = 0; y < 1400; y += 40) {
            await page.evaluate((t) => scrollTo({ top: t, behavior: 'instant' }), top + y);
            await page.waitForTimeout(60);
            const up = await page.evaluate(() =>
                document.querySelector('#altTour').classList.contains('key-show')
            );
            run = up ? run + 40 : 0;
            longest = Math.max(longest, run);
        }
        assert.ok(longest >= 200, `Alt Space keycap is up for ${longest}px of scroll in a row`);
        const icons = await page.evaluate(() =>
            [...document.querySelectorAll('.alt .sw-toolbar use')]
                .slice(0, 4)
                .map((u) => u.getAttribute('href'))
        );
        assert.deepEqual(icons, ['#i-new-session', '#i-chat-history', '#i-maximize', '#i-pin-app']);
    } finally {
        await browser.close();
    }
});

test('Alt Space: the summoned veil blurs and dims what is behind', async () => {
    const browser = await chromium.launch();
    try {
        const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
        await page.goto(url, { waitUntil: 'networkidle' });
        const mask = await page.evaluate(() => {
            const style = getComputedStyle(document.querySelector('.alt-mask'));
            return [style.backdropFilter, style.backgroundColor];
        });
        assert.match(mask[0], /blur\(14px\)/);
        assert.match(mask[1], /0\.28\)/);
    } finally {
        await browser.close();
    }
});

test('download: always-expanded cards, version badge after the heading, channel swap', async () => {
    const browser = await chromium.launch();
    try {
        const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
        await page.goto(url, { waitUntil: 'networkidle' });
        await page.addStyleTag({ content: 'html{scroll-behavior:auto !important}' });
        await page.evaluate(() => {
            document.querySelectorAll('.rv').forEach((el) => el.classList.add('in'));
            document.querySelector('#download').scrollIntoView();
        });
        await page.waitForTimeout(900);
        const heights = () =>
            page.evaluate(() =>
                [...document.querySelectorAll('.plat')].map((el) =>
                    Math.round(el.getBoundingClientRect().height)
                )
            );
        const rest = await heights();
        assert.equal(new Set(rest).size, 1, `cards are one height at rest (${rest})`);
        assert.equal(
            await page.locator('.plat-size').count(),
            6,
            'each platform×channel shows a size'
        );
        assert.match(
            await page
                .locator(
                    '.dl-stage[data-channel="stable"] .plat[data-platform="windows"] .plat-ch[data-ch="stable"] .plat-size'
                )
                .innerText(),
            /19\.0 MB/
        );
        // Version badge right after the heading; 全部版本 centred under the cards.
        const badge = () =>
            page.evaluate(() => {
                const el = document.querySelector('#dlBadge');
                const h = document.querySelector('#download-title').getBoundingClientRect();
                const r = el.getBoundingClientRect();
                return {
                    label: el.getAttribute('aria-label'),
                    bg: getComputedStyle(el).backgroundColor,
                    inHeading: r.left > h.left && r.right <= h.right + 1,
                };
            });
        assert.deepEqual(await badge(), {
            label: '版本 V1.2.2',
            bg: 'rgb(255, 255, 255)',
            inHeading: true,
        });
        assert.equal(
            await page.locator('.dl-meta, .dl-meta-row').count(),
            0,
            'no row under the tabs'
        );
        const more = await page.evaluate(() => {
            const link = [...document.querySelectorAll('.dl-all')].find((el) => el.offsetParent);
            const cards = document.querySelector('.dl-cards').getBoundingClientRect();
            const r = link.getBoundingClientRect();
            return {
                text: link.textContent.trim(),
                href: link.getAttribute('href'),
                below: r.top > cards.bottom,
                centred: Math.abs(r.left + r.width / 2 - (cards.left + cards.width / 2)) < 2,
            };
        });
        assert.deepEqual(more, {
            text: '全部版本',
            href: 'https://github.com/TouchAI-org/TouchAI/releases',
            below: true,
            centred: true,
        });

        const href = () =>
            page.evaluate(
                () =>
                    [...document.querySelectorAll('.plat[data-platform="windows"] .plat-btn')].find(
                        (el) => el.offsetParent
                    ).href
            );
        assert.match(await href(), /releases\/download\/v1\.2\.2\/TouchAI-1\.2\.2-windows\.msi$/);
        await page.click('.dl-channel [data-channel="beta"]');
        await page.waitForTimeout(400);
        assert.match(await href(), /v1\.3\.0-beta\.5\/TouchAI-beta-1\.3\.0-beta\.5-windows\.msi$/);
        assert.equal(
            await page.getAttribute('.dl-channel [data-channel="beta"]', 'aria-pressed'),
            'true'
        );
        const rolled = await page.evaluate(() => {
            const el = document.querySelector('#dlBadge');
            const strips = [...el.querySelectorAll('.dl-strip')];
            return {
                label: el.getAttribute('aria-label'),
                moved: strips.map((s) => getComputedStyle(s).transform !== 'none'),
                link: [...document.querySelectorAll('.dl-all')]
                    .find((a) => a.offsetParent)
                    .getAttribute('href'),
            };
        });
        assert.equal(rolled.label, '版本 V1.3.0', 'the badge rolls to the beta version');
        assert.ok(rolled.moved.every(Boolean), 'every digit column moved to the beta row');
        assert.match(rolled.link, /releases\/tag\/v1\.3\.0-beta\.5$/);
        await page.waitForTimeout(450);
        const recommended = await page.evaluate(() => {
            const el = document.querySelector('.dl-channel [aria-pressed="true"]');
            const ind = document.querySelector('.dl-channel .dl-ind');
            const a = el.getBoundingClientRect();
            const b = ind.getBoundingClientRect();
            return [
                getComputedStyle(el).color,
                getComputedStyle(ind).backgroundColor,
                Math.abs(a.left - b.left) < 1.5 && Math.abs(a.width - b.width) < 1.5,
            ];
        });
        assert.deepEqual(
            recommended,
            [
                await page.evaluate(() => getComputedStyle(document.body).color),
                'rgb(255, 255, 255)',
                true,
            ],
            'shadcn tabs: a white pill slides under the active trigger, ink text'
        );
        const box = await page.locator('.plat[data-platform="mac"]').boundingBox();
        await page.mouse.move(box.x + box.width / 2, box.y + 40);
        await page.waitForTimeout(500);
        assert.deepEqual(await heights(), rest, 'hover does not grow cards');
    } finally {
        await browser.close();
    }
});

test("scene 06 plays the real keyboard flow on the app's own components", async () => {
    const browser = await chromium.launch();
    try {
        const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
        await page.goto(url, { waitUntil: 'networkidle' });
        await page.addStyleTag({ content: 'html{scroll-behavior:auto !important}' });
        // Beat b at sub-progress s, using the same mapping as home.ts (3%–88% over 12 beats).
        const at = async (beat, s) => {
            await page.evaluate(
                ([beat, s]) => {
                    const el = document.querySelector('.step[data-step="keys"]');
                    const r = el.getBoundingClientRect();
                    const p = 0.03 + ((beat + s) / 12) * 0.85;
                    scrollTo({
                        top: r.top + scrollY - innerHeight / 2 + r.height * p,
                        behavior: 'instant',
                    });
                },
                [beat, s]
            );
            await page.waitForTimeout(450);
            return page.evaluate(() => {
                const kb = document.querySelector('#kb3');
                const w = kb.querySelector('.kbw');
                const vis = (sel) => {
                    const el = w.querySelector(sel);
                    return (
                        !!el &&
                        el.getClientRects().length > 0 &&
                        getComputedStyle(el).visibility !== 'hidden'
                    );
                };
                const fresh = w.querySelector('[data-kb-window="fresh"]');
                return {
                    beat: kb.dataset.beat,
                    on: w.dataset.kbOn,
                    down: [...kb.querySelectorAll('.is-down')].map((k) => k.dataset.k).sort(),
                    typed: fresh.querySelector('[data-kb-typed]').textContent,
                    empty: fresh
                        .querySelector('[data-kb-editor]')
                        .classList.contains('is-editor-empty'),
                    filePicker:
                        vis('[data-testid="quick-search-panel"][data-kb-variant="-1"]') ||
                        vis('[data-testid="quick-search-panel"][data-kb-variant="0"]'),
                    fileHl:
                        [...w.querySelectorAll('[data-testid="quick-search-panel"]')]
                            .filter((p) => p.getClientRects().length)
                            .map((p) => p.querySelectorAll('[aria-selected="true"]').length)[0] ??
                        null,
                    fileOpen: w
                        .querySelector('[data-kb-shell="file"]')
                        .classList.contains('quick-search-handoff-shell--open'),
                    skillPicker: vis('[data-testid="skill-picker-panel"]'),
                    fileTag: vis('[data-kb-window="fresh"] [data-attachment-tag]'),
                    skillTag: vis('[data-kb-window="fresh"] [data-skill-tag]'),
                    approval: vis('[data-kb-approval] [role="alertdialog"]'),
                    answer: vis('[data-kb-answer]'),
                };
            });
        };
        const idle = await at(0, 0.5);
        assert.equal(idle.on, 'none', 'no window before Alt+Space');
        const summon = await at(1, 0.35);
        assert.deepEqual(summon.down, ['Alt', 'Space'], 'Alt+Space summons');
        assert.ok(
            summon.on === 'fresh' && summon.empty,
            'an empty fresh window with its placeholder'
        );
        assert.deepEqual((await at(2, 0.02)).down, ['2', 'ShiftLeft'], '@ is Shift+2');
        const typing = await at(2, 0.75);
        assert.ok(typing.typed.startsWith('@') && typing.fileOpen, '@ opens the file picker');
        assert.equal(typing.fileHl, 0, 'fresh window: nothing highlighted until ↓');
        const down = await at(3, 0.35);
        assert.deepEqual(down.down, ['ArrowDown']);
        assert.equal(down.fileHl, 1, '↓ highlights the first file');
        const tab = await at(4, 0.35);
        assert.deepEqual(tab.down, ['Tab'], 'Tab references the file');
        assert.ok(tab.fileTag && !tab.fileOpen && tab.typed === '', 'the query became a file tag');
        const slash = await at(5, 0.75);
        assert.ok(slash.typed.startsWith('/') && slash.skillPicker, '/ opens the skill picker');
        assert.deepEqual((await at(6, 0.35)).down, ['ArrowDown']);
        const skill = await at(7, 0.35);
        assert.ok(skill.skillTag && !skill.skillPicker, 'Tab inserts the skill tag');
        const text = await at(8, 0.9);
        assert.ok(text.typed.length > 0 && !text.empty, 'the request is typed');
        const send = await at(9, 0.35);
        assert.deepEqual(send.down, ['Enter'], 'Enter sends');
        assert.ok(
            send.on === 'convo' && send.approval && !send.answer,
            'approval waits in the composer overlay'
        );
        const approve = await at(10, 0.35);
        assert.ok(approve.approval === false && approve.answer, 'Enter approves, the answer lands');
        assert.equal((await at(11, 0.6)).on, 'none', 'Alt+Space again hides the window');

        await at(9, 0.6);
        const geo = await page.evaluate(() => {
            const w = document.querySelector('.kbw-win--convo');
            const o = w.querySelector('[data-kb-approval]');
            const ph = getComputedStyle(
                document.querySelector('.kbw [data-kb-window="convo"] .tiptap p'),
                '::before'
            );
            const tip = getComputedStyle(document.querySelector('.kbw .tiptap'));
            const msg = getComputedStyle(
                document.querySelector('.kbw [data-slot="user-message-bubble"] .font-serif')
            );
            const title = getComputedStyle(document.querySelector('.kbw [role="alertdialog"] h3'));
            return {
                ratio: Math.round((o.offsetWidth / w.offsetWidth) * 100),
                fonts: [
                    ph.fontFamily,
                    ph.fontWeight,
                    tip.fontSize,
                    msg.fontFamily,
                    title.fontFamily,
                ],
            };
        });
        assert.equal(geo.ratio, 80, 'approval card is the composer overlay width (w-4/5)');
        assert.match(
            geo.fonts[0],
            /^"Segoe UI Variable Text", "Segoe UI".*"Microsoft YaHei UI", "Microsoft YaHei"/
        );
        assert.equal(geo.fonts[1], '250', 'placeholder is font-weight-ultralight');
        assert.equal(geo.fonts[2], '20px', 'text-xl');
        assert.match(geo.fonts[3], /TouchAI Source Han Serif SC/, 'messages stay 思源宋体');
        assert.match(
            geo.fonts[4],
            /TouchAI Source Han Serif SC/,
            'the approval card stays 思源宋体'
        );
    } finally {
        await browser.close();
    }
});

test('scroll cue is only the chevron: no circle, border or shadow', async () => {
    const browser = await chromium.launch();
    try {
        const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
        await page.goto(url, { waitUntil: 'networkidle' });
        const cue = await page.evaluate(() => {
            const el = document.querySelector('#scrollCue');
            const cs = getComputedStyle(el);
            const ic = el.querySelector('.ic').getBoundingClientRect();
            return {
                bg: cs.backgroundColor,
                shadow: cs.boxShadow,
                border: cs.borderTopWidth,
                blur: cs.backdropFilter,
                size: Math.round(ic.width),
                color: cs.color,
            };
        });
        assert.deepEqual(
            { bg: cue.bg, shadow: cue.shadow, border: cue.border, blur: cue.blur },
            { bg: 'rgba(0, 0, 0, 0)', shadow: 'none', border: '0px', blur: 'none' }
        );
        assert.ok(cue.size >= 22, 'the chevron is large enough to read');
        const [r, g, b] = cue.color.match(/\d+/g).map(Number);
        assert.ok(r < 140 && r > 80 && Math.abs(r - b) < 12, `legible mid grey (${cue.color})`);
    } finally {
        await browser.close();
    }
});

// ---- v15: theme and language switches (the old site's controls and glimm sweep) ----
const origin = new URL(url).origin;

test('theme: first visit follows the system, the toggle switches under the sweep and persists', async () => {
    const browser = await chromium.launch();
    try {
        const context = await browser.newContext({
            viewport: { width: 1440, height: 900 },
            colorScheme: 'dark',
        });
        const page = await context.newPage();
        // No flash: the theme is already on <html> when the body starts parsing.
        await page.addInitScript(() => {
            document.addEventListener('readystatechange', () => {
                if (document.readyState === 'interactive')
                    window.__themeAtInteractive = document.documentElement.dataset.theme;
            });
            new MutationObserver((_, obs) => {
                if (document.body) {
                    window.__themeAtBody = document.documentElement.dataset.theme;
                    obs.disconnect();
                }
            }).observe(document, { childList: true, subtree: true });
        });
        await page.goto(url, { waitUntil: 'networkidle' });
        assert.equal(await page.evaluate(() => window.__themeAtBody), 'dark');
        assert.equal(await page.evaluate(() => window.__themeAtInteractive), 'dark');
        assert.equal(
            await page.evaluate(() => getComputedStyle(document.body).backgroundColor),
            'rgb(25, 25, 24)'
        );
        assert.equal(await page.getAttribute('.theme-toggle', 'aria-label'), '切换白天模式');

        await page.click('.theme-toggle');
        await page.waitForFunction(() => document.querySelector('canvas.glimm-click-layer'));
        await page.waitForFunction(() => document.documentElement.dataset.theme === 'light', null, {
            timeout: 4000,
        });
        assert.equal(await page.evaluate(() => localStorage.getItem('touchai-theme')), 'light');
        assert.equal(await page.getAttribute('.theme-toggle', 'aria-label'), '切换黑夜模式');

        // A saved choice beats the system preference on the next visit.
        await page.reload({ waitUntil: 'networkidle' });
        assert.equal(await page.evaluate(() => window.__themeAtBody), 'light');
    } finally {
        await browser.close();
    }
});

test('language: the toggle swaps the page to English in place, then /en/ is remembered', async () => {
    const browser = await chromium.launch();
    try {
        const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
        const errors = [];
        page.on('pageerror', (error) => errors.push(error.message));
        await page.goto(url, { waitUntil: 'networkidle' });
        await page.evaluate(() => (window.__samePage = true));
        await page.click('.lang-toggle');
        await page.waitForFunction(() => document.documentElement.lang === 'en', null, {
            timeout: 5000,
        });
        const state = await page.evaluate(() => ({
            same: window.__samePage === true,
            path: location.pathname,
            title: document.title,
            h1: document.querySelector('h1').textContent.trim(),
            mismatches: window.__touchaiLangMismatches?.length ?? 0,
            saved: localStorage.getItem('touchai-language'),
            label: document.querySelector('.lang-toggle').getAttribute('aria-label'),
            hreflang: document.querySelector('link[rel="canonical"]').href,
        }));
        assert.equal(state.same, true, 'switched in place, no navigation');
        assert.equal(state.path, '/en/');
        assert.match(state.title, /TouchAI/);
        assert.doesNotMatch(state.title, /[\u4e00-\u9fff]/);
        assert.equal(state.h1, 'Bring AI a little closer');
        assert.equal(state.mismatches, 0, 'the two builds walk in lockstep');
        assert.equal(state.saved, 'en');
        assert.equal(state.label, '切换到中文');
        assert.match(state.hreflang, /\/en\/$/);

        // The saved language opens /en/ from the root before anything paints.
        await page.goto(url, { waitUntil: 'networkidle' });
        assert.equal(new URL(page.url()).pathname, '/en/');
        await page.click('.lang-toggle');
        await page.waitForFunction(() => document.documentElement.lang === 'zh-CN', null, {
            timeout: 5000,
        });
        assert.equal(new URL(page.url()).pathname, '/');
        assert.deepEqual(errors, []);
    } finally {
        await browser.close();
    }
});

test('scene 06: the window opens in the middle and grows up and down, with an all-round halo', async () => {
    const browser = await chromium.launch();
    try {
        const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
        await page.goto(url, { waitUntil: 'networkidle' });
        await page.addStyleTag({ content: 'html{scroll-behavior:auto !important}' });
        const at = async (beat) => {
            await page.evaluate((beat) => {
                const el = document.querySelector('.step[data-step="keys"]');
                const r = el.getBoundingClientRect();
                scrollTo({
                    top:
                        r.top +
                        scrollY -
                        innerHeight / 2 +
                        r.height * (0.03 + ((beat + 0.5) / 12) * 0.85),
                    behavior: 'instant',
                });
            }, beat);
            await page.waitForTimeout(900);
            return page.evaluate(() => {
                const w = document.querySelector('.kbw');
                const win = w.querySelector(`[data-kb-window="${w.dataset.kbOn}"]`);
                const r = win.getBoundingClientRect();
                const cs = getComputedStyle(win);
                return {
                    mid: r.top + r.height / 2,
                    h: r.height,
                    shadow: cs.boxShadow,
                    clip: getComputedStyle(w).overflow,
                };
            });
        };
        const collapsed = await at(1);
        const picker = await at(2);
        const convo = await at(9);
        assert.ok(picker.h > collapsed.h + 60 && convo.h > picker.h, 'the window grows');
        assert.ok(
            Math.abs(picker.mid - collapsed.mid) < 3,
            `picker keeps the middle (${collapsed.mid} → ${picker.mid})`
        );
        assert.ok(
            Math.abs(convo.mid - collapsed.mid) < 3,
            `conversation keeps the middle (${collapsed.mid} → ${convo.mid})`
        );
        // Halo has no vertical offset (not a drop shadow) and is not clipped by the mock root.
        assert.match(collapsed.shadow, /0px 0px 50px/);
        assert.equal(collapsed.clip, 'visible');
    } finally {
        await browser.close();
    }
});
