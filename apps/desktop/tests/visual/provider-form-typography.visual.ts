import { expect, type Locator, test } from '@playwright/test';

async function expectSerif(element: Locator, family: string) {
    await expect(element).toHaveCSS('font-family', family);
}

for (const { width, theme, locale, mode } of [
    { width: 750, theme: 'light', locale: 'zh-CN', mode: 'create' },
    { width: 420, theme: 'dark', locale: 'zh-CN', mode: 'create' },
    { width: 750, theme: 'light', locale: 'en-US', mode: 'edit' },
]) {
    test(`user given ${locale} provider ${mode} at ${width}px when filling the form then sees one serif family for labels placeholders values previews and menu options`, async ({
        page,
    }, testInfo) => {
        await page.emulateMedia({ reducedMotion: 'reduce' });
        await page.setViewportSize({ width, height: 820 });
        await page.goto(
            `/iframe.html?id=views-settings-controls--provider-dialog&viewMode=story&args=locale:${locale};mode:${mode}`
        );
        await page.evaluate((value) => {
            document.documentElement.dataset.theme = value;
        }, theme);
        const dialog = page.getByRole('dialog');
        await expect(dialog).toBeVisible();
        await page.evaluate(() => document.fonts.ready);
        const family = await dialog.evaluate((element) => getComputedStyle(element).fontFamily);
        expect(family).toContain('TouchAI Source Han Serif SC');
        await expectSerif(dialog.locator('h2'), family);
        for (const label of await dialog.locator('label').all()) await expectSerif(label, family);
        await dialog.screenshot({
            path: testInfo.outputPath(`provider-${mode}-${width}-${theme}.png`),
            animations: 'disabled',
        });
        for (const input of await dialog.locator('input:not([type="checkbox"])').all()) {
            await expectSerif(input, family);
            expect(
                await input.evaluate(
                    (element) => getComputedStyle(element, '::placeholder').fontFamily
                )
            ).toBe(family);
        }
        const name = dialog.locator('input').first();
        await name.fill(locale === 'zh-CN' ? '我的自定义服务商' : 'My custom provider');
        await expectSerif(name, family);
        if (mode === 'create') {
            const endpoint = dialog.getByPlaceholder('https://api.openai.com', { exact: true });
            await endpoint.fill('https://api.example.com/v1');
            await expectSerif(endpoint, family);
            const key = dialog.getByPlaceholder('sk-...', { exact: true });
            await key.fill('sk-visual-example');
            await expectSerif(key, family);
            const visibility = dialog.locator('button[aria-pressed]');
            await visibility.click();
            await expect(visibility).toHaveAttribute('aria-pressed', 'true');
            await expect(key).toHaveAttribute('type', 'text');
            await expect(key).toHaveValue('sk-visual-example');
            await expectSerif(key, family);
        }
        const preview = dialog.locator('p span');
        await expect(preview).toContainText('https://api.example.com');
        await expectSerif(preview, family);
        const driver = dialog.getByRole('combobox');
        await expectSerif(driver, family);
        await driver.click();
        const options = page.getByRole('option');
        await expect(options.first()).toBeVisible();
        for (const option of await options.all()) await expectSerif(option, family);
        await page.keyboard.press('Escape');
        await expect(driver).toBeFocused();
    });
}
