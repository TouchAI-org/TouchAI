import { expect, test } from '@playwright/test';

for (const { width, theme } of [
    { width: 420, theme: 'light' },
    { width: 750, theme: 'dark' },
]) {
    test(`user given ${theme} navigation at ${width}px when scrolling then sees soft edges while footer actions stay clear`, async ({
        page,
    }, testInfo) => {
        await page.emulateMedia({ reducedMotion: 'reduce' });
        await page.setViewportSize({ width, height: 620 });
        await page.goto('/iframe.html?id=views-settings-controls--navigation&viewMode=story');
        await page.evaluate((value) => {
            document.documentElement.dataset.theme = value;
        }, theme);
        const sidebar = page.getByTestId('settings-sidebar');
        const navigation = sidebar.getByRole('navigation');
        const footer = page.getByTestId('settings-sidebar-footer');
        await expect(navigation).toBeVisible();
        await page.evaluate(() => document.fonts.ready);
        await sidebar.screenshot({
            path: testInfo.outputPath(`navigation-${theme}.png`),
            animations: 'disabled',
        });
        await expect(navigation).toHaveCSS('mask-image', /linear-gradient/);
        await expect
            .poll(() =>
                navigation.evaluate((element) =>
                    Number.parseFloat(
                        getComputedStyle(element).getPropertyValue('--scroll-fade-bottom')
                    )
                )
            )
            .toBeGreaterThan(0);
        await expect(footer).toHaveCSS('mask-image', 'none');
        await expect(page.getByTestId('settings-sidebar-github')).toBeInViewport();
        await expect(page.getByTestId('settings-sidebar-issues')).toBeInViewport();

        await navigation.evaluate((element) => {
            element.scrollTop = element.scrollHeight;
        });
        await expect
            .poll(() =>
                navigation.evaluate((element) =>
                    getComputedStyle(element).getPropertyValue('--scroll-fade-bottom')
                )
            )
            .toBe('0px');
        await expect
            .poll(() =>
                navigation.evaluate((element) =>
                    Number.parseFloat(
                        getComputedStyle(element).getPropertyValue('--scroll-fade-top')
                    )
                )
            )
            .toBeGreaterThan(0);
        const last = page.getByTestId('settings-nav-data-management');
        await last.click();
        await expect(last).toHaveAttribute('aria-current', 'page');

        await page.getByTestId('settings-sidebar-resizer').press('Enter');
        await expect(sidebar).toHaveAttribute('data-collapsed', 'true');
        await navigation.evaluate((element) => {
            element.scrollTop = 0;
        });
        await expect
            .poll(() =>
                navigation.evaluate((element) =>
                    Number.parseFloat(
                        getComputedStyle(element).getPropertyValue('--scroll-fade-bottom')
                    )
                )
            )
            .toBeGreaterThan(0);

        await page.setViewportSize({ width, height: 1000 });
        await expect
            .poll(() =>
                navigation.evaluate((element) =>
                    getComputedStyle(element).getPropertyValue('--scroll-fade-bottom')
                )
            )
            .toBe('0px');
        await expect
            .poll(() =>
                navigation.evaluate((element) =>
                    getComputedStyle(element).getPropertyValue('--scroll-fade-top')
                )
            )
            .toBe('0px');
    });
}
