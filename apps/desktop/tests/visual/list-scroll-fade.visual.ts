import { expect, type Locator, test } from '@playwright/test';

async function expectFade(list: Locator, top: boolean, bottom: boolean) {
    await expect(list).toHaveCSS('mask-image', /linear-gradient/);
    for (const [edge, visible] of [
        ['top', top],
        ['bottom', bottom],
    ] as const) {
        await expect
            .poll(async () =>
                list.evaluate(
                    (element, { side, visible }) => {
                        const size = Number.parseFloat(
                            getComputedStyle(element).getPropertyValue(`--scroll-fade-${side}`)
                        );
                        return visible ? size > 0 && size <= 28 : size === 0;
                    },
                    { side: edge, visible }
                )
            )
            .toBe(true);
    }
}

async function expectScrollingEdges(list: Locator) {
    await list.evaluate((element) => {
        element.scrollTop = 0;
    });
    await expectFade(list, false, true);
    await list.evaluate((element) => {
        element.scrollTop = (element.scrollHeight - element.clientHeight) / 2;
    });
    await expectFade(list, true, true);
    await list.evaluate((element) => {
        element.scrollTop = element.scrollHeight;
    });
    await expectFade(list, true, false);
}

for (const { width, theme } of [
    { width: 750, theme: 'light' },
    { width: 420, theme: 'dark' },
]) {
    test(`user given a ${theme} provider menu at ${width}px when scrolling then sees hints only at hidden edges and can select the final option`, async ({
        page,
    }, testInfo) => {
        await page.emulateMedia({ reducedMotion: 'reduce' });
        await page.setViewportSize({ width, height: 820 });
        await page.goto('/iframe.html?id=views-settings-controls--provider-dialog&viewMode=story');
        await page.evaluate((value) => {
            document.documentElement.dataset.theme = value;
        }, theme);
        const trigger = page.getByRole('dialog').getByRole('combobox');
        await trigger.press('Enter');
        const menu = page.getByRole('listbox');
        const list = menu.locator('[data-reka-select-viewport]');
        await expect(menu).toBeVisible();
        await expectFade(list, false, true);
        await expect(menu).toHaveCSS('mask-image', 'none');
        await page.evaluate(() => document.fonts.ready);
        await menu.screenshot({
            path: testInfo.outputPath(`provider-menu-${theme}.png`),
            animations: 'disabled',
        });
        await expectScrollingEdges(list);
        await page.keyboard.press('End');
        const last = menu.getByRole('option').last();
        await expect(last).toBeFocused();
        await expectFade(list, true, false);
        const label = (await last.textContent())!.trim();
        await page.keyboard.press('Enter');
        await expect(trigger).toHaveText(label);
    });

    test(`user given a ${theme} searchable list at ${width}px when scrolling and filtering then sees directional fades that disappear for a complete result`, async ({
        page,
    }) => {
        await page.emulateMedia({ reducedMotion: 'reduce' });
        await page.setViewportSize({ width, height: 820 });
        await page.goto(
            '/iframe.html?id=views-settings-controls--select-fields&viewMode=story&args=longList:true'
        );
        await page.evaluate((value) => {
            document.documentElement.dataset.theme = value;
        }, theme);
        await page.getByRole('button', { name: 'OpenAI', exact: true }).click();
        const search = page.getByPlaceholder('Find a provider');
        const list = page
            .locator('[data-dropdown-list]')
            .filter({ has: page.locator('button[aria-selected]') });
        await expectScrollingEdges(list);
        await expect(search).toHaveCSS('mask-image', 'none');
        await search.fill('Gemini');
        await expect(page.locator('button[aria-selected]')).toHaveCount(1);
        await expectFade(list, false, false);
        await search.fill('');
        await expect(page.locator('button[aria-selected]')).toHaveCount(30);
        await expectFade(list, false, true);
        await search.fill('Gemini');
        await search.press('Enter');
        await expect(page.getByRole('button', { name: 'Gemini', exact: true })).toBeVisible();
    });

    test(`user given ${theme} provider and server lists at ${width}px when scrolling then sees the remaining content indicated and complete final add actions`, async ({
        page,
    }, testInfo) => {
        await page.emulateMedia({ reducedMotion: 'reduce' });
        await page.setViewportSize({ width: width === 750 ? 1000 : 600, height: 500 });
        await page.goto('/iframe.html?id=views-settings-list-actions--lists&viewMode=story');
        await page.evaluate((value) => {
            document.documentElement.dataset.theme = value;
        }, theme);
        const lists = page.getByTestId('settings-list-actions').locator('.settings-scrollbar');
        await expect(lists).toHaveCount(2);
        for (const list of await lists.all()) await expectScrollingEdges(list);
        for (const label of ['添加供应商', '添加服务器']) {
            await expect(page.getByRole('button', { name: label, exact: true })).toBeInViewport();
        }
        if (theme === 'light') {
            await page.getByTestId('settings-list-actions').screenshot({
                path: testInfo.outputPath('settings-lists.png'),
                animations: 'disabled',
            });
        }
        const search = page.getByTestId('settings-ai-services-panel').locator('input');
        await search.fill('OpenAI');
        await expectFade(lists.first(), false, false);
        await search.fill('');
        await expectFade(lists.first(), false, true);
    });
}

test('user given the shared scroll area when scrolling then sees the same soft edge hints', async ({
    page,
}) => {
    await page.goto('/iframe.html?id=primitives-scrollarea--hover&viewMode=story');
    const list = page.locator('[data-reka-scroll-area-viewport]');
    await expect(list).toBeVisible();
    await expectScrollingEdges(list);
});

test('user given model and topic pickers when scrolling and filtering then sees soft list edges with clear headers and frames', async ({
    page,
}) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.setViewportSize({ width: 750, height: 900 });
    await page.goto('/iframe.html?id=views-scroll-list-hints--pickers&viewMode=story');
    for (const selector of ['[data-model-dropdown-popover]', '[data-search-history-popover]']) {
        const picker = page.locator(selector);
        const list = picker.locator('.popover-scrollport');
        if (selector === '[data-model-dropdown-popover]')
            await picker.locator('[data-show-more]').click();
        await expectScrollingEdges(list);
        await expect(picker).toHaveCSS('mask-image', 'none');
        const search = picker.locator('input');
        await expect(search).toHaveCSS('mask-image', 'none');
        await search.fill('24');
        await expect(picker.locator('.t-dropdown-option')).toHaveCount(1);
        await expectFade(list, false, false);
        await search.fill('');
        if (selector === '[data-model-dropdown-popover]')
            await picker.locator('[data-show-more]').click();
        await expect(picker.locator('.t-dropdown-option')).toHaveCount(24);
        await expectFade(list, false, true);
    }
});

test('user given a long context menu when scrolling then sees the same hints without masking the frame and can choose its final action', async ({
    page,
}) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.setViewportSize({ width: 420, height: 420 });
    await page.goto('/iframe.html?id=views-scroll-list-hints--menu&viewMode=story');
    const menu = page.getByRole('menu');
    await expect(menu).toBeVisible();
    const list = menu.locator('[data-dropdown-list]');
    await expectScrollingEdges(list);
    await expect(menu).toHaveCSS('mask-image', 'none');
    await menu.getByRole('menuitem').last().click();
    await expect(page.getByTestId('menu-selection')).toHaveText('23');
});
