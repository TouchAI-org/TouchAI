import { expect, test } from '@playwright/test';

test.setTimeout(60_000);

test.beforeEach(async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
});

for (const width of [420, 750]) {
    test(`user given a ${width}px question panel when choosing by keyboard then can complete the question beside the compact input`, async ({
        page,
    }, testInfo) => {
        await page.setViewportSize({ width: width + 48, height: 500 });
        await page.goto(
            `/iframe.html?id=views-searchview-compact-controls--questions&viewMode=story&args=width:${width}`
        );
        await page.getByTestId('compact-controls').waitFor();
        const choice = page.getByRole('checkbox', { name: /提炼要点/ });
        await choice.focus();
        await choice.press('Space');
        await expect(choice).toHaveAttribute('aria-checked', 'true');
        await choice.evaluate((element) => (element as HTMLElement).blur());
        await expect(choice.locator('[data-slot="badge"]')).toHaveCSS(
            'background-color',
            'rgb(48, 48, 46)'
        );
        await expect(page.getByRole('button', { name: /完成/ })).toBeEnabled();
        await page.evaluate(() => document.fonts.ready);
        const panel = page.locator('.ask-user-questions-root');
        await expect(panel.locator('[data-slot="ask-user-heading"] h3')).toHaveCSS(
            'font-size',
            '15px'
        );
        await expect(panel.locator('[role="group"] > [role="checkbox"]').first()).toHaveCSS(
            'font-size',
            '13px'
        );
        await expect(
            panel
                .locator('[role="group"] > [role="checkbox"]')
                .first()
                .locator('[data-slot="ask-user-option-description"]')
        ).toHaveCSS('font-size', '13px');
        const spacing = await panel.evaluate((element) => {
            const bounds = element.getBoundingClientRect();
            const rows = element.querySelector('[role="group"]')!.getBoundingClientRect();
            const title = element
                .querySelector('[data-slot="ask-user-heading"]')!
                .getBoundingClientRect();
            const footer = element.querySelector('[data-slot="ask-user-footer"]')!;
            const footerBounds = footer.getBoundingClientRect();
            const footerStyle = getComputedStyle(footer);
            const scrollports = Array.from(element.querySelectorAll<HTMLElement>('*')).filter(
                (node) =>
                    node.scrollHeight > node.clientHeight &&
                    getComputedStyle(node).overflowY === 'auto'
            );
            return {
                left: rows.left - bounds.left,
                right: bounds.right - rows.right,
                titleLeft: title.left,
                titleRight: title.right,
                footerLeft: footerBounds.left + parseFloat(footerStyle.paddingLeft),
                footerRight: footerBounds.right - parseFloat(footerStyle.paddingRight),
                gutters: scrollports.map((node) => node.offsetWidth - node.clientWidth),
                barsHidden: scrollports.every(
                    (node) => getComputedStyle(node).scrollbarWidth === 'none'
                ),
            };
        });
        expect(spacing.left).toBeCloseTo(spacing.right, 0);
        expect(spacing.titleLeft).toBeCloseTo(spacing.footerLeft, 0);
        expect(spacing.titleRight).toBeCloseTo(spacing.footerRight, 0);
        expect(spacing.gutters.length).toBeGreaterThan(0);
        expect(spacing.gutters.every((width) => width === 0)).toBe(true);
        expect(spacing.barsHidden).toBe(true);
        const windowBounds = (await page.getByTestId('compact-controls').boundingBox())!;
        expect((await panel.boundingBox())!.height).toBeCloseTo(windowBounds.height * 0.75, 0);
        await page
            .getByTestId('compact-controls')
            .screenshot({ path: testInfo.outputPath(`questions-${width}.png`) });
        const footerBefore = await panel.locator('[data-slot="ask-user-footer"]').boundingBox();
        await choice.hover();
        await page.mouse.wheel(0, 400);
        const other = panel.getByRole('textbox');
        await expect(other).toBeInViewport();
        await choice.focus();
        await choice.press('End');
        await expect(other).toBeFocused();
        await expect(other).toBeInViewport();
        expect(await panel.locator('[data-slot="ask-user-footer"]').boundingBox()).toEqual(
            footerBefore
        );
        await other.press('Control+Enter');
        await expect(page.locator('output')).toHaveText('answered');
    });

    for (const mode of ['skills', 'files']) {
        test(`user given a ${width}px conversation when choosing ${mode} then sees a centred compact panel joined to the input`, async ({
            page,
        }, testInfo) => {
            await page.setViewportSize({ width: width + 48, height: 500 });
            await page.goto(
                `/iframe.html?id=views-searchview-compact-controls--${mode}&viewMode=story&args=width:${width}`
            );
            await page.getByTestId('compact-controls').waitFor();
            const editor = page.getByTestId('search-bar').locator('.tiptap');
            await expect(editor).toHaveText(mode === 'skills' ? '/' : '@touchai-visual-fixture');
            await editor.press('Control+End');
            const panel = page.locator('[data-slot="result-panel"]');
            await expect(panel).toBeVisible();
            const row = panel.locator('[data-slot="result-item"]').first();
            await expect(row).toBeVisible();
            await page.evaluate(() => document.fonts.ready);
            const surface = page.getByTestId('compact-controls');
            const input = page.getByTestId('search-bar');
            const bounds = (await panel.boundingBox())!;
            const outer = (await surface.boundingBox())!;
            const composer = (await input.boundingBox())!;
            expect(bounds.width).toBeCloseTo(outer.width * 0.8, 0);
            expect(bounds.x - outer.x).toBeCloseTo((outer.width - bounds.width) / 2, 0);
            expect(bounds.y + bounds.height).toBeGreaterThanOrEqual(composer.y);
            expect(bounds.y + bounds.height).toBeLessThanOrEqual(composer.y + 1);
            expect(bounds.y).toBeGreaterThan(outer.y);
            expect(
                await row.evaluate((element) => {
                    const rect = element.getBoundingClientRect();
                    return element.contains(
                        document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2)
                    );
                })
            ).toBe(true);
            await surface.screenshot({ path: testInfo.outputPath(`${mode}-${width}.png`) });
        });
    }

    test(`user given a ${width}px long command when reviewing approval then can scroll the compact body and reach both decisions`, async ({
        page,
    }, testInfo) => {
        await page.setViewportSize({ width: width + 48, height: 500 });
        await page.goto(
            `/iframe.html?id=views-searchview-compact-controls--approval&viewMode=story&args=width:${width}`
        );
        await page.getByTestId('compact-controls').waitFor();
        const dialog = page.getByRole('alertdialog');
        await expect(dialog).toBeVisible();
        const joinedSurface = await dialog.evaluate((element) => {
            const input = document.querySelector('[data-testid="search-bar"]')!;
            return {
                bottomBorder: getComputedStyle(element).borderBottomWidth,
                inputBorder: parseFloat(getComputedStyle(input).borderTopWidth),
                overlap:
                    element.parentElement!.getBoundingClientRect().bottom -
                    input.getBoundingClientRect().top,
            };
        });
        expect(joinedSurface.bottomBorder).toBe('0px');
        expect(joinedSurface.inputBorder).toBeGreaterThan(0);
        expect(joinedSurface.overlap).toBeGreaterThanOrEqual(0);
        expect(joinedSurface.overlap).toBeLessThanOrEqual(1);
        const code = dialog.locator('[data-slot="code-surface"]');
        const body = dialog.locator('[data-scroll-fade]');
        const size = await body.evaluate((element) => ({
            visible: element.clientHeight,
            total: element.scrollHeight,
        }));
        expect(size.total).toBeGreaterThan(size.visible);
        await expect(code).toHaveCSS('overflow-y', 'visible');
        await expect(body).toHaveCSS('scrollbar-width', 'none');
        await expect(dialog.getByRole('button', { name: '取消' })).toBeVisible();
        await expect(dialog.getByRole('button', { name: '允许' })).toBeVisible();
        await expect(dialog.locator('h3')).toHaveCSS('font-size', '15px');
        await expect(dialog.locator('p')).toHaveCSS('font-size', '13px');
        await expect(dialog.getByRole('button', { name: '允许' })).toHaveCSS('font-size', '13px');
        const approve = (await dialog.getByRole('button', { name: '允许' }).boundingBox())!;
        const input = (await page.getByTestId('search-bar').boundingBox())!;
        expect(approve.y + approve.height).toBeLessThanOrEqual(input.y);
        await expect(dialog.getByRole('timer')).toContainText('已等待');
        await page
            .getByTestId('compact-controls')
            .screenshot({ path: testInfo.outputPath(`approval-${width}.png`) });
        const approveBeforeScroll = await dialog
            .getByRole('button', { name: '允许' })
            .boundingBox();
        await body.evaluate((element) => {
            element.scrollTop = element.scrollHeight;
        });
        await expect.poll(() => body.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
        expect(await dialog.getByRole('button', { name: '允许' }).boundingBox()).toEqual(
            approveBeforeScroll
        );
        await dialog.focus();
        await page.keyboard.press('Enter');
        await expect(page.locator('output')).toHaveText('approved');
    });
}

