import { expect, test } from '@playwright/test';

test.setTimeout(60_000);

function parseShadowAlphas(boxShadow: string): number[] {
    if (!boxShadow || boxShadow === 'none') {
        return [];
    }
    const alphas: number[] = [];
    const rgbaMatches = boxShadow.matchAll(
        /rgba?\(\s*\d+\s*,\s*\d+\s*,\s*\d+(?:\s*,\s*([\d.]+))?\s*\)/g
    );
    for (const match of rgbaMatches) {
        alphas.push(match[1] === undefined ? 1 : Number(match[1]));
    }
    return alphas;
}

test('user given light and dark Warm Paper themes when inspecting root tokens then sees exact surface, status, and z-index contracts', async ({
    page,
}) => {
    await page.goto('/iframe.html?id=primitives-button--variants&viewMode=story');
    await page.evaluate(() => document.fonts.ready);

    const resolveColor = async (cssVar: string) =>
        page.evaluate((variableName) => {
            const probe = document.createElement('span');
            probe.style.color = `var(${variableName})`;
            document.body.appendChild(probe);
            const value = getComputedStyle(probe).color;
            probe.remove();
            return value;
        }, cssVar);

    // Light Warm Paper contract (DESIGN.md § 2)
    expect(await resolveColor('--color-canvas')).toBe('rgb(251, 251, 250)');
    expect(await resolveColor('--color-surface-elevated')).toBe('rgb(255, 255, 255)');
    expect(await resolveColor('--color-notification')).toBe('rgb(255, 255, 255)');
    expect(await resolveColor('--color-status-danger')).toBe('rgb(154, 61, 38)');
    expect(await resolveColor('--color-status-success')).toBe('rgb(43, 106, 73)');
    expect(await resolveColor('--color-status-warning')).toBe('rgb(140, 83, 25)');

    // Z-index 8-step ladder: popover (60) must always outrank modal (50)
    const layers = await page.evaluate(() => {
        const rootStyle = getComputedStyle(document.documentElement);
        return {
            modal: Number(rootStyle.getPropertyValue('--z-modal').trim()),
            popover: Number(rootStyle.getPropertyValue('--z-popover').trim()),
            toast: Number(rootStyle.getPropertyValue('--z-toast').trim()),
            tooltip: Number(rootStyle.getPropertyValue('--z-tooltip').trim()),
        };
    });
    expect(layers.popover).toBeGreaterThan(layers.modal);
    expect(layers.toast).toBeGreaterThan(layers.popover);
    expect(layers.tooltip).toBeGreaterThan(layers.toast);

    // Dark Warm Paper contract (`:root[data-theme="dark"]`)
    await page.evaluate(() => {
        document.documentElement.dataset.theme = 'dark';
    });
    expect(await resolveColor('--color-canvas')).toBe('rgb(24, 23, 21)');
    expect(await resolveColor('--color-surface-elevated')).toBe('rgb(37, 36, 32)');
    expect(await resolveColor('--color-notification')).toBe('rgb(37, 36, 32)');
    expect(await resolveColor('--color-text-heading')).toBe('rgb(242, 241, 236)');
});

