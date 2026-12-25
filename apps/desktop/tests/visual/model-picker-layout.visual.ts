import { expect, type Locator, test } from '@playwright/test';

async function expectControlIcon(icon: Locator, color: string, filled: boolean) {
    const path = icon.locator('path');
    await expect(path).toBeVisible();
    await expect(path).toHaveCSS(filled ? 'stroke' : 'fill', 'none');
    await expect(path).toHaveCSS(filled ? 'fill' : 'stroke', color);
}

async function expectKeyboardHintSpacing(picker: Locator) {
    const keyboardHints = picker.locator('[data-keyboard-hints]');
    const keyboardHintRows = keyboardHints.locator('[data-keyboard-hint-row]');
    await expect(keyboardHintRows).toHaveCount(1);

    const footer = (await keyboardHints.boundingBox())!;
    const lastHintRow = (await keyboardHintRows.last().boundingBox())!;
    const rowLefts = await keyboardHintRows.evaluateAll((rows) =>
        rows.map((row) => row.getBoundingClientRect().left)
    );
    const hintBounds = await keyboardHintRows.evaluateAll((rows) =>
        rows.map((row) =>
            Array.from(row.querySelectorAll('[data-keyboard-hint]')).map((hint) => {
                const bounds = hint.getBoundingClientRect();
                return {
                    left: bounds.left,
                    right: bounds.right,
                    top: bounds.top,
                    bottom: bounds.bottom,
                };
            })
        )
    );
    const allHints = hintBounds.flat();
    const firstHint = hintBounds[0]![0]!;
    const lastHint = hintBounds.at(-1)!.at(-1)!;
    const rightFooterInset = footer.x + footer.width - lastHint.right;
    const bottomFooterInset = footer.y + footer.height - lastHintRow.y - lastHintRow.height;

    expect(firstHint.left - footer.x).toBeGreaterThanOrEqual(16);
    expect(rightFooterInset).toBeGreaterThanOrEqual(16);
    expect(firstHint.top - footer.y).toBeGreaterThanOrEqual(4);
    expect(bottomFooterInset).toBeGreaterThanOrEqual(4);
    for (const [rowIndex, row] of hintBounds.entries()) {
        expect(row[0]!.left).toBeCloseTo(rowLefts[rowIndex]!, 0);
        for (let index = 1; index < row.length; index++) {
            expect(row[index]!.left - row[index - 1]!.right).toBeGreaterThanOrEqual(12);
        }
    }
    expect(allHints).toHaveLength(3);

    await expect(picker.locator('[data-keyboard-hint="speed"]')).toHaveCount(0);
    await expect(picker.locator('[data-keyboard-hint="permissions"]')).toHaveCount(0);
    await expect(picker.locator('[data-keyboard-hint="favorite"]')).toHaveCount(0);
    await expect(picker.locator('[data-speed-toggle]')).toHaveAttribute(
        'aria-description',
        /Ctrl\+F/
    );
    await expect(picker.getByTestId('model-picker-permission-mode')).toHaveAttribute(
        'aria-description',
        /Ctrl\+P/
    );
    await expect(picker.locator('[data-favorite-model="1"]')).toHaveAttribute(
        'aria-description',
        /Ctrl\+S/
    );
}

