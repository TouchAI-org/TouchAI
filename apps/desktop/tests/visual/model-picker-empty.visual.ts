import { expect, test } from '@playwright/test';

test('user given no configured models when opening the picker then sees no provider rail or overflowing empty state', async ({
    page,
}) => {
    await page.setViewportSize({ width: 420, height: 640 });
    await page.goto('/iframe.html?id=views-model-picker--empty&viewMode=story');
    await page.waitForSelector('[data-model-dropdown-popover]');
    await page.evaluate(() => document.fonts.ready);

    const picker = page.locator('[data-model-dropdown-popover]');
    const modelList = picker.locator('[data-model-list]');
    await expect(picker.locator('[data-provider-nav]')).toHaveCount(0);
    await expect(picker.getByTestId('empty-state')).toBeVisible();
    expect(
        await modelList.evaluate((element) => element.scrollHeight - element.clientHeight)
    ).toBeLessThanOrEqual(0);
    await expect(picker.getByRole('button', { name: 'Settings' })).toBeVisible();
    await picker.screenshot({
        path: test.info().outputPath('empty.png'),
        animations: 'disabled',
    });
});
