import { expect, test } from '@playwright/test';

for (const width of [420, 750]) {
    test(`user can still read earlier tool work after steering at ${width}px without a second work clock`, async ({
        page,
    }) => {
        await page.setViewportSize({ width, height: 500 });
        await page.goto(
            '/iframe.html?id=conversation-runprocessblock--active&viewMode=story&args=state:continued'
        );
        await expect(page.getByText('Process output')).toBeVisible();
        await expect(page.locator('[data-run-trigger]')).toHaveCount(0);
        await expect(page.locator('[data-run-body]')).not.toHaveJSProperty('inert', true);
        await expect(page.locator('[inert] [data-run-body]')).toHaveCount(0);
    });
}

for (const state of ['active', 'completed']) {
    test(`user reveals the ${state} work clock on hover and keyboard focus without folding active work`, async ({
        page,
    }) => {
        await page.clock.setFixedTime(new Date('2026-10-26T12:00:00.000Z'));
        await page.goto(`/iframe.html?id=conversation-runprocessblock--${state}&viewMode=story`);
        await page.waitForSelector('#storybook-root > *', { state: 'attached' });
        const trigger = page.locator('[data-run-trigger]');
        const clock = page.locator('[data-run-time]');
        await expect(trigger).toBeVisible();
        await expect(clock).toHaveCSS('opacity', '0');

        await trigger.hover();
        await expect(clock).toHaveCSS('opacity', '1');
        await page.mouse.move(0, 0);
        await expect(clock).toHaveCSS('opacity', '0');

        await page.keyboard.press('Tab');
        await expect(trigger).toBeFocused();
        await expect(clock).toHaveCSS('opacity', '1');
        await page.keyboard.press('Enter');
        await expect(trigger).toHaveAttribute('aria-expanded', 'true');
        await expect(page.getByText('Process output')).toBeVisible();
        await page.keyboard.press('Space');
        await expect(trigger).toHaveAttribute('aria-expanded', String(state === 'active'));
    });
}
