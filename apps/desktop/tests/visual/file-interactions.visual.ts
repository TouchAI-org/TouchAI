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
        await expect(
            currentSlide.getByRole('img', { name: '主窗口.png', exact: true })
        ).toBeVisible();
        await expect(viewer.getByText('主窗口.png', { exact: true })).toHaveCount(0);
        await expect(viewer.getByText('1 / 2', { exact: true })).toHaveCount(0);
        await expect(viewer.getByRole('button', { name: /^预览 / })).toHaveCount(0);
        await expect(viewer.locator('.pswp__top-bar').getByRole('button')).toHaveCount(1);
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

test('user given an image in the assistant reply when activating with Space then previews and returns focus with Escape', async ({
    page,
}) => {
    await page.goto(
        '/iframe.html?id=views-searchview-main-window-showcase--conversation&viewMode=story'
    );
    const trigger = page.getByRole('button', { name: '预览 回复中的参考图' });
    await page.getByRole('button', { name: /加载远程图片.*回复中的参考图/ }).click();
    await page.locator('[data-markdown-image]').scrollIntoViewIfNeeded();
    await expect(trigger.locator('img')).toBeVisible();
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
