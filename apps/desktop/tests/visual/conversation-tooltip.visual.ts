import { expect, test } from '@playwright/test';

test.setTimeout(90_000);

for (const width of [420, 750]) {
    test(`user reading shared hints at ${width}px keeps every hint below the toolbar and above the composer`, async ({
        page,
    }) => {
        await page.setViewportSize({ width: width + 48, height: 760 });
        await page.goto(
            `/iframe.html?id=views-searchview-conversation-layout--tooltip-fixtures&viewMode=story&args=width:${width}`
        );
        const card = page.getByTestId('conversation-layout');
        await expect(card).toBeVisible({ timeout: 45_000 });
        await page.evaluate(() => document.fonts.ready);
        const toolbar = (await card.locator('.toolbar-fade-overlay').boundingBox())!;
        const composer = (await card.getByTestId('search-bar').boundingBox())!;

        for (const triggerId of [
            'conversation-top-tooltip-trigger',
            'conversation-source-tooltip-trigger',
            'composer-tooltip-trigger',
        ]) {
            await page.mouse.move(0, 0);
            await card.getByTestId(triggerId).hover();
            const tip = page.locator('[data-slot="tooltip-content"]');
            await expect(tip).toBeVisible();
            await expect
                .poll(async () => {
                    const bounds = (await tip.boundingBox())!;
                    return (
                        bounds.y >= toolbar.y + toolbar.height &&
                        bounds.y + bounds.height <= composer.y &&
                        bounds.x >= 0 &&
                        bounds.x + bounds.width <= width
                    );
                })
                .toBe(true);
            await expect(tip).not.toHaveCSS('visibility', 'hidden');
        }
    });

    test(`user reading protected text at ${width}px keeps the toolbar clear when opening scrolling and resizing the hint`, async ({
        page,
    }, testInfo) => {
        await page.setViewportSize({ width: width + 48, height: 760 });
        await page.goto(
            `/iframe.html?id=views-searchview-conversation-layout--privacy&viewMode=story&args=width:${width}`
        );
        const card = page.getByTestId('conversation-layout');
        const viewport = card.locator('.reading-viewport');
        const trigger = card.getByTestId('privacy-protected-text').first();
        const tip = page.getByTestId('privacy-protection-tooltip');
        await expect(viewport).toBeVisible({ timeout: 45_000 });
        await page.evaluate(() => document.fonts.ready);
        await viewport.focus();
        await page.keyboard.press('Home');
        await expect.poll(() => viewport.evaluate((el) => el.scrollTop)).toBe(0);
        const underlineThickness = await trigger.evaluate((element) =>
            Number.parseFloat(getComputedStyle(element).textDecorationThickness)
        );
        const hairlineWidth = await page.evaluate(() =>
            Number.parseFloat(
                getComputedStyle(document.documentElement).getPropertyValue('--stroke-hairline')
            )
        );
        expect(underlineThickness).toBeGreaterThan(0);
        expect(underlineThickness).toBeCloseTo(hairlineWidth, 2);
        async function restoreReadingPosition() {
            await viewport.evaluate((el) => el.scrollTo({ top: 0, behavior: 'instant' }));
            await expect.poll(() => viewport.evaluate((el) => el.scrollTop)).toBe(0);
            // Virtua disables pointer events until its scroll lifecycle has settled.
            await expect(trigger).toHaveCSS('pointer-events', 'auto');
        }
        await restoreReadingPosition();

        async function expectToolbarClear() {
            await expect(tip).toBeVisible();
            await expect(tip).toContainText('{{EMAIL_0000000000000001}}');
            await expect
                .poll(async () => {
                    const bounds = (await tip.boundingBox())!;
                    const toolbar = (await card.locator('.toolbar-fade-overlay').boundingBox())!;
                    const composer = (await card.getByTestId('search-bar').boundingBox())!;
                    return (
                        bounds.y >= toolbar.y + toolbar.height &&
                        bounds.y + bounds.height <= composer.y
                    );
                })
                .toBe(true);
            expect(await tip.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
        }

        await trigger.hover();
        await expectToolbarClear();
        await card.screenshot({ path: testInfo.outputPath(`privacy-toolbar-${width}.png`) });
        await viewport.evaluate((el) => {
            el.scrollTop = 8;
        });
        await expect(tip).toHaveCount(0);
        await page.mouse.move(0, 0);
        await restoreReadingPosition();
        await trigger.hover();
        await expectToolbarClear();

        await page.setViewportSize({ width: width + 32, height: 720 });
        await expect(tip).toHaveCount(0);
        await page.mouse.move(0, 0);
        await restoreReadingPosition();
        await trigger.hover();
        await expectToolbarClear();
        await page.keyboard.press('Escape');
        await expect(tip).toHaveCount(0);
        await expect(
            card.locator('.toolbar-fade-overlay').getByRole('button').first()
        ).toBeEnabled();
    });
}
