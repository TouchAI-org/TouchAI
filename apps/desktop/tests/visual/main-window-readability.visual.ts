import { expect, test } from '@playwright/test';

test.setTimeout(60_000);

for (const width of [420, 750]) {
    test(`user given floating lists when scrolling then sees the shared quiet scrollbar at ${width}px`, async ({
        page,
    }, testInfo) => {
        await page.setViewportSize({ width, height: 900 });
        await page.goto(
            '/iframe.html?id=views-searchview-main-window-showcase--everything&viewMode=story'
        );
        for (const panel of ['search-history', 'model-dropdown']) {
            const popover = page.locator(`[data-${panel}-popover="true"]`);
            const list = popover.locator('.popover-scrollport');
            const expectSearchAlignment = async () => {
                const alignment = await popover.evaluate((element) => {
                    const field = element.querySelector('[data-slot="search-field"]')!;
                    const row = element.querySelector('[data-slot="list-row"]')!;
                    const fieldBounds = field.getBoundingClientRect();
                    const permission = element.querySelector('[data-permission-mode-trigger]');
                    const trailing = permission
                        ?.querySelector('.app-icon')
                        ?.getBoundingClientRect();
                    const bookmark = element.querySelector('[data-favorite-model]');
                    const bookmarkIcon = bookmark
                        ?.querySelector('.app-icon')
                        ?.getBoundingClientRect();
                    const rowBounds = row.getBoundingClientRect();
                    const icon = field.querySelector('.app-icon')!.getBoundingClientRect();
                    const input = field.querySelector('input')!.getBoundingClientRect();
                    const rowStyle = getComputedStyle(row);
                    return {
                        left: fieldBounds.left - rowBounds.left,
                        right:
                            permission && bookmark
                                ? permission.getBoundingClientRect().right -
                                  bookmark.getBoundingClientRect().right
                                : fieldBounds.right - rowBounds.right,
                        leadingContent:
                            icon.left - rowBounds.left - parseFloat(rowStyle.paddingLeft),
                        trailingContent:
                            trailing && bookmarkIcon
                                ? trailing.left +
                                  trailing.width / 2 -
                                  bookmarkIcon.left -
                                  bookmarkIcon.width / 2
                                : rowBounds.right - input.right - parseFloat(rowStyle.paddingRight),
                        vertical: icon.top + icon.height / 2 - input.top - input.height / 2,
                    };
                });
                for (const [edge, difference] of Object.entries(alignment)) {
                    expect
                        .soft(Math.abs(difference), `${panel} search ${edge}`)
                        .toBeLessThanOrEqual(1);
                }
            };
            await list.evaluate((element) => {
                element.style.maxHeight = '128px';
            });
            await popover.scrollIntoViewIfNeeded();
            await expectSearchAlignment();
            const geometry = await list.evaluate((element) => {
                const bounds = element.getBoundingClientRect();
                const panel = element.parentElement!.getBoundingClientRect();
                const row = element
                    .querySelector('[data-slot="list-row"]')!
                    .getBoundingClientRect();
                element.scrollTop = 40;
                return {
                    right: panel.right - bounds.right,
                    rowLeft: row.left - panel.left,
                    rowRight: panel.right - row.right,
                    rowWidth: row.width,
                    bottom: panel.bottom - bounds.bottom,
                    scrolled: element.scrollTop > 0,
                };
            });
            if (panel === 'model-dropdown') expect.soft(geometry.rowLeft).toBe(14);
            else {
                expect.soft(geometry.rowLeft).toBeGreaterThanOrEqual(8);
                expect.soft(geometry.rowLeft).toBeLessThanOrEqual(12);
            }
            expect.soft(Math.abs(geometry.rowLeft - geometry.rowRight)).toBeLessThanOrEqual(1);
            expect.soft(geometry.bottom).toBeGreaterThanOrEqual(8);
            expect.soft(geometry.scrolled).toBe(true);
            const scrollbar = () =>
                list.evaluate((element) => ({
                    width: getComputedStyle(element).scrollbarWidth,
                    track: parseFloat(getComputedStyle(element, '::-webkit-scrollbar').width),
                    inset: parseFloat(
                        getComputedStyle(element, '::-webkit-scrollbar-thumb').borderLeftWidth
                    ),
                    fill: getComputedStyle(element, '::-webkit-scrollbar-thumb').backgroundColor,
                }));
            await page.mouse.move(0, 0);
            await expect.poll(async () => (await scrollbar()).fill).toMatch(/(?:0\)|transparent)$/);
            const idle = await scrollbar();
            expect(geometry.right + idle.inset).toBeGreaterThanOrEqual(4);
            await list.hover();
            await expect.poll(async () => (await scrollbar()).fill).not.toBe(idle.fill);
            expect(idle.track - idle.inset * 2).toBe(3);
            expect(idle.width).toBe('auto');
            const scrollTop = await list.evaluate((element) => element.scrollTop);
            await page.mouse.wheel(0, 40);
            await expect
                .poll(() => list.evaluate((element) => element.scrollTop))
                .toBeGreaterThan(scrollTop);
            await page.mouse.move(0, 0);
            await popover.screenshot({
                path: testInfo.outputPath(`${panel}.png`),
                animations: 'disabled',
            });

            // A list that fits keeps the same row edges as its overflowing state.
            await list.evaluate((element) => {
                element.style.maxHeight = 'none';
                element.parentElement!.style.maxHeight = 'none';
            });
            const fitting = await list.evaluate((element) => {
                const panel = element.parentElement!.getBoundingClientRect();
                const row = element
                    .querySelector('[data-slot="list-row"]')!
                    .getBoundingClientRect();
                return {
                    overflow: element.scrollHeight - element.clientHeight,
                    left: row.left - panel.left,
                    right: panel.right - row.right,
                    width: row.width,
                };
            });
            expect(fitting.overflow).toBeLessThanOrEqual(1);
            expect.soft(Math.abs(fitting.left - fitting.right)).toBeLessThanOrEqual(1);
            expect.soft(fitting.width).toBeCloseTo(geometry.rowWidth, 0);
            await expectSearchAlignment();
            await popover.screenshot({
                path: testInfo.outputPath(`${panel}-fitting.png`),
                animations: 'disabled',
            });
        }
    });

    test(`user given code and links when reading then sees quiet card boundaries and spacing at ${width}px`, async ({
        page,
    }, testInfo) => {
        await page.setViewportSize({ width, height: 900 });
        await page.goto(
            '/iframe.html?id=views-searchview-main-window-showcase--everything&viewMode=story'
        );
        const code = page.locator('.markdown-code-block').first();
        await code.evaluate((element, windowWidth) => {
            const window = element.closest('section')?.querySelector<HTMLElement>(':scope > div');
            if (!window) throw new Error('The conversation window is missing.');
            window.style.width = `${windowWidth}px`;
        }, width);
        await code.scrollIntoViewIfNeeded();
        const appearance = await code.evaluate((element) => {
            const style = getComputedStyle(element);
            return {
                fill: style.backgroundColor,
                border: style.borderTopColor,
                borderWidth: parseFloat(style.borderTopWidth),
                canvas: getComputedStyle(element.closest('section')!.querySelector(':scope > div')!)
                    .backgroundColor,
                before: parseFloat(style.marginTop),
                after: parseFloat(style.marginBottom),
            };
        });
        expect.soft(appearance.fill).toBe('rgb(251, 251, 250)');
        expect.soft(appearance.canvas).toBe('rgb(247, 246, 242)');
        expect.soft(appearance.border).not.toBe(appearance.fill);
        expect.soft(appearance.border).not.toBe('rgba(0, 0, 0, 0)');
        expect.soft(appearance.borderWidth).toBeGreaterThan(0);
        expect.soft(appearance.before).toBeGreaterThanOrEqual(12);
        expect.soft(appearance.after).toBeGreaterThanOrEqual(12);
        const link = page.locator('.touchai-markdown a[href="https://example.com/design-system"]');
        await expect(link).toHaveText('设计系统文档');
        await expect(link.locator('xpath=..')).toHaveAttribute('data-slot', 'inline-link');
        await code.screenshot({ path: testInfo.outputPath('code.png'), animations: 'disabled' });

        const citation = page.locator('[data-slot="web-search-citation"]').first();
        await expect(citation.locator('a')).toHaveText('Design tokens — a practical guide');
        await page.evaluate(() => document.fonts.ready);
        for (const inline of [
            link.locator('xpath=..'),
            citation.locator('[data-slot="inline-link"]'),
        ]) {
            const alignment = await inline.evaluate((element) => {
                const anchor = element.querySelector('a')!;
                // A zero-height inline box exposes the first line's actual baseline,
                // independent of font ascenders and the surrounding line height.
                const baseline = document.createElement('span');
                baseline.style.cssText =
                    'display:inline-block;width:0;height:0;vertical-align:baseline';
                anchor.prepend(baseline);
                const icon = element.querySelector('.inline-link__icon')!.getBoundingClientRect();
                const offset = icon.bottom - baseline.getBoundingClientRect().top;
                baseline.remove();
                return { offset, fontSize: parseFloat(getComputedStyle(anchor).fontSize) };
            });
            expect.soft(alignment.offset).toBeGreaterThanOrEqual(0);
            expect.soft(alignment.offset).toBeLessThanOrEqual(alignment.fontSize * 0.15);
        }
        const linkAppearance = await link.evaluate((element) => {
            const style = getComputedStyle(element);
            return { color: style.color, background: style.backgroundColor, size: style.fontSize };
        });
        expect(
            await citation.locator('a').evaluate((element) => {
                const style = getComputedStyle(element);
                return {
                    color: style.color,
                    background: style.backgroundColor,
                    size: style.fontSize,
                };
            })
        ).toEqual(linkAppearance);
        expect(linkAppearance.background).toBe('rgba(0, 0, 0, 0)');
        await citation.locator('xpath=..').screenshot({
            path: testInfo.outputPath('citation.png'),
            animations: 'disabled',
        });
        await link.locator('xpath=../..').screenshot({
            path: testInfo.outputPath('ordinary-link.png'),
            animations: 'disabled',
        });
    });

    test(`user given a conversation at ${width}px sees a full-width bottom input while editing`, async ({
        page,
    }, testInfo) => {
        await page.setViewportSize({ width: width + 48, height: 850 });
        await page.goto(
            '/iframe.html?id=views-searchview-main-window-showcase--everything&viewMode=story'
        );
        const card = page.getByTestId('conversation-window-preview').locator(':scope > div');
        await card.evaluate((element, windowWidth) => {
            (element as HTMLElement).style.width = `${windowWidth}px`;
        }, width);
        const newChat = card.getByRole('button', { name: 'New session' });
        const keepVisible = card.getByRole('button', { name: 'Keep visible when unfocused' });
        const field = card.getByTestId('search-bar');
        const geometry = () =>
            field.evaluate((element) => {
                const bounds = element.getBoundingClientRect();
                const frame = element.closest('.search-view-container')!.getBoundingClientRect();
                const style = getComputedStyle(element);
                return {
                    left: bounds.left - frame.left,
                    right: frame.right - bounds.right,
                    bottom: frame.bottom - bounds.bottom,
                    height: bounds.height,
                    borders: ['Top', 'Right', 'Bottom', 'Left'].map((side) =>
                        parseFloat(style.getPropertyValue(`border-${side.toLowerCase()}-width`))
                    ),
                    radius: style.borderTopLeftRadius,
                    shadow: style.boxShadow,
                    fill: style.backgroundColor,
                };
            });
        const initial = await geometry();
        const cardBounds = (await card.boundingBox())!;
        const leftButton = (await newChat.boundingBox())!;
        const rightButton = (await keepVisible.boundingBox())!;
        const draft = (await field.locator('.tiptap').boundingBox())!;
        const model = (await field.locator('.logo-container').boundingBox())!;
        const logo = (await field.locator('.logo-container img').boundingBox())!;
        await page.evaluate(() => document.fonts.ready);
        await field.screenshot({
            path: testInfo.outputPath('composer-single-line.png'),
            animations: 'disabled',
        });
        expect(Math.abs(initial.left)).toBeLessThanOrEqual(1);
        expect(Math.abs(initial.right)).toBeLessThanOrEqual(1);
        expect(Math.abs(initial.bottom)).toBeLessThanOrEqual(1);
        expect(initial.borders[0]).toBeGreaterThan(0);
        expect(initial.borders.slice(1)).toEqual([0, 0, 0]);
        expect(initial.radius).toBe('0px');
        expect(initial.shadow).toBe(
            await page.evaluate(() => {
                const probe = document.createElement('span');
                probe.className = 'hairline-t';
                probe.style.cssText = 'position:absolute;visibility:hidden';
                document.body.appendChild(probe);
                const shadow = getComputedStyle(probe).boxShadow;
                probe.remove();
                return shadow;
            })
        );
        expect(initial.fill).toBe('rgb(247, 246, 242)');
        expect(logo.x - cardBounds.x).toBeGreaterThan(draft.x - logo.x - logo.width);
        expect(draft.x).toBeGreaterThan(model.x + model.width);
        expect(
            Math.abs(
                cardBounds.x +
                    cardBounds.width -
                    rightButton.x -
                    rightButton.width -
                    (leftButton.x - cardBounds.x)
            )
        ).toBeLessThanOrEqual(1);

        const editor = field.locator('.tiptap');
        await editor.fill('');
        await expect(editor).toBeFocused();
        expect((await geometry()).fill).toBe(initial.fill);
        await field.screenshot({
            path: testInfo.outputPath('composer-empty.png'),
            animations: 'disabled',
        });
        await editor.fill(
            Array.from({ length: 14 }, (_, index) => `Draft line ${index + 1}`).join('\n')
        );
        const multiline = await geometry();
        expect(multiline.height).toBeGreaterThan(initial.height);
        expect(Math.abs(multiline.left)).toBeLessThanOrEqual(1);
        expect(Math.abs(multiline.right)).toBeLessThanOrEqual(1);
        expect(Math.abs(multiline.bottom)).toBeLessThanOrEqual(1);
        expect(multiline.fill).toBe(initial.fill);
        const scrolling = await field.getByTestId('search-editor-host').evaluate((element) => {
            element.scrollTop = element.scrollHeight;
            return element.scrollTop > 0;
        });
        expect(scrolling).toBe(true);
        await field.screenshot({
            path: testInfo.outputPath('composer-multiline.png'),
            animations: 'disabled',
        });

        await expect(card.getByText('Plain text', { exact: true })).toBeVisible();
        await expect(card.getByText('TypeScript', { exact: true })).toBeVisible();
        await page.evaluate(() => document.fonts.ready);
        await newChat.locator('xpath=../..').screenshot({
            path: testInfo.outputPath('toolbar.png'),
            animations: 'disabled',
        });
    });
}
