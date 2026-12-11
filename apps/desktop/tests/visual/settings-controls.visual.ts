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

    test(`user given a ${width}px routing diagram when reading its branches then sees thin softly visible connectors below the labels in visual weight`, async ({
        page,
    }, testInfo) => {
        await page.emulateMedia({ reducedMotion: 'reduce' });
        await page.setViewportSize({ width, height: 420 });
        await page.goto('/iframe.html?id=views-settings-controls--search-routes&viewMode=story');
        await page.evaluate(
            (theme) => {
                document.documentElement.dataset.theme = theme;
            },
            width === 420 ? 'dark' : 'light'
        );
        const paths = page.locator('svg[viewBox="0 0 1000 336"] > path');
        await expect(paths).toHaveCount(7);
        await page.evaluate(() => document.fonts.ready);
        await paths
            .first()
            .locator('..')
            .screenshot({
                path: testInfo.outputPath(`routing-lines-${width}.png`),
                animations: 'disabled',
            });
        const branches = await paths.evaluateAll((elements) => {
            const context = document.createElement('canvas').getContext('2d')!;
            const luminance = (channels: number[]) =>
                channels.reduce((sum, channel, index) => {
                    const value = channel / 255;
                    return (
                        sum +
                        [0.2126, 0.7152, 0.0722][index]! *
                            (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4)
                    );
                }, 0);
            return elements.map((element) => {
                const style = getComputedStyle(element);
                context.clearRect(0, 0, 1, 1);
                context.fillStyle = getComputedStyle(
                    element.closest('svg')!.parentElement!
                ).backgroundColor;
                context.fillRect(0, 0, 1, 1);
                const background = luminance(
                    [...context.getImageData(0, 0, 1, 1).data].slice(0, 3)
                );
                context.fillStyle = style.stroke;
                context.fillRect(0, 0, 1, 1);
                const stroke = luminance([...context.getImageData(0, 0, 1, 1).data].slice(0, 3));
                return {
                    contrast:
                        (Math.max(stroke, background) + 0.05) /
                        (Math.min(stroke, background) + 0.05),
                    width: Number.parseFloat(style.strokeWidth),
                };
            });
        });
        for (const branch of branches) {
            expect(branch.contrast).toBeGreaterThanOrEqual(1.3);
            expect(branch.contrast).toBeLessThanOrEqual(1.85);
            expect(branch.width).toBe(1);
        }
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

for (const { theme, width } of [
    { theme: 'light', width: 750 },
    { theme: 'dark', width: 420 },
]) {
    test(`user given the ${theme} routing diagram at ${width}px when reading its source chips then sees a quiet surround one step lighter than the sunken surface`, async ({
        page,
    }, testInfo) => {
        await page.emulateMedia({ reducedMotion: 'reduce' });
        await page.setViewportSize({ width, height: 620 });
        await page.goto('/iframe.html?id=views-settings-controls--search-routes&viewMode=story');
        await page.evaluate((value) => {
            document.documentElement.dataset.theme = value;
        }, theme);
        const trigger = page.getByTestId('search-source-route-general');
        await expect(trigger).toBeVisible();
        await page.evaluate(() => document.fonts.ready);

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
            const sum = (value: string) =>
                (value.match(/[\d.]+/g) ?? [])
                    .slice(0, 3)
                    .map(Number)
                    .reduce((total, channel) => total + channel, 0);
            return {
                chip: paint('bg-surface-chip'),
                chipSum: sum(paint('bg-surface-chip')),
                sunkenSum: sum(paint('bg-surface-sunken')),
            };
        });

        // The chip surround is the shared chip surface, one step lighter than the
        // recessed control fill it used to borrow.
        await expect(trigger).toHaveCSS('background-color', surfaces.chip);
        expect(surfaces.chipSum).toBeGreaterThan(surfaces.sunkenSum);
        await trigger.screenshot({ path: testInfo.outputPath(`routing-chip-${theme}.png`) });
    });
}
