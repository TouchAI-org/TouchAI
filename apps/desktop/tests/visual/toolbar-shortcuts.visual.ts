import { expect, type Page, test } from '@playwright/test';

test.setTimeout(60_000);

/**
 * Reads the colour a utility class resolves to, so the spec proves the control uses
 * the design-system surface instead of pinning a palette literal that Layer A owns.
 */
async function resolveUtilityColor(page: Page, className: string): Promise<string> {
    return page.evaluate((cls) => {
        const probe = document.createElement('span');
        probe.className = cls;
        probe.style.cssText = 'position:absolute;visibility:hidden';
        document.body.appendChild(probe);
        const color = getComputedStyle(probe).backgroundColor;
        probe.remove();
        return color;
    }, className);
}

test('user given a quiet toolbar when deliberately holding Ctrl then sees hints only after the hold delay and never after a cancelled press', async ({
    page,
}) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.clock.install();
    await page.goto(
        '/iframe.html?id=views-searchview-main-window-showcase--conversation&viewMode=story'
    );
    const toolbar = page.locator('.toolbar-fade-overlay');
    const hint = toolbar.locator('[data-slot="shortcut-label"]').first();
    const background = toolbar.locator('[data-slot="shortcut-background"]').first();
    await toolbar.waitFor();
    await page.evaluate(() => document.fonts.ready);
    await page.clock.pauseAt(await page.evaluate(() => Date.now() + 1000));

    for (const cancellation of ['release', 'blur', 'hidden'] as const) {
        await page.keyboard.down('Control');
        await page.clock.runFor(200);
        await expect(background).toHaveCSS('opacity', '0');
        await expect(hint).toHaveCSS('opacity', '0');
        if (cancellation === 'release') {
            await page.keyboard.up('Control');
        } else if (cancellation === 'blur') {
            await page.evaluate(() => window.dispatchEvent(new Event('blur')));
        } else {
            await page.evaluate(() => {
                Object.defineProperty(document, 'hidden', { configurable: true, value: true });
                document.dispatchEvent(new Event('visibilitychange'));
            });
        }
        await page.clock.runFor(600);
        await expect(background).toHaveCSS('opacity', '0');
        await expect(hint).toHaveCSS('opacity', '0');
        await page.keyboard.up('Control');
        if (cancellation === 'hidden') {
            await page.evaluate(() => {
                Reflect.deleteProperty(document, 'hidden');
                document.dispatchEvent(new Event('visibilitychange'));
            });
        }
    }

    await page.keyboard.down('Control');
    await page.clock.runFor(200);
    await expect(hint).toHaveCSS('opacity', '0');
    await page.keyboard.down('Control');
    await page.clock.runFor(49);
    await expect(hint).toHaveCSS('opacity', '0');
    // The hold completes at 250ms; Motion applies the new style on the next frame.
    await page.clock.runFor(33);
    await expect(hint).toHaveCSS('opacity', '1');
    await page.keyboard.up('Control');
    await page.clock.runFor(20);
    await expect(hint).toHaveCSS('opacity', '0');
});

test('user given the conversation toolbar when focusing each action with the keyboard then sees a quiet fill without an enclosing ring', async ({
    page,
}) => {
    await page.goto(
        '/iframe.html?id=views-searchview-main-window-showcase--conversation&viewMode=story'
    );
    const buttons = page.locator('.toolbar-fade-overlay').getByRole('button');
    await buttons.first().waitFor();
    await expect(buttons).toHaveCount(5);
    await page.keyboard.press('Tab');
    for (const button of await buttons.all()) {
        await button.focus();
        await expect(button).toBeFocused();
        await expect(button).toHaveCSS('outline-style', 'none');
        await expect(button).toHaveCSS('box-shadow', 'none');
        const pressed = (await button.getAttribute('aria-pressed')) === 'true';
        await expect(button).toHaveCSS(
            'background-color',
            pressed
                ? await resolveUtilityColor(page, 'bg-surface-selected')
                : await resolveUtilityColor(page, 'bg-shortcut-surface')
        );
    }
});