test('user given default-sized button variants when rendered together then sees unified geometry and matte recessed disabled surfaces', async ({
    page,
}) => {
    await page.goto('/iframe.html?id=primitives-button--variants&viewMode=story');
    await page.evaluate(() => document.fonts.ready);

    const siblingNames = [
        'Default',
        'Secondary',
        'Outline',
        'Ghost',
        'Destructive',
        'Strong',
        'Danger',
        'Outline neutral',
    ];
    const metrics = [];
    for (const name of siblingNames) {
        const button = page.getByRole('button', { name, exact: true });
        const box = (await button.boundingBox())!;
        const fontSize = await button.evaluate((el) => getComputedStyle(el).fontSize);
        metrics.push({ name, height: box.height, fontSize });
    }

    const baseline = metrics[0]!;
    expect(baseline.height).toBe(32);
    expect(baseline.fontSize).toBe('12px');
    for (const metric of metrics.slice(1)) {
        expect(Math.abs(metric.height - baseline.height)).toBeLessThanOrEqual(0.5);
        expect(metric.fontSize).toBe(baseline.fontSize);
    }

    for (const [name, height] of [
        ['Small', 28],
        ['Large', 36],
        ['Icon button', 32],
        ['Small icon button', 28],
        ['Ghost neutral', 28],
        ['Cancel', 28],
        ['Allow', 28],
    ] as const) {
        const button = page.getByRole('button', { name, exact: true });
        await expect(button).toHaveCSS('height', `${height}px`);
    }

    // Solid disabled buttons use matte recessed surfaces, never legacy ghost opacity fade.
    for (const name of ['Disabled', 'Disabled outline']) {
        const button = page.getByRole('button', { name, exact: true });
        await expect(button).toBeDisabled();
        await expect(button).toHaveCSS('opacity', '1');
    }
});

for (const deviceScaleFactor of [1, 1.25, 1.5, 2]) {
    test.describe(`user views notifications at ${deviceScaleFactor * 100}% display scaling`, () => {
        test.use({ deviceScaleFactor });

        test('user given a light or dark notification when inspecting its edge then sees a single continuous outline', async ({
            page,
        }, testInfo) => {
            await page.setViewportSize({ width: 420, height: 700 });
            await page.goto('/iframe.html?id=ui-notifications--settings&viewMode=story');
            await page.getByRole('button', { name: '保存成功', exact: true }).click();
            const toast = page.locator('[data-sonner-toast][data-front="true"]');
            await expect(toast).toBeVisible();
            await toast.hover();
            await page.evaluate(() => document.fonts.ready);

            for (const theme of ['light', 'dark']) {
                await page.evaluate((value) => {
                    document.documentElement.dataset.theme = value;
                }, theme);

                const edge = await toast.evaluate((element) => {
                    const style = getComputedStyle(element);
                    const hairline = getComputedStyle(document.documentElement).getPropertyValue(
                        '--stroke-hairline'
                    );
                    return {
                        borderWidth: style.borderTopWidth,
                        shadow: style.boxShadow,
                        hairline: hairline.trim(),
                    };
                });

                expect(edge.borderWidth).toBe('0px');
                expect(
                    Array.from(edge.shadow.matchAll(/0px 0px 0px ([\d.]+)px/g), (match) => match[1])
                ).toEqual([String(Number.parseFloat(edge.hairline))]);
                const bounds = (await toast.boundingBox())!;
                const clip = {
                    x: Math.floor(bounds.x - 8),
                    y: Math.floor(bounds.y - 8),
                    width: Math.ceil(bounds.width + 16),
                    height: Math.ceil(bounds.height + 16),
                };
                const screenshot = await page.screenshot({
                    clip,
                    path: testInfo.outputPath(`notification-${theme}.png`),
                    animations: 'disabled',
                });
                const topEdgeContrast = await page.evaluate(
                    async ({ base64, bounds, clip }) => {
                        const image = new Image();
                        image.src = `data:image/png;base64,${base64}`;
                        await image.decode();
                        const canvas = document.createElement('canvas');
                        canvas.width = image.width;
                        canvas.height = image.height;
                        const context = canvas.getContext('2d')!;
                        context.drawImage(image, 0, 0);
                        const scale = image.width / clip.width;
                        const x = Math.round((bounds.x + bounds.width / 2 - clip.x) * scale);
                        const top = Math.round((bounds.y - clip.y) * scale);
                        const luminance = (y: number) =>
                            [...context.getImageData(x, y, 1, 1).data]
                                .slice(0, 3)
                                .reduce((sum, channel, index) => {
                                    const value = channel / 255;
                                    return (
                                        sum +
                                        [0.2126, 0.7152, 0.0722][index]! *
                                            (value <= 0.04045
                                                ? value / 12.92
                                                : ((value + 0.055) / 1.055) ** 2.4)
                                    );
                                }, 0);
                        const background = luminance(top - Math.ceil(6 * scale));
                        return Math.max(
                            ...Array.from({ length: Math.ceil(2 * scale) }, (_, index) => {
                                const edge = luminance(top - 1 - index);
                                return (
                                    (Math.max(background, edge) + 0.05) /
                                    (Math.min(background, edge) + 0.05)
                                );
                            })
                        );
                    },
                    { base64: screenshot.toString('base64'), bounds, clip }
                );
                expect(topEdgeContrast).toBeGreaterThanOrEqual(1.1);
            }
        });
    });
}