for (const width of [420, 750]) {
    test(`user given long option descriptions at ${width}px sees aligned keys and every word`, async ({
        page,
    }, testInfo) => {
        await page.setViewportSize({ width: width + 48, height: 620 });
        await page.goto(
            `/iframe.html?id=views-searchview-compact-controls--long-options&viewMode=story&args=width:${width}`
        );
        const panel = page.locator('.ask-user-questions-root');
        await expect(panel).toBeVisible({ timeout: 30_000 });
        await page.evaluate(() => document.fonts.ready);
        const rows = panel.locator('[role="radio"]');
        await expect(rows).toHaveCount(2);
        const geometry = await rows.evaluateAll((elements) =>
            elements.map((row) => {
                const badge = row.querySelector('[data-slot="badge"]')!.getBoundingClientRect();
                const title = row
                    .querySelector('[data-slot="ask-user-option-title"]')!
                    .getBoundingClientRect();
                return {
                    badgeLeft: badge.left,
                    badgeTopFromRow: badge.top - row.getBoundingClientRect().top,
                    titleCenter: title.top + title.height / 2,
                    badgeCenter: badge.top + badge.height / 2,
                };
            })
        );
        expect(geometry[1]!.badgeLeft).toBeCloseTo(geometry[0]!.badgeLeft, 1);
        expect(geometry[1]!.badgeTopFromRow).toBeCloseTo(geometry[0]!.badgeTopFromRow, 1);
        for (const row of geometry) {
            expect(Math.abs(row.badgeCenter - row.titleCenter)).toBeLessThanOrEqual(0.5);
        }

        const descriptions = rows.locator('[data-slot="ask-user-option-description"]');
        await expect(descriptions.nth(0)).toContainText('可直接查看和交付的完整结果。');
        await expect(descriptions.nth(1)).toContainText('完整过程记录和严格质量门槛的项目。');
        const clipped = await descriptions.evaluateAll((elements) =>
            elements.map((element) => ({
                horizontal: element.scrollWidth > element.clientWidth,
                vertical: element.scrollHeight > element.clientHeight,
                textOverflow: getComputedStyle(element).textOverflow,
                whiteSpace: getComputedStyle(element).whiteSpace,
            }))
        );
        expect(clipped).toEqual([
            { horizontal: false, vertical: false, textOverflow: 'clip', whiteSpace: 'normal' },
            { horizontal: false, vertical: false, textOverflow: 'clip', whiteSpace: 'normal' },
        ]);
        await rows.first().click();
        await expect(rows.first()).toHaveAttribute('aria-checked', 'true');
        await page
            .getByTestId('compact-controls')
            .screenshot({ path: testInfo.outputPath(`long-options-${width}.png`) });
    });
}

