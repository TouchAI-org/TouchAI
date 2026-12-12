import { expect, type Locator, test } from '@playwright/test';

test.setTimeout(90_000);

async function expectInsetRows(frame: Locator, rows: Locator, header?: Locator) {
    const bounds = (await frame.boundingBox())!;
    const first = (await rows.first().boundingBox())!;
    const last = (await rows.last().boundingBox())!;
    const headerBox = await header?.boundingBox();
    const insets = [
        first.y - (headerBox ? headerBox.y + headerBox.height : bounds.y),
        first.x - bounds.x,
        bounds.x + bounds.width - first.x - first.width,
        bounds.y + bounds.height - last.y - last.height,
    ];
    expect.soft(Math.min(...insets), JSON.stringify(insets)).toBeGreaterThanOrEqual(4);
    expect.soft(Math.max(...insets) - Math.min(...insets)).toBeLessThanOrEqual(1);
    expect
        .soft(
            await rows.evaluateAll((items) =>
                items.every((row) => parseFloat(getComputedStyle(row).borderRadius) > 0)
            )
        )
        .toBe(true);
}

for (const width of [420, 750]) {
    test(`user opens a ${width}px settings field and sees individually rounded choices evenly inset from the menu`, async ({
        page,
    }, testInfo) => {
        await page.setViewportSize({ width, height: 650 });
        await page.goto('/iframe.html?id=views-settings-controls--select-fields&viewMode=story');
        for (const [name, grouped] of [
            ['Provider', false],
            ['Provider with actions', true],
        ] as const) {
            const trigger = page.getByRole('combobox', { name, exact: true });
            const triggerWidth = (await trigger.boundingBox())!.width;
            await trigger.press('Enter');
            const menu = page.getByRole('listbox');
            const rows = menu.getByRole(grouped ? 'group' : 'option');
            await expect(rows).toHaveCount(5);
            await menu.screenshot({
                path: testInfo.outputPath(grouped ? 'actions.png' : 'field.png'),
                animations: 'disabled',
            });
            await expectInsetRows(menu, rows);
            expect((await menu.boundingBox())!.width).toBeCloseTo(triggerWidth, 0);
            await page.keyboard.press('ArrowDown');
            const focused = menu.getByRole('option', { name: 'Anthropic' });
            await expect(focused).toBeFocused();
            await expect(focused).toHaveCSS('background-image', 'none');
            await expect(rows.nth(1)).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
            await expect(rows.nth(2)).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
            if (grouped) {
                await page.keyboard.press('Tab');
                await expect(rows.nth(1).getByRole('button')).toBeFocused();
                await expect(rows.nth(1)).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
            }
            await page.keyboard.press('Escape');
            await expect(trigger).toBeFocused();
        }
        await page.getByRole('button', { name: 'OpenAI' }).press('Enter');
        const input = page.getByPlaceholder('Find a provider');
        const choices = page.locator('button[aria-selected]');
        await expect(choices).toHaveCount(5);
        const searchHeader = input.locator('../..');
        const searchableMenu = searchHeader.locator('..');
        await searchableMenu.screenshot({
            path: testInfo.outputPath('searchable.png'),
            animations: 'disabled',
        });
        await expectInsetRows(searchableMenu, choices, searchHeader);
        await input.fill('Gemini');
        await input.press('Enter');
        await expect(input).toBeHidden();
        await expect(page.getByRole('button', { name: 'Gemini' })).toBeVisible();
    });
}

test('user opens a menu near the window edge and can scroll to the last option without a one-sided gutter', async ({
    page,
}) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.setViewportSize({ width: 420, height: 175 });
    await page.goto('/iframe.html?id=views-settings-controls--select-fields&viewMode=story');
    const trigger = page.getByRole('combobox', { name: 'Provider', exact: true });
    await trigger.press('Enter');
    const menu = page.getByRole('listbox');
    const last = menu.getByRole('option').last();
    await page.keyboard.press('End');
    await expect(last).toBeFocused();
    const scrollport = last.locator('..');
    expect(await scrollport.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
    const panel = (await menu.boundingBox())!;
    const row = (await last.boundingBox())!;
    expect(
        Math.abs(row.x - panel.x - (panel.x + panel.width - row.x - row.width))
    ).toBeLessThanOrEqual(1);
    expect(panel.y + panel.height - row.y - row.height).toBeGreaterThanOrEqual(4);
    expect(panel.y + panel.height).toBeLessThanOrEqual(175);
    await page.keyboard.press('Enter');
    await expect(trigger).toHaveText('Ollama');
});

