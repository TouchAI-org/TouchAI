import { expect, type Locator, test } from '@playwright/test';

test.setTimeout(60_000);

function colorAlpha(color: string): number {
    const channel = color.match(/(?:,|\/)\s*([\d.]+)\s*\)$/);
    return color.startsWith('rgb(') && !color.includes('/') ? 1 : Number(channel?.[1] ?? 1);
}

async function expectSingleEdge(
    surface: Locator,
    maxAlpha: number,
    maxWidth: number,
    pseudo?: string
) {
    const label = await surface.evaluate(
        (element) =>
            element.getAttribute('data-testid') ??
            (element.getAttribute('aria-label') || element.className || element.tagName).toString()
    );
    const edge = await surface.evaluate((element, pseudo) => {
        const style = getComputedStyle(element, pseudo);
        return {
            border: style.borderTopWidth,
            borderColor: style.borderTopColor,
            shadow: style.boxShadow,
        };
    }, pseudo);
    // Transparent border space preserves geometry without painting another edge.
    expect(parseFloat(edge.border) * colorAlpha(edge.borderColor)).toBe(0);
    const rings = Array.from(
        edge.shadow.matchAll(/(rgba?\([^)]+\)) (-?[\d.]+)px (-?[\d.]+)px ([\d.]+)px (-?[\d.]+)px/g)
    ).filter(
        (ring) =>
            Number(ring[4]) === 0 &&
            [ring[2], ring[3], ring[5]].some((value) => Number(value) !== 0) &&
            colorAlpha(ring[1]!) > 0
    );
    expect(rings, `${label} paints one decorative ring`).toHaveLength(1);
    expect(
        Math.max(
            ...[rings[0]![2], rings[0]![3], rings[0]![5]].map((value) => Math.abs(Number(value)))
        ),
        `${label} ring width`
    ).toBeLessThanOrEqual(maxWidth);
    expect(colorAlpha(rings[0]![1]!), `${label} ring alpha`).toBeLessThanOrEqual(maxAlpha);
    const contrast = await surface.evaluate((element, color) => {
        const context = document.createElement('canvas').getContext('2d')!;
        const ancestors = [];
        for (let ancestor: Element | null = element; ancestor; ancestor = ancestor.parentElement)
            ancestors.unshift(ancestor);
        context.fillStyle = getComputedStyle(document.documentElement).getPropertyValue(
            '--color-canvas'
        );
        context.fillRect(0, 0, 1, 1);
        for (const ancestor of ancestors) {
            context.fillStyle = getComputedStyle(ancestor).backgroundColor;
            context.fillRect(0, 0, 1, 1);
        }
        const luminance = () =>
            [...context.getImageData(0, 0, 1, 1).data].slice(0, 3).reduce((sum, channel, index) => {
                const value = channel / 255;
                return (
                    sum +
                    [0.2126, 0.7152, 0.0722][index]! *
                        (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4)
                );
            }, 0);
        const background = luminance();
        context.fillStyle = color;
        context.fillRect(0, 0, 1, 1);
        const edge = luminance();
        return (Math.max(background, edge) + 0.05) / (Math.min(background, edge) + 0.05);
    }, rings[0]![1]!);
    // Decorative separation needs a floor as well as a ceiling; meaningful UI keeps its own AA contract.
    expect(contrast, `${label} edge contrast`).toBeGreaterThanOrEqual(1.1);
    expect(contrast, `${label} edge contrast`).toBeLessThanOrEqual(1.36);
}

for (const width of [420, 750]) {
    test(`user given a ${width}px model picker when comparing active and selected rows with sessions then sees fill without outlines`, async ({
        page,
    }, testInfo) => {
        await page.emulateMedia({ reducedMotion: 'reduce' });
        await page.setViewportSize({ width: width + 48, height: 860 });
        await page.goto('/iframe.html?id=ui-hairline-surfaces--surfaces&viewMode=story');
        const picker = page.locator('[data-model-dropdown-popover]');
        const modelRows = picker.locator('[data-model-id]');
        await expect(modelRows.first()).toBeVisible();
        await modelRows.first().hover();
        await page.evaluate(() => document.fonts.ready);
        await page
            .getByTestId('edge-surfaces')
            .screenshot({ path: testInfo.outputPath(`surfaces-${width}.png`) });
        for (const state of ['active', 'selected']) {
            const modelRow =
                state === 'active' ? modelRows.first() : modelRows.filter({ hasText: 'GPT-5' });
            const session = page.getByTestId(`session-${state}`);
            const sessionFill = await session.evaluate(
                (element) => getComputedStyle(element).backgroundColor
            );
            await expect(modelRow).toHaveCSS('background-color', sessionFill);
            await expect(modelRow).toHaveCSS('border-top-width', '0px');
            await expect(modelRow).toHaveCSS('box-shadow', 'none');
        }
        const row = modelRows.first();
        const option = picker.getByRole('option').first();
        await picker.locator('input').hover();
        await option.focus();
        await expect(option).toBeFocused();
        await expect(row).toHaveCSS('text-decoration-line', 'none');
        await expect(option).toHaveCSS('text-decoration-line', 'none');
        await expect(row).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    });
}

