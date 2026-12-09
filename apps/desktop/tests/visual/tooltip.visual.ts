import { expect, test } from '@playwright/test';

test.setTimeout(60_000);

test.beforeEach(async ({ page }) => {
    await page.goto('/iframe.html?id=primitives-tooltip--window-edges&viewMode=story');
    await page.getByTestId('top-left').waitFor();
});

test('user given a hovered control when the window loses focus then the hint disappears and stays hidden on refocus', async ({
    page,
}) => {
    await page.getByTestId('top-left').hover();
    await expect(page.getByRole('tooltip')).toHaveText('暂停会话');
    await page.evaluate(() => window.dispatchEvent(new Event('blur')));
    await expect(page.getByRole('tooltip')).toHaveCount(0);
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await expect(page.getByRole('tooltip')).toHaveCount(0);
});

test('user given a pending hint when leaving the window or hiding the page then no delayed hint remains', async ({
    page,
}) => {
    await page.clock.install();
    await page.clock.pauseAt(await page.evaluate(() => Date.now() + 1000));
    for (const cancellation of ['blur', 'leave', 'hidden', 'scroll', 'escape']) {
        await page.mouse.move(5, 5);
        await page.getByTestId('top-left').hover();
        await page.clock.runFor(100);
        await page.evaluate((reason) => {
            if (reason === 'blur') window.dispatchEvent(new Event('blur'));
            if (reason === 'scroll') document.dispatchEvent(new Event('scroll'));
            if (reason === 'escape')
                document.dispatchEvent(
                    new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })
                );
            if (reason === 'leave')
                document.documentElement.dispatchEvent(new PointerEvent('pointerleave'));
            if (reason === 'hidden') {
                Object.defineProperty(document, 'hidden', { configurable: true, value: true });
                document.dispatchEvent(new Event('visibilitychange'));
            }
        }, cancellation);
        await page.clock.runFor(600);
        await expect(page.getByRole('tooltip')).toHaveCount(0);
        await page.evaluate(() => {
            Reflect.deleteProperty(document, 'hidden');
            document.dispatchEvent(new Event('visibilitychange'));
            window.dispatchEvent(new Event('focus'));
        });
    }
});

test('user given controls at the visible window edges when hovering then reads the whole hint inside the window', async ({
    page,
}, testInfo) => {
    const boundary = await page.getByTestId('tooltip-window').boundingBox();
    expect(boundary).not.toBeNull();
    for (const id of ['top-left', 'top-right', 'bottom-right', 'external-title']) {
        await page.mouse.move(5, 5);
        await page.getByTestId(id).hover();
        await expect(page.getByRole('tooltip')).toBeAttached();
        const surface = page.getByRole('tooltip').locator('..');
        await expect
            .poll(async () => {
                const box = await surface.boundingBox();
                return Boolean(
                    box &&
                    boundary &&
                    box.x >= boundary.x + 6 &&
                    box.y >= boundary.y + 6 &&
                    box.x + box.width <= boundary.x + boundary.width - 6 &&
                    box.y + box.height <= boundary.y + boundary.height - 6
                );
            })
            .toBe(true);
        expect(
            await surface.evaluate((element) => element.scrollWidth <= element.clientWidth)
        ).toBe(true);
    }
    await page.screenshot({ path: testInfo.outputPath('tooltip-window-edges.png') });
});