for (const { width, height } of [
    { width: 750, height: 1000 },
    { width: 420, height: 420 },
]) {
    test(`user given a ${height}px window when opening provider types then sees a bounded menu and can select its last option`, async ({
        page,
    }, testInfo) => {
        await page.emulateMedia({ reducedMotion: 'reduce' });
        await page.setViewportSize({ width, height });
        await page.goto('/iframe.html?id=views-settings-controls--provider-dialog&viewMode=story');
        const dialog = page.getByRole('dialog');
        const trigger = dialog.getByRole('combobox');
        await trigger.press('Enter');
        const menu = page.getByRole('listbox');
        await expect(menu).toBeVisible();
        await page.evaluate(() => document.fonts.ready);
        await menu.screenshot({
            path: testInfo.outputPath(`provider-types-${height}.png`),
            animations: 'disabled',
        });
        const bounds = (await menu.boundingBox())!;
        expect(bounds.height).toBeLessThanOrEqual(320);
        expect(bounds.y).toBeGreaterThanOrEqual(0);
        expect(bounds.y + bounds.height).toBeLessThanOrEqual(height);
        const scrollport = menu.locator('[data-reka-select-viewport]');
        expect(
            await scrollport.evaluate((element) => element.scrollHeight > element.clientHeight)
        ).toBe(true);
        const last = menu.getByRole('option').last();
        const label = (await last.textContent())!.trim();
        await page.keyboard.press('End');
        await expect(last).toBeFocused();
        expect(await scrollport.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
        const lastBounds = (await last.boundingBox())!;
        expect(lastBounds.y).toBeGreaterThanOrEqual(bounds.y);
        expect(lastBounds.y + lastBounds.height).toBeLessThanOrEqual(bounds.y + bounds.height);
        await page.keyboard.press('Enter');
        await expect(menu).toBeHidden();
        await expect(trigger).toHaveText(label);
    });
}

for (const field of ['select', 'searchable'] as const) {
    test(`user reads a ${field} description in the same serif face with up to three lines`, async ({
        page,
    }, testInfo) => {
        await page.setViewportSize({ width: 420, height: 650 });
        await page.goto(
            `/iframe.html?id=views-settings-controls--select-fields&viewMode=story&args=longDescriptions:true`
        );

        const trigger =
            field === 'select'
                ? page.getByRole('combobox', { name: 'Provider', exact: true })
                : page.getByRole('button', { name: 'OpenAI' });
        await trigger.press('Enter');

        const menu = page.getByRole('listbox');
        const description =
            field === 'select'
                ? menu
                      .getByRole('option')
                      .first()
                      .getByText(/^OpenAI description/)
                : page
                      .locator('button[aria-selected]')
                      .first()
                      .getByText(/^OpenAI description/);
        await expect(description).toBeVisible();
        await page.evaluate(() => document.fonts.ready);
        await description.locator('..').screenshot({
            path: testInfo.outputPath('description.png'),
            animations: 'disabled',
        });

        const layout = await description.evaluate((element) => {
            const style = getComputedStyle(element);
            const lineHeight = parseFloat(style.lineHeight);
            return {
                height: element.getBoundingClientRect().height,
                lineHeight,
                lineClamp: style.webkitLineClamp,
                whiteSpace: style.whiteSpace,
                textOverflow: style.textOverflow,
                fontFamily: style.fontFamily,
                titleFontFamily: getComputedStyle(element.previousElementSibling!).fontFamily,
            };
        });
        expect(layout.fontFamily).toBe(layout.titleFontFamily);
        expect(layout.lineClamp).toBe('3');
        expect(layout.whiteSpace).toBe('normal');
        expect(layout.height).toBeCloseTo(layout.lineHeight * 3, 0);
        expect(['clip', 'ellipsis']).toContain(layout.textOverflow);
    });
}
