import { expect, test } from '@playwright/test';

test.setTimeout(60_000);

const story = '/iframe.html?id=views-searchview-main-window-showcase--everything&viewMode=story';

for (const width of [420, 750]) {
    for (const desktop of ['light', 'dark'] as const) {
        test(`user given a ${width}px window on a ${desktop} desktop when reading then sees a light warm boundary`, async ({
            page,
        }, testInfo) => {
            await page.setViewportSize({ width: width + 240, height: 900 });
            await page.goto(story);
            const surface = page.locator('section').first().locator(':scope > div');
            await surface.evaluate(
                (element, { width, desktop }) => {
                    element.style.width = `${width}px`;
                    const section = element.parentElement!;
                    section.style.padding = '96px';
                    section.style.background = desktop === 'light' ? '#e5e2dd' : '#34312e';
                    section.style.width = 'max-content';
                },
                { width, desktop }
            );

            const appearance = await surface.evaluate((element) => {
                const style = getComputedStyle(element);
                const rim = getComputedStyle(element, '::before');
                const stroke = getComputedStyle(element, '::after');
                const colors = stroke.boxShadow.match(/rgba?\([^)]+\)/)?.[0] ?? '';
                const [r = 0, g = 0, b = 0, a = 1] = colors.match(/[\d.]+/g)?.map(Number) ?? [];
                /*
                 * The expected values are read back from the tokens the component uses, not
                 * hard-coded: Layer A already pins the token values (contrast, whisper shadow
                 * ceiling), so this spec only has to prove the window still uses them.
                 */
                const probe = document.createElement('span');
                probe.style.cssText = 'position:absolute;visibility:hidden';
                document.body.appendChild(probe);
                probe.style.boxShadow = '0 0 0 var(--stroke-hairline) var(--color-hairline)';
                const expectedEdge =
                    getComputedStyle(probe).boxShadow.match(/rgba?\([^)]+\)/)?.[0] ?? '';
                probe.style.boxShadow = 'var(--shadow-main-window-ambient)';
                const expectedShadow = getComputedStyle(probe).boxShadow;
                probe.remove();
                return {
                    width: element.getBoundingClientRect().width,
                    height: element.getBoundingClientRect().height,
                    radius: parseFloat(style.borderTopLeftRadius),
                    borderWidth: parseFloat(style.borderTopWidth),
                    fill: style.backgroundColor,
                    edgeContrast: Math.max((247 - r) * a, (246 - g) * a, (242 - b) * a),
                    edgeColor: colors,
                    expectedEdge,
                    rim: rim.backgroundImage,
                    rimPointerEvents: rim.pointerEvents,
                    rimContent: rim.content,
                    shadow: style.boxShadow,
                    expectedShadow,
                    cornerShape: style.getPropertyValue('corner-shape'),
                };
            });

            await surface.locator('xpath=..').screenshot({
                path: testInfo.outputPath('compact.png'),
                animations: 'disabled',
            });
            await testInfo.attach('appearance', {
                body: JSON.stringify(appearance, null, 2),
                contentType: 'application/json',
            });
            expect.soft(appearance.width).toBe(width);
            expect.soft(appearance.height).toBeGreaterThanOrEqual(60);
            expect.soft(appearance.radius).toBe(20);
            expect.soft(appearance.borderWidth).toBe(0);
            expect.soft(appearance.fill).toBe('rgb(247, 246, 242)');
            await expect(page.locator('[data-slot="result-panel-footer"]').first()).toHaveCSS(
                'background-color',
                'rgb(234, 234, 231)'
            );
            const footerEdges = await page
                .locator('[data-slot="result-panel-footer"]')
                .first()
                .evaluate((element) => {
                    const footer = element.getBoundingClientRect();
                    const window = element
                        .closest('.search-view-container')!
                        .getBoundingClientRect();
                    return [
                        footer.left - window.left,
                        window.right - footer.right,
                        window.bottom - footer.bottom,
                    ];
                });
            for (const edge of footerEdges) expect.soft(Math.abs(edge)).toBeLessThanOrEqual(1);
            expect.soft(appearance.edgeColor).not.toBe('');
            expect.soft(appearance.edgeContrast).toBeGreaterThan(5);
            expect.soft(appearance.edgeContrast).toBeLessThan(30);
            expect.soft(appearance.edgeColor).toBe(appearance.expectedEdge);
            expect.soft(appearance.rimContent).toBe('none');
            expect.soft(appearance.shadow).toBe(appearance.expectedShadow);

            const conversation = page.locator('section').nth(3).locator(':scope > div');
            await conversation.evaluate((element, width) => {
                element.style.width = `${width}px`;
            }, width);
            const latestButton = conversation.getByRole('button', {
                name: 'Scroll to latest message',
            });
            expect(
                await latestButton.evaluate((element) => {
                    const bounds = element.getBoundingClientRect();
                    return (
                        parseFloat(getComputedStyle(element).borderRadius) >= bounds.width / 2 &&
                        bounds.width === bounds.height
                    );
                })
            ).toBe(true);
            const image = await conversation.screenshot({
                path: testInfo.outputPath('conversation.png'),
                animations: 'disabled',
            });
            const topEdgeContrast = await page.evaluate(async (base64) => {
                const image = new Image();
                image.src = `data:image/png;base64,${base64}`;
                await image.decode();
                const canvas = document.createElement('canvas');
                canvas.width = image.width;
                canvas.height = image.height;
                const context = canvas.getContext('2d')!;
                context.drawImage(image, 0, 0);
                const x = Math.floor(image.width / 2);
                const edge = context.getImageData(x, 0, 1, 1).data;
                const fill = context.getImageData(x, 3, 1, 1).data;
                return Math.max(...[0, 1, 2].map((channel) => fill[channel]! - edge[channel]!));
            }, image.toString('base64'));
            // The real toolbar must not hide the edge that the empty shell paints.
            expect(topEdgeContrast).toBeGreaterThan(5);
            expect(topEdgeContrast).toBeLessThan(30);
        });
    }
}

test('user given a floating settings shell when maximizing and restoring then the entire edge follows the window state', async ({
    page,
}) => {
    await page.goto(story);
    const shell = page.locator('section').first().locator(':scope > div');
    await shell.evaluate((element) => {
        element.setAttribute('class', 'window-shell window-shell-floating');
    });

    for (const maximized of [false, true, false]) {
        await page.evaluate((maximized) => {
            document.documentElement.dataset.windowMaximized = String(maximized);
        }, maximized);
        const edge = await shell.evaluate((element) => {
            const style = getComputedStyle(element);
            const rim = getComputedStyle(element, '::before');
            return {
                radius: parseFloat(style.borderTopLeftRadius),
                shadow: style.boxShadow,
                stroke: getComputedStyle(element, '::after').boxShadow,
                rimVisible: rim.content === '""' && rim.display !== 'none',
            };
        });
        expect.soft(edge.radius).toBe(maximized ? 0 : 20);
        expect.soft(edge.rimVisible).toBe(!maximized);
        expect.soft(edge.shadow === 'none').toBe(maximized);
        expect.soft(edge.stroke === 'none').toBe(maximized);
    }
});