test('user given a source preview when moving into it then can read and open its link inside the window', async ({
    page,
}) => {
    await page.setViewportSize({ width: 468, height: 750 });
    await page.goto(
        '/iframe.html?id=views-searchview-main-window-showcase--narrow-conversation&viewMode=story'
    );
    const citation = page.locator('[data-slot="web-search-citation"] a');
    await citation.waitFor();
    await page.evaluate(() => document.fonts.ready);
    await citation.scrollIntoViewIfNeeded();
    await expect(citation).toBeInViewport();
    // Settle the scroll event before entering: scrolling intentionally cancels pending hints.
    await page.evaluate(
        () =>
            new Promise<void>((resolve) =>
                requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
            )
    );
    await citation.hover();
    const tip = page.locator('[data-slot="tooltip-content"]');
    await expect(tip).toContainText('角色化 token');
    await tip.hover();
    await expect(tip).toBeVisible();
    await expect
        .poll(async () => {
            const preview = await tip.boundingBox();
            const composer = await page.getByTestId('search-bar').boundingBox();
            return Boolean(preview && composer && preview.y + preview.height <= composer.y - 1);
        })
        .toBe(true);
    await expect
        .poll(() =>
            tip.evaluate((element) => {
                const bounds = document
                    .querySelector('[data-image-preview-surface]')!
                    .getBoundingClientRect();
                const rect = element.getBoundingClientRect();
                return (
                    rect.left >= bounds.left + 6 &&
                    rect.right <= bounds.right - 6 &&
                    rect.top >= bounds.top + 6 &&
                    rect.bottom <= bounds.bottom - 6
                );
            })
        )
        .toBe(true);
    const opened: { command: string; args: unknown }[] = [];
    await page.exposeFunction('recordExternalOpen', (command: string, args: unknown) => {
        opened.push({ command, args });
    });
    await page.evaluate(() => {
        const internals = Reflect.get(window, '__TAURI_INTERNALS__') ?? {};
        const invoke = internals.invoke;
        internals.invoke = (command: string, args: unknown) =>
            command === 'plugin:opener|open_url'
                ? Reflect.get(window, 'recordExternalOpen')(command, args)
                : invoke?.(command, args);
        Reflect.set(window, '__TAURI_INTERNALS__', internals);
    });
    await tip.locator('a').first().click();
    await expect
        .poll(() => opened)
        .toEqual([
            {
                command: 'plugin:opener|open_url',
                args: { url: 'https://example.com/design-tokens' },
            },
        ]);
});

test('user given a hovered source link when its preview opens then sees one underline cover its icon and title', async ({
    page,
}, testInfo) => {
    await page.setViewportSize({ width: 468, height: 750 });
    await page.goto(
        '/iframe.html?id=views-searchview-main-window-showcase--narrow-conversation&viewMode=story'
    );
    const citation = page.locator('[data-slot="web-search-citation"] a').first();
    const inlineLink = citation.locator('xpath=..');
    await citation.waitFor();
    await citation.scrollIntoViewIfNeeded();
    await page.evaluate(() => document.fonts.ready);
    await citation.hover();
    const tip = page.locator('[data-slot="tooltip-content"]');
    await expect(tip).toBeVisible();

    const appearance = await inlineLink.evaluate((element) => {
        const anchor = element.querySelector('a')!;
        const icon = element.querySelector('.inline-link__icon')!;
        const logo = icon.querySelector(':scope > *')!;
        const range = document.createRange();
        range.selectNodeContents(anchor);
        const text = range.getBoundingClientRect();
        const logoBounds = logo.getBoundingClientRect();
        const linkStyle = getComputedStyle(element);
        return {
            anchorState: anchor.getAttribute('data-state'),
            underlineSize: linkStyle.backgroundSize,
            underlineImage: linkStyle.backgroundImage,
            verticalCenterDelta:
                logoBounds.top + logoBounds.height / 2 - (text.top + text.height / 2),
        };
    });

    expect(appearance.anchorState).toBe('open');
    expect(appearance.underlineSize).toBe('100% 1px');
    expect(appearance.underlineImage).toContain('linear-gradient');
    expect(
        Math.abs(appearance.verticalCenterDelta),
        JSON.stringify(appearance)
    ).toBeLessThanOrEqual(1);
    await tip.hover();
    await expect
        .poll(() => inlineLink.evaluate((element) => getComputedStyle(element).backgroundSize))
        .toBe('100% 1px');
    await page.screenshot({
        path: testInfo.outputPath('source-link-hover.png'),
        animations: 'disabled',
    });
});

test('user given the shared tooltip when reading its hint then sees the unified compact surface', async ({
    page,
}) => {
    await page.setViewportSize({ width: 900, height: 700 });
    await page.goto('/iframe.html?id=primitives-tooltip--open&viewMode=story');
    await expect(page.locator('[data-slot="tooltip-content"]')).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    await expect(page.locator('[data-slot="tooltip-content"]')).toHaveCSS(
        'font-family',
        /TouchAI Source Han Serif SC/
    );
    expect(
        await page.evaluate(() =>
            [...document.fonts].some(
                (face) => face.family === 'TouchAI Source Han Serif SC' && face.status === 'loaded'
            )
        )
    ).toBe(true);
    await expect(page.locator('body')).toHaveScreenshot('primitives-tooltip--open.png');
});

