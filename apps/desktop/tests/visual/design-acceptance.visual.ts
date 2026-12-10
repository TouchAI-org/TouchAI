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
    for (const metric of metrics.slice(1)) {
        expect(Math.abs(metric.height - baseline.height)).toBeLessThanOrEqual(0.5);
        expect(metric.fontSize).toBe(baseline.fontSize);
    }

    // Solid disabled buttons use matte recessed surfaces, never legacy ghost opacity fade.
    for (const name of ['Disabled', 'Disabled outline']) {
        const button = page.getByRole('button', { name, exact: true });
        await expect(button).toBeDisabled();
        await expect(button).toHaveCSS('opacity', '1');
    }
});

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
