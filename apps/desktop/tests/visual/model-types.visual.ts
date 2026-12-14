import { expect, test } from '@playwright/test';

for (const [width, language] of [
    [420, 'chinese'],
    [750, 'chinese'],
    [420, 'english'],
] as const) {
    test(`user reads model types in ${language} at ${width}px then sees bounded circular icons and can filter settings without adding a picker filter`, async ({
        page,
    }, testInfo) => {
        await page.setViewportSize({ width, height: 1400 });
        await page.emulateMedia({ reducedMotion: 'reduce' });
        await page.goto(`/iframe.html?id=models-type-presentation--${language}&viewMode=story`);
        const settings = page.getByTestId('type-settings');
        const picker = page.getByTestId('type-picker');
        await expect(settings.locator('h4')).toHaveCount(6);
        await expect(settings.getByRole('combobox')).toBeVisible();
        await expect(picker.getByRole('combobox')).toHaveCount(0);
        await page.evaluate(() => document.fonts.ready);
        const geometry = await settings.evaluate((element) => ({
            overflow: element.scrollWidth > element.clientWidth,
            icons: Array.from(element.querySelectorAll('[role="img"]')).map((icon) => {
                const rect = icon.getBoundingClientRect();
                const style = getComputedStyle(icon);
                return {
                    width: rect.width,
                    height: rect.height,
                    radius: parseFloat(style.borderRadius),
                };
            }),
        }));
        expect(geometry.overflow).toBe(false);
        expect(geometry.icons).toHaveLength(7);
        for (const icon of geometry.icons) {
            expect(icon.width).toBe(icon.height);
            expect(icon.radius).toBeGreaterThanOrEqual(icon.width / 2);
        }
        await page.screenshot({ path: testInfo.outputPath('model-types.png'), fullPage: true });
        const imageLabel = language === 'chinese' ? '图片' : 'Image';
        await picker.getByRole('img', { name: imageLabel, exact: true }).first().hover();
        await expect(page.getByRole('tooltip').first()).toHaveText(
            language === 'chinese' ? '生图模型' : 'Image generation model'
        );
        const typeHints =
            language === 'chinese'
                ? ([
                      ['聊天', '聊天模型'],
                      ['图片', '生图模型'],
                      ['嵌入', '嵌入模型'],
                      ['重排', '重排模型'],
                  ] as const)
                : ([
                      ['Chat', 'Chat model'],
                      ['Image', 'Image generation model'],
                      ['Embedding', 'Embedding model'],
                      ['Rerank', 'Rerank model'],
                  ] as const);
        for (const [label, hint] of typeHints) {
            await settings.getByRole('img', { name: label, exact: true }).first().hover();
            await expect(page.getByRole('tooltip').first()).toHaveText(hint);
        }
        await settings.getByRole('combobox').press('Enter');
        await page.getByRole('option', { name: imageLabel, exact: true }).click();
        await expect(settings.locator('h4')).toHaveText(['GPT Image', 'Chat and Image']);
        await expect(picker.locator('.model-dropdown-row')).toHaveCount(4);
    });
}