test('user given ordinary model names when opening the picker then sees a compact width that stays stable while previewing shortcuts', async ({
    page,
}) => {
    test.setTimeout(60_000);
    await page.setViewportSize({ width: 750, height: 640 });
    await page.goto('/iframe.html?id=views-model-picker--light-paper&viewMode=story');
    const picker = page.locator('[data-model-dropdown-popover]');
    await expect(picker).toBeVisible({ timeout: 30_000 });
    await page.evaluate(() => document.fonts.ready);
    const initial = (await picker.boundingBox())!;

    expect(initial.width).toBeGreaterThanOrEqual(360);
    expect(initial.width).toBeLessThan(480);
    for (const name of await picker.locator('[data-model-id] span[data-no-i18n]').all()) {
        expect(await name.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(
            true
        );
    }
    await page.keyboard.down('Control');
    await expect(picker.locator('[data-keyboard-hint="speed"]')).toBeVisible();
    await expect.poll(() => picker.boundingBox()).toEqual(initial);
    await page.keyboard.up('Control');
    await expectKeyboardHintSpacing(picker);
});

test('user given keyboard selection at Max then sees the effort label and favorite action clearly', async ({
    page,
}) => {
    await page.goto('/iframe.html?id=views-model-picker--light-paper&viewMode=story');
    const picker = page.locator('[data-model-dropdown-popover]');
    await expect(picker).toBeVisible({ timeout: 30_000 });
    const search = picker.locator('input');
    const row = picker.locator('[data-model-id="1"]');

    await search.press('ArrowRight');
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowRight');

    const effort = row.locator('[data-effort-label]');
    await expect(effort).toHaveText('Max');
    await expect(effort).toHaveCSS('font-weight', '600');
    await expect(row).toHaveAttribute('data-highlighted', 'true');
    await expect(row.getByRole('button', { name: 'Favorite Claude Opus 5.5' })).toHaveCSS(
        'opacity',
        '1'
    );
    await expect(row.locator('[data-model-type-icon]')).toHaveAccessibleName('Unknown type');
    await expect(search).toBeFocused();
});

test('user given longer model names when switching providers then sees an animated width with a cap and truncated overflow', async ({
    page,
}) => {
    test.setTimeout(60_000);
    await page.setViewportSize({ width: 750, height: 640 });
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.goto('/iframe.html?id=views-model-picker--long-names&viewMode=story');
    const picker = page.locator('[data-model-dropdown-popover]');
    await expect(picker).toBeVisible({ timeout: 30_000 });
    await page.evaluate(() => document.fonts.ready);
    const name = picker.locator('[data-model-id="1"] span[data-no-i18n]');
    expect(await name.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
    const frames = await picker.evaluate(async (element) => {
        await Promise.allSettled(
            element.getAnimations({ subtree: true }).map((animation) => animation.finished)
        );
        const measure = () => element.getBoundingClientRect().width;
        const widths = [measure()];
        element
            .querySelector('input')!
            .dispatchEvent(
                new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true })
            );
        do {
            await new Promise(requestAnimationFrame);
            widths.push(measure());
        } while (element.getAnimations({ subtree: true }).length);
        return widths;
    });

    expect(frames[0]).toBeGreaterThan(440);
    expect(frames[0]).toBeLessThan(520);
    expect(frames.at(-1)).toBe(520);
    expect(frames.some((width) => width > frames[0]! && width < frames.at(-1)!)).toBe(true);
    const overflowingName = picker.locator('[data-model-id="10"] span[data-no-i18n]');
    expect(
        await overflowingName.evaluate((element) => element.scrollWidth > element.clientWidth)
    ).toBe(true);
    await expect(overflowingName).toHaveCSS('text-overflow', 'ellipsis');
    expect(await picker.evaluate((element) => element.scrollWidth - element.clientWidth)).toBe(0);
    await expect(picker.locator('input')).toBeFocused();

    await page.setViewportSize({ width: 420, height: 640 });
    await expect.poll(async () => (await picker.boundingBox())!.width).toBe(388);
    await page.keyboard.down('Control');
    await expect(picker.locator('[data-keyboard-hint="speed"]')).toBeVisible();
    expect((await picker.boundingBox())!.width).toBe(388);
    await page.keyboard.up('Control');
});

