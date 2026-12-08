import { expect, test } from '@playwright/test';

test.setTimeout(90_000);

for (const width of [420, 750]) {
    test(`user given the ${width}px settings sidebar can focus the search field without a native bottom line`, async ({
        page,
    }, testInfo) => {
        await page.setViewportSize({ width, height: 620 });
        await page.goto('/iframe.html?id=views-settings-controls--sidebar-search&viewMode=story');
        const field = page.getByRole('combobox');
        await field.waitFor();
        const surface = page.locator('[data-slot="search-field"]');
        const resting = await surface.evaluate((el) => getComputedStyle(el).backgroundColor);
        await page.keyboard.press('Tab');
        await expect(field).toBeFocused();
        await expect(surface).not.toHaveCSS('background-color', resting);
        await expect(field).toHaveAttribute('type', 'search');
        await field.fill('API');
        await expect(field).toHaveValue('API');
        await expect(page.getByRole('listbox')).toBeVisible();
        await page
            .getByTestId('settings-search')
            .screenshot({ path: testInfo.outputPath('sidebar-search.png') });
        await expect(field).toHaveCSS('border-bottom-width', '0px');
        await expect(field).toHaveCSS('outline-style', 'none');
    });

    test(`user given a ${width}px routing diagram when choosing a provider then sees a compact inset menu with full names`, async ({
        page,
    }, testInfo) => {
        await page.setViewportSize({ width, height: 620 });
        await page.goto('/iframe.html?id=views-settings-controls--search-routes&viewMode=story', {
            waitUntil: 'domcontentloaded',
        });
        const trigger = page.getByTestId('search-source-route-general');
        await trigger.press('Enter');
        const menu = page.getByRole('listbox');
        const option = menu.getByRole('option').first();
        await expect(option).toBeVisible();
        await page.evaluate(() => document.fonts.ready);
        const { menuBox, rowBox } = await menu.evaluate(async (element) => {
            await Promise.all(
                element.getAnimations({ subtree: true }).map((animation) => animation.finished)
            );
            return {
                menuBox: element.getBoundingClientRect().toJSON(),
                rowBox: element.querySelector('[role="option"]')!.getBoundingClientRect().toJSON(),
            };
        });
        await page.screenshot({ path: testInfo.outputPath('providers.png'), clip: menuBox });
        expect(menuBox.width).toBeLessThan(200);
        expect(rowBox.height).toBeLessThanOrEqual(30);
        expect(rowBox.x - menuBox.x).toBeGreaterThanOrEqual(4);
        expect(menuBox.x + menuBox.width - rowBox.x - rowBox.width).toBeGreaterThanOrEqual(4);
        for (const label of await menu.locator('[role="option"] .truncate').all()) {
            expect(await label.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
        }
        await page.keyboard.press('Escape');
        await expect(trigger).toBeFocused();
    });

    test(`user given ${width}px shortcut settings when focusing the recorder then sees a tint without a bottom line`, async ({
        page,
    }, testInfo) => {
        await page.setViewportSize({ width, height: 620 });
        await page.goto('/iframe.html?id=views-settings-controls--shortcuts&viewMode=story', {
            waitUntil: 'domcontentloaded',
        });
        const fixed = page.getByTestId('settings-search-shortcut-input-search.submit.priority');
        const capture = page.getByTestId('settings-search-shortcut-input-search.session.new');
        await fixed.waitFor();
        await expect(fixed).toHaveText(/(Ctrl|Cmd|⌘).*Enter/);
        await fixed.screenshot({ path: testInfo.outputPath('fixed.png') });
        const idle = await capture.evaluate((node) => getComputedStyle(node).backgroundColor);
        await capture.focus();
        await expect(capture).toBeFocused();
        await capture.screenshot({ path: testInfo.outputPath('recording.png') });
        const style = await capture.evaluate((node) => {
            const css = getComputedStyle(node);
            return {
                top: css.borderTopColor,
                bottom: css.borderBottomColor,
                fill: css.backgroundColor,
            };
        });
        expect(style.bottom).toBe(style.top);
        expect(style.fill).not.toBe(idle);
        await expect(fixed).toHaveCSS('border-bottom-width', '0px');
    });
}