test('user given a rounded command card when reading its last line then sees all four corners intact', async ({
    page,
}, testInfo) => {
    await page.goto('/iframe.html?id=views-searchview-compact-controls--code&viewMode=story');
    const card = page.getByTestId('flush-code-card');
    await expect(card).toBeVisible({ timeout: 30_000 });
    const bounds = (await card.boundingBox())!;
    const screenshot = await page.screenshot({ animations: 'disabled' });
    const colours = await page.evaluate(
        async ({ imageData, x, y, width, height }) => {
            const image = new Image();
            image.src = `data:image/png;base64,${imageData}`;
            await image.decode();
            const canvas = document.createElement('canvas');
            canvas.width = image.width;
            canvas.height = image.height;
            const context = canvas.getContext('2d')!;
            context.drawImage(image, 0, 0);
            return [
                [x + 2, y + 2],
                [x + 2, y + height - 3],
                [x + width - 3, y + 2],
                [x + width - 3, y + height - 3],
            ].map(([left, top]) => Array.from(context.getImageData(left!, top!, 1, 1).data));
        },
        { imageData: screenshot.toString('base64'), ...bounds }
    );
    expect(colours[1]).toEqual(colours[0]);
    expect(colours[3]).toEqual(colours[2]);
    await card.screenshot({ path: testInfo.outputPath('code-corners.png') });
});

