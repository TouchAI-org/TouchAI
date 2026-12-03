import { expect, test } from '@playwright/test';

for (const state of ['active', 'completed']) {
    test(`user reveals the ${state} work clock on hover and keyboard focus without folding active work`, async ({
        page,
    }) => {
        await page.clock.setFixedTime(new Date('2026-10-26T12:00:00.000Z'));
        await page.goto(`/iframe.html?id=conversation-runprocessblock--${state}&viewMode=story`);
        await page.waitForSelector('#storybook-root > *', { state: 'attached' });
        const trigger = page.locator('[data-run-trigger]');
        const clock = page.locator('[data-run-time]');
        const processBlock = page.locator('[data-run-process]');
        await expect(trigger).toBeVisible();
        await expect(processBlock).toHaveCSS('border-bottom-width', '1px');
        await expect(processBlock).toHaveCSS('border-bottom-style', 'solid');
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
        await expect(processBlock).toHaveCSS('border-bottom-width', '1px');
        await page.keyboard.press('Space');
        await expect(trigger).toHaveAttribute('aria-expanded', String(state === 'active'));
        await expect(processBlock).toHaveCSS('border-bottom-width', '1px');
    });
}
