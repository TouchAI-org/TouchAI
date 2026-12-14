import { expect, test } from '@playwright/test';

for (const width of [420, 750]) {
    test(`user given a ${width}px light window when opening the model picker then sees the provider rail, model list, and effort slider`, async ({
        page,
    }) => {
        await page.setViewportSize({ width, height: 640 });
        await page.goto('/iframe.html?id=views-model-picker--light-paper&viewMode=story');
        await page.waitForSelector('[data-model-dropdown-popover]');
        await page.evaluate(() => document.fonts.ready);

        const picker = page.locator('[data-model-dropdown-popover]');
        await expect(picker).toBeVisible();
        await expect(picker.locator('[data-provider-nav]')).toBeVisible();
        await expect(picker.locator('[data-model-id]')).toHaveCount(4);
        await expect(picker.locator('[data-effort-slider] [role="slider"]')).toHaveCount(4);
        const popup = (await picker.boundingBox())!;
        expect(popup.width).toBe(Math.min(width - 32, 420));
        expect(popup.height).toBe(456);
        expect((await picker.locator('[data-provider-nav]').boundingBox())!.width).toBe(52);
        const footer = (await picker.locator('footer').boundingBox())!;
        expect(footer.width).toBeGreaterThanOrEqual(popup.width - 2);
        expect(footer.height).toBe(52);
        const row = picker.locator('[data-model-id="1"]');
        const bounds = (await row.boundingBox())!;
        expect(bounds.height).toBe(38);
        expect(bounds.width).toBe(popup.width - 82);
        expect(
            (await row.locator('[data-effort-fill]').boundingBox())!.width / bounds.width
        ).toBeCloseTo(0.6);
        const fastToggle = picker.locator('[data-speed-toggle]');
        await expect(fastToggle).toBeVisible();
        await expect(fastToggle).toHaveAttribute('aria-pressed', 'false');
        await picker.screenshot({
            path: test.info().outputPath('standard.png'),
            animations: 'disabled',
        });
        await expect(picker).toHaveScreenshot(`model-picker-layout-${width}.png`);

        await page.mouse.move(bounds.x + 35, bounds.y + 15);
        await page.mouse.down();
        await page.mouse.move(bounds.x + 35 + bounds.width * 0.4, bounds.y - 25, { steps: 8 });
        const preview = picker.locator('[data-current-model-settings]');
        await expect(preview).toContainText('Max');
        await expect(preview).toContainText('Fast');
        await picker.screenshot({
            path: test.info().outputPath('drag.png'),
            animations: 'disabled',
        });
        await page.mouse.up();
        await expect(preview).toBeHidden();
        await expect(fastToggle).toHaveAttribute('aria-pressed', 'true');
        await expect(row.getByRole('slider')).toHaveAttribute('aria-valuetext', 'Max');
        await expect(row.locator('.t-speed-stripes')).toBeVisible();
        await picker.screenshot({
            path: test.info().outputPath('fast.png'),
            animations: 'disabled',
        });
        await expect(picker).toHaveScreenshot(`model-picker-layout-fast-${width}.png`);
        await fastToggle.press('Space');
        await expect(fastToggle).toHaveAttribute('aria-pressed', 'false');
        const permission = picker.getByTestId('model-picker-permission-mode');
        await permission.press('Enter');
        await page.keyboard.press('Home');
        await page.keyboard.press('Enter');
        await expect(permission).toContainText('Needs approval');
        await expect(permission).toBeFocused();
        await picker.locator('[data-show-more]').press('Enter');
        await expect(picker.locator('[data-model-id="5"] [role="slider"]')).toBeFocused();
    });
}