test('user given a long streamed URL when it appears then sees wrapping during the reveal and after completion', async ({
    page,
}) => {
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.setViewportSize({ width: 468, height: 640 });
    await page.clock.install();
    await page.goto(
        '/iframe.html?id=views-searchview-compact-controls--code&viewMode=story&args=streamingCode:true'
    );

    const output = page.getByTestId('streamed-code-output');
    const url = `https://example.test/${'long-path-segment/'.repeat(5)}`;
    await expect(output).toBeVisible({ timeout: 30_000 });
    await page.evaluate(() => document.fonts.ready);
    await page.clock.pauseAt(await page.evaluate(() => Date.now() + 1000));
    const activeUnitReady = output.evaluate(
        (element) =>
            new Promise<void>((resolve) => {
                const pauseFirstAnimatedUnit = () => {
                    const unit = Array.from(
                        element.querySelectorAll<HTMLElement>('.touchai-stream-blur-unit')
                    ).find((candidate) =>
                        candidate.textContent?.includes('long-path-segment/long-path-segment/')
                    );
                    const animation = unit
                        ?.getAnimations()
                        .find(
                            (candidate) =>
                                Number(candidate.effect?.getComputedTiming().duration ?? 0) > 0
                        );
                    if (!unit || !animation) return false;
                    observer.disconnect();
                    unit.setAttribute('data-streaming-test-unit', '');
                    animation.pause();
                    animation.currentTime = 0;
                    resolve();
                    return true;
                };
                const observer = new MutationObserver(pauseFirstAnimatedUnit);
                observer.observe(element, { childList: true, subtree: true });
                pauseFirstAnimatedUnit();
            })
    );
    await page.getByTestId('append-long-url').click();
    await page.clock.runFor(60);
    await activeUnitReady;
    await expect(output).toHaveText(`Output: ${url}`);

    const activeUnit = output.locator('[data-streaming-test-unit]');
    await expect(activeUnit).toBeVisible();
    const reveal = await activeUnit.evaluate((target) => {
        const animation = target
            .getAnimations()
            .find((candidate) => Number(candidate.effect?.getComputedTiming().duration ?? 0) > 0);
        const effect = animation?.effect as KeyframeEffect | null;
        if (!animation || !effect) return null;

        animation.pause();
        animation.currentTime = 0;
        const blurred = getComputedStyle(target);
        const blurredOpacity = Number.parseFloat(blurred.opacity);
        const blur = blurred.filter;
        animation.currentTime = Number(animation.effect?.getComputedTiming().duration ?? 0) * 0.65;
        const sharp = getComputedStyle(target);
        const result = {
            blurredOpacity,
            blur,
            sharpOpacity: Number.parseFloat(sharp.opacity),
            sharpFilter: sharp.filter,
        };
        animation.play();
        return result;
    });
    expect(reveal).not.toBeNull();
    expect(reveal!.blurredOpacity).toBeGreaterThan(0);
    expect(reveal!.blurredOpacity).toBeLessThan(1);
    expect(reveal!.blur).toMatch(/blur\(/);
    expect(reveal!.sharpOpacity).toBeGreaterThan(0);
    expect(reveal!.sharpOpacity).toBeLessThan(1);
    expect(reveal!.sharpFilter).toBe('none');

    const layout = await output.evaluate((element) => {
        const range = document.createRange();
        range.selectNodeContents(element);
        const lineTops = new Set(
            Array.from(range.getClientRects(), (rect) => Math.round(rect.top))
        );
        return {
            lineCount: lineTops.size,
            scrollWidth: element.scrollWidth,
            clientWidth: element.clientWidth,
        };
    });
    expect(layout.lineCount).toBeGreaterThan(1);
    expect(layout.scrollWidth).toBeLessThanOrEqual(layout.clientWidth);

    await page.getByTestId('finish-code-stream').click();
    await page.clock.runFor(151);
    await expect(
        output.evaluate((element) => element.getAnimations({ subtree: true }).length)
    ).resolves.toBe(0);
    await expect(output).toHaveText(`Output: ${url}`);
    await expect(output.locator('.touchai-stream-blur-unit')).toHaveCount(0);
    const settledLayout = await output.evaluate((element) => {
        const range = document.createRange();
        range.selectNodeContents(element);
        const lineTops = new Set(
            Array.from(range.getClientRects(), (rect) => Math.round(rect.top))
        );
        return {
            lineCount: lineTops.size,
            scrollWidth: element.scrollWidth,
            clientWidth: element.clientWidth,
        };
    });
    expect(settledLayout.lineCount).toBeGreaterThan(1);
    expect(settledLayout.scrollWidth).toBeLessThanOrEqual(settledLayout.clientWidth);
});

for (const width of [420, 750]) {
    test(`user given a ${width}px input when selecting a model then types on the same line as its tag`, async ({
        page,
    }, testInfo) => {
        await page.setViewportSize({ width: width + 48, height: 700 });
        await page.goto(
            `/iframe.html?id=views-searchview-compact-controls--caret&viewMode=story&args=width:${width}`
        );
        const field = page.getByTestId('search-bar');
        const editor = field.locator('.tiptap');
        await editor.waitFor();
        await page.evaluate(() => document.fonts.ready);
        await field.locator('.logo-container').click();
        await page.locator('.model-dropdown-row').filter({ hasText: 'Gemini 3 Pro' }).click();
        await expect(editor.locator('[data-model-tag]')).toBeVisible();
        await expect(page.locator('.model-dropdown-row')).toHaveCount(0);
        await expect(editor).toBeFocused();
        await editor.press('Control+End');
        const geometry = await editor.evaluate((element) => {
            const tag = element.querySelector('[data-model-tag]')!.getBoundingClientRect();
            const selection = window.getSelection()!;
            const range = selection.getRangeAt(0);
            const caret =
                range.getClientRects()[0] ?? element.querySelector('br')!.getBoundingClientRect();
            return {
                offset: caret.top + caret.height / 2 - tag.top - tag.height / 2,
                height: element.getBoundingClientRect().height,
            };
        });
        expect(Math.abs(geometry.offset)).toBeLessThanOrEqual(2);
        expect(geometry.height).toBeLessThanOrEqual(34);
        await editor.evaluate((element) => element.style.setProperty('caret-animation', 'manual'));
        // Move across the atomic tag through the editor's keyboard contract; native
        // Ctrl+Home can leave the DOM caret at the tag's trailing edge on Linux.
        await editor.press('ArrowLeft');
        const tag = (await editor.locator('[data-model-tag]').boundingBox())!;
        const shownCaret = await page.screenshot({ caret: 'initial' });
        const hiddenCaret = await page.screenshot({ caret: 'hide' });
        const paintedCaret = await page.evaluate(
            async ({ shown, hidden, tag }) => {
                const readPixels = async (imageData: string) => {
                    const image = new Image();
                    image.src = `data:image/png;base64,${imageData}`;
                    await image.decode();
                    const canvas = document.createElement('canvas');
                    canvas.width = image.width;
                    canvas.height = image.height;
                    const context = canvas.getContext('2d')!;
                    context.drawImage(image, 0, 0);
                    return context.getImageData(0, 0, image.width, image.height).data;
                };
                const [shownPixels, hiddenPixels] = await Promise.all([
                    readPixels(shown),
                    readPixels(hidden),
                ]);
                const changed = [];
                for (let y = Math.floor(tag.y - 8); y < tag.y + tag.height + 8; y++) {
                    for (let x = Math.floor(tag.x - 3); x <= tag.x + tag.width + 3; x++) {
                        const index = 4 * (y * window.innerWidth + x);
                        const difference = Math.max(
                            Math.abs(shownPixels[index]! - hiddenPixels[index]!),
                            Math.abs(shownPixels[index + 1]! - hiddenPixels[index + 1]!),
                            Math.abs(shownPixels[index + 2]! - hiddenPixels[index + 2]!)
                        );
                        if (difference > 40) changed.push({ x, y });
                    }
                }
                if (changed.length === 0) return { height: 0, centreX: 0, centreY: 0 };
                const xs = changed.map(({ x }) => x);
                const ys = changed.map(({ y }) => y);
                const minX = Math.min(...xs);
                const maxX = Math.max(...xs);
                const minY = Math.min(...ys);
                const maxY = Math.max(...ys);
                return {
                    height: maxY - minY + 1,
                    centreX: (minX + maxX + 1) / 2,
                    centreY: (minY + maxY + 1) / 2,
                };
            },
            {
                shown: shownCaret.toString('base64'),
                hidden: hiddenCaret.toString('base64'),
                tag,
            }
        );
        expect(paintedCaret.height).toBeGreaterThanOrEqual(18);
        expect(
            Math.min(
                Math.abs(paintedCaret.centreX - tag.x),
                Math.abs(paintedCaret.centreX - tag.x - tag.width)
            )
        ).toBeLessThanOrEqual(2);
        expect(Math.abs(paintedCaret.centreY - tag.y - tag.height / 2)).toBeLessThanOrEqual(3);
        await editor.press('Control+End');
        await editor.pressSequentially('Hello');
        await expect(editor).toContainText('Hello');
        await field.screenshot({
            path: testInfo.outputPath(`model-caret-${width}.png`),
            caret: 'initial',
        });
        await editor.pressSequentially(
            ' Additional context to wrap the editor while retaining the selected model.'
        );
        await editor.press('End');
        await expect(editor.locator('[data-model-tag]')).toBeVisible();
        expect(await editor.evaluate((element) => element.scrollWidth)).toBeLessThanOrEqual(
            Math.ceil((await editor.boundingBox())!.width)
        );
        await editor.press('Control+Home');
        await editor.press('ArrowRight');
        await editor.pressSequentially('你好');
        await expect(editor).toContainText('你好');
        await expect(editor).toBeFocused();
    });
}

for (const font of ['system', 'Arial']) {
    test(`user given the ${font} input font when attaching an image keeps the composer on the same line instead of growing it`, async ({
        page,
    }) => {
        await page.setViewportSize({ width: 798, height: 400 });

        const measureComposer = async (story: string) => {
            await page.goto(
                `/iframe.html?id=views-searchview-compact-controls--${story}&viewMode=story`
            );
            const host = page.getByTestId('search-editor-host');
            await host.waitFor();
            if (font !== 'system') {
                await host.locator('.tiptap').evaluate((element, family) => {
                    (element as HTMLElement).style.fontFamily = family;
                }, font);
            }
            await page.evaluate(() => document.fonts.ready);
            return host.evaluate((element) => {
                const line = element.querySelector('.tiptap p')!;
                const tag = element.querySelector('[data-attachment-tag]');
                return {
                    host: Math.round(element.getBoundingClientRect().height),
                    line: Math.round(line.getBoundingClientRect().height),
                    tag: tag ? Math.round(tag.getBoundingClientRect().height) : null,
                };
            });
        };

        const empty = await measureComposer('caret');
        const draft = await measureComposer('image-draft');

        expect(draft.line).toBe(empty.line);
        expect(draft.host).toBe(empty.host);
        expect(draft.tag).not.toBeNull();
        expect(draft.tag!).toBeLessThanOrEqual(draft.line);
    });
}