for (const width of [420, 750]) {
    test(`user given a ${width}px conversation when holding and releasing Ctrl then sees shortcuts expand toward the window centre and retract`, async ({
        page,
    }, testInfo) => {
        await page.setViewportSize({ width: width + 48, height: 750 });
        await page.goto(
            `/iframe.html?id=views-searchview-main-window-showcase--${width === 420 ? 'narrow-conversation' : 'conversation'}&viewMode=story`
        );
        const toolbar = page.locator('.toolbar-fade-overlay');
        await toolbar.waitFor();
        await page.evaluate(() => document.fonts.ready);
        const buttons = toolbar.getByRole('button');
        const icons = toolbar.locator('[data-slot="shortcut-icon"]');
        const hints = toolbar.locator('[data-slot="shortcut-label"]');
        await expect(icons).toHaveCount(5);
        const geometry = () =>
            icons.evaluateAll((elements) =>
                elements.map((element) => {
                    const rect = element.getBoundingClientRect();
                    return { x: rect.x, y: rect.y };
                })
            );
        const resting = await geometry();
        const startWidth = (await buttons.first().boundingBox())!.width;
        await page.keyboard.down('Control');
        await expect(hints.first()).toHaveCSS('opacity', '1');
        await expect(hints).toHaveText(['CtrlN', 'CtrlH', 'F11', 'CtrlP', 'CtrlL']);
        const keycaps = hints.locator('kbd');
        await expect(keycaps).toHaveCount(9);
        for (const index of [0, 3, 4]) {
            const spacing = await buttons.nth(index).evaluate((button) => {
                const icon = button
                    .querySelector('[data-slot="shortcut-icon"] > *')!
                    .getBoundingClientRect();
                const cap = button.querySelector('kbd')!;
                const tag = cap.parentElement!.getBoundingClientRect();
                const bounds = button.getBoundingClientRect();
                const style = getComputedStyle(cap);
                return {
                    height: bounds.height,
                    tagHeight: cap.getBoundingClientRect().height,
                    font: style.fontFamily,
                    fill: style.backgroundColor,
                    left: style.paddingLeft,
                    right: style.paddingRight,
                    gap: tag.x > icon.x ? tag.x - icon.right : icon.x - tag.right,
                    end:
                        tag.x > icon.x
                            ? parseFloat(getComputedStyle(cap.parentElement!).paddingRight)
                            : parseFloat(getComputedStyle(cap.parentElement!).paddingLeft),
                };
            });
            expect(spacing.height).toBe(28);
            expect(spacing.tagHeight).toBe(20);
            expect(spacing.font).toContain('JetBrains Mono');
            expect(spacing.fill).not.toBe('rgba(0, 0, 0, 0)');
            expect(spacing.left).toBe(spacing.right);
            expect(spacing.gap).toBeCloseTo(6, 0);
            expect(spacing.end).toBeCloseTo(Number.parseFloat(spacing.left), 0);
        }
        const clipping = await buttons.evaluateAll((elements) =>
            elements.map((button) => {
                const label = button.querySelector<HTMLElement>('[data-slot="shortcut-label"]');
                const bounds = button.getBoundingClientRect();
                const labelBounds = label?.getBoundingClientRect();
                const innerBounds = label?.firstElementChild?.getBoundingClientRect();
                return {
                    text: label?.textContent?.trim() ?? '',
                    clipped:
                        label !== null &&
                        ((labelBounds !== undefined &&
                            innerBounds !== undefined &&
                            innerBounds.width > labelBounds.width + 1) ||
                            label.scrollWidth > label.clientWidth + 1),
                    overflowed: [...button.querySelectorAll('kbd')].some((cap) => {
                        const capBounds = cap.getBoundingClientRect();
                        return (
                            capBounds.left < bounds.left - 1 || capBounds.right > bounds.right + 1
                        );
                    }),
                };
            })
        );
        for (const item of clipping) {
            expect(item.clipped, `${item.text} clipped`).toBe(false);
            expect(item.overflowed, `${item.text} overflowed`).toBe(false);
        }
        const backgrounds = toolbar.locator('[data-slot="shortcut-background"]');
        await expect(backgrounds.first()).toHaveCSS(
            'background-color',
            await resolveUtilityColor(page, 'bg-shortcut-surface')
        );
        await expect(backgrounds.nth(3)).toHaveCSS(
            'background-color',
            await resolveUtilityColor(page, 'bg-surface-selected')
        );
        await expect(backgrounds.nth(4)).toHaveCSS(
            'background-color',
            await resolveUtilityColor(page, 'bg-shortcut-surface')
        );
        const expanded = await geometry();
        expect(expanded[0]!.x).toBeCloseTo(resting[0]!.x, 0);
        expect(expanded[4]!.x).toBeCloseTo(resting[4]!.x, 0);
        expect(expanded[1]!.x).toBeGreaterThan(resting[1]!.x + 20);
        expect(expanded[2]!.x).toBeLessThan(resting[2]!.x - 20);
        expect(expanded[3]!.x).toBeLessThan(resting[3]!.x - 20);
        for (let index = 0; index < resting.length; index++) {
            expect(expanded[index]!.y).toBe(resting[index]!.y);
        }
        const leftInner = (await buttons.nth(1).boundingBox())!;
        const rightInner = (await buttons.nth(2).boundingBox())!;
        expect(leftInner.x + leftInner.width).toBeLessThan(rightInner.x);
        await toolbar.screenshot({ path: testInfo.outputPath('ctrl-held.png') });
        await page.keyboard.up('Control');
        await expect(hints.first()).toHaveCSS('opacity', '0');
        await expect
            .poll(async () => (await buttons.first().boundingBox())!.width)
            .toBe(startWidth);
        expect(await geometry()).toEqual(resting);

        // An interrupted press and a lost window focus both return to the idle controls.
        await page.keyboard.down('Control');
        await page.keyboard.up('Control');
        await expect
            .poll(async () => (await buttons.first().boundingBox())!.width)
            .toBe(startWidth);
        await page.keyboard.down('Control');
        await expect(hints.first()).toHaveCSS('opacity', '1');
        await page.evaluate(() => window.dispatchEvent(new Event('blur')));
        await expect
            .poll(async () => (await buttons.first().boundingBox())!.width)
            .toBe(startWidth);
        await page.keyboard.up('Control');
    });
}

