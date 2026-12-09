import { expect, test } from '@playwright/test';

test.setTimeout(120_000);

test('user selecting the address in a source preview can copy it', async ({ page }) => {
    await page.setViewportSize({ width: 900, height: 520 });
    await page.goto('/iframe.html?id=views-searchview-citation-preview--all&viewMode=story');

    const citation = page.locator('.web-search-citation a');
    await expect(citation).toBeVisible({ timeout: 30_000 });
    await citation.hover();

    const preview = page.locator('.web-search-citation__preview');
    await expect(preview).toBeVisible();
    const address = preview.locator('a > span').nth(1);
    await expect(address).toHaveText('http://127.0.0.1:3456/dashboard');
    // The app disables selection globally; a source address is the one thing a reader
    // copies out of a preview, so this card opts back in.
    expect(await preview.evaluate((element) => getComputedStyle(element).userSelect)).toBe('text');

    const box = (await address.boundingBox())!;
    await page.mouse.move(box.x + 8, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width - 8, box.y + box.height / 2, { steps: 12 });
    await page.mouse.up();

    expect(await page.evaluate(() => window.getSelection()?.toString() ?? '')).toContain(
        '127.0.0.1:3456'
    );
});
