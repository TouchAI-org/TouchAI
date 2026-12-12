import { expect, test } from '@playwright/test';

for (const deviceScaleFactor of [1, 1.5, 2]) {
    test.describe(`user views a tray menu at ${deviceScaleFactor * 100}% scaling`, () => {
        test.use({ deviceScaleFactor });

        test('user given a tray window when viewing and hovering actions then sees visible separators and one clipped outline with transparent shadow room', async ({
            page,
        }, testInfo) => {
            await page.emulateMedia({ reducedMotion: 'reduce' });
            await page.goto('/iframe.html?id=views-tray-window--menu&viewMode=story');
            const menu = page.locator('.tray-menu-container');
            await expect(menu).toBeVisible();
            await page.evaluate(() => document.fonts.ready);

            for (const theme of ['light', 'dark']) {
                await page.evaluate((value) => {
                    document.documentElement.dataset.theme = value;
                }, theme);
                const geometry = await menu.evaluate((element) => {
                    const bounds = element.getBoundingClientRect();
                    const frame = element
                        .closest('[data-testid="tray-viewport"]')!
                        .getBoundingClientRect();
                    const style = getComputedStyle(element);
                    return {
                        width: bounds.width,
                        height: bounds.height,
                        left: bounds.left - frame.left,
                        top: bounds.top - frame.top,
                        right: frame.right - bounds.right,
                        bottom: frame.bottom - bounds.bottom,
                        radius: style.borderRadius,
                        overflow: style.overflow,
                        blur: style.backdropFilter,
                        shadow: style.boxShadow,
                    };
                });
                expect(geometry.width).toBe(140);
                expect(geometry.height).toBe(134);
                for (const gap of [geometry.left, geometry.right, geometry.top, geometry.bottom])
                    expect(gap).toBe(24);
                expect(geometry.radius).toBe('20px');
                expect(geometry.overflow).toBe('hidden');
                expect(geometry.blur).toBe('none');
                const outlines = Array.from(
                    geometry.shadow.matchAll(/rgba?\([^)]+\) 0px 0px 0px ([\d.]+)px(?: inset)?/g)
                ).filter((match) => Number(match[1]) > 0);
                expect(outlines).toHaveLength(1);
                expect(Number(outlines[0]![1])).toBe(deviceScaleFactor >= 2 ? 0.5 : 1);

                const actions = menu.locator(':scope > div');
                await expect(actions).toHaveCount(3);
                await page.mouse.move(0, 0);
                const viewport = page.getByTestId('tray-viewport');
                const bounds = (await viewport.boundingBox())!;
                const menuBounds = (await menu.boundingBox())!;
                const separators = await actions.evaluateAll((elements) =>
                    elements.slice(0, -1).map((element) => element.getBoundingClientRect().bottom)
                );
                const image = await viewport.screenshot({
                    path: testInfo.outputPath(`tray-${theme}.png`),
                    animations: 'disabled',
                });
                const contrasts = await page.evaluate(
                    async ({ base64, viewport, menu, separators }) => {
                        const image = new Image();
                        image.src = `data:image/png;base64,${base64}`;
                        await image.decode();
                        const canvas = document.createElement('canvas');
                        canvas.width = image.width;
                        canvas.height = image.height;
                        const context = canvas.getContext('2d')!;
                        context.drawImage(image, 0, 0);
                        const scale = image.width / viewport.width;
                        const x = Math.round((menu.x + menu.width - 20 - viewport.x) * scale);
                        const luminance = (y: number) =>
                            [...context.getImageData(x, y, 1, 1).data]
                                .slice(0, 3)
                                .reduce((sum, channel, index) => {
                                    const value = channel / 255;
                                    return (
                                        sum +
                                        [0.2126, 0.7152, 0.0722][index]! *
                                            (value <= 0.04045
                                                ? value / 12.92
                                                : ((value + 0.055) / 1.055) ** 2.4)
                                    );
                                }, 0);
                        return [menu.y + 2, ...separators].map((edgeY) => {
                            const center = Math.round((edgeY - viewport.y) * scale);
                            const background = luminance(center + Math.ceil(8 * scale));
                            return Math.max(
                                ...Array.from({ length: Math.ceil(6 * scale) }, (_, index) => {
                                    const edge = luminance(center - Math.ceil(3 * scale) + index);
                                    return (
                                        (Math.max(edge, background) + 0.05) /
                                        (Math.min(edge, background) + 0.05)
                                    );
                                })
                            );
                        });
                    },
                    {
                        base64: image.toString('base64'),
                        viewport: bounds,
                        menu: menuBounds,
                        separators,
                    }
                );
                for (const contrast of contrasts) {
                    expect(contrast).toBeGreaterThanOrEqual(theme === 'light' ? 1.1 : 1.2);
                    expect(contrast).toBeLessThanOrEqual(1.5);
                }
                for (const index of [0, 2]) {
                    await actions.nth(index).hover();
                    const bounds = (await menu.boundingBox())!;
                    const clipped = await menu.evaluate((element, { x, y }) => {
                        const corner = document.elementFromPoint(x + 1, y + 1);
                        return !corner || !element.contains(corner);
                    }, bounds);
                    expect(clipped).toBe(true);
                }
            }
        });
    });
}
