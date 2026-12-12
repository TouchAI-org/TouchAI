import { expect, test } from '@playwright/test';

for (const { width, theme } of [
    { width: 1000, theme: 'light' },
    { width: 600, theme: 'dark' },
]) {
    test(`user given ${theme} settings at ${width}px when scrolling to the end then can add providers and servers from matching rows`, async ({
        page,
    }, testInfo) => {
        await page.emulateMedia({ reducedMotion: 'reduce' });
        await page.setViewportSize({ width, height: 500 });
        await page.goto('/iframe.html?id=views-settings-list-actions--lists&viewMode=story');
        await page.evaluate((value) => {
            document.documentElement.dataset.theme = value;
        }, theme);

        const providerAdd = page.getByRole('button', { name: '添加供应商', exact: true });
        const serverAdd = page.getByRole('button', { name: '添加服务器', exact: true });

        // Secondary panels sit on the shared warm-grey track, one step above the paper
        // they open onto, instead of the heavier recessed fill.
        const surfaces = await page.evaluate(() => {
            const paint = (className: string) => {
                const probe = document.createElement('div');
                probe.className = className;
                probe.style.cssText = 'position:fixed;inset:0;';
                document.body.appendChild(probe);
                const value = getComputedStyle(probe).backgroundColor;
                probe.remove();
                return value;
            };
            return {
                panel: paint('bg-surface-panel'),
                track: paint('bg-surface-track'),
                canvas: paint('bg-canvas'),
            };
        });
        for (const panel of await page.locator('.settings-side-panel').all()) {
            await expect(panel).toHaveCSS('background-color', surfaces.panel);
        }
        // One step greyer than the choice tracks, still distinct from the paper.
        expect(surfaces.panel).not.toBe(surfaces.track);
        expect(surfaces.panel).not.toBe(surfaces.canvas);
        for (const row of [providerAdd, serverAdd]) {
            await expect(row).toBeVisible();
            const scrollsWithRows = await row.evaluate((element) => {
                const scrollArea = element.closest('.settings-scrollbar');
                return (
                    scrollArea !== null &&
                    scrollArea.scrollHeight > scrollArea.clientHeight &&
                    element.parentElement?.lastElementChild === element
                );
            });
            expect(scrollsWithRows).toBe(true);
            await row.scrollIntoViewIfNeeded();
            await expect(row).toBeInViewport();
            await row.hover();
            await expect(row).toHaveCSS('cursor', 'pointer');
            const tile = row.locator('[data-slot="icon-tile"]');
            await expect(tile).toHaveCSS('width', '32px');
            await expect(tile).toHaveCSS('height', '32px');
            const surface = await tile.evaluate((element) => ({
                actual: getComputedStyle(element).backgroundColor,
                panel: getComputedStyle(element.closest('.settings-side-panel')!).backgroundColor,
            }));
            expect(surface.actual).not.toBe('rgba(0, 0, 0, 0)');
            expect(surface.actual).not.toBe(surface.panel);
            await expect(tile.locator('svg')).toBeVisible();
            await expect(row).toHaveCSS('border-top-color', 'rgba(0, 0, 0, 0)');
            const fits = await row.evaluate(
                (element) => element.scrollWidth <= element.clientWidth
            );
            expect(fits).toBe(true);
        }
        const providerGeometry = await page.locator('.provider-card').last().boundingBox();
        const actionGeometry = await providerAdd.boundingBox();
        expect(actionGeometry?.width).toBe(providerGeometry?.width);
        expect(actionGeometry?.height).toBe(providerGeometry?.height);
        await page.evaluate(() => document.fonts.ready);
        await page.getByTestId('settings-list-actions').screenshot({
            path: testInfo.outputPath(`list-actions-${width}-${theme}.png`),
            animations: 'disabled',
        });

        await providerAdd.focus();
        await page.keyboard.press('Enter');
        await expect(page.getByTestId('provider-adds')).toHaveText('1');
        await page.keyboard.press('Space');
        await expect(page.getByTestId('provider-adds')).toHaveText('2');
        await serverAdd.focus();
        await page.keyboard.press('Enter');
        await expect(page.getByTestId('selected-server')).toHaveText('-1');
    });
}
