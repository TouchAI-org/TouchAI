import { expect, test } from '@playwright/test';

test.setTimeout(90_000);
for (const width of [420, 750]) {
    test(`user given code at ${width}px can scroll through rendering changes and explicitly expand long output`, async ({
        page,
    }, testInfo) => {
        await page.setViewportSize({ width, height: 900 });
        await page.goto('/iframe.html?id=primitives-scrollbars--all-surfaces&viewMode=story');
        const normal = page.getByTestId('normal-code');
        await normal.scrollIntoViewIfNeeded();
        const scrollport = normal.locator('.code-editor-container');
        await expect(scrollport).toBeVisible();
        await expect.poll(() => scrollport.evaluate((el) => el.clientHeight)).toBeGreaterThan(700);
        await normal.scrollIntoViewIfNeeded();
        const top = await scrollport.evaluate((el) => {
            el.scrollLeft = 80;
            return {
                height: el.clientHeight,
                verticalOverflow: el.scrollHeight - el.clientHeight,
                left: el.scrollLeft,
            };
        });
        expect(top.verticalOverflow).toBeLessThanOrEqual(1);
        expect(top.left).toBeGreaterThan(0);
        await page.getByRole('button', { name: 'Finish stream' }).click();
        await expect(normal.locator('diffs-container')).toBeAttached();
        await normal.scrollIntoViewIfNeeded();
        await expect
            .poll(() => scrollport.evaluate((el) => el.scrollHeight - el.clientHeight))
            .toBeLessThanOrEqual(1);
        await expect.poll(() => scrollport.evaluate((el) => el.scrollLeft)).toBe(top.left);
        await scrollport.hover({ position: { x: 20, y: 20 } });
        await expect
            .poll(() =>
                scrollport.evaluate(
                    (el) => getComputedStyle(el, '::-webkit-scrollbar-thumb').backgroundColor
                )
            )
            .not.toMatch(/(?:\/ 0\)|rgba\([^)]*, 0\))$/);
        await normal.screenshot({ path: testInfo.outputPath('normal-code.png') });

        const long = page.getByTestId('long-code');
        await long.scrollIntoViewIfNeeded();
        const preview = long.locator('.code-editor-container');
        await expect(preview).toBeAttached();
        await expect
            .poll(() => preview.evaluate((el) => el.scrollHeight > el.clientHeight))
            .toBe(true);
        await long.getByRole('button', { name: 'Show more', exact: true }).click();
        await expect
            .poll(() => preview.evaluate((el) => el.scrollHeight - el.clientHeight))
            .toBeLessThanOrEqual(1);
        await expect(long.locator('button[aria-expanded]')).toHaveAttribute(
            'aria-expanded',
            'true'
        );
        await long.locator('button[aria-expanded]').click();
        await expect
            .poll(() => preview.evaluate((el) => el.scrollHeight > el.clientHeight))
            .toBe(true);
    });

    test(`user given fields portals and an isolated widget at ${width}px gets the same inset thumb`, async ({
        page,
    }, testInfo) => {
        await page.setViewportSize({ width, height: 900 });
        await page.goto('/iframe.html?id=primitives-scrollbars--all-surfaces&viewMode=story');
        const widget = page.frameLocator('[data-touchai-widget-frame]');
        const widgetDocument = widget.locator('html');
        await expect(widgetDocument).toHaveAttribute('data-scrollbar', 'hidden', {
            timeout: 15_000,
        });
        expect(
            await widgetDocument.evaluate((element) => ({
                width: getComputedStyle(element, '::-webkit-scrollbar').width,
                gutter: getComputedStyle(element).scrollbarGutter,
            }))
        ).toEqual({ width: '0px', gutter: 'auto' });
        const regions = [
            page.getByRole('textbox', { name: 'Draft' }),
            widget.locator('#widget-code'),
        ];
        for (const region of regions) {
            await expect(region).toBeVisible();
            await region.hover();
            await expect
                .poll(() =>
                    region.evaluate(
                        (el) => getComputedStyle(el, '::-webkit-scrollbar-thumb').backgroundColor
                    )
                )
                .not.toMatch(/(?:\/ 0\)|rgba\([^)]*, 0\))$/);
            const size = await region.evaluate((el) => {
                const thumb = getComputedStyle(el, '::-webkit-scrollbar-thumb');
                return {
                    track: parseFloat(getComputedStyle(el, '::-webkit-scrollbar').width),
                    inset: parseFloat(thumb.borderLeftWidth),
                };
            });
            expect(size.track - size.inset * 2).toBe(3);
            await page.mouse.wheel(0, 160);
            await expect.poll(() => region.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
        }
        await page.getByRole('combobox').click();
        const picker = page.locator('[data-reka-select-viewport]');
        await picker.hover();
        expect(
            await picker.evaluate((el) => getComputedStyle(el, '::-webkit-scrollbar').width)
        ).toBe('0px');
        expect(
            await picker.evaluate((el) => (el as HTMLElement).offsetWidth - el.clientWidth)
        ).toBe(0);
        await page.keyboard.press('End');
        const lastOption = picker.getByRole('option').last();
        await expect(lastOption).toBeFocused();
        await expect(lastOption).toBeInViewport();
        await picker.screenshot({ path: testInfo.outputPath('select.png') });
        await page.keyboard.press('Escape');
        await page.getByRole('button', { name: 'Open settings dialog' }).click();
        const dialog = page.getByRole('dialog');
        await dialog.hover();
        expect(
            await dialog.evaluate((el) => getComputedStyle(el, '::-webkit-scrollbar').width)
        ).toBe('11px');
        await page.mouse.wheel(0, 200);
        await expect.poll(() => dialog.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
        await dialog.screenshot({ path: testInfo.outputPath('dialog.png') });
    });
}
