import { expect, test } from '@playwright/test';

for (const { width, theme, scale } of [
    { width: 750, theme: 'light', scale: 1 },
    { width: 750, theme: 'light', scale: 1.5 },
    { width: 420, theme: 'dark', scale: 2 },
]) {
    test.describe(`user edits ${theme} credentials at ${scale * 100}% scaling`, () => {
        test.use({ deviceScaleFactor: scale });

        test('user given the provider form when focusing a field then sees a quiet fill without an enclosing edge or layout shift', async ({
            page,
        }, testInfo) => {
            await page.emulateMedia({ reducedMotion: 'reduce' });
            await page.setViewportSize({ width, height: 820 });
            await page.goto(
                '/iframe.html?id=views-settings-controls--provider-dialog&viewMode=story&args=locale:zh-CN'
            );
            await page.evaluate((value) => {
                document.documentElement.dataset.theme = value;
            }, theme);
            const dialog = page.getByRole('dialog');
            const key = dialog.getByPlaceholder('sk-...', { exact: true });
            await expect(key).toBeVisible();
            await page.evaluate(() => document.fonts.ready);
            await key.focus();
            await key.locator('..').screenshot({
                path: testInfo.outputPath(`key-focus-${scale}-${theme}.png`),
                animations: 'disabled',
            });

            for (const field of await dialog.locator('input:not([type="checkbox"])').all()) {
                await field.blur();
                const before = (await field.boundingBox())!;
                const restingFill = await field.evaluate(
                    (element) => getComputedStyle(element).backgroundColor
                );
                await field.focus();
                await expect(field).toBeFocused();
                await expect(field).not.toHaveCSS('background-color', restingFill);
                await expect(field).toHaveCSS('outline-style', 'none');
                const edge = await field.evaluate((element) => {
                    const style = getComputedStyle(element);
                    const alphas = Array.from(
                        style.boxShadow.matchAll(/rgba?\([^)]+\)/g),
                        (match) => {
                            const color = match[0];
                            return color.startsWith('rgba(')
                                ? Number(color.match(/,\s*([\d.]+)\)$/)?.[1] ?? 1)
                                : 1;
                        }
                    );
                    return {
                        shadowAlpha: Math.max(0, ...alphas),
                        border: style.borderColor,
                        font: style.fontFamily,
                    };
                });
                expect(edge.shadowAlpha).toBe(0);
                expect(edge.border).toBe('rgba(0, 0, 0, 0)');
                expect(edge.font).toContain('TouchAI Source Han Serif SC');
                expect(await field.boundingBox()).toEqual(before);
            }
            await page.emulateMedia({ forcedColors: 'active', reducedMotion: 'reduce' });
            await key.focus();
            await expect(key).toHaveCSS('outline-style', 'solid');
            await expect(key).toHaveCSS('outline-width', '2px');
        });
    });
}
