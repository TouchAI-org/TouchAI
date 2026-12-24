import { expect, test } from '@playwright/test';

for (const width of [420, 750]) {
    test(`user given image controls at ${width}px sees hand cursors and white copy confirmation on thumbnails and enlarged images`, async ({
        page,
    }) => {
        await page.setViewportSize({ width: width + 48, height: 708 });
        await page.goto(
            `/iframe.html?id=conversation-generated-preview--${width === 420 ? 'narrow' : 'default'}&viewMode=story`
        );
        const thumbnail = page.locator('button[aria-haspopup="dialog"]').first();
        await expect(thumbnail).toBeEnabled();
        const cell = page.locator('[data-image-controls]').first();
        await cell.hover();
        const thumbnailActions = cell.locator('[data-image-overlay-actions] button');
        await expect(thumbnailActions).toHaveCount(2);
        for (const button of await thumbnailActions.all()) {
            await button.hover();
            expect
                .soft(await button.evaluate((element) => getComputedStyle(element).cursor))
                .toBe('pointer');
        }
        const copy = cell.locator('[data-copy-button]');
        await copy.click();
        const copied = copy.locator('[data-copy-state="copied"]');
        await expect(copied).toBeVisible();
        const iconColor = await thumbnailActions
            .last()
            .evaluate((element) => getComputedStyle(element).color);
        expect
            .soft(await copied.evaluate((element) => getComputedStyle(element).color))
            .toBe(iconColor);

        await thumbnail.click();
        const viewer = page.getByRole('dialog');
        await expect(viewer).toBeFocused();
        const previewActions = viewer.locator('[data-image-preview-toolbar] button');
        const windowControls = viewer.locator('.pswp__top-bar button');
        await expect(previewActions).toHaveCount(3);
        await expect(windowControls).toHaveCount(4);
        for (const button of [...(await previewActions.all()), ...(await windowControls.all())]) {
            await button.hover();
            expect
                .soft(await button.evaluate((element) => getComputedStyle(element).cursor))
                .toBe('pointer');
        }
        const previewCopy = viewer.locator('[data-image-preview-copy] [data-copy-button]');
        await previewCopy.click();
        const previewCopied = previewCopy.locator('[data-copy-state="copied"]');
        await expect(previewCopied).toBeVisible();
        expect
            .soft(await previewCopied.evaluate((element) => getComputedStyle(element).color))
            .toBe(iconColor);
        await page.keyboard.press('Escape');
        await expect(viewer).toHaveCount(0);
    });

    test(`user given generated images at ${width}px opens the original without changing its size after the thumbnail animation`, async ({
        page,
    }, testInfo) => {
        await page.setViewportSize({ width: width + 48, height: 708 });
        await page.goto(
            `/iframe.html?id=conversation-generated-preview--${width === 420 ? 'narrow' : 'default'}&viewMode=story`
        );
        const thumbnails = page.locator('button[aria-haspopup="dialog"]');
        await expect(thumbnails).toHaveCount(3);
        await expect(thumbnails.first()).toBeEnabled();
        await page.evaluate(() => document.fonts.ready);
        const thumbnailSource = await thumbnails.first().locator('img').getAttribute('src');
        await page.evaluate(() => {
            const snapshots: { height: number; width: number; centerX: number; centerY: number }[] =
                [];
            let previous = '';
            const observer = new MutationObserver(() => {
                const placeholder = document.querySelector<HTMLImageElement>(
                    '.pswp img.pswp__img--placeholder'
                );
                if (placeholder)
                    Object.assign(window, {
                        previewPlaceholderSource: placeholder.currentSrc || placeholder.src,
                    });
                const image = document.querySelector<HTMLImageElement>(
                    '.pswp__item[aria-hidden="false"] .pswp__img:not(.pswp__img--placeholder)'
                );
                if (!image?.isConnected) return;
                const bounds = image.getBoundingClientRect();
                if (!bounds.width || !bounds.height) return;
                const snapshot = {
                    width: bounds.width,
                    height: bounds.height,
                    centerX: bounds.x + bounds.width / 2,
                    centerY: bounds.y + bounds.height / 2,
                };
                const key = JSON.stringify(snapshot);
                if (key !== previous) snapshots.push(snapshot);
                previous = key;
            });
            observer.observe(document.body, {
                childList: true,
                subtree: true,
                attributes: true,
                attributeFilter: ['style'],
            });
            Object.assign(window, { previewSnapshots: snapshots });
        });
        await thumbnails.first().click();
        const viewer = page.getByRole('dialog');
        await expect(viewer).toBeVisible();
        const image = viewer.locator(
            '.pswp__item[aria-hidden="false"] .pswp__img:not(.pswp__img--placeholder)'
        );
        await expect(image).toBeVisible();
        await expect(thumbnails.first().locator('img')).not.toBeVisible();
        expect(
            await page.evaluate(
                () =>
                    (window as Window & { previewPlaceholderSource?: string })
                        .previewPlaceholderSource
            )
        ).toBe(thumbnailSource);
        await page.evaluate(
            () =>
                new Promise<void>((resolve) => {
                    let frames = 0;
                    function sample() {
                        if (++frames >= 12) resolve();
                        else requestAnimationFrame(sample);
                    }
                    requestAnimationFrame(sample);
                })
        );
        const snapshots = await page.evaluate(
            () =>
                (
                    window as unknown as {
                        previewSnapshots: {
                            height: number;
                            width: number;
                            centerX: number;
                            centerY: number;
                        }[];
                    }
                ).previewSnapshots
        );
        expect(snapshots.length).toBeGreaterThan(0);
        await expect(viewer.locator('[data-image-preview-info]')).toHaveAttribute(
            'data-resolution',
            '1024 × 1024'
        );
        const viewport = (await viewer.boundingBox())!;
        const expectedSize = Math.min(viewport.width - 96, viewport.height - 96);
        for (const snapshot of snapshots) {
            expect(snapshot.width).toBeCloseTo(expectedSize, 0);
            expect(snapshot.height).toBeCloseTo(expectedSize, 0);
            expect(snapshot.centerX).toBeCloseTo(viewport.x + viewport.width / 2, 0);
            expect(snapshot.centerY).toBeCloseTo(viewport.y + viewport.height / 2, 0);
        }
        await viewer.screenshot({ path: testInfo.outputPath('generated-preview-centered.png') });
        await page.keyboard.press('ArrowRight');
        await expect
            .poll(async () => {
                const bounds = await image.boundingBox();
                return bounds ? bounds.height / bounds.width : 0;
            })
            .toBeCloseTo(4 / 3, 2);
        await expect(thumbnails.first().locator('img')).toBeVisible();
        await expect(thumbnails.nth(1).locator('img')).not.toBeVisible();
        await page.keyboard.press('Escape');
        await expect(viewer).toHaveCount(0);
        await expect(thumbnails.nth(1).locator('img')).toBeVisible();
        await expect(thumbnails.nth(1)).toBeFocused();
    });
}

