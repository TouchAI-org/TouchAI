import { expect, type Page, test } from '@playwright/test';

const preview =
    process.env.TOUCHAI_REGION_PREVIEW_URL ?? '/iframe.html?id=conversation-image-regions--editor';

/** The edit action lives on the image scrim, so reveal it before asking for it. */
async function openEditor(page: Page) {
    await page.locator('[data-image-controls]').first().hover();
    await page.getByRole('button', { name: /^(编辑图片|Edit image)$/ }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog.locator('[data-image-preview-region]')).toBeVisible();
    return dialog;
}

/**
 * The editor paints on an interactive canvas and keeps a second, hidden canvas for
 * compositing, so the selector has to name the one the user draws on.
 */
function regionCanvas(dialog: ReturnType<Page['getByRole']>) {
    return dialog.locator('canvas[role="button"]');
}

test('user switches from a painted region to a two-edge extension then only the new borders are editable', async ({
    page,
}) => {
    await page.goto(preview);
    const dialog = await openEditor(page);
    const canvas = regionCanvas(dialog);
    const apply = dialog.getByRole('button', { name: /用于本次修改|Use for this edit/ });
    await expect(canvas).toBeEnabled();
    await canvas.click();
    await expect(apply).toBeEnabled();
    await dialog.getByRole('button', { name: /^(扩图|Extend canvas)$/ }).click();
    await dialog.getByRole('button', { name: /^(向左|Left)$/ }).click();
    await dialog.getByRole('button', { name: /^(向下|Bottom)$/ }).click();
    await apply.click();
    await expect
        .poll(async () => JSON.parse((await page.getByTestId('edit-pixels').textContent()) || '{}'))
        .toMatchObject({
            mask: { width: 320, height: 240, nonOpaquePixels: 320 * 240 - 256 * 192 },
            base: { width: 320, height: 240, nonOpaquePixels: 320 * 240 - 256 * 192 },
        });
});

test('user erases the last selected area then can undo the erasure and recover the editable pixels', async ({
    page,
}) => {
    await page.goto(preview);
    const dialog = await openEditor(page);
    const canvas = regionCanvas(dialog);
    const apply = dialog.getByRole('button', { name: /用于本次修改|Use for this edit/ });
    await expect(canvas).toBeEnabled();
    await canvas.click();
    await expect(apply).toBeEnabled();
    await dialog.getByRole('button', { name: /擦除选区|Erase selection/ }).click();
    await dialog.getByRole('slider').press('End');
    await canvas.click();
    await expect(apply).toBeDisabled();
    await dialog.getByRole('button', { name: /^(撤销|Undo)$/ }).click();
    await apply.click();
    await expect
        .poll(async () => JSON.parse((await page.getByTestId('edit-pixels').textContent()) || '{}'))
        .toMatchObject({
            mask: { center: [0, 0, 0, 0], corner: [0, 0, 0, 255] },
        });
});

test('user leaves region editing with Escape then the preview keeps its image actions and no mask is applied', async ({
    page,
}) => {
    await page.goto(preview);
    const edit = page.getByRole('button', { name: /^(编辑图片|Edit image)$/ });
    await edit.focus();
    await expect(edit).toBeFocused();
    await page.keyboard.press('Enter');
    const dialog = page.getByRole('dialog');
    await expect(dialog.locator('[data-image-preview-region]')).toBeVisible();
    await expect(
        dialog.getByRole('button', { name: /用于本次修改|Use for this edit/ })
    ).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(dialog.locator('[data-image-preview-region]')).toHaveCount(0);
    await expect(dialog.locator('[data-image-preview-toolbar]')).toBeVisible();
    await expect(page.getByTestId('edit-pixels')).toBeEmpty();
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
});

test('user moves the brush with the keyboard and selects away from the center then the center is preserved', async ({
    page,
}) => {
    await page.goto(preview);
    const dialog = await openEditor(page);
    const canvas = regionCanvas(dialog);
    await expect(canvas).toBeEnabled();
    await canvas.focus();
    await expect(canvas).toBeFocused();
    for (let index = 0; index < 4; index++) await page.keyboard.press('Shift+ArrowRight');
    await page.keyboard.press('Space');
    await dialog.getByRole('button', { name: /用于本次修改|Use for this edit/ }).click();
    const output = page.getByTestId('edit-pixels');
    await expect
        .poll(
            async () => JSON.parse((await output.textContent()) || '{}')?.mask?.nonOpaquePixels ?? 0
        )
        .toBeGreaterThan(0);
    expect(JSON.parse((await output.textContent()) || '{}').mask.center).toEqual([0, 0, 0, 255]);
});

for (const width of [420, 750]) {
    test(`user paints, undoes and expands at ${width}px then exports a pixel-aligned edit mask`, async ({
        page,
    }, testInfo) => {
        await page.setViewportSize({ width, height: 650 });
        await page.goto(preview);
        const dialog = await openEditor(page);
        const canvas = regionCanvas(dialog);
        const apply = dialog.getByRole('button', { name: /用于本次修改|Use for this edit/ });
        await expect(apply).toBeDisabled();
        await expect(canvas).toBeEnabled();
        // Keep the picture's exact aspect ratio and uniform toolbar button sizes.
        const pictureBox = await dialog.locator('[data-region-stage] img').boundingBox();
        expect(pictureBox).not.toBeNull();
        expect(pictureBox!.width / pictureBox!.height).toBeCloseTo(256 / 192, 2);
        const modeBox = await dialog
            .getByRole('button', { name: /^(局部修改|Replace area)$/ })
            .boundingBox();
        const paintBox = await dialog.getByRole('button', { name: /^(涂选|Paint)$/ }).boundingBox();
        expect(modeBox?.width).toBeCloseTo(paintBox?.width ?? 0, 1);
        expect(modeBox?.height).toBeCloseTo(paintBox?.height ?? 0, 1);
        await canvas.click();
        await expect(apply).toBeEnabled();
        await dialog.getByRole('button', { name: /^(撤销|Undo)$/ }).click();
        await expect(apply).toBeDisabled();
        await canvas.click();
        await page.screenshot({ path: testInfo.outputPath(`region-${width}.png`) });
        await apply.click();
        const output = page.getByTestId('edit-pixels');
        await expect
            .poll(async () => JSON.parse((await output.textContent()) || '{}'))
            .toMatchObject({
                mask: { width: 256, height: 192, corner: [0, 0, 0, 255], center: [0, 0, 0, 0] },
            });
        const again = await openEditor(page);
        await again.getByRole('button', { name: /^(扩图|Extend canvas)$/ }).click();
        await again.getByRole('button', { name: /^(向左|Left)$/ }).click();
        await expect(again.getByText('320 × 192')).toBeVisible();
        await page.screenshot({ path: testInfo.outputPath(`extend-${width}.png`) });
        await again.getByRole('button', { name: /用于本次修改|Use for this edit/ }).click();
        await expect
            .poll(async () => JSON.parse((await output.textContent()) || '{}'))
            .toMatchObject({
                mask: { width: 320, height: 192, corner: [0, 0, 0, 0], center: [0, 0, 0, 255] },
                base: {
                    width: 320,
                    height: 192,
                    corner: [0, 0, 0, 0],
                    right: [224, 205, 177, 255],
                },
            });
    });
}
