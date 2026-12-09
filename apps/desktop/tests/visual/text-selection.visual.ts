import { expect, test } from '@playwright/test';

test.setTimeout(60_000);

test('user selects expanded reasoning prose and keeps it open', async ({ context, page }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.setViewportSize({ width: 750, height: 900 });
    await page.goto(
        '/iframe.html?id=views-searchview-main-window-showcase--everything&viewMode=story'
    );

    const section = page.locator('.reasoning-section').first();
    const trigger = section.locator('.reasoning-trigger');
    await trigger.scrollIntoViewIfNeeded();
    if ((await trigger.getAttribute('aria-expanded')) !== 'true') {
        await trigger.click();
    }

    const content = section.locator('.reasoning-content .touchai-markdown');
    await expect(content).toBeVisible();
    await page.evaluate(() => document.fonts.ready);

    const selection = await content.evaluate((element) => {
        const range = document.createRange();
        range.selectNodeContents(element);
        const currentSelection = window.getSelection();
        currentSelection?.removeAllRanges();
        currentSelection?.addRange(range);
        const normalize = (value: string) => value.replace(/\s+/g, ' ').trim();

        return {
            selectedText: normalize(currentSelection?.toString() ?? ''),
            text: normalize((element as HTMLElement).innerText),
            userSelect: getComputedStyle(element).userSelect,
        };
    });

    expect(selection.userSelect).toBe('text');
    expect(selection.selectedText).not.toBe('');
    expect(selection.selectedText).toBe(selection.text);
    await page.keyboard.press('Control+C');
    const copiedText = await page.evaluate(() => navigator.clipboard.readText());
    expect(copiedText.replace(/\s+/g, ' ').trim()).toBe(selection.text);
    await expect(trigger).toHaveAttribute('aria-expanded', 'true');
});