for (const { theme, color } of [
    { theme: 'light', color: 'rgb(247, 247, 244)' },
    { theme: 'dark', color: 'rgb(47, 46, 41)' },
]) {
    test(`user given a ${theme} model picker when focusing the current model then sees a distinct focus surface`, async ({
        page,
    }) => {
        await page.goto('/iframe.html?id=views-model-picker--light-paper&viewMode=story');
        const picker = page.locator('[data-model-dropdown-popover]');
        await expect(picker).toBeVisible({ timeout: 30_000 });
        await page.evaluate((value) => {
            document.documentElement.dataset.theme = value;
        }, theme);

        const selectedModel = picker.locator('[data-model-id="1"]');
        await expect(selectedModel).toHaveCSS('background-color', color);
        const activeColor = await page.evaluate(() => {
            const probe = document.createElement('span');
            probe.style.backgroundColor = 'var(--color-row-active)';
            document.body.append(probe);
            const result = getComputedStyle(probe).backgroundColor;
            probe.remove();
            return result;
        });
        await picker.locator('input').press('ArrowRight');
        await expect(selectedModel).toHaveCSS('background-color', activeColor);
        const effortFill = selectedModel.locator('[data-effort-fill]');
        await expect(effortFill).toBeVisible();
        await expect(effortFill).toHaveCSS('background-color', color);
    });
}

test('user given a focused editor when changing effort and providers then sees eased positions without moving focus', async ({
    page,
}) => {
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.goto('/iframe.html?id=views-model-picker--light-paper&viewMode=story');
    const picker = page.locator('[data-model-dropdown-popover]');
    await expect(picker).toBeVisible({ timeout: 30_000 });
    const search = picker.locator('input');
    await search.press('ArrowRight');
    const slider = picker.getByRole('slider').first();
    const effort = await search.evaluate(async (element) => {
        const row = element.closest('[role="dialog"]')!.querySelector('[data-model-id]')!;
        const fill = row.querySelector('[data-effort-fill]')!;
        const start = fill.getBoundingClientRect().width;
        element.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
        await new Promise(requestAnimationFrame);
        const selected = row.querySelector('[role="slider"]')!.getAttribute('aria-valuetext');
        const widths = [];
        do {
            await new Promise(requestAnimationFrame);
            widths.push(fill.getBoundingClientRect().width);
        } while (fill.getAnimations().length);
        return { selected, start, widths };
    });
    expect(effort.selected).toBe('Extra High');
    expect(
        effort.widths.some((width) => width > effort.start && width < effort.widths.at(-1)!)
    ).toBe(true);
    const positions = await slider.evaluate(async (element) => {
        const picker = element.closest('[role="dialog"]')!;
        const search = picker.querySelector('input')!;
        const measure = () => picker.querySelector('[data-model-id]')!.getBoundingClientRect().left;
        const start = measure();
        const indicator = () =>
            picker.querySelector('[data-provider-selection]')!.getBoundingClientRect().top;
        const top = indicator();
        const destination = picker
            .querySelector('[data-provider-index="2"]')!
            .getBoundingClientRect().top;
        search.dispatchEvent(
            new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true })
        );
        await new Promise(requestAnimationFrame);
        const first = measure();
        const focused = document.activeElement === search;
        const offsets = [indicator()];
        do {
            await new Promise(requestAnimationFrame);
            offsets.push(indicator());
        } while (picker.getAnimations({ subtree: true }).length);
        return { start, first, end: measure(), focused, offsets, top, destination };
    });
    expect(positions.focused).toBe(true);
    expect(positions.first).toBeGreaterThan(positions.start);
    expect(positions.end).toBeCloseTo(positions.start, 0);
    expect(Math.min(...positions.offsets)).toBeGreaterThanOrEqual(positions.top - 1);
    expect(
        positions.offsets.some((offset) => offset > positions.top && offset < positions.destination)
    ).toBe(true);
    expect(positions.offsets.at(-1)).toBeCloseTo(positions.destination, 0);
    await expect(search).toBeFocused();
    expect(effort.selected).toBe('Extra High');
});

