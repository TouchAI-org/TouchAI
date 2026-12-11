import { expect, test } from '@playwright/test';

test.setTimeout(60_000);

test('user given buttons across default and compact sizes when rendered then sees height-locked 10px and 8px radii', async ({
    page,
}) => {
    await page.goto('/iframe.html?id=primitives-button--variants&viewMode=story');
    await page.evaluate(() => document.fonts.ready);

    await expect(page.getByRole('button', { name: 'Large', exact: true })).toHaveCSS(
        'border-radius',
        '10px'
    );

    for (const name of [
        'Default',
        'Outline',
        'Strong',
        'Danger',
        'Destructive',
        'Small',
        'Small icon button',
        'Ghost neutral',
        'Cancel',
        'Allow',
    ]) {
        await expect(page.getByRole('button', { name, exact: true })).toHaveCSS(
            'border-radius',
            '8px'
        );
    }
});

test('user given default and filled inputs when rendered together then sees identical 36px height and 10px radius', async ({
    page,
}) => {
    await page.goto('/iframe.html?id=primitives-input--variants-and-states&viewMode=story');
    await page.evaluate(() => document.fonts.ready);

    const inputs = page.locator('input');
    await expect(inputs).toHaveCount(6);
    for (const input of await inputs.all()) {
        await expect(input).toHaveCSS('border-radius', '10px');
        const box = (await input.boundingBox())!;
        expect(Math.abs(box.height - 36)).toBeLessThanOrEqual(0.5);
    }
});

test('user given badges across toggle, source, and tag variants when rendered then sees unified 6px badge radius', async ({
    page,
}) => {
    await page.goto('/iframe.html?id=primitives-badge--tones-and-sizes&viewMode=story');
    await page.evaluate(() => document.fonts.ready);

    const badges = page.locator('[data-slot="badge"]');
    await expect(badges.first()).toBeVisible();
    const count = await badges.count();
    expect(count).toBeGreaterThan(10);
    for (const badge of await badges.all()) {
        await expect(badge).toHaveCSS('border-radius', '6px');
    }
});
