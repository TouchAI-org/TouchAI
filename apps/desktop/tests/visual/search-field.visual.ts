import { expect, type Locator, test } from '@playwright/test';

// This fixture loads the complete main-window showcase before reaching the popovers.
test.setTimeout(60_000);

async function background(field: Locator) {
    return field.evaluate(async (element) => {
        await Promise.all(element.getAnimations().map((animation) => animation.finished));
        return getComputedStyle(element).backgroundColor;
    });
}

for (const width of [420, 750]) {
    for (const panel of ['search-history', 'model-dropdown']) {
        test(`user keeps the ${panel} search background unchanged while editing at ${width}px`, async ({
            page,
        }, testInfo) => {
            await page.setViewportSize({ width, height: 900 });
            await page.goto(
                '/iframe.html?id=views-searchview-main-window-showcase--everything&viewMode=story'
            );
            const popover = page.locator(`[data-${panel}-popover="true"]`);
            const field = popover.locator('[data-slot="search-field"]');
            const input = field.locator('input');
            await field.scrollIntoViewIfNeeded();
            await page.evaluate(async () => {
                (document.activeElement as HTMLElement | null)?.blur();
                await document.fonts.ready;
            });
            await page.mouse.move(0, 0);
            const restingBackground = await background(field);

            await field.hover();
            expect.soft(await background(field)).toBe(restingBackground);

            await input.fill('design');
            await expect(input).toBeFocused();
            await expect(input).toHaveValue('design');
            expect.soft(await background(field)).toBe(restingBackground);
            expect.soft(await background(input)).toBe('rgba(0, 0, 0, 0)');
            const screenshot = testInfo.outputPath('editing.png');
            await popover.screenshot({ path: screenshot, animations: 'disabled' });
            await testInfo.attach('editing', { path: screenshot, contentType: 'image/png' });

            await input.evaluate((element) => element.blur());
            await page.mouse.move(0, 0);
            expect.soft(await background(field)).toBe(restingBackground);
        });
    }
}
