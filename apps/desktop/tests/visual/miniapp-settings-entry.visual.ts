import { expect, test } from '@playwright/test';

for (const width of [656, 856]) {
    test(`user checks fixed parameters and corrects an invalid invocation at ${width}px content width`, async ({
        page,
    }, testInfo) => {
        await page.setViewportSize({ width, height: 1000 });
        await page.goto('/iframe.html?id=settings-miniapps--packages&viewMode=story');
        await page.getByText('Loan planner', { exact: true }).first().click();
        await page.getByRole('button', { name: 'Check entry', exact: true }).click();
        await page
            .getByRole('textbox', { name: 'Arguments (JSON)', exact: true })
            .fill('{"principal":100}');
        await page
            .getByRole('textbox', { name: 'Fixed parameters (JSON)', exact: true })
            .fill('{"termMonths":360}');
        await page.getByRole('button', { name: 'Validate parameters', exact: true }).click();
        await expect(page.getByText('Parameters valid', { exact: true })).toBeVisible();
        await expect(page.getByTestId('miniapp-resolved-parameters')).toContainText('360');
        await page.screenshot({ path: testInfo.outputPath(`entry-${width}.png`), fullPage: true });
        await page
            .getByRole('textbox', { name: 'Arguments (JSON)', exact: true })
            .fill('{"principal":100,"termMonths":360}');
        await expect(page.getByTestId('miniapp-resolved-parameters')).toHaveCount(0);
        await page.getByRole('button', { name: 'Validate parameters', exact: true }).click();
        await expect(page.getByRole('alert')).toHaveText(
            'A fixed parameter cannot be supplied again'
        );
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
            true
        );
        await expect(page.locator('iframe')).toHaveCount(0);
        await page.getByRole('button', { name: 'Close', exact: true }).click();
        await expect(
            page.getByRole('textbox', { name: 'Arguments (JSON)', exact: true })
        ).toHaveCount(0);
    });
}