test('user given a gallery sees which image the enlarged view shows while sliding between them', async ({
    page,
}) => {
    await page.setViewportSize({ width: 798, height: 708 });
    await page.goto('/iframe.html?id=conversation-generated-preview--default&viewMode=story');
    const thumbnails = page.locator('button[aria-haspopup="dialog"]');
    await expect(thumbnails.first()).toBeEnabled();

    await thumbnails.first().click();
    const viewer = page.getByRole('dialog');
    await expect(viewer).toBeFocused();
    await expect(viewer.locator('.pswp__top-bar')).toHaveCSS('opacity', '1');
    const position = viewer.locator('[data-image-preview-position]');
    await expect(position).toHaveAttribute('aria-label', '1 / 3');
    await expect(position.locator('[data-image-preview-position-dot]')).toHaveCount(3);
    await expect(position.locator('[data-active]')).toHaveCount(1);
    await expect(viewer.locator('[data-image-preview-info]')).toHaveAttribute(
        'data-resolution',
        '1024 × 1024'
    );

    await page.keyboard.press('ArrowRight');
    await expect(position).toHaveAttribute('aria-label', '2 / 3');
    await expect(position.locator('[data-active]')).toHaveCount(1);
    await expect(viewer.locator('[data-image-preview-info]')).toHaveAttribute(
        'data-resolution',
        '768 × 1024'
    );

    await page.keyboard.press('ArrowLeft');
    await expect(position).toHaveAttribute('aria-label', '1 / 3');

    await page.keyboard.press('Escape');
    await expect(viewer).toHaveCount(0);
});

