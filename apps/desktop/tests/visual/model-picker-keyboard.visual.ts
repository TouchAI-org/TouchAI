import { expect, test } from '@playwright/test';

test('user given the model picker when switching providers with Tab then stays in the current keyboard context', async ({
    page,
}) => {
    await page.goto('/iframe.html?id=views-model-picker--light-paper&viewMode=story');
    const picker = page.locator('[data-model-dropdown-popover]');
    await expect(picker).toBeVisible({ timeout: 30_000 });

    const search = picker.locator('input');
    const selectedProvider = async () =>
        picker
            .locator('[data-provider-index][aria-pressed="true"]')
            .getAttribute('data-provider-index');
    const initialProvider = await selectedProvider();

    await search.press('Tab');
    await expect.poll(selectedProvider).not.toBe(initialProvider);
    await expect(search).toBeFocused();
    await search.press('Shift+Tab');
    await expect.poll(selectedProvider).toBe(initialProvider);
    await expect(search).toBeFocused();

    const fast = picker.locator('[data-speed-toggle]');
    await fast.focus();
    const fastProvider = await selectedProvider();
    await page.keyboard.press('Tab');
    await expect.poll(selectedProvider).not.toBe(fastProvider);
    await expect(fast).toBeFocused();
});

test('user given search and icon controls when hovering them then sees keyboard instructions', async ({
    page,
}) => {
    await page.goto('/iframe.html?id=views-model-picker--light-paper&viewMode=story');
    const picker = page.locator('[data-model-dropdown-popover]');
    await expect(picker).toBeVisible({ timeout: 30_000 });
    const tooltip = page.locator('[data-slot="tooltip-content"]');

    await picker.locator('input').hover();
    await expect(tooltip).toContainText('Tab/Shift+Tab providers');
    await expect(tooltip).toContainText(
        '→ focuses current model · ←/→ effort · focused model: F Fast / P permissions / S favorite'
    );
    await expect(tooltip).toContainText('Hold Ctrl');
    await expect(tooltip).toContainText('Hold Ctrl to preview 1–9');

    await picker.locator('[data-speed-toggle]').hover();
    await expect(tooltip).toContainText('Alt+F');
    await expect(tooltip).toContainText('press F');

    await picker.locator('[data-permission-mode-trigger]').hover();
    await expect(tooltip).toContainText('Alt+P');
    await expect(tooltip).toContainText('press P');
});
