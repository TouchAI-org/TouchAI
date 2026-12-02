import { expect, test } from '@playwright/test';

for (const width of [420, 750]) {
    test(`user given a domain link at ${width}px when hovering then sees one continuous underline from the icon to the final letter`, async ({
        page,
    }, testInfo) => {
        await page.setViewportSize({ width, height: 400 });
        await page.route('**/favicon.ico', (route) => route.abort());
        await page.goto(
            '/iframe.html?id=views-searchview-conversation-layout--markdown-links&viewMode=story'
        );
        const links = page.locator('.touchai-markdown a');
        const domain = links.first();
        await domain.waitFor();
        await expect(domain).toHaveText('qoder.com');
        await page.evaluate(() => document.fonts.ready);
        await domain.hover();
        const ink = await domain.locator('xpath=..').screenshot({
            path: testInfo.outputPath('domain-link.png'),
            animations: 'disabled',
        });
        // Inspect the paint under the letters. The old text-only stroke skipped the icon and descenders.
        const { interior, strokes } = await page.evaluate(async (png) => {
            const image = new Image();
            image.src = `data:image/png;base64,${png}`;
            await image.decode();
            const canvas = document.createElement('canvas');
            canvas.width = image.width;
            canvas.height = image.height;
            const context = canvas.getContext('2d')!;
            context.drawImage(image, 0, 0);
            const { data } = context.getImageData(0, 0, image.width, image.height);
            const paper = data[0]!;
            const interior = image.width - 2;
            const strokes: number[] = [];
            for (let y = Math.ceil(image.height * 0.8); y < image.height; y++) {
                let painted = 0;
                for (let x = 1; x < image.width - 1; x++) {
                    if (paper - data[(y * image.width + x) * 4]! > 12) painted++;
                }
                if (painted > interior / 2) strokes.push(painted);
            }
            return { interior, strokes };
        }, ink.toString('base64'));
        expect(strokes).toEqual([interior]);

        const titled = links.nth(1);
        await page.keyboard.press('Tab');
        await expect(domain).toBeFocused();
        await page.keyboard.press('Tab');
        await expect(titled).toBeFocused();
        expect(await titled.evaluate((el) => el.getClientRects().length)).toBeGreaterThan(1);
        const preview = page.locator('[data-slot="tooltip-content"]');
        await expect(preview).toHaveText('https://qoder.com/docs#install');
    });
}
