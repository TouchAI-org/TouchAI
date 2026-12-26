import { expect, test } from '@playwright/test';

interface PreviewMotionFrame {
    phase: 'enter' | 'exit';
    bottomOffset: number;
    topOpacity: number;
    bottomOpacity: number;
    backdropOpacity: number;
    buttons: { x: number; y: number; color: string }[];
    closeWidth: number;
    closeX: number;
    closeOpacity: number;
    closeColor: string;
}

interface PreviewMotionTrace {
    phase: PreviewMotionFrame['phase'];
    frames: PreviewMotionFrame[];
    origin: { x: number; y: number; width: number; color: string }[];
}

type MotionWindow = Window & { previewMotionTrace?: PreviewMotionTrace };

interface ImageCornerFrame {
    phase: 'enter' | 'exit';
    radius: number;
    x: number;
    y: number;
    width: number;
    height: number;
    cornerClipped: boolean;
    innerVisible: boolean;
}

type CornerMotionWindow = Window & {
    imageCornerTrace?: { phase: ImageCornerFrame['phase']; frames: ImageCornerFrame[] };
};

for (const width of [420, 750]) {
    test(`user given a rounded image at ${width}px sees its corners morph during enlargement and match a different thumbnail before closing`, async ({
        page,
    }, testInfo) => {
        await page.setViewportSize({ width: width + 48, height: 708 });
        await page.goto(
            `/iframe.html?id=conversation-generated-preview--${width === 420 ? 'narrow' : 'default'}&viewMode=story`
        );
        const thumbnails = page.locator('button[aria-haspopup="dialog"]');
        await expect(thumbnails.first()).toBeEnabled();
        const origin = await thumbnails.first().evaluate((element) => {
            const canvas = element.closest('[data-image-generation-canvas]')!;
            const rect = canvas.getBoundingClientRect();
            return {
                x: rect.x,
                y: rect.y,
                width: rect.width,
                height: rect.height,
                radius: Number.parseFloat(getComputedStyle(canvas).borderTopLeftRadius),
            };
        });
        await page.evaluate(() => {
            const trace = { phase: 'enter' as const, frames: [] as ImageCornerFrame[] };
            Object.assign(window, { imageCornerTrace: trace });
            const observer = new MutationObserver(() => {
                const viewer = document.querySelector<HTMLElement>('.touchai-image-preview');
                const container = viewer?.querySelector<HTMLElement>('.pswp__container');
                if (!viewer || !container) return;
                observer.disconnect();
                function sample() {
                    if (!viewer!.isConnected || trace.frames.length >= 240) return;
                    const clip = getComputedStyle(container!).clipPath;
                    const match = /^inset\((.+?) round (.+)\)$/.exec(clip);
                    if (match) {
                        const values = match[1]!.split(/\s+/).map(Number.parseFloat);
                        const top = values[0]!;
                        const right = values[1] ?? top;
                        const bottom = values[2] ?? top;
                        const left = values[3] ?? right;
                        const bounds = container!.getBoundingClientRect();
                        // The clip insets live in the container's own pixels, while its
                        // zoom animation scales the whole element. Convert to screen space
                        // before comparing against the thumbnail and enlarged boxes.
                        const scale =
                            container!.offsetWidth > 0 ? bounds.width / container!.offsetWidth : 1;
                        const radius = Number.parseFloat(match[2]!) * scale;
                        const x = bounds.x + left * scale;
                        const y = bounds.y + top * scale;
                        const imageAt = (inset: number) =>
                            document
                                .elementsFromPoint(x + radius * inset, y + radius * inset)
                                .some(
                                    (element) =>
                                        element instanceof HTMLImageElement &&
                                        container!.contains(element)
                                );
                        trace.frames.push({
                            phase: trace.phase,
                            radius,
                            x,
                            y,
                            width: (container!.offsetWidth - left - right) * scale,
                            height: (container!.offsetHeight - top - bottom) * scale,
                            cornerClipped: !imageAt(0.2),
                            innerVisible: imageAt(0.8),
                        });
                    }
                    requestAnimationFrame(sample);
                }
                sample();
            });
            observer.observe(document.body, { subtree: true, childList: true });
        });
        await thumbnails.first().click();
        const viewer = page.getByRole('dialog');
        if (width === 750) {
            await page.waitForFunction(() =>
                (window as CornerMotionWindow).imageCornerTrace?.frames.some(
                    (frame) => frame.radius > 1 && frame.radius < 12
                )
            );
            await page.screenshot({ path: testInfo.outputPath('rounded-opening.png') });
        }
        await expect(viewer).toBeFocused();
        const firstImage = viewer.locator(
            '.pswp__item[aria-hidden="false"] .pswp__img:not(.pswp__img--placeholder)'
        );
        await expect(firstImage).toBeVisible();
        const container = viewer.locator('.pswp__container');
        await expect(container).toHaveCSS('clip-path', 'none');
        await page.waitForFunction(
            async () => {
                const element = document.querySelector<HTMLElement>(
                    '.touchai-image-preview .pswp__container'
                );
                if (!element) return false;

                const bounds = () => {
                    const rect = element.getBoundingClientRect();
                    return [rect.x, rect.y, rect.width, rect.height];
                };

                let previous = bounds();
                let stableFrames = 0;
                for (let frame = 0; frame < 5; frame++) {
                    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
                    const current = bounds();
                    if (
                        current.every((value, index) => Math.abs(value - previous[index]!) <= 0.1)
                    ) {
                        stableFrames += 1;
                    } else {
                        stableFrames = 0;
                    }
                    if (stableFrames >= 3) return true;
                    previous = current;
                }
                return false;
            },
            undefined,
            { polling: 'raf' }
        );
        const entered = await page.evaluate(
            () => (window as CornerMotionWindow).imageCornerTrace!.frames
        );
        const enlarged = (await firstImage.boundingBox())!;
        expect(entered.length).toBeGreaterThan(3);
        for (const property of ['x', 'y', 'width', 'height', 'radius'] as const) {
            expect(entered[0]![property]).toBeCloseTo(origin[property], 0);
        }
        expect(
            entered.some((frame) => frame.radius > 0.5 && frame.radius < origin.radius - 0.5)
        ).toBe(true);
        for (let index = 1; index < entered.length; index++) {
            expect(entered[index]!.radius).toBeLessThanOrEqual(entered[index - 1]!.radius + 0.1);
        }
        // PhotoSwipe moves the box on the compositor while these frames are sampled on
        // the main thread, so only the growth of the clip and its settled ends are
        // comparable frame by frame. The opening and closing boxes are asserted above
        // and below.
        for (const frame of entered) {
            expect(frame.width).toBeGreaterThanOrEqual(origin.width - 1);
            expect(frame.width).toBeLessThanOrEqual(enlarged.width + 1);
            expect(frame.height).toBeGreaterThanOrEqual(origin.height - 1);
            expect(frame.height).toBeLessThanOrEqual(enlarged.height + 1);
        }
        const settled = entered.at(-1)!;
        // The clip reaches `none` one frame before the compositor settles, so the
        // last clipped sample can be a few pixels short of the final box.
        for (const property of ['x', 'y', 'width', 'height'] as const) {
            expect(settled[property]).toBeCloseTo(enlarged[property], -1);
        }
        for (const frame of entered.filter((frame) => frame.radius > 0.5 && frame.radius <= 1)) {
            expect(frame.cornerClipped).toBe(true);
        }

        await page.keyboard.press('ArrowRight');
        await expect(viewer.locator('.pswp__item[aria-hidden="false"] img').last()).toHaveAttribute(
            'src',
            /width%3D%22768%22/
        );
        const destination = await thumbnails.nth(1).evaluate((element) => {
            const canvas = element.closest<HTMLElement>('[data-image-generation-canvas]')!;
            canvas.style.borderRadius = 'var(--radius-card)';
            const rect = element.getBoundingClientRect();
            return {
                x: rect.x,
                y: rect.y,
                width: rect.width,
                height: rect.height,
                radius: Number.parseFloat(getComputedStyle(canvas).borderTopLeftRadius),
            };
        });
        await page.evaluate(() => {
            (window as CornerMotionWindow).imageCornerTrace!.phase = 'exit';
        });
        await viewer.getByRole('button', { name: /关闭预览|Close preview/ }).click();
        await expect(viewer).toHaveCount(0);
        const exited = await page.evaluate(() =>
            (window as CornerMotionWindow).imageCornerTrace!.frames.filter(
                (frame) => frame.phase === 'exit'
            )
        );
        expect(exited.length).toBeGreaterThan(3);
        expect(
            exited.some((frame) => frame.radius > 0.5 && frame.radius < origin.radius - 0.5)
        ).toBe(true);
        for (let index = 1; index < exited.length; index++) {
            expect(exited[index]!.radius).toBeGreaterThanOrEqual(exited[index - 1]!.radius - 0.1);
        }
        for (const property of ['x', 'y', 'width', 'height'] as const) {
            expect(exited.at(-1)![property]).toBeCloseTo(destination[property], -1);
        }
        expect(exited.at(-1)!.radius).toBeCloseTo(destination.radius, 0);
        for (const frame of exited.filter((frame) => frame.radius > 1)) {
            expect(frame.cornerClipped).toBe(true);
        }
        await expect(thumbnails.nth(1)).toBeFocused();
        await testInfo.attach('corner-motion', {
            body: JSON.stringify({ origin, entered, destination, exited }),
            contentType: 'application/json',
        });
    });

    test(`user given a generated thumbnail at ${width}px sees the dimensions and actions slide in and out with their masks on hover`, async ({
        page,
    }) => {
        await page.setViewportSize({ width: width + 48, height: 708 });
        await page.goto(
            `/iframe.html?id=conversation-generated-preview--${width === 420 ? 'narrow' : 'default'}&viewMode=story`
        );
        const cell = page.locator('[data-image-grid-cell]').first();
        await expect(cell.getByRole('button', { name: /^预览|^Preview/ })).toBeEnabled();
        const overlay = cell.locator('[data-image-overlay-toolbar]');
        const motion = await overlay.evaluateHandle((element) => {
            const dimensions = element.querySelector('[data-image-resolution]')!;
            const actions = element.querySelector('[data-image-overlay-actions]')!;
            const canvas = element.closest<HTMLElement>('[data-image-generation-canvas]')!;
            const tile = element.closest<HTMLElement>('[data-image-grid-cell]')!;
            const box = (node: Element) => {
                const bounds = node.getBoundingClientRect();
                return {
                    x: bounds.x,
                    y: bounds.y,
                    width: bounds.width,
                    height: bounds.height,
                };
            };
            const measure = () => ({
                top: dimensions.getBoundingClientRect().bottom,
                bottom: actions.getBoundingClientRect().top,
                opacity: Number(getComputedStyle(element).opacity),
                canvas: box(canvas),
                tile: box(tile),
                scrollHeight: canvas.scrollHeight,
                clientHeight: canvas.clientHeight,
                scrollTop: canvas.scrollTop,
            });
            const frames: Record<'enter' | 'exit', ReturnType<typeof measure>[]> = {
                enter: [],
                exit: [],
            };
            const sample = (phase: keyof typeof frames, settledOpacity: number) => {
                const deadline = performance.now() + 1000;
                function record() {
                    const frame = measure();
                    frames[phase].push(frame);
                    if (frame.opacity !== settledOpacity && performance.now() < deadline) {
                        requestAnimationFrame(record);
                    }
                }
                requestAnimationFrame(record);
            };
            tile.addEventListener('pointerenter', () => sample('enter', 1), { once: true });
            tile.addEventListener('pointerleave', () => sample('exit', 0), { once: true });
            return { frames, measure };
        });
        await expect(overlay).toHaveCSS('opacity', '0');
        const bounds = (await overlay.boundingBox())!;
        const hidden = await motion.evaluate(({ measure }) => measure());
        expect.soft(hidden.top).toBeLessThanOrEqual(bounds.y);
        expect.soft(hidden.bottom).toBeGreaterThanOrEqual(bounds.y + bounds.height);
        expect.soft(hidden.scrollHeight).toBe(hidden.clientHeight);

        await cell.hover();
        await expect(overlay).toHaveCSS('opacity', '1');
        const shown = await motion.evaluate(({ measure }) => measure());
        expect.soft(shown.scrollHeight).toBe(shown.clientHeight);
        expect.soft(shown.canvas).toEqual(hidden.canvas);
        expect.soft(shown.tile).toEqual(hidden.tile);
        await page.mouse.move(0, 0);
        await expect(overlay).toHaveCSS('opacity', '0');
        expect(await motion.evaluate(({ measure }) => measure())).toEqual(hidden);
        const frames = await motion.evaluate(({ frames }) => frames);
        for (const phase of ['enter', 'exit'] as const) {
            for (const frame of frames[phase]) {
                expect
                    .soft(frame.canvas, `the image box stays put during ${phase}`)
                    .toEqual(hidden.canvas);
                expect
                    .soft(frame.tile, `the grid cell stays put during ${phase}`)
                    .toEqual(hidden.tile);
                expect
                    .soft(
                        frame.scrollHeight,
                        `the thumbnail does not grow scrollable overflow during ${phase}`
                    )
                    .toBe(frame.clientHeight);
                expect
                    .soft(frame.scrollTop, `the thumbnail never scrolls internally during ${phase}`)
                    .toBe(0);
            }
            expect
                .soft(
                    frames[phase].some(
                        ({ top, bottom, opacity }) =>
                            top < shown.top - 1 &&
                            bottom > shown.bottom + 1 &&
                            opacity > 0 &&
                            opacity < 1
                    ),
                    `toolbars move while the masks fade during ${phase}`
                )
                .toBe(true);
        }
        await motion.dispose();
    });

    test(`user given a generated image at ${width}px leaves left actions behind the mask while close pushes the right actions left and reverses on exit`, async ({
        page,
    }, testInfo) => {
        await page.setViewportSize({ width: width + 48, height: 708 });
        await page.goto(
            `/iframe.html?id=conversation-generated-preview--${width === 420 ? 'narrow' : 'default'}&viewMode=story`
        );
        const thumbnail = page.locator('button[aria-haspopup="dialog"]').first();
        await expect(thumbnail).toBeEnabled();
        await page.evaluate(() => {
            const buttons = Array.from(
                document.querySelectorAll<HTMLButtonElement>('.toolbar-fade-overlay button')
            );
            const trace: PreviewMotionTrace = {
                phase: 'enter',
                frames: [],
                origin: buttons.map((button) => {
                    const bounds = button.getBoundingClientRect();
                    return {
                        x: bounds.x,
                        y: bounds.y,
                        width: bounds.width,
                        color: getComputedStyle(button).color,
                    };
                }),
            };
            Object.assign(window, { previewMotionTrace: trace });
            let started = false;
            const observer = new MutationObserver(() => {
                const viewer = document.querySelector<HTMLElement>('.touchai-image-preview');
                if (!viewer || started) return;
                const top = viewer.querySelector<HTMLElement>('.pswp__top-bar');
                const bottom = viewer.querySelector<HTMLElement>('[data-image-preview-toolbar]');
                const backdrop = viewer.querySelector<HTMLElement>('.pswp__bg');
                const close = viewer.querySelector<HTMLElement>('.pswp__button--close');
                if (!top || !bottom || !backdrop || !close) return;
                started = true;
                observer.disconnect();
                function sample() {
                    if (!viewer!.isConnected || trace.frames.length >= 240) return;
                    const bounds = viewer!.getBoundingClientRect();
                    trace.frames.push({
                        phase: trace.phase,
                        bottomOffset: bottom!.getBoundingClientRect().bottom - bounds.bottom,
                        topOpacity: Number(getComputedStyle(top!).opacity),
                        bottomOpacity: Number(getComputedStyle(bottom!).opacity),
                        backdropOpacity: Number(getComputedStyle(backdrop!).opacity),
                        buttons: buttons.map((button) => {
                            const buttonBounds = button.getBoundingClientRect();
                            return {
                                x: buttonBounds.x,
                                y: buttonBounds.y,
                                color: getComputedStyle(button).color,
                            };
                        }),
                        closeWidth: close!.getBoundingClientRect().width,
                        closeX: close!.getBoundingClientRect().x,
                        closeOpacity: Number(getComputedStyle(close!).opacity),
                        closeColor: getComputedStyle(close!).color,
                    });
                    requestAnimationFrame(sample);
                }
                sample();
            });
            observer.observe(document.body, { childList: true, subtree: true });
        });
        await thumbnail.click();
        const viewer = page.getByRole('dialog');
        await expect(viewer).toBeFocused();
        await expect(viewer.locator('.pswp__top-bar')).toHaveCSS('opacity', '1');
        await expect(viewer.locator('[data-image-preview-toolbar]')).toHaveCSS('opacity', '1');
        await expect(viewer.locator('.pswp__top-bar button')).toHaveCount(4);
        const leftActions = page.locator('.toolbar-fade-overlay button');
        await expect(leftActions).toHaveCount(2);
        for (const button of await leftActions.all()) {
            expect(
                await button.evaluate((element) => {
                    const toolbar = element.closest<HTMLElement>('.toolbar-fade-overlay')!;
                    const content = document.querySelector(
                        '[data-testid="preview-conversation-content"]'
                    )!;
                    const inert = toolbar.inert;
                    const pointerEvents = toolbar.style.pointerEvents;
                    toolbar.inert = false;
                    toolbar.style.pointerEvents = 'auto';
                    try {
                        const bounds = element.getBoundingClientRect();
                        const layers = document.elementsFromPoint(
                            bounds.x + bounds.width / 2,
                            bounds.y + bounds.height / 2
                        );
                        return (
                            layers.indexOf(element) !== -1 &&
                            layers.indexOf(element) < layers.indexOf(content)
                        );
                    } finally {
                        toolbar.inert = inert;
                        toolbar.style.pointerEvents = pointerEvents;
                    }
                }),
                'the conversation actions remain painted above the messages behind the mask'
            ).toBe(true);
            expect(
                await button.evaluate((element) => {
                    const rect = element.getBoundingClientRect();
                    const overlay = document.querySelector('.touchai-image-preview')!;
                    return (
                        element.closest('[inert]') !== null &&
                        overlay.contains(
                            document.elementFromPoint(
                                rect.x + rect.width / 2,
                                rect.y + rect.height / 2
                            )
                        )
                    );
                })
            ).toBe(true);
        }
        const trace = await page.evaluate(() => (window as MotionWindow).previewMotionTrace!);
        const controls = await viewer.locator('.pswp__top-bar button').all();
        await expect(controls[3]!).toHaveCSS('width', `${trace.origin[4]!.width}px`);
        const settled = await controls[3]!.boundingBox();
        const expectedMarginLeft = await viewer.evaluate(() => {
            const probe = document.createElement('div');
            probe.style.marginLeft = 'var(--spacing)';
            document.body.append(probe);
            const marginLeft = Number.parseFloat(getComputedStyle(probe).marginLeft);
            probe.remove();
            return marginLeft;
        });
        const closeMarginLeft = await controls[3]!.evaluate(
            (element) => Number.parseFloat(getComputedStyle(element).marginLeft) || 0
        );
        expect(closeMarginLeft).toBeCloseTo(expectedMarginLeft, 1);
        const spacing = settled!.width + closeMarginLeft;
        const previewColor = await controls[3]!.evaluate(
            (element) => getComputedStyle(element).color
        );
        for (const index of [2, 3, 4]) {
            expect((await controls[index - 2]!.boundingBox())!.x).toBeCloseTo(
                trace.origin[index]!.x - spacing,
                0
            );
        }
        expect
            .soft(await viewer.evaluate((element) => getComputedStyle(element).backdropFilter))
            .toBe('none');
        expect
            .soft(
                await viewer
                    .locator('.pswp__bg')
                    .evaluate((element) => getComputedStyle(element).backdropFilter)
            )
            .not.toBe('none');
        await viewer.screenshot({ path: testInfo.outputPath(`shared-toolbar-${width}.png`) });
        await page.evaluate(() => {
            const trace = (window as MotionWindow).previewMotionTrace;
            if (!trace) throw new Error('Preview motion recorder unavailable');
            trace.phase = 'exit';
        });
        await viewer.getByRole('button', { name: /关闭预览|Close preview/ }).click();
        await expect(viewer).toHaveCount(0);
        const frames = await page.evaluate(() => {
            const trace = (window as MotionWindow).previewMotionTrace;
            if (!trace) throw new Error('Preview motion recorder unavailable');
            return trace.frames;
        });
        for (const phase of ['enter', 'exit'] as const) {
            const visibleFrames = frames.filter((frame) => frame.phase === phase);
            for (const index of [2, 3, 4]) {
                expect(
                    visibleFrames.some(
                        (frame) =>
                            frame.closeWidth > 1 &&
                            frame.closeWidth < trace.origin[4]!.width - 1 &&
                            frame.buttons[index]!.color !== trace.origin[index]!.color &&
                            frame.buttons[index]!.color !== previewColor
                    ),
                    `window control ${index} blends while controls move during ${phase}`
                ).toBe(true);
                expect(
                    new Set(visibleFrames.map((frame) => frame.buttons[index]!.color)).size
                ).toBeGreaterThan(3);
            }
            expect(
                visibleFrames.some(
                    (frame) =>
                        frame.closeOpacity > 0.02 &&
                        frame.closeOpacity < 0.98 &&
                        frame.closeColor !== trace.origin[2]!.color &&
                        frame.closeColor !== previewColor
                ),
                `the close icon color blends with the shared window controls during ${phase}`
            ).toBe(true);
            for (const frame of visibleFrames) {
                expect.soft(frame.topOpacity).toBe(1);
                for (const index of [0, 1]) {
                    expect.soft(frame.buttons[index]!.x).toBeCloseTo(trace.origin[index]!.x, 0);
                    expect.soft(frame.buttons[index]!.y).toBeCloseTo(trace.origin[index]!.y, 0);
                }
            }
            expect
                .soft(
                    visibleFrames.some(
                        (frame) =>
                            frame.buttons[4]!.x > trace.origin[4]!.x - spacing + 1 &&
                            frame.buttons[4]!.x < trace.origin[4]!.x - 1 &&
                            frame.closeWidth > 0 &&
                            frame.closeWidth < trace.origin[4]!.width &&
                            frame.closeX > settled!.x + 1 &&
                            frame.closeOpacity > 0 &&
                            frame.closeOpacity < 0.98
                    )
                )
                .toBe(true);
            expect
                .soft(
                    visibleFrames.some(
                        (frame) =>
                            frame.bottomOffset > 1 &&
                            frame.bottomOpacity > 0 &&
                            frame.bottomOpacity < 0.98
                    )
                )
                .toBe(true);
            expect
                .soft(
                    visibleFrames.some(
                        (frame) => frame.backdropOpacity > 0.02 && frame.backdropOpacity < 0.98
                    )
                )
                .toBe(true);
        }
        const restoredControls = page.locator('.toolbar-fade-overlay button');
        for (const index of [2, 3, 4]) {
            await expect(restoredControls.nth(index)).toHaveCSS(
                'color',
                trace.origin[index]!.color
            );
        }
        await expect(thumbnail).toBeFocused();
        await testInfo.attach('window-control-motion', {
            body: JSON.stringify({ origin: trace.origin, frames }),
            contentType: 'application/json',
        });
    });

    for (const input of ['buttons', 'keyboard'] as const) {
        test(`user given a gallery at ${width}px slides between images with ${input} while both toolbars stay visible`, async ({
            page,
        }, testInfo) => {
            await page.setViewportSize({ width: width + 48, height: 708 });
            await page.goto(
                `/iframe.html?id=conversation-generated-preview--${width === 420 ? 'narrow' : 'default'}&viewMode=story`
            );
            const thumbnails = page.locator('button[aria-haspopup="dialog"]');
            await expect(thumbnails.first()).toBeEnabled();
            await thumbnails.first().click();
            const viewer = page.getByRole('dialog');
            await expect(viewer).toBeFocused();
            const previous = viewer.getByRole('button', {
                name: /^(上一张|Previous image)$/,
                includeHidden: true,
            });
            const next = viewer.getByRole('button', {
                name: /^(下一张|Next image)$/,
                includeHidden: true,
            });
            await expect(previous).toBeDisabled();
            const traces: { direction: number; x: number[] }[] = [];
            for (const [direction, resolution] of [
                [1, '768 × 1024'],
                [1, '1024 × 768'],
                [-1, '768 × 1024'],
                [-1, '1024 × 1024'],
            ] as const) {
                const recording = await viewer.evaluateHandle((element) => {
                    const image = element.querySelector<HTMLImageElement>(
                        '.pswp__item[aria-hidden="false"] .pswp__img:not(.pswp__img--placeholder)'
                    )!;
                    const frames: {
                        x: number;
                        topOpacity: number;
                        bottomOpacity: number;
                    }[] = [];
                    let stopped = false;
                    function sample() {
                        if (stopped || !element.isConnected) return;
                        const top = element.querySelector('.pswp__top-bar')!;
                        const bottom = element.querySelector('[data-image-preview-toolbar]')!;
                        frames.push({
                            x: image.getBoundingClientRect().x,
                            topOpacity: Number(getComputedStyle(top).opacity),
                            bottomOpacity: Number(getComputedStyle(bottom).opacity),
                        });
                        requestAnimationFrame(sample);
                    }
                    sample();
                    return {
                        stop() {
                            stopped = true;
                            return frames;
                        },
                    };
                });
                if (input === 'buttons') await (direction > 0 ? next : previous).click();
                else await page.keyboard.press(direction > 0 ? 'ArrowRight' : 'ArrowLeft');
                await expect(viewer.locator('[data-image-preview-info]')).toHaveAttribute(
                    'data-resolution',
                    resolution
                );
                const frames = await recording.evaluate((recorder) => recorder.stop());
                await recording.dispose();
                const startX = frames[0]!.x;
                const distance = (await viewer.boundingBox())!.width * 1.1;
                const intermediate = frames.filter((frame) => {
                    const moved = (startX - frame.x) * direction;
                    return moved > 1 && moved < distance - 1;
                });
                expect(
                    intermediate.length,
                    'the image travels through intermediate positions'
                ).toBeGreaterThan(2);
                for (const frame of frames) {
                    expect(frame.topOpacity).toBe(1);
                    expect(frame.bottomOpacity).toBe(1);
                }
                traces.push({ direction, x: frames.map((frame) => frame.x) });
                const image = viewer.locator(
                    '.pswp__item[aria-hidden="false"] .pswp__img:not(.pswp__img--placeholder)'
                );
                const bounds = (await image.boundingBox())!;
                const surface = (await viewer.boundingBox())!;
                expect(
                    Math.abs(bounds.x + bounds.width / 2 - (surface.x + surface.width / 2))
                ).toBeLessThanOrEqual(1);
                expect(
                    Math.abs(bounds.y + bounds.height / 2 - (surface.y + surface.height / 2))
                ).toBeLessThanOrEqual(1);
                await expect(viewer.locator('[data-image-preview-toolbar] button')).toHaveCount(3);
                await expect(viewer.locator('.pswp__top-bar button')).toHaveCount(4);
                if (resolution === '1024 × 768') await expect(next).toBeDisabled();
            }
            await expect(previous).toBeDisabled();
            await page.keyboard.press('ArrowLeft');
            await expect(viewer.locator('[data-image-preview-info]')).toHaveAttribute(
                'data-resolution',
                '1024 × 1024'
            );
            await page.keyboard.press('Escape');
            await expect(viewer).toHaveCount(0);
            await expect(thumbnails.first()).toBeFocused();
            await testInfo.attach('gallery-slide-motion', {
                body: JSON.stringify(traces),
                contentType: 'application/json',
            });
        });
    }

    test(`user given a moving gallery at ${width}px reverses direction and closes without leaving a stuck preview`, async ({
        page,
    }) => {
        await page.setViewportSize({ width: width + 48, height: 708 });
        await page.goto(
            `/iframe.html?id=conversation-generated-preview--${width === 420 ? 'narrow' : 'default'}&viewMode=story`
        );
        const thumbnails = page.locator('button[aria-haspopup="dialog"]');
        await expect(thumbnails.first()).toBeEnabled();
        await thumbnails.first().click();
        const viewer = page.getByRole('dialog');
        await expect(viewer).toBeFocused();
        const image = await viewer
            .locator('.pswp__item[aria-hidden="false"] .pswp__img:not(.pswp__img--placeholder)')
            .elementHandle();
        expect(image).not.toBeNull();
        const startX = (await image!.boundingBox())!.x;
        const slideWidth = (await viewer.boundingBox())!.width * 1.1;
        for (const action of ['reverse', 'close'] as const) {
            const moving = page.waitForFunction(
                ({ image, startX, slideWidth }) => {
                    const moved = startX - image!.getBoundingClientRect().x;
                    return moved > 4 && moved < slideWidth - 4;
                },
                { image, startX, slideWidth }
            );
            await page.keyboard.press('ArrowRight');
            await moving;
            await page.keyboard.press(action === 'reverse' ? 'ArrowLeft' : 'Escape');
            if (action === 'reverse') {
                await expect
                    .poll(async () => Math.abs((await image!.boundingBox())!.x - startX))
                    .toBeLessThanOrEqual(1);
                await expect(viewer.locator('[data-image-preview-info]')).toHaveAttribute(
                    'data-resolution',
                    '1024 × 1024'
                );
            }
        }
        await expect(viewer).toHaveCount(0);
        await expect(thumbnails.first()).toBeFocused();
        for (const thumbnail of await thumbnails.all()) {
            await expect(thumbnail.locator('img')).toBeVisible();
        }
        await thumbnails.nth(1).click();
        await expect(viewer).toBeFocused();
        await expect(viewer.locator('[data-image-preview-info]')).toHaveAttribute(
            'data-resolution',
            '768 × 1024'
        );
        await page.keyboard.press('Escape');
        await expect(viewer).toHaveCount(0);
        await expect(thumbnails.nth(1)).toBeFocused();
    });
}

