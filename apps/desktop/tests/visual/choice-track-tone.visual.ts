import { expect, test } from '@playwright/test';

test.setTimeout(60_000);

/**
 * Both choice tracks — the segmented control and the illustrated choice group —
 * share one recipe: a warm-grey track one step above the paper, no border of its
 * own, and a white gliding plate as the only raised surface inside it.
 */
for (const theme of ['light', 'dark']) {
    for (const width of [720, 420]) {
        test(`user given ${theme} choice tracks at ${width}px when comparing them with the card behind then sees one warm-grey well with a white plate and no second frame`, async ({
            page,
        }, testInfo) => {
            await page.emulateMedia({ reducedMotion: 'reduce' });
            await page.setViewportSize({ width, height: 900 });
            await page.goto(
                '/iframe.html?id=views-settings-controls--choice-groups&viewMode=story'
            );
            await page.evaluate((value) => {
                document.documentElement.dataset.theme = value;
            }, theme);
            const segmented = page
                .getByTestId('settings-segmented-track')
                .locator('[role="group"]');
            const trays = page.locator('[data-slot="visual-choice-group"]');
            await expect(segmented).toBeVisible();
            await expect(trays.first()).toBeVisible();
            await page.evaluate(() => document.fonts.ready);

            const surfaces = await page.evaluate(() => {
                const paint = (className: string) => {
                    const probe = document.createElement('div');
                    probe.className = className;
                    probe.style.cssText = 'position:fixed;inset:0;';
                    document.body.appendChild(probe);
                    const value = getComputedStyle(probe).backgroundColor;
                    probe.remove();
                    return value;
                };
                return {
                    track: paint('bg-surface-track'),
                    canvas: paint('bg-canvas'),
                    sunken: paint('bg-surface-sunken'),
                    elevated: paint('bg-surface-elevated'),
                };
            });

            // One step above the paper, still lighter than a recessed control fill.
            expect(surfaces.track).not.toBe(surfaces.canvas);
            expect(surfaces.track).not.toBe(surfaces.sunken);

            for (const track of [segmented, ...(await trays.all())]) {
                await expect(track).toHaveCSS('background-color', surfaces.track);
                // A tray inside a bordered card must not add a second frame.
                await expect(track).toHaveCSS('box-shadow', 'none');
                expect(
                    await track.evaluate((element) => getComputedStyle(element).borderTopWidth)
                ).toBe('0px');
            }

            // The selected plate is the only filled, raised element inside a track.
            for (const plate of [
                page.locator('[data-segmented-control-indicator]'),
                page.locator('[data-visual-choice-indicator]').first(),
            ]) {
                await expect(plate).toHaveCSS('background-color', surfaces.elevated);
                expect(
                    await plate.evaluate((element) => getComputedStyle(element).boxShadow)
                ).not.toBe('none');
            }

            // Both tracks speak at the shared compact label size, not the old 12px step.
            for (const label of await page
                .locator(
                    '[data-segmented-control-item], [data-slot="visual-choice-group"] [role="radio"]'
                )
                .all()) {
                await expect(label).toHaveCSS('font-size', '13px');
            }

            await page.getByTestId('settings-choice-groups').screenshot({
                path: testInfo.outputPath(`choice-tracks-${theme}-${width}.png`),
                animations: 'disabled',
            });
        });
    }
}
