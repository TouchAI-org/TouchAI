import { expect, test } from '@playwright/test';

for (const width of [656, 856]) {
    test(`user imports a complete package and reviews its declarations before installation at ${width}px`, async ({
        page,
    }, testInfo) => {
        await page.setViewportSize({ width, height: 1000 });
        await page.goto('/iframe.html?id=settings-miniapps--empty&viewMode=story');
        await expect(page.getByText('No local packages', { exact: true })).toBeVisible();
        await page.getByTestId('miniapp-import').click();
        await expect(page.getByText('Package imported', { exact: true })).toBeVisible();
        await page.locator('summary').click();
        await expect(page.getByText('Standalone tool', { exact: true })).toBeVisible();
        await expect(page.getByTestId('miniapp-installed-card')).toHaveCount(0);
        await page.getByTestId('miniapp-install').click();
        await expect(page.getByTestId('miniapp-installed-card')).toContainText('Disabled');
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
            true
        );
        await page.screenshot({
            path: testInfo.outputPath(`imported-${width}.png`),
            fullPage: true,
        });
    });

    test(`user inspects installed parameters in Chinese at ${width}px`, async ({
        page,
    }, testInfo) => {
        await page.setViewportSize({ width, height: 1000 });
        await page.goto('/iframe.html?id=settings-miniapps--managed-chinese&viewMode=story');
        const installed = page.getByTestId('miniapp-installed-card');
        await installed.locator('summary').click();
        await installed.getByTestId('miniapp-entry-check').click();
        await installed.getByLabel('启动参数（JSON）', { exact: true }).fill('{"principal":100}');
        await installed.getByLabel('固定参数（JSON）', { exact: true }).fill('{"termMonths":360}');
        await installed.getByRole('button', { name: '验证参数', exact: true }).click();
        await expect(installed.getByTestId('miniapp-resolved-parameters')).toContainText('360');
        await expect(installed).toContainText('参数有效');
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
            true
        );
        await page.screenshot({
            path: testInfo.outputPath(`details-zh-${width}.png`),
            fullPage: true,
        });
    });
    test(`user installs a reviewed package and keeps its identity after refreshing at ${width}px`, async ({
        page,
    }, testInfo) => {
        await page.setViewportSize({ width, height: 1000 });
        await page.goto('/iframe.html?id=settings-miniapps--packages&viewMode=story');
        await page.getByText('Loan planner', { exact: true }).first().click();
        await page.getByTestId('miniapp-install').click();
        const installed = page.getByTestId('miniapp-installed-card');
        await expect(installed).toContainText('Disabled');
        await expect(page.getByText('Application saved', { exact: true })).toBeVisible();
        await page.getByTestId('miniapps-refresh').click();
        await expect(installed).toContainText('Loan planner');
        await expect(page.getByTestId('miniapp-install')).toHaveCount(0);
        await expect(page.locator('iframe')).toHaveCount(0);
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
            true
        );
        await page.screenshot({
            path: testInfo.outputPath(`installed-${width}.png`),
            fullPage: true,
        });
    });

    test(`user selects an update and rolls back to a retained version at ${width}px`, async ({
        page,
    }, testInfo) => {
        await page.setViewportSize({ width, height: 1000 });
        await page.goto('/iframe.html?id=settings-miniapps--managed&viewMode=story');
        const installed = page.getByTestId('miniapp-installed-card');
        await expect(installed).toContainText('0.9.0');
        await page.getByRole('combobox', { name: 'Select update package' }).click();
        await page.getByRole('option', { name: '1.0.0 · aaaaaaaa' }).click();
        await page.getByTestId('miniapp-update').click();
        await expect(installed).toContainText('1.0.0 · Disabled');
        await page.getByRole('combobox', { name: 'Select retained version' }).click();
        await page.getByRole('option', { name: '0.9.0 · bbbbbbbb' }).click();
        await page.getByTestId('miniapp-rollback').click();
        await expect(installed).toContainText('0.9.0 · Disabled');
        await page.getByTestId('miniapps-refresh').click();
        await expect(installed).toContainText('0.9.0 · Disabled');
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
            true
        );
        await page.screenshot({
            path: testInfo.outputPath(`rollback-${width}.png`),
            fullPage: true,
        });
    });
}
