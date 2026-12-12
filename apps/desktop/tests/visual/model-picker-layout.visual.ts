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
        await expect(picker.locator('[data-reasoning-slider] [role="slider"]')).toBeVisible();
        await expect(picker).toHaveScreenshot(`model-picker-layout-${width}.png`);
    });
}