for (const theme of ['light', 'dark']) {
    test(`user given a ${theme} picker when moving between models and controls then sees effort feedback only on the row being adjusted`, async ({
        page,
    }) => {
        await page.goto('/iframe.html?id=views-model-picker--light-paper&viewMode=story');
        const picker = page.locator('[data-model-dropdown-popover]');
        await expect(picker).toBeVisible({ timeout: 30_000 });
        await page.evaluate((value) => {
            document.documentElement.dataset.theme = value;
        }, theme);
        const search = picker.locator('input');
        const providers = picker.getByRole('navigation');
        const selected = picker.locator('[data-model-id="1"]');
        const next = picker.locator('[data-model-id="2"]');
        const fills = picker.locator('[data-effort-fill]:visible');
        await expect(fills).toHaveCount(0);
        await expect(next.getByText('High')).toBeVisible();
        for (const surface of [
            providers,
            picker.locator('header'),
            providers.getByRole('button', { name: 'Favorites' }),
        ]) {
            await expect(surface).toHaveCSS('box-shadow', 'none');
        }
        const selection = await selected.evaluate(
            (element) => getComputedStyle(element).backgroundColor
        );
        const selectionColors = await page.evaluate(() => {
            const probe = document.createElement('span');
            probe.style.backgroundColor = 'var(--color-model-picker-selection)';
            document.body.append(probe);
            const selection = getComputedStyle(probe).backgroundColor;
            probe.style.backgroundColor = 'var(--color-surface-chip)';
            const lightSelection = getComputedStyle(probe).backgroundColor;
            probe.style.backgroundColor = 'var(--color-surface-selected)';
            const previous = getComputedStyle(probe).backgroundColor;
            probe.remove();
            return { selection, lightSelection, previous };
        });
        const brightness = (color: string) =>
            color
                .match(/[\d.]+/g)!
                .slice(0, 3)
                .reduce((sum, channel) => sum + Number(channel), 0);
        if (theme === 'light') {
            expect(selectionColors.selection).toBe(selectionColors.lightSelection);
        }
        expect(selectionColors.selection).not.toBe(selectionColors.previous);
        expect(
            brightness(selectionColors.selection) - brightness(selectionColors.previous)
        ).toBeGreaterThanOrEqual(theme === 'light' ? 24 : 14);
        await expect(selected).toHaveCSS('background-color', selectionColors.selection);
        expect(selection).not.toBe('rgba(0, 0, 0, 0)');
        await expect(providers.locator('[data-provider-selection]')).toHaveCSS(
            'background-color',
            selection
        );
        await next.hover();
        await expect(fills).toHaveCount(1);
        await expect(next.locator('[data-effort-fill]')).toBeVisible();
        await expect(next.locator('[data-effort-fill]')).toHaveCSS(
            'background-color',
            selectionColors.selection
        );
        await search.hover();
        await expect(fills).toHaveCount(0);
        await expect(next).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
        await search.press('ArrowRight');
        await expect(search).toBeFocused();
        await expect(next.getByText('Claude Sonnet 5.5')).toHaveCSS('text-decoration-line', 'none');
        await expect(next).toHaveCSS('text-decoration-line', 'none');
        await expect(fills).toHaveCount(1);
        await page.keyboard.press('ArrowDown');
        const highlighted = picker.locator('[data-model-id][data-highlighted="true"]');
        await expect(highlighted).toHaveCount(1);
        const favorite = highlighted.getByRole('button', { name: /^Favorite / });
        await expect(favorite).toHaveCSS('opacity', '1');
        await page.keyboard.press('Control+s');
        await expect(favorite).toHaveAttribute('aria-pressed', 'true');
        await expect(search).toBeFocused();
        await expect(fills).toHaveCount(1);
        await search.fill('Fable');
        await expect(picker.locator('[data-model-id]')).toHaveCount(1);
        await picker.getByTestId('model-picker-permission-mode').click();
        await expect(picker.getByRole('menuitemradio').last()).toBeVisible();
        await expect(search).toBeFocused();
        await expect(picker.getByRole('menuitemradio').last()).not.toBeFocused();
        const menu = (await picker.getByRole('menu').boundingBox())!;
        const popup = (await picker.boundingBox())!;
        expect(menu.y + menu.height).toBeLessThanOrEqual(popup.y + popup.height);
    });

    test(`user given a ${theme} picker when toggling favorites and Fast then sees the permission icon color and a bookmark beside the model name`, async ({
        page,
    }) => {
        await page.goto('/iframe.html?id=views-model-picker--light-paper&viewMode=story');
        const picker = page.locator('[data-model-dropdown-popover]');
        await expect(picker).toBeVisible({ timeout: 30_000 });
        await page.evaluate((value) => {
            document.documentElement.dataset.theme = value;
        }, theme);
        await picker.evaluate(async (element) => {
            await document.fonts.ready;
            await Promise.allSettled(
                element.getAnimations({ subtree: true }).map((animation) => animation.finished)
            );
        });
        const favorites = picker.getByRole('button', { name: 'Favorites' });
        const bookmark = picker.getByRole('button', { name: 'Favorite Claude Opus 5.5' });
        const fast = picker.getByRole('button', { name: 'Fast' });
        const search = picker.locator('input');
        const controlColor = await picker
            .getByTestId('model-picker-permission-mode')
            .locator('svg')
            .evaluate((element) => getComputedStyle(element).color);
        await expectControlIcon(favorites, controlColor, false);
        await fast.hover();
        await expectControlIcon(fast, controlColor, false);
        await fast.click();
        await expectControlIcon(fast, controlColor, true);
        await expect(search).toBeFocused();
        await expect(picker.locator('[data-model-list]').getByLabel('Fast')).toHaveCount(0);
        await search.hover();
        await expect(bookmark).toHaveCSS('opacity', '0');
        await search.press('ArrowRight');
        await page.keyboard.press('ArrowRight');
        const effortPreview = picker.locator('[data-current-model-settings]');
        await expect(effortPreview).toHaveText('Extra High');
        const previewBounds = (await effortPreview.boundingBox())!;
        expect(previewBounds.x + previewBounds.width).toBeLessThanOrEqual(
            (await fast.boundingBox())!.x
        );
        const row = picker.locator('[data-model-id="1"]');
        const effort = row.getByText('Extra High');
        const shortcut = row.getByText(/^(Ctrl|Cmd)\+1$/);
        const rowBounds = await row.boundingBox();
        const effortBounds = (await effort.boundingBox())!;
        const bookmarkBounds = await bookmark.boundingBox();
        await expect(shortcut).toBeHidden();
        await page.keyboard.down('ControlOrMeta');
        await expect(shortcut).toBeVisible();
        await expect(effort).toBeHidden();
        await expect(effortPreview).toBeHidden();
        await expect(search).toBeFocused();
        const shortcutBounds = (await shortcut.boundingBox())!;
        expect(shortcutBounds.x + shortcutBounds.width).toBeCloseTo(
            effortBounds.x + effortBounds.width,
            0
        );
        expect(await row.boundingBox()).toEqual(rowBounds);
        expect(await bookmark.boundingBox()).toEqual(bookmarkBounds);
        await picker.screenshot({
            path: test.info().outputPath('shortcut-preview.png'),
            animations: 'disabled',
        });
        await page.keyboard.up('ControlOrMeta');
        await expect(shortcut).toBeHidden();
        await expect(effort).toBeVisible();
        await expect(effortPreview).toHaveText('Extra High');
        await expect(search).toBeFocused();
        await expect(bookmark).toHaveCSS('opacity', '1');
        await expect(fast).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
        await expectControlIcon(bookmark, controlColor, false);
        await search.press('Control+s');
        await expect(effort).toBeVisible();
        await expectControlIcon(bookmark, controlColor, true);
        const name = (await picker.getByText('Claude Opus 5.5', { exact: true }).boundingBox())!;
        const icon = (await bookmark.locator('svg').boundingBox())!;
        expect(icon.x - name.x - name.width).toBeGreaterThanOrEqual(0);
        expect(icon.x - name.x - name.width).toBeLessThanOrEqual(10);
        expect(icon.y + icon.height / 2).toBeCloseTo(name.y + name.height / 2, 0);
        await search.focus();
        await expect(bookmark).toHaveCSS('opacity', '1');
        await picker.getByText('Claude Opus 5.5', { exact: true }).hover();
        await expect(bookmark).toHaveCSS('opacity', '1');
        await expectControlIcon(bookmark, controlColor, true);
        await bookmark.click();
        await expect(bookmark).toHaveAttribute('aria-pressed', 'false');
        await bookmark.click();
        await expect(bookmark).toHaveAttribute('aria-pressed', 'true');
        await search.hover();
        await expect(bookmark).toHaveCSS('opacity', '1');
        await favorites.click();
        await expectControlIcon(favorites, controlColor, true);
        await expect(bookmark).toHaveCSS('opacity', '0');
        await picker.getByText('Claude Opus 5.5', { exact: true }).hover();
        await bookmark.click();
        await expectControlIcon(picker.getByTestId('empty-state'), controlColor, false);
        await expect(fast).toHaveAttribute('aria-pressed', 'true');
        await expect(fast).toBeEnabled();
    });
}

