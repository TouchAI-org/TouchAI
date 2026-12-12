import { expect, test } from '@playwright/test';

test.setTimeout(60_000);

/**
 * The shared scroll-fade contract: a list that overflows fades the edge that still has
 * content, clears the fade at the reached end, and shows no fade at all when the list
 * fits. Both themes, both the shared primitive and the composable-driven host.
 */
for (const theme of ['light', 'dark']) {
    test(`user given a ${theme} overflowing list when scrolling to the end then sees the fade follow the remaining content`, async ({
        page,
    }, testInfo) => {
        await page.emulateMedia({ reducedMotion: 'reduce' });
        await page.setViewportSize({ width: 480, height: 640 });
        await page.goto(
            '/iframe.html?id=views-settings-scroll-fade-list--overflowing&viewMode=story'
        );
        await page.evaluate((value) => {
            document.documentElement.dataset.theme = value;
        }, theme);
        const list = page.locator('[data-scroll-fade]').first();
        await expect(list).toBeVisible();
        await page.evaluate(() => document.fonts.ready);

        const fade = () =>
            list.evaluate((element) => ({
                mask: getComputedStyle(element).maskImage,
                top: Number.parseFloat(
                    getComputedStyle(element).getPropertyValue('--scroll-fade-top') || '0'
                ),
                bottom: Number.parseFloat(
                    getComputedStyle(element).getPropertyValue('--scroll-fade-bottom') || '0'
                ),
            }));

        await expect.poll(async () => (await fade()).mask).toContain('linear-gradient');
        await expect.poll(async () => (await fade()).bottom).toBeGreaterThan(0);
        expect((await fade()).top).toBe(0);

        await page.screenshot({
            path: testInfo.outputPath(`list-top-${theme}.png`),
            clip: (await list.boundingBox()) ?? undefined,
        });

        await list.evaluate((element) => {
            element.scrollTop = element.scrollHeight;
        });
        await expect.poll(async () => (await fade()).bottom).toBe(0);
        await expect.poll(async () => (await fade()).top).toBeGreaterThan(0);

        await page.screenshot({
            path: testInfo.outputPath(`list-bottom-${theme}.png`),
            clip: (await list.boundingBox()) ?? undefined,
        });

        await list.evaluate((element) => {
            element.scrollTop = element.scrollHeight / 2;
        });
        await expect.poll(async () => (await fade()).top).toBeGreaterThan(0);
        await expect.poll(async () => (await fade()).bottom).toBeGreaterThan(0);
    });
}

test('user given a short list that fits when reading it then sees no fade on either edge', async ({
    page,
}) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.setViewportSize({ width: 480, height: 640 });
    await page.goto('/iframe.html?id=views-settings-scroll-fade-list--fits&viewMode=story');
    const list = page.locator('[data-scroll-fade]').first();
    await expect(list).toBeVisible();
    await page.evaluate(() => document.fonts.ready);

    const fade = () =>
        list.evaluate((element) => ({
            top: Number.parseFloat(
                getComputedStyle(element).getPropertyValue('--scroll-fade-top') || '0'
            ),
            bottom: Number.parseFloat(
                getComputedStyle(element).getPropertyValue('--scroll-fade-bottom') || '0'
            ),
        }));

    expect((await fade()).top).toBe(0);
    expect((await fade()).bottom).toBe(0);
});
