import { expect, test } from '@playwright/test';

for (const { width, height, scale, theme } of [
    { width: 1440, height: 900, scale: 1, theme: 'light' },
    { width: 960, height: 640, scale: 1.5, theme: 'light' },
    { width: 800, height: 540, scale: 2, theme: 'dark' },
]) {
    test(`user given a ${width}px ${theme} conversation at ${scale}x when maximizing and filtering models then sees the picker attached to the editor`, async ({
        browser,
    }, testInfo) => {
        const context = await browser.newContext({
            viewport: { width, height },
            deviceScaleFactor: scale,
            reducedMotion: 'reduce',
        });
        const page = await context.newPage();
        try {
            await page.goto(
                `/iframe.html?id=views-search-overlay-position--conversation&viewMode=story&globals=theme:${theme}`
            );
            await page.evaluate(() => document.fonts.ready);
            const maximize = page.getByTestId('maximize');
            await expect(maximize).toBeVisible({ timeout: 30_000 });
            await page.evaluate((theme) => {
                document.documentElement.dataset.theme = theme;
            }, theme);
            await expect(page.locator('html')).toHaveCSS('color-scheme', theme);
            const frame = page.getByTestId('overlay-window');
            const editor = page.getByTestId('editor-row');
            const picker = page.locator('[data-model-dropdown-popover]');
            const input = picker.locator('input');
            const floatingFrame = await frame.boundingBox();
            await maximize.click();
            await expect(maximize).toHaveAttribute('aria-pressed', 'true');
            await expect.poll(async () => (await frame.boundingBox())!.height).toBe(height);
            await page.getByTestId('model-trigger').click();
            await expect(picker).toBeVisible();

            async function expectAttached(allowBelow = false) {
                await expect
                    .poll(async () => {
                        const [row, popup] = await Promise.all([
                            editor.boundingBox(),
                            picker.boundingBox(),
                        ]);
                        const above = row!.y - popup!.y - popup!.height;
                        const below = popup!.y - row!.y - row!.height;
                        return Math.round(allowBelow ? Math.max(above, below) : above);
                    })
                    .toBe(5);
                const bounds = (await picker.boundingBox())!;
                expect(bounds.y).toBeGreaterThanOrEqual(8);
                expect(bounds.x).toBeGreaterThanOrEqual(8);
                expect(bounds.x + bounds.width).toBeLessThanOrEqual(width - 8);
            }

            await expectAttached();
            await page.screenshot({ path: testInfo.outputPath('maximized-model-picker.png') });
            const permission = picker.getByTestId('model-picker-permission-mode');
            await permission.click();
            const option = page.locator('[data-permission-mode="accept-edits"]');
            await expect(option).toBeVisible();
            await option.click({ timeout: 4000 });
            await expect(picker).toBeVisible();
            await permission.press('Enter');
            await expect(option).toHaveAttribute('aria-checked', 'true');
            await page.keyboard.press('Escape');
            await expect(option).toBeHidden();
            await expect(picker).toBeVisible();
            await input.fill('Gemini');
            await expect(picker.locator('.model-dropdown-row')).toHaveCount(1);
            await expectAttached();
            await picker.locator('.model-dropdown-row').click();
            await expect(picker).toBeHidden();
            await expect(page.locator('output')).toHaveText('Gemini 3 Pro');

            await maximize.click();
            await expect(maximize).toHaveAttribute('aria-pressed', 'false');
            await expect.poll(() => frame.boundingBox()).toEqual(floatingFrame);
            await page.getByTestId('model-trigger').click();
            await expect(picker).toBeVisible();
            await expectAttached(true);
        } finally {
            await context.close();
        }
    });
}