for (const width of [420, 750]) {
    test(`user given a ${width}px model picker when opening it then sees left-aligned keyboard hints`, async ({
        page,
    }) => {
        await page.setViewportSize({ width, height: 640 });
        await page.goto('/iframe.html?id=views-model-picker--light-paper&viewMode=story');
        const picker = page.locator('[data-model-dropdown-popover]');
        await expect(picker).toBeVisible({ timeout: 30_000 });
        await page.evaluate(() => document.fonts.ready);
        await expectKeyboardHintSpacing(picker);
        const firstKeycap = picker.locator('[data-keyboard-hint="providers"] [data-slot="keycap"]');
        await expect(firstKeycap).toHaveCSS('outline-style', 'solid');
        await expect(firstKeycap).toHaveCSS('outline-offset', '0px');
        await expect(firstKeycap).toHaveCSS('background-color', 'rgb(255, 255, 255)');
        const keycapBorder = await page.evaluate(() => {
            const probe = document.createElement('span');
            probe.style.outlineColor = 'var(--color-keycap-border)';
            document.body.append(probe);
            const color = getComputedStyle(probe).outlineColor;
            probe.remove();
            return color;
        });
        await expect(firstKeycap).toHaveCSS('outline-color', keycapBorder);
        await expect(firstKeycap).toHaveCSS('--stroke-keycap', '0.5px');
        await expect(picker).toHaveScreenshot(`model-picker-layout-${width}.png`);
        const search = picker.locator('input');
        await page.keyboard.down('Control');
        await expect(picker.locator('[data-keyboard-hint-row]')).toHaveCount(1);
        await expect(picker.locator('[data-keyboard-hint="speed"]')).toBeVisible();
        await expect(picker.locator('[data-keyboard-hint="permissions"]')).toBeVisible();
        await expect(picker.locator('[data-keyboard-hint="favorite"]')).toBeVisible();
        await expect(search).toBeFocused();
        await expect(picker).toHaveScreenshot(`model-picker-shortcuts-${width}.png`);
        await page.keyboard.up('Control');
    });
}

