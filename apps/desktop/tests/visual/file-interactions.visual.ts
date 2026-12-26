import { expect, test } from '@playwright/test';

test.setTimeout(60_000);

for (const width of [420, 750]) {
    test(`user given attachments at ${width}px when expanding and previewing then can navigate zoom and return by keyboard`, async ({
        page,
    }, testInfo) => {
        await page.setViewportSize({ width: width + 48, height: 708 });
        await page.goto(
            `/iframe.html?id=views-searchview-main-window-showcase--${width === 420 ? 'narrow-conversation' : 'conversation'}&viewMode=story`
        );
        const files = page.locator('[data-attachment-kind="files"]');
        await expect(files).toBeVisible({ timeout: 30_000 });
        await page.evaluate(() => document.fonts.ready);
        const toggle = files.getByRole('button');
        await expect(toggle).toHaveText('');
        await toggle.focus();
        await toggle.press('Enter');
        await expect(toggle).toHaveAttribute('aria-expanded', 'true');
        await expect(files.getByText('notes.txt')).toBeVisible();
        await toggle.press('Enter');
        await expect(toggle).toHaveAttribute('aria-expanded', 'false');
        const images = page.locator('[data-attachment-kind="images"]');
        await expect(images).toHaveText('');
        await expect(images.locator('button[aria-haspopup="dialog"]')).toHaveCount(2);
        const thumbnails = await images.locator('img').evaluateAll((elements) =>
            elements.map((element) => {
                const rect = element.getBoundingClientRect();
                return {
                    width: rect.width,
                    height: rect.height,
                    top: rect.top,
                    left: rect.left,
                    right: rect.right,
                };
            })
        );
        for (const thumbnail of thumbnails) {
            expect(thumbnail.width).toBeGreaterThan(120);
            expect(thumbnail.height).toBe(192);
        }
        expect(thumbnails[0]!.top).toBe(thumbnails[1]!.top);
        expect(thumbnails[1]!.left - thumbnails[0]!.right).toBeCloseTo(1, 0);
        const bubble = page.getByTestId('user-message-bubble').first();
        await expect(bubble).toHaveCSS('background-color', 'rgb(234, 233, 228)');
        expect((await images.boundingBox())!.x + (await images.boundingBox())!.width).toBeCloseTo(
            (await bubble.boundingBox())!.x + (await bubble.boundingBox())!.width,
            0
        );
        const trigger = images.getByRole('button', { name: '预览 主窗口.png' });
        await trigger.focus();
        await trigger.press('Enter');
        const viewer = page.getByRole('dialog', { name: '图片预览' });
        await expect(viewer).toBeVisible();
        await expect(viewer).toBeFocused();
        const currentSlide = viewer.locator('.pswp__item[aria-hidden="false"]');
        const openedImage = currentSlide.getByRole('img', { name: '主窗口.png', exact: true });
        await expect(openedImage).toBeVisible();
        await expect
            .poll(async () => {
                const imageBounds = await openedImage.boundingBox();
                const viewerBounds = await viewer.boundingBox();
                if (!imageBounds || !viewerBounds) return Number.POSITIVE_INFINITY;
                return Math.abs(
                    imageBounds.y +
                        imageBounds.height / 2 -
                        (viewerBounds.y + viewerBounds.height / 2)
                );
            })
            .toBeLessThanOrEqual(1);
        const settledBounds = await openedImage.boundingBox();
        await page.waitForTimeout(600);
        const finalBounds = await openedImage.boundingBox();
        expect(finalBounds?.x).toBeCloseTo(settledBounds!.x, 0);
        expect(finalBounds?.y).toBeCloseTo(settledBounds!.y, 0);
        expect(finalBounds?.width).toBeCloseTo(settledBounds!.width, 0);
        expect(finalBounds?.height).toBeCloseTo(settledBounds!.height, 0);
        await viewer.screenshot({ path: testInfo.outputPath('preview-centered.png') });
        await expect(viewer.getByText('主窗口.png', { exact: true })).toHaveCount(0);
        const position = viewer.locator('[data-image-preview-position]');
        await expect(position).toHaveAttribute('aria-label', '1 / 2');
        await expect(position.locator('[data-image-preview-position-dot]')).toHaveCount(2);
        await expect(position.locator('[data-active]')).toHaveCount(1);
        await expect(viewer.getByRole('button', { name: /^预览 / })).toHaveCount(0);
        const windowControls = viewer.locator('.pswp__top-bar').getByRole('button');
        await expect(windowControls).toHaveCount(4);
        const controlsBounds = await windowControls.evaluateAll((buttons) =>
            buttons.map((button) => {
                const rect = button.getBoundingClientRect();
                return {
                    top: rect.top,
                    left: rect.left,
                    right: rect.right,
                    width: rect.width,
                    height: rect.height,
                    radius: Number.parseFloat(getComputedStyle(button).borderTopLeftRadius),
                };
            })
        );
        expect(controlsBounds[0]!.top).toBeCloseTo(controlsBounds[1]!.top, 0);
        expect(controlsBounds[1]!.top).toBeCloseTo(controlsBounds[2]!.top, 0);
        expect(controlsBounds[2]!.top).toBeCloseTo(controlsBounds[3]!.top, 0);
        expect(controlsBounds[0]!.right).toBeLessThan(controlsBounds[1]!.left);
        expect(controlsBounds[1]!.right).toBeLessThan(controlsBounds[2]!.left);
        expect(controlsBounds[2]!.right).toBeLessThan(controlsBounds[3]!.left);
        for (const bounds of controlsBounds) {
            expect(bounds.width).toBe(controlsBounds[2]!.width);
            expect(bounds.height).toBe(controlsBounds[2]!.height);
            expect(bounds.radius).toBeGreaterThanOrEqual(bounds.height / 2);
        }
        const hoverColors: string[] = [];
        for (const index of [2, 0, 1, 3]) {
            const button = windowControls.nth(index);
            await button.hover();
            await button.evaluate(async (element) => {
                await Promise.all(element.getAnimations().map((animation) => animation.finished));
            });
            await expect
                .poll(() => button.evaluate((element) => getComputedStyle(element).backgroundColor))
                .not.toBe('rgba(0, 0, 0, 0)');
            hoverColors.push(
                await button.evaluate((element) => getComputedStyle(element).backgroundColor)
            );
        }
        expect(hoverColors[1]).toBe(hoverColors[0]);
        expect(hoverColors[2]).toBe(hoverColors[0]);
        expect(hoverColors[3]).toBe(hoverColors[0]);
        await viewer.getByRole('button', { name: '下一张', exact: true }).click();
        await expect(
            currentSlide.getByRole('img', { name: '布局.png', exact: true })
        ).toBeVisible();
        await viewer.getByRole('button', { name: '上一张', exact: true }).click();
        await expect(
            currentSlide.getByRole('img', { name: '主窗口.png', exact: true })
        ).toBeVisible();
        await page.keyboard.press('ArrowRight');
        const image = currentSlide.getByRole('img', { name: '布局.png', exact: true });
        await expect(image).toBeVisible();
        await image.hover({ position: { x: 24, y: 24 } });
        await expect(viewer.getByRole('button', { name: '缩放图片' })).toHaveCount(0);
        await expect(image).toHaveCSS('cursor', 'zoom-in');
        await image.click();
        await expect(viewer).toHaveClass(/pswp--zoomed-in/);
        await viewer.screenshot({ path: testInfo.outputPath(`preview-${width}.png`) });
        await page.keyboard.press('z');
        await expect(viewer).not.toHaveClass(/pswp--zoomed-in/);
        await expect(image).toHaveCSS('cursor', 'zoom-in');
        await image.click({ position: { x: 24, y: 24 } });
        await expect(viewer).toHaveClass(/pswp--zoomed-in/);
        await page.keyboard.press('Escape');
        await expect(viewer).toHaveCount(0);
        await expect(trigger).toBeFocused();
        const conversationToolbar = page.locator('.toolbar-fade-overlay').getByRole('button');
        await expect(conversationToolbar).toHaveCount(5);
        await expect(conversationToolbar.nth(2)).toHaveAttribute('aria-pressed', 'false');
        await expect(conversationToolbar.nth(3)).toHaveAttribute('aria-pressed', 'true');
        await expect(conversationToolbar.nth(4)).toHaveAttribute('aria-pressed', 'false');
        await expect(page.locator('.tiptap')).toBeVisible();
    });
}

