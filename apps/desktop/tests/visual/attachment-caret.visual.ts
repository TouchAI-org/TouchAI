import { expect, type Page, test } from '@playwright/test';

test.setTimeout(60_000);

// A collapsed DOM Range can report the right position even when the card paints over the caret.
async function paintedCaret(
    page: Page,
    bounds: { x: number; y: number; width: number; height: number }
) {
    const clip = {
        x: Math.floor(bounds.x),
        y: Math.floor(bounds.y),
        width: Math.ceil(bounds.width),
        height: Math.ceil(bounds.height),
    };
    const shown = await page.screenshot({ clip, caret: 'initial' });
    const hidden = await page.screenshot({ clip, caret: 'hide' });
    return page.evaluate(
        async ({ samples, clip }) => {
            const pixels = await Promise.all(
                samples.map(async (sample) => {
                    const image = new Image();
                    image.src = `data:image/png;base64,${sample}`;
                    await image.decode();
                    const canvas = document.createElement('canvas');
                    canvas.width = image.width;
                    canvas.height = image.height;
                    const ctx = canvas.getContext('2d')!;
                    ctx.drawImage(image, 0, 0);
                    return ctx.getImageData(0, 0, image.width, image.height).data;
                })
            );
            let left = clip.width,
                top = clip.height,
                bottom = -1;
            for (let y = 0; y < clip.height; y++) {
                for (let x = 0; x < clip.width; x++) {
                    const index = 4 * (y * clip.width + x);
                    if (Math.abs(pixels[0]![index]! - pixels[1]![index]!) < 40) continue;
                    left = Math.min(left, x);
                    top = Math.min(top, y);
                    bottom = Math.max(bottom, y);
                }
            }
            return {
                x: clip.x + left,
                centre: clip.y + (top + bottom + 1) / 2,
                height: bottom - top + 1,
            };
        },
        { samples: [shown.toString('base64'), hidden.toString('base64')], clip }
    );
}

for (const width of [420, 750]) {
    test(`user given a ${width}px draft with an image can type beside it and remove it without opening its preview`, async ({
        page,
    }, testInfo) => {
        await page.setViewportSize({ width: width + 48, height: 400 });
        await page.goto(
            `/iframe.html?id=views-searchview-compact-controls--image-draft&viewMode=story&args=width:${width}`
        );
        const field = page.getByTestId('search-bar');
        const editor = field.locator('.tiptap');
        const card = editor.locator('[data-attachment-card]');
        const name = card.locator('[data-attachment-name]');
        const close = editor.getByRole('button', { name: /移除|删除/ });
        await expect(name).toHaveText('15666921975240585202.png', { timeout: 30_000 });
        await page.evaluate(() => document.fonts.ready);
        await editor.evaluate((el) => el.style.setProperty('caret-animation', 'manual'));
        await editor.press('Control+End');
        await expect(editor).toBeFocused();
        const box = (await card.boundingBox())!;
        const label = (await name.boundingBox())!;
        const remove = (await close.boundingBox())!;
        const right = box.x + box.width;
        const middle = box.y + box.height / 2;
        await field.screenshot({
            path: testInfo.outputPath(`attachment-${width}.png`),
            caret: 'initial',
        });
        expect.soft(remove.x).toBeGreaterThanOrEqual(label.x + label.width);
        expect.soft(remove.x + remove.width).toBeLessThan(right);
        expect.soft(Math.abs(remove.y + remove.height / 2 - middle)).toBeLessThanOrEqual(1);
        await expect(close).toHaveCSS('cursor', 'pointer');
        const area = { x: right - 2, y: box.y - 8, width: 32, height: box.height + 16 };
        const beside = await paintedCaret(page, area);
        expect.soft(beside.x).toBeGreaterThanOrEqual(right + 1);
        expect.soft(Math.abs(beside.centre - middle)).toBeLessThanOrEqual(2);
        await page.keyboard.insertText('a');
        await expect(editor.locator('p')).toHaveText(/\.pnga$/);
        const inText = await paintedCaret(page, area);
        expect(inText.height).toBeGreaterThan(12);
        expect.soft(Math.abs(beside.height - inText.height)).toBeLessThanOrEqual(2);
        await editor.press('Control+z');
        await expect(name).toBeVisible();
        await editor.press('Control+End');
        await editor.press('ArrowLeft');
        const before = await paintedCaret(page, { ...area, x: box.x - 16, width: 20 });
        expect(before.x).toBeLessThan(box.x);
        expect(Math.abs(before.height - inText.height)).toBeLessThanOrEqual(2);
        expect(Math.abs(before.centre - middle)).toBeLessThanOrEqual(2);
        await page.keyboard.insertText('前');
        await editor.press('ArrowRight');
        await page.keyboard.insertText('后');
        await expect(editor.locator('p')).toHaveText('前15666921975240585202.png后');
        await close.click();
        await expect(card).toHaveCount(0);
        await expect(page.getByRole('dialog')).toHaveCount(0);
        await expect(editor).toHaveText('前后');
    });
}
