import { expect, test } from '@playwright/test';

test('user given the current model when focusing it with the keyboard then sees its effort and focus surface', async ({
    page,
}) => {
    await page.goto('/iframe.html?id=views-model-picker--light-paper&viewMode=story');
    const picker = page.locator('[data-model-dropdown-popover]');
    await expect(picker).toBeVisible({ timeout: 30_000 });

    const currentModel = picker.locator('[data-model-id="1"]');
    const restingSurface = await currentModel.evaluate(
        (element) => getComputedStyle(element).backgroundColor
    );
    await picker.locator('input').press('ArrowRight');

    await expect(currentModel.getByRole('slider')).toBeFocused();
    await expect(currentModel.getByText('High', { exact: true })).toBeVisible();
    const focusedSurface = await currentModel.evaluate(
        (element) => getComputedStyle(element).backgroundColor
    );
    expect(focusedSurface).not.toBe(restingSurface);
});

test('user given a model effort label when hovering it then sees drag and keyboard instructions', async ({
    page,
}) => {
    await page.goto('/iframe.html?id=views-model-picker--light-paper&viewMode=story');
    const picker = page.locator('[data-model-dropdown-popover]');
    await expect(picker).toBeVisible({ timeout: 30_000 });

    await picker.locator('[data-model-id="1"]').getByText('High', { exact: true }).hover();

    await expect(page.locator('[data-slot="tooltip-content"]')).toContainText(
        'Drag to adjust, or use ← / → after focusing a model.'
    );
});