test('user given a draft image when previewing and closing then preserves the attachment and draft', async ({
    page,
}) => {
    await page.goto(
        '/iframe.html?id=views-searchview-main-window-showcase--chinese-everything&viewMode=story'
    );
    const draft = page.getByTestId('draft-attachments-preview');
    await draft.waitFor();
    const editor = draft.locator('.tiptap');
    await expect(editor.locator('[data-attachment-tag]')).toHaveCount(3);
    await editor.click();
    await editor.press('End');
    await editor.pressSequentially('Keep my draft');
    await draft.getByRole('button', { name: '预览 主窗口.png' }).click();
    const viewer = page.getByRole('dialog', { name: '图片预览' });
    await expect(viewer).toBeVisible();
    await expect(viewer).toBeFocused();
    expect((await viewer.boundingBox())!.height).toBeGreaterThanOrEqual(420);
    await page.keyboard.press('Escape');
    await expect(viewer).toHaveCount(0);
    await expect(editor).toContainText('Keep my draft');
    await expect(editor.locator('[data-attachment-tag]')).toHaveCount(3);
    await expect(page.getByRole('alertdialog')).toBeVisible();
});

test('user given command approval when tabbing then can cancel or allow with highlighted independent buttons', async ({
    page,
}, testInfo) => {
    await page.goto(
        '/iframe.html?id=views-searchview-main-window-showcase--chinese-everything&viewMode=story'
    );
    const approval = page.getByRole('alertdialog');
    await approval.scrollIntoViewIfNeeded();
    const allow = approval.getByRole('button', { name: '允许', exact: true });
    const cancel = approval.getByRole('button', { name: /^取消(?:\s|$)/ });
    await expect(approval.getByRole('radio')).toHaveCount(0);
    const allowBounds = (await allow.boundingBox())!;
    const cancelBounds = (await cancel.boundingBox())!;
    expect(Math.abs(allowBounds.y - cancelBounds.y)).toBeLessThanOrEqual(1);
    expect(allowBounds.x).toBeGreaterThan(cancelBounds.x);
    const fill = await allow.evaluate((element) => getComputedStyle(element).backgroundColor);
    expect(fill).not.toBe('rgba(0, 0, 0, 0)');
    await cancel.focus();
    await page.keyboard.press('Tab');
    await expect(allow).toBeFocused();
    await approval.screenshot({ path: testInfo.outputPath('command-approval.png') });
    await page.keyboard.press('Space');
    await expect(approval).toHaveCount(0);
});