test('user given a tooltip on a settings switch when toggling then keeps the switch appearance and state in sync', async ({
    page,
}) => {
    const toggle = page.getByRole('switch');
    await expect(toggle).toBeChecked();
    await expect(toggle).toHaveAttribute('data-state', 'checked');
    await toggle.hover();
    await expect(page.getByRole('tooltip')).toHaveText('启用服务');
    await expect(toggle).toHaveAttribute('data-state', 'checked');
    await toggle.click();
    await expect(toggle).not.toBeChecked();
    await expect(toggle).toHaveAttribute('data-state', 'unchecked');
    await expect(page.getByRole('tooltip')).toHaveCount(0);
});

test('user given an open hint when its control is hidden then sees it disappear without moving the pointer', async ({
    page,
}) => {
    await page.getByTestId('top-left').hover();
    await expect(page.getByRole('tooltip')).toBeAttached();
    await page.getByTestId('top-left').evaluate((element) => {
        element.style.display = 'none';
    });
    await expect(page.getByRole('tooltip')).toHaveCount(0);
});

test('user given a hint outside a conversation then reads it inside its own window instead of another window boundary', async ({
    page,
}) => {
    await page.setViewportSize({ width: 500, height: 300 });
    await page.goto(
        '/iframe.html?id=primitives-tooltip--unrelated-conversation-boundary&viewMode=story'
    );
    await page.getByTestId('outside-conversation-trigger').hover();
    const boundary = (await page.getByTestId('settings-boundary').boundingBox())!;
    const tip = page.locator('[data-slot="tooltip-content"]');
    await expect(tip).toBeVisible();
    await expect
        .poll(async () => {
            const bounds = (await tip.boundingBox())!;
            return (
                bounds.x >= boundary.x &&
                bounds.y >= boundary.y &&
                bounds.x + bounds.width <= boundary.x + boundary.width &&
                bounds.y + bounds.height <= boundary.y + boundary.height
            );
        })
        .toBe(true);
});

for (const chart of ['bar', 'heatmap'] as const) {
    test(`user given a ${chart} chart when inspecting the edge and leaving the window then reads a bounded tooltip that clears on blur`, async ({
        page,
    }) => {
        await page.setViewportSize({ width: 420, height: 440 });
        await page.goto(
            `/iframe.html?id=primitives-${chart === 'bar' ? 'barchart--stacked-and-average' : 'activityheatmap--one-year'}&viewMode=story`
        );
        const plot = page
            .locator(chart === 'bar' ? '[role="application"]' : 'rect[data-day]')
            .last();
        await plot.waitFor();
        await plot.hover();
        const tip = page.locator('[data-slot="tooltip-content"]');
        await expect(tip).toBeVisible();
        await expect
            .poll(() =>
                tip.evaluate((element) => {
                    const rect = element.getBoundingClientRect();
                    return (
                        rect.left >= 7 &&
                        rect.right <= innerWidth - 7 &&
                        rect.top >= 7 &&
                        rect.bottom <= innerHeight - 7
                    );
                })
            )
            .toBe(true);
        await page.evaluate(() => window.dispatchEvent(new Event('blur')));
        await expect(tip).toHaveCount(0);
    });
}

test('user given an image gallery when hovering its obvious controls then sees no tooltip and can navigate and close with the keyboard', async ({
    page,
}) => {
    await page.goto(
        '/iframe.html?id=views-searchview-message-attachments--three-images&viewMode=story'
    );
    const trigger = page.getByRole('button', { name: '预览 参考图-2.jpg' });
    await trigger.click();
    const viewer = page.getByRole('dialog', { name: '图片预览' });
    await expect(viewer).toBeVisible();
    await page.clock.install();
    for (const name of ['关闭预览（Esc）', '上一张', '下一张']) {
        const button = viewer.getByRole('button', { name, exact: true });
        await button.hover();
        await page.clock.runFor(650);
        await expect(button).not.toHaveAttribute('title');
        await expect(page.getByRole('tooltip')).toHaveCount(0);
    }
    await page.keyboard.press('ArrowRight');
    await page.clock.runFor(650);
    await expect(
        viewer.getByRole('button', { name: '下一张', exact: true, includeHidden: true })
    ).toBeDisabled();
    await page.keyboard.press('Escape');
    await page.clock.runFor(650);
    await expect(viewer).toHaveCount(0);
    await expect(trigger).toBeFocused();
});