for (const deviceScaleFactor of [1, 1.25, 1.5, 1.75, 2, 3]) {
    test.describe(`user views decorative edges at ${deviceScaleFactor * 100}% scaling`, () => {
        test.use({ deviceScaleFactor });

        test('user given light and dark surfaces when inspecting boundaries then sees visible restrained single hairlines', async ({
            page,
        }, testInfo) => {
            await page.emulateMedia({ reducedMotion: 'reduce' });
            await page.setViewportSize({ width: 1100, height: 860 });
            await page.goto('/iframe.html?id=ui-hairline-surfaces--surfaces&viewMode=story');
            await expect(page.getByTestId('flat-card')).toBeVisible();

            for (const theme of ['light', 'dark']) {
                await page.evaluate((value) => {
                    document.documentElement.dataset.theme = value;
                }, theme);
                await page.evaluate(() => document.fonts.ready);
                await page.getByTestId('edge-surfaces').screenshot({
                    path: testInfo.outputPath(`surfaces-${theme}.png`),
                    animations: 'disabled',
                });
                const maxAlpha =
                    theme === 'light'
                        ? deviceScaleFactor >= 2
                            ? 0.065
                            : 0.055
                        : deviceScaleFactor >= 2
                          ? 0.1
                          : 0.08;
                const maxWidth = deviceScaleFactor >= 2 ? 0.5 : 1;
                for (const boundary of [
                    page.locator('.model-dropdown-popover'),
                    page.getByTestId('flat-card'),
                    page.getByTestId('divider'),
                    page.getByRole('button', { name: 'Outline', exact: true }),
                    page.getByRole('textbox', { name: 'Address', exact: true }),
                ]) {
                    await expectSingleEdge(boundary, maxAlpha, maxWidth);
                }
                await expectSingleEdge(
                    page.getByTestId('settings-window'),
                    theme === 'light' ? 0.055 : 0.065,
                    maxWidth,
                    '::after'
                );
                await expectSingleEdge(
                    page.getByTestId('search-window'),
                    theme === 'light' ? 0.055 : 0.08,
                    1,
                    '::after'
                );
                const modelRim = await page
                    .locator('.model-dropdown-popover')
                    .evaluate((element) => getComputedStyle(element, '::before').backgroundImage);
                expect(modelRim).toBe('none');
                const filled = page.getByRole('textbox', { name: 'Filled address', exact: true });
                const filledShadows = await filled.evaluate(
                    (element) => getComputedStyle(element).boxShadow
                );
                expect(
                    Array.from(filledShadows.matchAll(/rgba?\([^)]+\)/g), (match) =>
                        colorAlpha(match[0])
                    ).every((alpha) => alpha === 0)
                ).toBe(true);
                const invalid = page.getByRole('textbox', { name: 'Invalid address', exact: true });
                await expect(invalid).toHaveAttribute('aria-invalid', 'true');
                await expect(invalid).toHaveCSS('box-shadow', /0\.24/);
                const geometry = await invalid.boundingBox();
                await page.keyboard.press('Tab');
                await invalid.focus();
                await expect(invalid).toHaveCSS('box-shadow', /0\.42/);
                expect(await invalid.boundingBox()).toEqual(geometry);
                await expectSingleEdge(page.getByTestId('attachment-card'), maxAlpha, maxWidth);
                await expectSingleEdge(
                    page.getByRole('button', { name: 'Floating', exact: true }),
                    maxAlpha,
                    maxWidth
                );

                for (const [trigger, id] of [
                    ['Popover', 'popover-surface'],
                    ['Menu', 'menu-surface'],
                    ['Dialog', 'dialog-surface'],
                ] as const) {
                    await page.getByRole('button', { name: trigger, exact: true }).click();
                    const surface = page.getByTestId(id);
                    await expect(surface).toBeVisible();
                    await expectSingleEdge(surface, maxAlpha, maxWidth);
                    await page.keyboard.press('Escape');
                    await expect(surface).toBeHidden();
                }
                await page.getByRole('combobox', { name: 'Choice' }).click();
                await expectSingleEdge(page.getByTestId('select-surface'), maxAlpha, maxWidth);
                await page.keyboard.press('Escape');
                await page.getByRole('button', { name: 'Tooltip', exact: true }).hover();
                const tooltip = page.locator('[data-slot="tooltip-content"]');
                await expect(tooltip).toBeVisible();
                await expectSingleEdge(tooltip, maxAlpha, maxWidth);
                await page.mouse.move(0, 0);
                await expect(tooltip).toBeHidden();
            }
        });
    });
}