test('user given an image in the assistant reply when loading it then previews and returns focus with Escape', async ({
    page,
}) => {
    await page.goto(
        '/iframe.html?id=views-searchview-main-window-showcase--conversation&viewMode=story'
    );
    const trigger = page.getByRole('button', { name: '预览 回复中的参考图' });
    await page.locator('[data-markdown-image]').scrollIntoViewIfNeeded();
    await expect(trigger.locator('img')).toBeVisible();
    await expect
        .poll(() =>
            trigger.locator('img').evaluate((image) => {
                const loadedImage = image as HTMLImageElement;
                return loadedImage.complete && loadedImage.naturalWidth > 0;
            })
        )
        .toBe(true);
    await trigger.focus();
    await page.keyboard.press('Space');
    const viewer = page.getByRole('dialog', { name: '图片预览' });
    await expect(viewer).toBeFocused();
    await expect(viewer.getByRole('img', { name: '回复中的参考图', exact: true })).toBeVisible();
    await expect(viewer.getByRole('button', { name: '下一张', exact: true })).toBeHidden();
    await expect(viewer.getByRole('button', { name: '上一张', exact: true })).toBeHidden();
    await expect(viewer.getByRole('button', { name: '缩放图片' })).toHaveCount(0);
    await page.mouse.move(0, 0);
    await page.keyboard.press('z');
    await expect(viewer).toHaveClass(/pswp--zoomed-in/);
    await page.keyboard.press('Tab');
    await expect(viewer.getByRole('button', { name: '最大化窗口' })).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(viewer.getByRole('button', { name: '窗口置顶' })).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(viewer.getByRole('button', { name: '失焦后保持显示' })).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(viewer.getByRole('button', { name: '关闭预览（Esc）' })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(viewer).toHaveCount(0);
    await expect(trigger).toBeFocused();
});

test('user given reduced motion when expanding attachments and opening preview then sees the complete state without travel animation', async ({
    page,
}) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto(
        '/iframe.html?id=views-searchview-main-window-showcase--conversation&viewMode=story'
    );
    const files = page.locator('[data-attachment-kind="files"]');
    await files.getByRole('button').focus();
    await files.getByRole('button').press('Enter');
    expect(
        await files
            .locator('ul')
            .evaluate((element) => getComputedStyle(element).transitionDuration)
    ).toBe('0s');
    const trigger = page.getByRole('button', { name: '预览 主窗口.png' });
    await trigger.click();
    const viewer = page.getByRole('dialog', { name: '图片预览' });
    await expect(viewer).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(viewer).toHaveCount(0);
});