test('user given reduced motion opens and closes the image without toolbar travel or lingering masks', async ({
    page,
}) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/iframe.html?id=conversation-generated-preview--default&viewMode=story');
    const thumbnail = page.locator('button[aria-haspopup="dialog"]').first();
    await expect(thumbnail).toBeEnabled();
    await thumbnail.click();
    const viewer = page.getByRole('dialog');
    await expect(viewer).toBeFocused();
    await expect(viewer.locator('.pswp__container')).toHaveCSS('clip-path', 'none');
    for (const toolbar of [
        viewer.locator('.pswp__top-bar'),
        viewer.locator('[data-image-preview-toolbar]'),
    ]) {
        await expect(toolbar).toHaveCSS('opacity', '1');
        await expect(toolbar).toHaveCSS('transform', 'none');
        expect(await toolbar.evaluate((element) => element.getAnimations().length)).toBe(0);
    }
    const displacement = await viewer.evaluate((element) => {
        const outgoing = element.querySelector<HTMLImageElement>(
            '.pswp__item[aria-hidden="false"] .pswp__img:not(.pswp__img--placeholder)'
        )!;
        const startX = outgoing.getBoundingClientRect().x;
        document.dispatchEvent(
            new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true })
        );
        return startX - outgoing.getBoundingClientRect().x;
    });
    expect(displacement).toBeCloseTo((await viewer.boundingBox())!.width * 1.1, 0);
    await expect(viewer.locator('[data-image-preview-info]')).toHaveAttribute(
        'data-resolution',
        '768 × 1024'
    );
    await viewer.getByRole('button', { name: /^(上一张|Previous image)$/ }).click();
    await expect(viewer.locator('[data-image-preview-info]')).toHaveAttribute(
        'data-resolution',
        '1024 × 1024'
    );
    await viewer.getByRole('button', { name: /关闭预览|Close preview/ }).click();
    await expect(viewer).toHaveCount(0);
    await expect(thumbnail).toBeFocused();
});