test('user given a notification in light and dark themes when triggered then sees an opaque matte surface with Whisper Shadow', async ({
    page,
}) => {
    await page.setViewportSize({ width: 900, height: 700 });
    await page.goto('/iframe.html?id=ui-notifications--settings&viewMode=story');
    await page.evaluate(() => document.fonts.ready);

    await page.getByRole('button', { name: '保存成功', exact: true }).click();
    const toast = page.locator('[data-sonner-toast][data-front="true"]');
    await expect(toast).toContainText('设置已保存');
    await toast.hover();
    await expect
        .poll(() => toast.evaluate((element) => element.getBoundingClientRect().y))
        .toBeGreaterThanOrEqual(56);

    const lightSurface = await toast.evaluate((element) => {
        const style = getComputedStyle(element);
        return {
            backgroundColor: style.backgroundColor,
            backdropFilter: style.backdropFilter,
            boxShadow: style.boxShadow,
            height: element.getBoundingClientRect().height,
        };
    });
    expect(lightSurface.backgroundColor).toBe('rgb(255, 255, 255)');
    expect(lightSurface.backdropFilter).toBe('none');
    expect(lightSurface.height).toBeLessThanOrEqual(40.5);
    const lightAlphas = parseShadowAlphas(lightSurface.boxShadow);
    expect(lightAlphas.length).toBeGreaterThan(0);
    for (const alpha of lightAlphas) {
        expect(alpha).toBeLessThanOrEqual(0.09);
    }

    await page.evaluate(() => {
        document.documentElement.dataset.theme = 'dark';
    });
    await expect(toast).toHaveCSS('background-color', 'rgb(37, 36, 32)');
    await expect(toast).toHaveCSS('backdrop-filter', 'none');
});

test('user given Warm Paper typography and reduced-motion preference when viewing controls then sees serif body font and zero transition duration', async ({
    page,
}) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/iframe.html?id=primitives-input--variants-and-states&viewMode=story');
    await expect(page.locator('input').first()).toBeVisible();
    await page.evaluate(() => document.fonts.ready);

    const typographyAndMotion = await page.evaluate(() => {
        const rootStyle = getComputedStyle(document.documentElement);
        const bodyStyle = getComputedStyle(document.body);
        const input = document.querySelector('input')!;
        const inputStyle = getComputedStyle(input);
        return {
            bodyFont: bodyStyle.fontFamily,
            monoStack: rootStyle.getPropertyValue('--font-mono').trim(),
            sansStack: rootStyle.getPropertyValue('--font-sans').trim(),
            surfaceBlur: rootStyle.getPropertyValue('--surface-blur').trim(),
            inputTransitionDuration: inputStyle.transitionDuration,
        };
    });

    expect(typographyAndMotion.bodyFont).toContain('TouchAI Source Han Serif SC');
    expect(typographyAndMotion.monoStack).toContain('JetBrains Mono');
    expect(typographyAndMotion.sansStack).toContain('Segoe UI');
    expect(typographyAndMotion.surfaceBlur).toBe('0px');
    expect(typographyAndMotion.inputTransitionDuration).toBe('0s');
});
