import { expect, test } from '@playwright/test';

test('user given the global activation shortcut when hovering its value trigger or arrow then sees a pointer and can open presets', async ({
    page,
}) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/iframe.html?id=views-settings-controls--global-shortcut&viewMode=story');
    const section = page.getByTestId('settings-general-shortcut-section');
    const trigger = section.getByRole('combobox');
    const field = page.getByTestId('settings-global-shortcut-input');
    await expect(field).not.toHaveValue('');
    for (const target of [trigger, field, trigger.locator('svg')]) {
        await target.hover();
        await expect(target).toHaveCSS('cursor', 'pointer');
    }
    await field.click();
    const menu = page.getByRole('listbox');
    await expect(menu).toBeVisible();
    await expect(menu.getByRole('option').first()).toContainText(/Space/);
    await page.keyboard.press('Escape');
    await expect(menu).toBeHidden();
});

test('user given enabled select fields when hovering then sees a pointer cursor', async ({
    page,
}) => {
    await page.goto('/iframe.html?id=views-settings-controls--select-fields&viewMode=story');
    for (const field of [
        page.getByRole('combobox', { name: 'Provider', exact: true }),
        page.getByRole('button', { name: 'OpenAI', exact: true }),
    ]) {
        await field.hover();
        await expect(field).toHaveCSS('cursor', 'pointer');
    }
});