test('user given file search results when inspecting the footer and file rows then only sees a path that is not already visible', async ({
    page,
}) => {
    await page.goto(
        '/iframe.html?id=views-searchview-quick-search-results--grid-results&viewMode=story'
    );
    const count = page.getByText('6 results', { exact: true });
    const result = page.getByRole('button', { name: /^Design tokens/ });
    const path = 'C:/TouchAI/src/styles/tokens';
    await count.waitFor();
    await page.clock.install();
    await count.hover();
    await page.clock.runFor(650);
    await expect(page.getByRole('tooltip')).toHaveCount(0);
    await result.hover();
    await page.clock.runFor(650);
    await expect(page.getByRole('tooltip')).toHaveText(path);
    await page.getByRole('button', { name: 'Switch to list layout' }).click();
    const visiblePath = result.getByText(path, { exact: true });
    await expect(visiblePath).toBeVisible();
    expect(
        await visiblePath.evaluate((element) => element.scrollWidth <= element.clientWidth)
    ).toBe(true);
    await result.hover();
    await page.clock.runFor(650);
    await expect(page.getByRole('tooltip')).toHaveCount(0);
});

test('user given a chart legend when reading a clipped name then gets the full name while a visible name needs no hint', async ({
    page,
}) => {
    await page.goto('/iframe.html?id=primitives-donutchart--ring&viewMode=story');
    const legend = page.getByRole('button', { name: /^FileSearch/ }).first();
    const label = legend.getByText('FileSearch', { exact: true });
    await label.waitFor();
    await page.evaluate(() => document.fonts.ready);
    await page.clock.install();
    await label.hover();
    await page.clock.runFor(650);
    await expect(page.getByRole('tooltip')).toHaveCount(0);
    await page.mouse.move(0, 0);
    await legend.evaluate((element) => {
        element.style.width = '136px';
    });
    expect(await label.evaluate((element) => element.scrollWidth > element.clientWidth)).toBe(true);
    await legend.hover();
    await page.clock.runFor(650);
    await expect(page.getByRole('tooltip')).toHaveText('FileSearch');
    await page.keyboard.press('Escape');
    await page.keyboard.press('Tab');
    await legend.focus();
    await expect(page.getByRole('tooltip')).toHaveText('FileSearch');
});

test('user given an open hint when moving away pressing Escape or removing the control then sees no abandoned hint', async ({
    page,
}) => {
    await page.getByTestId('top-left').hover();
    await expect(page.getByRole('tooltip')).toBeAttached();
    await page.mouse.move(5, 5);
    await expect(page.getByRole('tooltip')).toHaveCount(0);
    await page.getByTestId('top-left').focus();
    await expect(page.getByRole('tooltip')).toBeAttached();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('tooltip')).toHaveCount(0);
    await page.mouse.move(5, 5);
    await page.getByTestId('top-left').hover();
    await expect(page.getByRole('tooltip')).toBeAttached();
    await page.getByTestId('remove-trigger').click();
    await expect(page.getByRole('tooltip')).toHaveCount(0);
});

test('user given a renderer-owned native title when hovering then sees the same custom hint and loses it on blur', async ({
    page,
}) => {
    const trigger = page.getByTestId('external-title');
    await trigger.hover();
    await expect(page.getByRole('tooltip')).toHaveText('Renderer-owned hint');
    await expect(trigger).not.toHaveAttribute('title');
    await expect(trigger).toHaveAttribute('aria-describedby');
    await expect(page.locator('[data-slot="tooltip-content"]')).toHaveCSS(
        'background-color',
        'rgb(251, 251, 250)'
    );
    await page.evaluate(() => window.dispatchEvent(new Event('blur')));
    await expect(page.getByRole('tooltip')).toHaveCount(0);
    await expect(trigger).not.toHaveAttribute('aria-describedby');
});

test('user given the compact launcher when hovering its logo then reads the full hint within the short visible window', async ({
    page,
}) => {
    await page.goto('/iframe.html?id=primitives-tooltip--compact-window&viewMode=story');
    await page.getByTestId('compact-trigger').hover();
    const tip = page.locator('[data-slot="tooltip-content"]');
    await expect(tip).toBeVisible();
    await expect
        .poll(() =>
            tip.evaluate((element) => {
                const bounds = document
                    .querySelector('[data-tooltip-boundary]')!
                    .getBoundingClientRect();
                const rect = element.getBoundingClientRect();
                return (
                    rect.top >= bounds.top &&
                    rect.bottom <= bounds.bottom &&
                    rect.left >= bounds.left &&
                    rect.right <= bounds.right &&
                    element.scrollHeight <= element.clientHeight
                );
            })
        )
        .toBe(true);
});
