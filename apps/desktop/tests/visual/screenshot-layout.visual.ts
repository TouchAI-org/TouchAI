import { expect, test } from '@playwright/test';

import { withScreenshotLayout } from './fixtures/screenshot-layout';

test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 900, height: 700 });
    await page.setContent(`
        <style>
            body { margin: 0; }
            main { width: 400px; }
            #scrollport { width: 200px; overflow: auto; }
            #overflow { width: 400px; height: 40px; }
            footer { height: 800px; }
            ::-webkit-scrollbar { width: 11px; height: 11px; }
        </style>
        <main>
            <div id="scrollport"><div id="overflow">Wide content</div></div>
            <footer>End of story</footer>
        </main>
    `);
});

test('user given a long story when capturing it twice then gets stable dimensions and retains native scrolling', async ({
    page,
}) => {
    const target = page.getByRole('main');
    const scrollport = page.locator('#scrollport');
    const gutter = () =>
        scrollport.evaluate(
            (element) => element.getBoundingClientRect().height - element.clientHeight
        );
    const originalGutter = await gutter();
    const originalBounds = await target.boundingBox();
    expect(originalGutter).toBeGreaterThan(0);

    await withScreenshotLayout(target, async () => {
        expect(await gutter()).toBe(0);
        const bounds = (await target.boundingBox())!;
        const observer = await target.evaluateHandle((element) => {
            const heights = new Set([element.getBoundingClientRect().height]);
            element.setAttribute('data-capture-heights', JSON.stringify([...heights]));
            const observer = new ResizeObserver(() => {
                heights.add(element.getBoundingClientRect().height);
                element.setAttribute('data-capture-heights', JSON.stringify([...heights]));
            });
            observer.observe(element);
            return observer;
        });
        try {
            for (let capture = 0; capture < 2; capture++) {
                const image = await target.screenshot();
                // PNG's IHDR stores the actual crop dimensions, independent of the DOM.
                expect(image.readUInt32BE(16)).toBe(bounds.width);
                expect(image.readUInt32BE(20)).toBe(bounds.height);
            }
            expect(JSON.parse((await target.getAttribute('data-capture-heights'))!)).toEqual([
                bounds.height,
            ]);
        } finally {
            await observer.evaluate((value) => value.disconnect());
            await observer.dispose();
        }
    });

    await expect.poll(gutter).toBe(originalGutter);
    expect(await target.boundingBox()).toMatchObject({
        width: originalBounds!.width,
        height: originalBounds!.height,
    });
    await scrollport.evaluate((element) => {
        element.scrollLeft = element.scrollWidth;
    });
    expect(await scrollport.evaluate((element) => element.scrollLeft)).toBeGreaterThan(0);
});

test('user given a short story when capturing it then retains its visible scrollbar', async ({
    page,
}) => {
    await page.locator('footer').evaluate((element) => element.remove());
    const target = page.getByRole('main');
    const bounds = (await target.boundingBox())!;
    await withScreenshotLayout(target, async () => {
        expect(
            await page
                .locator('#scrollport')
                .evaluate(
                    (element) => element.getBoundingClientRect().height - element.clientHeight
                )
        ).toBeGreaterThan(0);
        const image = await target.screenshot();
        expect(image.readUInt32BE(20)).toBe(bounds.height);
    });
});

test('user given a long story when capture fails then can still use its native scrollbar', async ({
    page,
}) => {
    const gutter = () =>
        page
            .locator('#scrollport')
            .evaluate((element) => element.getBoundingClientRect().height - element.clientHeight);
    const originalGutter = await gutter();
    expect(originalGutter).toBeGreaterThan(0);
    await expect(
        withScreenshotLayout(page.getByRole('main'), async () => {
            throw new Error('Capture failed');
        })
    ).rejects.toThrow('Capture failed');
    await expect.poll(gutter).toBe(originalGutter);
});
