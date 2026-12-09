import { expect, test } from '@playwright/test';

test('user keeps the update actions visible while release notes scroll above them', async ({
    page,
}) => {
    await page.setViewportSize({ width: 900, height: 600 });
    await page.goto('/iframe.html?id=primitives-button--variants&viewMode=story', {
        waitUntil: 'networkidle',
    });
    await expect(page.locator('#storybook-root')).toBeVisible();
    await page.evaluate(async () => {
        const fixturePath = '/tests/visual/fixtures/update-details-dialog.ts';
        const { mountUpdateDetailsDialog } = await import(fixturePath);
        mountUpdateDetailsDialog(
            Array.from({ length: 80 }, () => '本次更新改进本地隐私保护、数据存储和搜索路由。').join(
                '\n\n'
            )
        );
    });

    const dialog = page.getByTestId('settings-update-details-dialog');
    const scroll = page.getByTestId('settings-update-dialog-scroll');
    const footer = dialog.locator('footer');
    await expect(dialog).toBeVisible();
    await dialog.evaluate(async (element) => {
        await Promise.all(element.getAnimations().map((animation) => animation.finished));
    });
    await expect(footer.getByRole('button')).toHaveCount(2);
    await expect
        .poll(() => scroll.evaluate((element) => element.scrollHeight > element.clientHeight))
        .toBe(true);
    await expect(dialog.getByTestId('settings-update-dialog-version')).toContainText(
        '增量 19.9 MB'
    );

    const layout = await dialog.evaluate((element) => {
        const scrollport = element.querySelector<HTMLElement>(
            '[data-testid="settings-update-dialog-scroll"]'
        )!;
        const footerElement = element.querySelector<HTMLElement>('footer')!;
        const dialogBounds = element.getBoundingClientRect();
        const scrollBounds = scrollport.getBoundingClientRect();
        const footerBounds = footerElement.getBoundingClientRect();
        return {
            dialogTop: dialogBounds.top,
            dialogBottom: dialogBounds.bottom,
            scrollTop: scrollBounds.top,
            scrollBottom: scrollBounds.bottom,
            footerTop: footerBounds.top,
            footerBottom: footerBounds.bottom,
            clientHeight: scrollport.clientHeight,
            scrollHeight: scrollport.scrollHeight,
        };
    });

    expect(layout.dialogTop).toBeGreaterThanOrEqual(0);
    expect(layout.dialogBottom).toBeLessThanOrEqual(600);
    expect(layout.scrollBottom).toBeCloseTo(layout.footerTop, 0);
    expect(layout.footerBottom).toBeLessThanOrEqual(layout.dialogBottom);
    expect(layout.scrollHeight).toBeGreaterThan(layout.clientHeight);

    await scroll.evaluate((element) => {
        element.scrollTop = element.scrollHeight;
    });
    await expect(footer.getByRole('button', { name: '后台继续' })).toBeInViewport();
    await expect(footer.getByRole('button', { name: '正在下载 42%' })).toBeInViewport();
    expect(await footer.evaluate((element) => element.getBoundingClientRect().top)).toBeCloseTo(
        layout.footerTop,
        0
    );
});
