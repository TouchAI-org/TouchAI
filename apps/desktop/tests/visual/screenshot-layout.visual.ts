import { readFile } from 'node:fs/promises';

import { expect, test } from '@playwright/test';

import { prepareScreenshot } from './fixtures/screenshot-layout';

for (const surface of ['document', 'shadow root'] as const) {
    test.describe(`given a scrollport in the ${surface}`, () => {
        test.beforeEach(async ({ page }) => {
            await page.setViewportSize({ width: 900, height: 700 });
            await page.setContent(`
                <style>
                    body { margin: 0; }
                    main { width: 400px; }
                    footer { height: 800px; }
                </style>
                <main><div id="fixture"></div><footer>End of story</footer></main>
            `);
            await page.locator('#fixture').evaluate((host, surface) => {
                const root = surface === 'shadow root' ? host.attachShadow({ mode: 'open' }) : host;
                root.innerHTML = `
                    <style>
                        #scrollport { width: 200px; overflow: auto; }
                        #overflow { width: 400px; height: 40px; }
                        /* Match the app's important layered scrollbar skin. */
                        @layer touchai-scrollbars {
                            * { scrollbar-width: auto !important; }
                            *::-webkit-scrollbar {
                                display: block !important;
                                width: 11px !important;
                                height: 11px !important;
                            }
                        }
                    </style>
                    <div id="scrollport"><div id="overflow">Wide content</div></div>
                `;
            }, surface);
        });

        test('user given a long story when capturing it twice then gets identical crops and retains native scrolling', async ({
            page,
        }) => {
            const target = page.getByRole('main');
            const scrollport = page.locator('#scrollport');
            const gutter = () =>
                scrollport.evaluate(
                    (element) => element.getBoundingClientRect().height - element.clientHeight
                );
            const originalGutter = await gutter();
            const originalBounds = (await target.boundingBox())!;
            expect(originalGutter).toBeGreaterThan(0);

            const { stylePath } = await prepareScreenshot(target);
            const style = stylePath ? await readFile(stylePath, 'utf8') : undefined;
            const first = await target.screenshot({ style });
            const second = await target.screenshot({ style });

            // Measure the crop after removing the gutter. PNG's IHDR records the
            // actual image dimensions independently of the DOM.
            expect(first.readUInt32BE(16)).toBe(originalBounds.width);
            expect(first.readUInt32BE(20)).toBe(originalBounds.height - originalGutter);
            expect(second.equals(first)).toBe(true);

            await expect.poll(gutter).toBe(originalGutter);
            expect(await target.boundingBox()).toMatchObject({
                width: originalBounds.width,
                height: originalBounds.height,
            });
            await scrollport.evaluate((element) => {
                element.scrollLeft = element.scrollWidth;
            });
            expect(await scrollport.evaluate((element) => element.scrollLeft)).toBeGreaterThan(0);
        });

        test('user given a short story when capturing it then retains its visible scrollbar and crop', async ({
            page,
        }) => {
            await page.locator('footer').evaluate((element) => element.remove());
            const target = page.getByRole('main');
            const bounds = (await target.boundingBox())!;
            expect(bounds.height).toBeGreaterThan(40);

            const { stylePath } = await prepareScreenshot(target);
            const style = stylePath ? await readFile(stylePath, 'utf8') : undefined;
            const image = await target.screenshot({ style });
            expect(image.readUInt32BE(16)).toBe(bounds.width);
            expect(image.readUInt32BE(20)).toBe(bounds.height);
            expect(
                await page
                    .locator('#scrollport')
                    .evaluate(
                        (element) => element.getBoundingClientRect().height - element.clientHeight
                    )
            ).toBeGreaterThan(0);
        });
    });
}
