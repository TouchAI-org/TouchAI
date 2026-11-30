import { expect, test } from '@playwright/test';

test('user copying content sees the check morph in and the copy icon return after two seconds', async ({
    page,
}, testInfo) => {
    await page.goto('/iframe.html?id=primitives-copybutton--code&viewMode=story');

    const button = page.locator('[data-copy-button]');
    await expect(button).toBeVisible();
    await button.click();

    await expect(button).toHaveAttribute('aria-label', 'Copied');
    const copiedIcon = button.locator('[data-copy-state="copied"]');
    await expect(copiedIcon).toBeVisible();
    await expect(copiedIcon).toHaveCSS('opacity', '1');
    await expect(copiedIcon).toHaveCSS('color', 'rgb(21, 128, 61)');
    await page.screenshot({ path: testInfo.outputPath('copy-success.png') });

    await expect(button).toHaveAttribute('aria-label', 'Copy', { timeout: 3000 });
    await expect(button.locator('[data-copy-state="copy"]')).toBeVisible();
});
