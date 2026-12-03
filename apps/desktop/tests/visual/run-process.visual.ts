import { expect, test } from '@playwright/test';

for (const state of ['active', 'completed', 'interrupted']) {
    test(`user keeps the ${state} elapsed row divider visible while using hover and keyboard controls`, async ({
        page,
    }) => {
        await page.clock.setFixedTime(new Date('2026-10-26T12:00:00.000Z'));
        const story = state === 'interrupted' ? 'completed' : state;
        const args = state === 'interrupted' ? '&args=isCompleted:false' : '';
        await page.goto(
            `/iframe.html?id=conversation-runprocessblock--${story}&viewMode=story${args}`
        );
        await page.waitForSelector('#storybook-root > *', { state: 'attached' });
        const trigger = page.locator('[data-run-trigger]');
        const clock = page.locator('[data-run-time]');
        await expect(trigger).toBeVisible();
        if (state !== 'completed') {
            await expect(trigger).toHaveAttribute('aria-disabled', 'true');
            await expect(trigger.locator('svg')).toHaveCount(0);
        }
        await expect(trigger).toHaveCSS('border-bottom-width', '1px');
        await expect(trigger).toHaveCSS('border-bottom-style', 'solid');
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
        await expect(trigger).toHaveCSS('border-bottom-width', '1px');
        await page.keyboard.press('Space');
        await expect(trigger).toHaveAttribute('aria-expanded', String(state !== 'completed'));
        await expect(trigger).toHaveCSS('border-bottom-width', '1px');
        if (state !== 'completed') {
            const bounds = await trigger.boundingBox();
            if (!bounds) throw new Error('Elapsed row is missing');
            await page.mouse.click(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
            await expect(trigger).toHaveAttribute('aria-expanded', 'true');
        }
    });
}
