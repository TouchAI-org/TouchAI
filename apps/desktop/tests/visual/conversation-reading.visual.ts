import { expect, test } from '@playwright/test';

test.setTimeout(90_000);

for (const width of [420, 750]) {
    test(`user reads an inline path in replies and thoughts in the prose typeface at ${width}px`, async ({
        page,
        context,
    }, testInfo) => {
        await page.setViewportSize({ width, height: 620 });
        await page.goto(
            '/iframe.html?id=views-searchview-conversation-layout--reading-type&viewMode=story'
        );
        await page.locator('.reasoning-trigger').click();
        const paths = page.locator('p code');
        await expect(paths).toHaveCount(2);
        await page.evaluate(() => document.fonts.ready);
        await page.screenshot({ path: testInfo.outputPath('paths.png'), animations: 'disabled' });
        const cdp = await context.newCDPSession(page);
        await cdp.send('DOM.enable');
        await cdp.send('CSS.enable');
        const { root } = await cdp.send('DOM.getDocument');
        const { nodeIds } = await cdp.send('DOM.querySelectorAll', {
            nodeId: root.nodeId,
            selector: 'p code',
        });
        for (const nodeId of nodeIds) {
            const { fonts } = await cdp.send('CSS.getPlatformFontsForNode', { nodeId });
            expect.soft(fonts.length).toBeGreaterThan(0);
            for (const font of fonts) {
                expect
                    .soft(['Source-Han-Serif-SC-VF', 'SourceHanSerifSCVF-ExtraLight'])
                    .toContain(font.postScriptName);
                expect.soft(font.isCustomFont).toBe(true);
            }
        }
        await cdp.detach();
        const literals = page
            .getByText('literal_output_01', { exact: true })
            .filter({ visible: true });
        await expect(literals).toHaveCount(2);
        for (const literal of await literals.all()) {
            await expect(literal).toHaveCSS('font-family', /mono|consolas|courier/i);
        }
    });

    test(`user hovers a rejected command at ${width}px and reads a neutral history entry without a tooltip`, async ({
        page,
    }, testInfo) => {
        await page.setViewportSize({ width, height: 720 });
        await page.goto(
            '/iframe.html?id=views-searchview-main-window-showcase--conversation&viewMode=story'
        );
        const row = page.locator('[data-approval-status="rejected"]');
        await row.scrollIntoViewIfNeeded();
        const expected = await row
            .locator('.tool-call-log-line')
            .evaluate((el) => getComputedStyle(el).color);
        expect
            .soft(
                await row
                    .locator('.tool-call-log-verb')
                    .evaluate((el) => getComputedStyle(el).color)
            )
            .toBe(expected);
        await page.clock.install();
        await row.locator('.tool-call-log-verb').hover();
        await page.clock.runFor(750);
        await page.screenshot({ path: testInfo.outputPath('rejected.png') });
        await expect(page.getByRole('tooltip')).toHaveCount(0);
        await expect(row).not.toHaveAttribute('title');
    });
}