test('user given reduced motion when holding Ctrl then sees readable shortcut hints without an animated expansion', async ({
    page,
}) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto(
        '/iframe.html?id=views-searchview-main-window-showcase--conversation&viewMode=story'
    );
    const hint = page.locator('[data-slot="shortcut-label"]').first();
    await hint.waitFor({ state: 'attached' });
    await expect(hint).toHaveCSS('opacity', '0');
    await page.keyboard.down('Control');
    await expect(hint).toHaveCSS('opacity', '1');
    await page.keyboard.up('Control');
    await expect(hint).toHaveCSS('opacity', '0');
});

test('user given a focused composer when holding Ctrl then sees the background precede the label expansion and a faster reversed release without losing focus', async ({
    page,
}) => {
    await page.goto(
        '/iframe.html?id=views-searchview-main-window-showcase--conversation&viewMode=story'
    );
    const editor = page.locator('.tiptap');
    await editor.focus();
    await page.evaluate(() => document.fonts.ready);
    const samples = await page.evaluate(async () => {
        const button = document.querySelector('.toolbar-fade-overlay button')!;
        const background = button.querySelector('[data-slot="shortcut-background"]')!;
        const label = button.querySelector('[data-slot="shortcut-label"]')!;
        const restingWidth = button.getBoundingClientRect().width;
        const frames: {
            stage: string;
            time: number;
            background: number;
            width: number;
            label: number;
        }[] = [];
        for (const held of [true, false]) {
            window.dispatchEvent(
                new KeyboardEvent(held ? 'keydown' : 'keyup', { key: 'Control', ctrlKey: held })
            );
            const start = performance.now();
            while (performance.now() - start < (held ? 1000 : 550)) {
                await new Promise(requestAnimationFrame);
                frames.push({
                    stage: held ? 'open' : 'close',
                    time: performance.now() - start,
                    background: Number(getComputedStyle(background).opacity),
                    width: button.getBoundingClientRect().width,
                    label: Number(getComputedStyle(label).opacity),
                });
            }
        }
        return { frames, restingWidth };
    });
    const opening = samples.frames.filter((frame) => frame.stage === 'open');
    const closing = samples.frames.filter((frame) => frame.stage === 'close');
    expect(
        opening.some(
            (frame) =>
                frame.background > 0 &&
                frame.background < 1 &&
                frame.width === samples.restingWidth &&
                frame.label === 0
        )
    ).toBe(true);
    expect(
        opening.some(
            (frame) =>
                frame.background === 1 &&
                frame.width > samples.restingWidth &&
                frame.label > 0 &&
                frame.label < 1
        )
    ).toBe(true);
    expect(
        closing.some(
            (frame) =>
                frame.width === samples.restingWidth &&
                frame.label === 0 &&
                frame.background > 0 &&
                frame.background < 1
        )
    ).toBe(true);
    const revealStart = opening.find((frame) => frame.background > 0)!.time;
    expect(revealStart).toBeGreaterThanOrEqual(250);
    expect(closing.find((frame) => frame.background === 0)!.time).toBeLessThan(
        opening.find((frame) => frame.label === 1)!.time - revealStart
    );
    await expect(editor).toBeFocused();
});
