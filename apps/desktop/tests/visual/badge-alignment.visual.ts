import { expect, test } from '@playwright/test';

test.setTimeout(60_000);

/**
 * Optical offset of the rendered text ink against the pill's own centre.
 *
 * The badge centres a line box, not the ink: Source Han Serif draws CJK glyphs
 * about 1px below the Latin cap centre at 9px, so a symmetric pill reads low.
 * Rebuilding the positions from the browser's own font metrics makes the check
 * independent of the machine's font rasteriser.
 */
async function inkCentreOffset(page: import('@playwright/test').Page, text: string) {
    return page.evaluate((label) => {
        const badge = Array.from(document.querySelectorAll('[data-slot="badge"]')).find(
            (element) => element.textContent?.trim() === label
        );
        if (!badge) throw new Error(`BADGE_NOT_FOUND:${label}`);
        const style = getComputedStyle(badge);
        const rect = badge.getBoundingClientRect();
        const context = document.createElement('canvas').getContext('2d')!;
        context.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
        const metrics = context.measureText(label);
        const fontAscent = metrics.fontBoundingBoxAscent;
        const fontDescent = metrics.fontBoundingBoxDescent;
        const halfLeading = (Number.parseFloat(style.lineHeight) - (fontAscent + fontDescent)) / 2;
        const baseline =
            Number.parseFloat(style.borderTopWidth) +
            Number.parseFloat(style.paddingTop) +
            halfLeading +
            fontAscent;
        const inkCentre =
            baseline + (metrics.actualBoundingBoxDescent - metrics.actualBoundingBoxAscent) / 2;
        return inkCentre - rect.height / 2;
    }, text);
}

for (const theme of ['light', 'dark']) {
    test(`user given a ${theme} provider chip with a Chinese label when reading it then sees the label optically centred in the pill`, async ({
        page,
    }, testInfo) => {
        await page.emulateMedia({ reducedMotion: 'reduce' });
        await page.setViewportSize({ width: 1000, height: 900 });
        await page.goto('/iframe.html?id=primitives-badge--tones-and-sizes&viewMode=story');
        await page.evaluate((value) => {
            document.documentElement.dataset.theme = value;
        }, theme);
        const badge = page.getByText('可选 Key', { exact: true });
        await expect(badge).toBeVisible();
        await page.evaluate(() => document.fonts.ready);

        expect(Math.abs(await inkCentreOffset(page, '可选 Key'))).toBeLessThanOrEqual(0.5);

        // The pill keeps its original resting height; only the ink inside moved.
        expect(await badge.evaluate((element) => element.getBoundingClientRect().height)).toBe(
            19.5
        );

        await badge.screenshot({
            path: testInfo.outputPath(`source-chip-${theme}.png`),
            animations: 'disabled',
        });
    });
}
