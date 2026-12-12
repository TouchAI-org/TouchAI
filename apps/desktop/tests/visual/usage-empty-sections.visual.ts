import { expect, test } from '@playwright/test';

for (const { width, theme } of [
    { width: 1000, theme: 'light' },
    { width: 420, theme: 'dark' },
]) {
    test(`user given ${theme} usage with no tools at ${width}px when reviewing details then sees populated sections together without empty headings or gaps`, async ({
        page,
    }, testInfo) => {
        await page.emulateMedia({ reducedMotion: 'reduce' });
        await page.setViewportSize({ width, height: 1100 });
        await page.goto('/iframe.html?id=views-settings-usage-details--sections&viewMode=story');
        await page.evaluate((value) => {
            document.documentElement.dataset.theme = value;
        }, theme);
        const details = page.getByTestId('usage-details');
        await expect(details.locator('figure')).toHaveCount(1);
        await expect(details.getByRole('heading')).toHaveCount(3);
        await expect(details.getByRole('heading', { name: '工具调用', exact: true })).toHaveCount(
            0
        );
        await expect(page.getByTestId('settings-usage-tools')).toHaveCount(0);
        await expect(details).not.toContainText(/暂无数据|没有工具调用|没有可拆分的用量|没有用量/);
        const composition = page.getByTestId('settings-usage-composition');
        const ranking = page.getByTestId('settings-usage-ranking-tokens');
        await expect(details.getByTestId('settings-usage-ranking-row')).toHaveCount(2);
        const bounds = await composition.boundingBox();
        const next = await ranking.boundingBox();
        expect(next!.y - bounds!.y - bounds!.height).toBe(48);
        await page.evaluate(() => document.fonts.ready);
        await details.screenshot({
            path: testInfo.outputPath(`usage-without-tools-${theme}.png`),
            animations: 'disabled',
        });
    });
}

test('user given no loaded detail records when reviewing usage then sees no optional section while loading still has skeletons', async ({
    page,
}) => {
    await page.goto(
        '/iframe.html?id=views-settings-usage-details--sections&viewMode=story&args=state:empty'
    );
    const details = page.getByTestId('usage-details');
    await expect(details).toBeVisible();
    await expect(details.getByRole('heading')).toHaveCount(0);
    await expect(details.locator('section')).toHaveCount(0);
    await expect(details).toHaveText('');
    await page.goto(
        '/iframe.html?id=views-settings-usage-details--sections&viewMode=story&args=state:loading'
    );
    await expect(page.getByTestId('settings-usage-tools-loading')).toBeVisible();
    await expect(page.locator('[data-slot="skeleton"]').first()).toBeVisible();
});
