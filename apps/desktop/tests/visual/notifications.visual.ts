import { expect, test } from '@playwright/test';

for (const width of [420, 1120]) {
    test(`user given a ${width}px settings window when saving then sees a compact notification below the titlebar and can dismiss it by keyboard`, async ({
        page,
    }, testInfo) => {
        await page.setViewportSize({ width, height: 700 });
        await page.goto('/iframe.html?id=ui-notifications--settings&viewMode=story');
        await page.evaluate(() => document.fonts.ready);
        await page.getByRole('button', { name: '保存成功', exact: true }).click();
        const toast = page.locator('[data-sonner-toast][data-front="true"]');
        await expect(toast).toContainText('设置已保存');
        await toast.hover();
        await expect
            .poll(() => toast.evaluate((element) => element.getBoundingClientRect().y))
            .toBeGreaterThanOrEqual(56);
        const rect = (await toast.boundingBox())!;
        expect(rect.width).toBeLessThan(300);
        expect(rect.height).toBeLessThanOrEqual(40);
        expect(rect.x + rect.width / 2).toBeCloseTo(width / 2, 0);
        const surface = await toast.evaluate((element) => {
            const style = getComputedStyle(element);
            return {
                backgroundColor: style.backgroundColor,
                backdropFilter: style.backdropFilter,
            };
        });
        expect(surface.backgroundColor).toMatch(/^rgb\(/);
        expect(surface.backdropFilter).toBe('none');
        await page.screenshot({ path: testInfo.outputPath(`toast-${width}.png`) });
        const close = toast.getByRole('button', { name: '关闭', exact: true });
        await close.focus();
        await close.press('Enter');
        await expect(toast).toHaveCount(0);

        await page.getByRole('button', { name: '保存失败', exact: true }).click();
        const error = page.locator('[data-sonner-toast][data-front="true"]');
        await expect(error).toContainText('现有设置已保留');
        await error.hover();
        const errorRect = (await error.boundingBox())!;
        expect(errorRect.x).toBeGreaterThanOrEqual(24);
        expect(errorRect.x + errorRect.width).toBeLessThanOrEqual(width - 24);
        expect(await error.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(
            true
        );
        await page.screenshot({ path: testInfo.outputPath(`toast-long-${width}.png`) });
    });
}

test('user given stacked notifications when hovering then can read each message without its timer expiring', async ({
    page,
}) => {
    await page.goto('/iframe.html?id=ui-notifications--settings&viewMode=story');
    await page.clock.install();
    await page.getByRole('button', { name: '保存成功', exact: true }).click();
    await page.getByRole('button', { name: '备份提醒', exact: true }).click();
    await page.locator('[data-sonner-toast][data-front="true"]').hover();
    await expect(page.locator('[data-sonner-toast][data-expanded="true"]')).toHaveCount(2);
    await page.clock.runFor(4000);
    await expect(page.locator('[data-sonner-toast]')).toHaveCount(2);
    // The mocked clock advances dismissal timers, not CSS transitions.
    await expect
        .poll(async () => {
            const bounds = await page.locator('[data-sonner-toast]').evaluateAll((items) =>
                items.map((element) => {
                    const rect = element.getBoundingClientRect();
                    return { top: rect.top, bottom: rect.bottom };
                })
            );
            return bounds[1]!.top - bounds[0]!.bottom;
        })
        .toBeGreaterThanOrEqual(0);
    await page.mouse.move(0, 500);
    await page.clock.runFor(4000);
    await expect(page.locator('[data-sonner-toast]')).toHaveCount(0);
});

test('user given reduced motion when a notification appears then reads it without a blur reveal', async ({
    page,
}) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/iframe.html?id=ui-notifications--settings&viewMode=story');
    await page.getByRole('button', { name: '保存成功', exact: true }).click();
    const toast = page.locator('[data-sonner-toast][data-front="true"]');
    await expect(toast.getByText('设置已保存')).toHaveCSS('filter', 'blur(0px)');
    await expect(toast).toHaveCSS('transition-duration', '0s');
});

for (const { width, theme, maximized } of [
    { width: 420, theme: 'light', maximized: false },
    { width: 1120, theme: 'dark', maximized: true },
]) {
    test(`user given ${theme} ${width}px settings notifications when two search saves fail then sees both messages below the titlebar with readable close controls`, async ({
        page,
    }, testInfo) => {
        await page.emulateMedia({ reducedMotion: 'reduce' });
        await page.setViewportSize({ width, height: 700 });
        await page.goto('/iframe.html?id=ui-notifications--settings&viewMode=story');
        await page.evaluate(
            ({ theme, maximized }) => {
                document.documentElement.dataset.theme = theme;
                document.documentElement.dataset.windowSurface = 'settings';
                document.documentElement.dataset.windowMaximized = String(maximized);
            },
            { theme, maximized }
        );
        await page.getByRole('button', { name: '搜索保存失败', exact: true }).click();
        const notifications = page.locator('[data-sonner-toast]');
        await expect(notifications).toHaveCount(2);
        await notifications.first().hover();
        await expect(page.locator('[data-sonner-toast][data-expanded="true"]')).toHaveCount(2);
        await page.evaluate(() => document.fonts.ready);
        const bounds = (
            await notifications.evaluateAll((elements) =>
                elements.map((element) => {
                    const bounds = element.getBoundingClientRect();
                    return { x: bounds.x, y: bounds.y, right: bounds.right, bottom: bounds.bottom };
                })
            )
        ).sort((first, second) => first.y - second.y);
        expect(bounds[0]!.y).toBeGreaterThanOrEqual(maximized ? 76 : 100);
        expect(bounds[1]!.y - bounds[0]!.bottom).toBeGreaterThanOrEqual(8);
        for (const notification of await notifications.all()) {
            await expect(notification).toContainText('搜索设置保存失败，请重试。');
            await expect(notification.getByRole('button', { name: '关闭' })).toBeVisible();
        }
        await page.screenshot({
            path: testInfo.outputPath(`search-errors-${theme}.png`),
            animations: 'disabled',
        });
        await notifications.first().getByRole('button', { name: '关闭' }).click();
        await expect(notifications).toHaveCount(1);
    });
}