test('user given one generated image sees the same scrim toolbar as a grid image instead of a row below it', async ({
    page,
}) => {
    await page.setViewportSize({ width: 798, height: 708 });
    await page.goto('/iframe.html?id=conversation-generated-preview--single&viewMode=story');

    const image = page.locator('[data-image-controls]').first();
    await expect(image.locator('button[aria-haspopup="dialog"]')).toBeEnabled();
    expect(await page.locator('[data-image-grid-cell]').count()).toBe(0);
    await expect(image.locator('[data-image-resolution-badge]')).toHaveCount(0);

    const toolbar = image.locator('[data-image-overlay-toolbar]');
    await expect(toolbar).toHaveCSS('opacity', '0');
    await image.hover();
    await expect(toolbar).toHaveCSS('opacity', '1');
    await expect(image.locator('[data-image-resolution]')).toHaveText('1024 × 1024');

    const actions = image.locator('[data-image-overlay-actions] button');
    await expect(actions).toHaveCount(2);
    await actions.first().click();
    await expect(image.locator('[data-copy-state="copied"]')).toBeVisible();
});

test('user hovers the about button in the enlarged preview to see the image file details', async ({
    page,
}) => {
    await page.setViewportSize({ width: 798, height: 708 });
    await page.goto('/iframe.html?id=conversation-generated-preview--single&viewMode=story');
    const thumbnail = page.locator('button[aria-haspopup="dialog"]').first();
    await expect(thumbnail).toBeEnabled();
    await thumbnail.click();
    const viewer = page.getByRole('dialog');
    await expect(viewer).toBeVisible();

    const info = viewer.locator('[data-image-preview-info]');
    await expect(info).toHaveAttribute('aria-label', /^(关于|About)$/);
    await expect(info).toHaveAttribute('data-resolution', '1024 × 1024');
    await info.hover();

    const tooltip = viewer.locator('[data-image-preview-info-tooltip]');
    await expect(tooltip).toBeVisible();
    await expect(tooltip.locator('[data-image-preview-info-name]')).toHaveText('square.png');
    await expect(tooltip).toContainText('1024 × 1024');
    await expect(tooltip).toContainText('1 B');
    await expect(tooltip).toContainText('PNG');
    await expect(tooltip).toContainText('1:1');

    const infoBox = (await info.boundingBox())!;
    const tooltipBox = (await tooltip.boundingBox())!;
    const viewerBox = (await viewer.boundingBox())!;
    expect(tooltipBox.y + tooltipBox.height).toBeLessThanOrEqual(infoBox.y + 1);
    expect(tooltipBox.x).toBeGreaterThanOrEqual(viewerBox.x - 1);
    expect(tooltipBox.x + tooltipBox.width).toBeLessThanOrEqual(viewerBox.x + viewerBox.width + 1);

    await page.keyboard.press('Escape');
    await expect(viewer).toHaveCount(0);
});

test('user given an enlarged image keeps its zoom when the preview surface changes size', async ({
    page,
}) => {
    await page.setViewportSize({ width: 798, height: 708 });
    await page.goto('/iframe.html?id=conversation-generated-preview--default&viewMode=story');
    const thumbnail = page.locator('button[aria-haspopup="dialog"]').first();
    await expect(thumbnail).toBeEnabled();
    await thumbnail.click();
    const viewer = page.getByRole('dialog');
    const image = viewer.locator(
        '.pswp__item[aria-hidden="false"] .pswp__img:not(.pswp__img--placeholder)'
    );
    await expect(image).toBeVisible();
    await page.keyboard.press('z');
    await expect(viewer).toHaveClass(/pswp--zoomed-in/);
    await expect.poll(async () => (await image.boundingBox())?.width).toBeCloseTo(1024, 0);
    await page.locator('[data-image-preview-surface]').evaluate((element: HTMLElement) => {
        element.style.height = '600px';
    });
    await expect(viewer).toHaveCSS('height', '600px');
    await page.evaluate(
        () =>
            new Promise<void>((resolve) =>
                requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
            )
    );
    await expect(viewer).toHaveClass(/pswp--zoomed-in/);
    expect((await image.boundingBox())?.width).toBeCloseTo(1024, 0);
    await page.keyboard.press('Escape');
    await expect(viewer).toHaveCount(0);
});