for (const width of [420, 750]) {
    test(`user given a ${width}px light window when opening the model picker then sees the compact provider rail, model list, and effort slider`, async ({
        page,
    }) => {
        await page.setViewportSize({ width, height: 640 });
        await page.goto('/iframe.html?id=views-model-picker--light-paper&viewMode=story');
        await page.waitForSelector('[data-model-dropdown-popover]');
        await page.evaluate(() => document.fonts.ready);

        const picker = page.locator('[data-model-dropdown-popover]');
        await expect(picker).toBeVisible();
        await expect(picker.locator('[data-provider-nav]')).toBeVisible();
        await expect(picker.locator('[data-model-id]')).toHaveCount(5);
        await expect(picker.locator('[data-effort-slider] [role="slider"]')).toHaveCount(5);
        const popup = (await picker.boundingBox())!;
        expect(popup.width).toBeLessThanOrEqual(Math.min(width - 32, 480));
        expect((await picker.locator('[data-provider-nav]').boundingBox())!.width).toBe(52);
        const row = picker.locator('[data-model-id="1"]');
        const bounds = (await row.boundingBox())!;
        const last = (await picker.locator('[data-model-id]').last().boundingBox())!;
        const keyboardHints = picker.locator('[data-keyboard-hints]');
        const footer = (await keyboardHints.boundingBox())!;
        const softSurface = await page.evaluate(() => {
            const probe = document.createElement('span');
            probe.style.backgroundColor = 'var(--color-surface-neutral-soft)';
            document.body.append(probe);
            const color = getComputedStyle(probe).backgroundColor;
            probe.remove();
            return color;
        });
        await expect(keyboardHints).toHaveCSS('background-color', softSurface);
        await expectKeyboardHintSpacing(picker);
        expect(footer.y).toBeGreaterThanOrEqual(last.y + last.height);
        if (width > 420) {
            const longestName = picker.locator('[data-model-id="5"] span[data-no-i18n="true"]');
            const nameFits = await longestName.evaluate(
                (element) => element.scrollWidth <= element.clientWidth
            );
            expect(nameFits).toBe(true);
        }
        expect(bounds.height).toBe(40);
        expect(bounds.width).toBe(popup.width - 82);
        const provider = (await picker.getByRole('button', { name: 'Anthropic' }).boundingBox())!;
        expect(provider.y + provider.height / 2).toBeCloseTo(bounds.y + bounds.height / 2, 0);
        const fastToggle = picker.locator('[data-speed-toggle]');
        const permission = picker.getByTestId('model-picker-permission-mode');
        const search = picker.locator('input');
        for (const control of [search, row]) {
            await expect(control).toHaveCSS('font-family', /TouchAI Source Han Serif SC/);
        }
        const logos = picker.locator('[data-provider-nav] img, [data-model-id] img');
        await expect(logos).toHaveCount(7);
        for (const logo of await logos.all()) {
            await expect(logo).toHaveCSS('width', '24px');
            await expect(logo).toHaveCSS('height', '24px');
        }
        const modelTypeIcon = row.locator('[data-model-type-icon]');
        await expect(modelTypeIcon).toHaveCount(1);
        await expect(modelTypeIcon).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
        const searchBounds = (await search.boundingBox())!;
        let previousRight = searchBounds.x + searchBounds.width;
        for (const control of [fastToggle, permission]) {
            const position = (await control.boundingBox())!;
            expect(position.x).toBeGreaterThanOrEqual(previousRight);
            expect(position.y + position.height / 2).toBeCloseTo(
                searchBounds.y + searchBounds.height / 2,
                0
            );
            expect(position.width).toBeGreaterThanOrEqual(28);
            expect(position.width).toBe(position.height);
            expect(position.y + position.height).toBeLessThanOrEqual(bounds.y);
            await expect(control).toHaveText('');
            await expect(control.locator('svg')).toHaveCount(1);
            previousRight = position.x + position.width;
        }
        expect(previousRight).toBeLessThanOrEqual(bounds.x + bounds.width);
        await expect(permission).toHaveAccessibleName(/Permissions.*Full access/);
        await expect(fastToggle).toHaveAccessibleName('Fast');
        await expect(fastToggle).toBeVisible();
        await expect(fastToggle).toHaveAttribute('aria-pressed', 'false');
        await picker.screenshot({
            path: test.info().outputPath('standard.png'),
            animations: 'disabled',
        });
        await expect(picker).toHaveScreenshot(`model-picker-layout-${width}.png`);

        await page.mouse.move(bounds.x + 35, bounds.y + 15);
        const effort = row.locator('[data-effort-fill]');
        await expect(effort).toBeVisible();
        await expect(effort).toHaveCSS('background-image', 'none');
        expect((await effort.boundingBox())!.width / bounds.width).toBeCloseTo(0.6);
        await page.mouse.down();
        await page.mouse.move(bounds.x + 35 + bounds.width * 0.4, bounds.y - 25, { steps: 8 });
        const preview = picker.locator('[data-current-model-settings]');
        await expect(preview).toHaveText('Max');
        await expect(effort).toBeVisible();
        await picker.screenshot({
            path: test.info().outputPath('drag.png'),
            animations: 'disabled',
        });
        await page.mouse.up();
        await expect(preview).toBeHidden();
        await expect(fastToggle).toHaveAttribute('aria-pressed', 'false');
        await expect(row.getByRole('slider')).toHaveAttribute('aria-valuetext', 'Max');
        await expect(effort).toBeHidden();
        await fastToggle.click();
        await expect(search).toBeFocused();
        await search.hover();
        await expect(fastToggle).toHaveAttribute('aria-pressed', 'true');
        await picker.screenshot({
            path: test.info().outputPath('fast.png'),
            animations: 'disabled',
        });
        await expect(picker).toHaveScreenshot(`model-picker-layout-fast-${width}.png`);
        await search.press('Tab');
        const otherProvider = picker.getByRole('button', { name: 'OpenAI' });
        const otherModel = picker.locator('[data-model-id="10"]');
        await expect(otherProvider).toHaveAttribute('aria-pressed', 'true');
        await expect(search).toBeFocused();
        await expect(otherModel).toHaveAttribute('data-highlighted', 'true');
        await expect(otherModel).not.toHaveAttribute('aria-current', 'true');
        await search.press('Enter');
        await expect(otherModel).toHaveAttribute('aria-current', 'true');
        await page.keyboard.press('Shift+Tab');
        await expect(search).toBeFocused();
        await expect(picker.getByRole('button', { name: 'Anthropic' })).toHaveAttribute(
            'aria-pressed',
            'true'
        );
        await expect(row).toHaveAttribute('data-highlighted', 'true');
        await expect(row).not.toHaveAttribute('aria-current', 'true');
        for (const pressed of ['false', 'true']) {
            await search.press('Control+f');
            await expect(fastToggle).toHaveAttribute('aria-pressed', pressed);
            await expect(search).toBeFocused();
        }
        await search.press('Control+p');
        const menu = picker.getByRole('menu');
        const options = menu.getByRole('menuitemradio');
        await expect(options).toHaveCount(4);
        await expect(search).toBeFocused();
        await expect(options.first()).not.toBeFocused();
        await expect(options.first()).toHaveCSS('font-family', /TouchAI Source Han Serif SC/);
        const menuBounds = (await menu.boundingBox())!;
        expect(menuBounds.width).toBeLessThanOrEqual(200);
        expect(menuBounds.height).toBeLessThanOrEqual(152);
        expect(menuBounds.x + menuBounds.width).toBeLessThanOrEqual(popup.x + popup.width);
        expect(menuBounds.y + menuBounds.height).toBeLessThanOrEqual(popup.y + popup.height);
        await picker.screenshot({
            path: test.info().outputPath('permissions.png'),
            animations: 'disabled',
        });
        await search.press('ArrowDown');
        await search.press('Home');
        await search.press('Enter');
        await expect(permission).toHaveAccessibleName(/Permissions.*Needs approval/);
        await expect(search).toBeFocused();
        const bookmark = picker.getByRole('button', { name: 'Favorite Claude Opus 5.5' });
        await search.press('Control+s');
        await expect(bookmark).toHaveAttribute('aria-pressed', 'true');
        await expect(search).toBeFocused();
    });
}
