import { expect, test } from '@playwright/test';

test.setTimeout(60_000);

const showcase = '/iframe.html?id=views-searchview-main-window-showcase--everything&viewMode=story';

test('user watching a tool sees its title sweep until reduced motion is enabled', async ({
    page,
}) => {
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.goto(showcase);
    const title = page.getByText('run_command', { exact: true });
    await expect(title).toBeVisible({ timeout: 20_000 });
    await expect(title).toHaveCSS('animation-name', 't-text-shimmer');
    await expect(title).toHaveCSS('background-clip', 'text');
    await expect(page.getByText('read_file', { exact: true })).toHaveCSS('animation-name', 'none');
    await page.evaluate(() => document.fonts.ready);
    const bounds = await title.boundingBox();
    await page.evaluate(() => document.documentElement.setAttribute('data-reduced-motion', ''));
    await expect(title).toHaveCSS('animation-name', 'none');
    await expect(title).not.toHaveCSS('-webkit-text-fill-color', 'rgba(0, 0, 0, 0)');
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.evaluate(() => document.documentElement.removeAttribute('data-reduced-motion'));
    await expect(title).toHaveCSS('animation-name', 'none');
    await expect(title).not.toHaveCSS('-webkit-text-fill-color', 'rgba(0, 0, 0, 0)');
    expect(await title.boundingBox()).toEqual(bounds);
});

test('user given a short tool summary sees its duration follow the text', async ({ page }) => {
    await page.setViewportSize({ width: 750, height: 900 });
    await page.goto(showcase);
    await page.evaluate(() => document.fonts.ready);

    for (const selector of ['.tool-call-bash-wrapper', '.web-search-sources']) {
        const line = page.locator(`${selector} .tool-call-log-line`).first();
        await line.scrollIntoViewIfNeeded();
        const content = line.locator('.tool-call-log-content');
        await content.evaluate((element) => {
            element.textContent = 'short summary';
        });

        const layout = await line.evaluate((element) => {
            const summary = element.querySelector<HTMLElement>('.tool-call-log-content')!;
            const tail = element.querySelector<HTMLElement>('.tool-call-log-tail')!;
            const lineRect = element.getBoundingClientRect();
            const summaryRect = summary.getBoundingClientRect();
            const tailRect = tail.getBoundingClientRect();
            return {
                contentGrows: Number.parseFloat(getComputedStyle(summary).flexGrow) > 0,
                gap: tailRect.left - summaryRect.right,
                emptySpaceAfterTail: lineRect.right - tailRect.right,
            };
        });

        expect(layout.contentGrows).toBe(false);
        expect(layout.gap).toBeGreaterThanOrEqual(4);
        expect(layout.gap).toBeLessThanOrEqual(8);
        expect(layout.emptySpaceAfterTail).toBeGreaterThan(16);
    }
});

test('user reading a tool activity sees its icon centered on the text', async ({ page }) => {
    await page.goto(
        '/iframe.html?id=components-tool-activity-header--icon-and-summary&viewMode=story'
    );
    const line = page.locator('.tool-call-log-line');
    await expect(line).toBeVisible();
    await page.evaluate(() => document.fonts.ready);

    const layout = await line.evaluate((element) => {
        const icon = element.querySelector<SVGElement>('.tool-call-log-icon svg')!;
        const text = element.querySelector<HTMLElement>('.tool-call-log-content')!;
        const textRange = document.createRange();
        textRange.selectNodeContents(text);

        const iconRect = icon.getBoundingClientRect();
        const textRect = textRange.getBoundingClientRect();
        return {
            iconCenter: iconRect.top + iconRect.height / 2,
            textCenter: textRect.top + textRect.height / 2,
        };
    });

    expect(Math.abs(layout.iconCenter - layout.textCenter)).toBeLessThanOrEqual(1);
});

test('user given a long search summary sees the engine and duration stay visible', async ({
    page,
}) => {
    await page.setViewportSize({ width: 468, height: 900 });
    await page.goto(showcase);
    const card = page.getByTestId('conversation-window-preview').locator(':scope > div');
    await card.evaluate((element) => {
        element.style.width = '420px';
    });

    const line = card.locator('.web-search-sources .tool-call-log-line');
    await line.scrollIntoViewIfNeeded();
    const content = line.locator('.tool-call-log-content');
    await content.evaluate((element) => {
        element.textContent = ` ${'A deliberately long search summary '.repeat(20)}`;
    });

    const layout = await line.evaluate((element) => {
        const summary = element.querySelector<HTMLElement>('.tool-call-log-content')!;
        const tail = element.querySelector<HTMLElement>('.tool-call-log-tail')!;
        const engine = element.querySelector<HTMLElement>('.web-search-sources__engine')!;
        const duration = element.querySelector<HTMLElement>('.tool-call-log-duration')!;
        const lineRect = element.getBoundingClientRect();
        const summaryRect = summary.getBoundingClientRect();
        const tailRect = tail.getBoundingClientRect();
        const engineRect = engine.getBoundingClientRect();
        const durationRect = duration.getBoundingClientRect();
        return {
            summaryClipped: summary.scrollWidth > summary.clientWidth,
            summaryTextOverflow: getComputedStyle(summary).textOverflow,
            engineVisible: engineRect.width > 0,
            durationVisible: durationRect.width > 0,
            summaryEndsBeforeTail: summaryRect.right <= tailRect.left + 0.5,
            tailInsideLine: tailRect.right <= lineRect.right + 0.5,
            engineInsideLine: engineRect.right <= lineRect.right + 0.5,
            durationInsideLine: durationRect.right <= lineRect.right + 0.5,
        };
    });

    expect(layout).toEqual({
        summaryClipped: true,
        summaryTextOverflow: 'ellipsis',
        engineVisible: true,
        durationVisible: true,
        summaryEndsBeforeTail: true,
        tailInsideLine: true,
        engineInsideLine: true,
        durationInsideLine: true,
    });
});

for (const width of [420, 750]) {
    test(`user given a ${width}px conversation preview when editing then keeps the input flush to the window`, async ({
        page,
    }, testInfo) => {
        await page.setViewportSize({ width: width + 48, height: 708 });
        const story = width === 420 ? 'narrow-conversation' : 'conversation';
        await page.goto(
            `/iframe.html?id=views-searchview-main-window-showcase--${story}&viewMode=story`
        );
        const card = page
            .getByTestId('conversation-window-preview')
            .locator('.search-view-container');
        const input = card.getByTestId('search-bar');
        await expect(input.locator('.tiptap')).toBeVisible({ timeout: 30_000 });
        await page.evaluate(() => document.fonts.ready);
        await expect(input.getByRole('img', { name: 'Claude Sonnet 4.5' })).toBeVisible();
        const checkEdges = async () => {
            const frame = (await card.boundingBox())!;
            const field = (await input.boundingBox())!;
            expect(Math.abs(field.x - frame.x)).toBeLessThanOrEqual(1);
            expect(Math.abs(field.width - frame.width)).toBeLessThanOrEqual(1);
            expect(Math.abs(field.y + field.height - frame.y - frame.height)).toBeLessThanOrEqual(
                1
            );
        };
        await checkEdges();
        await page.evaluate(() => document.fonts.ready);
        await input.screenshot({
            path: testInfo.outputPath('composer-empty.png'),
            animations: 'disabled',
        });
        const editor = input.locator('.tiptap');
        await editor.fill('帮我整理这份设计说明，保持代码和公式原样。');
        await checkEdges();
        await card.locator('.markdown-code-block').first().scrollIntoViewIfNeeded();
        await page.screenshot({
            path: testInfo.outputPath(`conversation-${width}.png`),
            animations: 'disabled',
        });
        const lines = Array.from({ length: 8 }, (_, index) => `Draft line ${index + 1}`);
        await editor.fill(lines.slice(0, 7).join('\n'));
        const editorHost = input.getByTestId('search-editor-host');
        expect(
            await editorHost.evaluate((element) => element.scrollHeight <= element.clientHeight)
        ).toBe(true);
        await editor.fill(lines.join('\n'));
        await checkEdges();
        const scrolled = await editorHost.evaluate((element) => {
            element.scrollTop = element.scrollHeight;
            return element.scrollTop > 0;
        });
        expect(scrolled).toBe(true);
    });

    test(`user given a code block at ${width}px when reading its header then sees equally sized aligned icons`, async ({
        page,
    }, testInfo) => {
        await page.setViewportSize({ width: width + 48, height: 900 });
        await page.goto(showcase);
        const card = page.getByTestId('conversation-window-preview').locator(':scope > div');
        await card.evaluate((element, width) => {
            element.style.width = `${width}px`;
        }, width);
        const code = card.locator('.markdown-code-block').first();
        await code.scrollIntoViewIfNeeded();
        await page.evaluate(() => document.fonts.ready);
        const icons = await code.locator('.code-block__header svg').evaluateAll((elements) =>
            elements.map((element) => {
                const rect = element.getBoundingClientRect();
                return {
                    width: rect.width,
                    height: rect.height,
                    center: rect.top + rect.height / 2,
                };
            })
        );
        expect(icons).toHaveLength(3);
        for (const icon of icons.slice(1)) {
            expect.soft(Math.abs(icon.width - icons[0]!.width)).toBeLessThanOrEqual(0.5);
            expect.soft(Math.abs(icon.height - icons[0]!.height)).toBeLessThanOrEqual(0.5);
            expect.soft(Math.abs(icon.center - icons[0]!.center)).toBeLessThanOrEqual(0.5);
        }
        await code.screenshot({
            path: testInfo.outputPath('code-header.png'),
            animations: 'disabled',
        });
    });

    test(`user reading numbered code at ${width}px sees line numbers under the language icon and code under its label`, async ({
        page,
    }, testInfo) => {
        await page.setViewportSize({ width, height: 900 });
        await page.goto('/iframe.html?id=primitives-scrollbars--all-surfaces&viewMode=story');
        for (const [example, numbers] of [
            ['short-code', [1, 2]],
            ['long-code', [1, 10, 120]],
        ] as const) {
            const block = page.getByTestId(example);
            await block.scrollIntoViewIfNeeded();
            if (example === 'long-code') {
                await block.getByRole('button', { name: 'Show more' }).click();
            }
            const icon = block.locator('.code-block__language-icon svg');
            await expect(icon).toBeVisible();
            await page.evaluate(() => document.fonts.ready);
            const bounds = (await icon.boundingBox())!;
            const label = (await block.locator('.code-block__language').boundingBox())!;
            for (const number of numbers) {
                const text = block.locator(
                    `[data-column-number="${number}"] [data-line-number-content]`
                );
                await expect(text).toHaveText(String(number));
                const center = await text.evaluate((element) => {
                    const range = document.createRange();
                    range.selectNodeContents(element);
                    const rect = range.getBoundingClientRect();
                    return rect.left + rect.width / 2;
                });
                const iconCenter = bounds.x + bounds.width / 2;
                expect.soft(Math.abs(center - iconCenter)).toBeLessThanOrEqual(1);
            }
            const firstLine = block.locator('pre[data-file] [data-line]').first();
            const codeStart = await firstLine.evaluate((line) => {
                const range = document.createRange();
                range.selectNodeContents(line);
                return range.getBoundingClientRect().left;
            });
            expect.soft(Math.abs(codeStart - label.x)).toBeLessThanOrEqual(1);
            if (example === 'short-code') {
                await block.screenshot({ path: testInfo.outputPath(`powershell-${width}.png`) });
            }
        }
    });

    test(`user reading numbered code at ${width}px while highlighting loads sees fallback line numbers clear of the code`, async ({
        page,
    }) => {
        await page.setViewportSize({ width, height: 900 });
        let releaseHighlighting!: () => void;
        const highlighting = new Promise<void>((resolve) => {
            releaseHighlighting = resolve;
        });
        let interceptedHighlighterRequests = 0;
        await page.route(
            (url) =>
                /\/(?:shiki|engine-(?:oniguruma|javascript)|langs(?:-bundle-full)?|themes|one-light)-[^/]+\.m?js$/i.test(
                    url.pathname
                ) || /\/themes\/one-light\.m?js$/i.test(url.pathname),
            async (route) => {
                interceptedHighlighterRequests += 1;
                await highlighting;
                await route.continue().catch(() => {});
            }
        );

        try {
            await page.goto('/iframe.html?id=primitives-scrollbars--all-surfaces&viewMode=story');
            await expect
                .poll(() => interceptedHighlighterRequests, {
                    message: 'expected the fallback to hold a syntax-highlighting asset',
                    timeout: 30_000,
                })
                .toBeGreaterThan(0);
            for (const [example, lineCount] of [
                ['short-code', 2],
                ['long-code', 120],
            ] as const) {
                const block = page.getByTestId(example);
                await block.scrollIntoViewIfNeeded();
                await expect(block.locator('pre.code-pre-fallback')).toBeVisible({
                    timeout: 30_000,
                });
                const icon = block.locator('.code-block__language-icon svg');
                await expect(icon).toBeVisible();
                await page.evaluate(() => document.fonts.ready);
                const layout = await block.evaluate((element) => {
                    const fallback = element.querySelector<HTMLElement>('pre.code-pre-fallback')!;
                    const iconElement = element.querySelector<SVGElement>(
                        '.code-block__language-icon svg'
                    )!;
                    const label = element.querySelector<HTMLElement>('.code-block__language')!;
                    const numbersText = fallback.querySelector<HTMLElement>(
                        '.markstream-pre__line-numbers-text'
                    )!;
                    const numbersNode = numbersText.firstChild!;
                    const numbersValue = numbersNode.textContent ?? '';
                    const lineStarts = [0];
                    for (let index = 0; index < numbersValue.length; index += 1) {
                        if (numbersValue[index] === '\n') lineStarts.push(index + 1);
                    }
                    const lineCount = numbersValue.split('\n').length;
                    const sampledLineCenters = [
                        ...new Set([1, Math.min(10, lineCount), lineCount]),
                    ].map((lineNumber) => {
                        const start = lineStarts[lineNumber - 1]!;
                        const end =
                            lineNumber < lineStarts.length
                                ? lineStarts[lineNumber]! - 1
                                : numbersValue.length;
                        const range = document.createRange();
                        range.setStart(numbersNode, start);
                        range.setEnd(numbersNode, end);
                        const rect = range.getBoundingClientRect();
                        return rect.left + rect.width / 2;
                    });
                    const code = fallback.querySelector<HTMLElement>('code.markstream-pre__code')!;
                    const iconRect = iconElement.getBoundingClientRect();
                    const labelRect = label.getBoundingClientRect();
                    const numbersRect = numbersText.getBoundingClientRect();
                    const codeRange = document.createRange();
                    codeRange.setStart(code.firstChild!, 0);
                    codeRange.setEnd(code.firstChild!, 1);
                    return {
                        iconCenter: iconRect.left + iconRect.width / 2,
                        labelStart: labelRect.left,
                        numbersCenter: numbersRect.left + numbersRect.width / 2,
                        numbersRight: numbersRect.right,
                        codeStart: codeRange.getBoundingClientRect().left,
                        lineCount,
                        sampledLineCenters,
                    };
                });

                expect(layout.lineCount).toBe(lineCount);
                expect
                    .soft(Math.abs(layout.numbersCenter - layout.iconCenter))
                    .toBeLessThanOrEqual(1);
                for (const lineCenter of layout.sampledLineCenters) {
                    expect.soft(Math.abs(lineCenter - layout.iconCenter)).toBeLessThanOrEqual(1);
                }
                expect.soft(Math.abs(layout.codeStart - layout.labelStart)).toBeLessThanOrEqual(1);
                expect.soft(layout.codeStart - layout.numbersRight).toBeGreaterThanOrEqual(4);
            }
        } finally {
            releaseHighlighting();
        }
    });

    test(`user given inline formulas at ${width}px when reading mixed text then shares the surrounding text baseline`, async ({
        page,
    }, testInfo) => {
        await page.setViewportSize({ width: width + 48, height: 900 });
        await page.goto(showcase);
        const card = page.getByTestId('conversation-window-preview').locator(':scope > div');
        await card.evaluate((element, width) => {
            element.style.width = `${width}px`;
        }, width);
        const formulas = card.locator('[data-markstream-math="inline"]');
        await expect(formulas).toHaveCount(4);
        for (const formula of await formulas.all()) {
            await formula.scrollIntoViewIfNeeded();
            await expect(formula.locator('.katex-html')).toBeVisible();
            await page.evaluate(() => document.fonts.ready);
            const offset = await formula.evaluate((element) => {
                const probe = () => {
                    const span = document.createElement('span');
                    span.style.cssText =
                        'display:inline-block;width:0;height:0;vertical-align:baseline';
                    return span;
                };
                const prose = probe();
                const math = probe();
                element.after(prose);
                element.querySelector('.katex-base')!.append(math);
                const delta = math.getBoundingClientRect().top - prose.getBoundingClientRect().top;
                prose.remove();
                math.remove();
                return delta;
            });
            expect.soft(Math.abs(offset)).toBeLessThanOrEqual(0.5);
        }
        await formulas
            .first()
            .locator('xpath=..')
            .screenshot({ path: testInfo.outputPath('inline-math.png'), animations: 'disabled' });
        await expect(card.locator('.katex-display')).toBeVisible();
    });
}

test('user given the search preview when choosing a model then sees it in the editable input without losing the draft', async ({
    page,
}, testInfo) => {
    await page.goto(showcase);
    const input = page.getByTestId('search-bar').first();
    await input.screenshot({
        path: testInfo.outputPath('search-input.png'),
        animations: 'disabled',
    });
    await expect(input.getByRole('img', { name: 'Claude Sonnet 4.5' })).toBeVisible();
    const editor = input.locator('.tiptap');
    await editor.fill('整理这份设计说明');
    await input.locator('.logo-container').click();
    const picker = page.locator('[data-search-overlay-host="true"]');
    await expect(picker).toBeVisible();
    await picker.locator('input').fill('GPT');
    await picker.getByText('GPT-5', { exact: true }).click();
    await expect(input.getByRole('img', { name: 'GPT-5' })).toBeVisible();
    await expect(editor).toContainText('GPT-5');
    await expect(editor).toContainText('整理这份设计说明');
    await input.screenshot({
        path: testInfo.outputPath('search-input-selected.png'),
        animations: 'disabled',
    });
});

for (const activation of ['Enter', 'Space']) {
    test(`user given a draft when opening the model menu with ${activation} then can choose a model and keep writing`, async ({
        page,
    }) => {
        await page.goto(showcase);
        const input = page.getByTestId('search-bar').first();
        const editor = input.locator('.tiptap');
        await editor.fill('Keep this draft');
        const toggle = input.getByRole('button', { name: 'Toggle model picker' });
        await expect(toggle).toBeVisible();
        await editor.press('Shift+Tab');
        await expect(toggle).toBeFocused();
        await toggle.press(activation);
        const picker = page.locator('[data-search-overlay-host="true"]');
        await expect(picker).toBeVisible();
        await expect(picker.locator('input')).toBeFocused();
        await page.keyboard.type('GPT');
        await expect(picker.getByText('GPT-5', { exact: true })).toBeVisible();
        await page.keyboard.press('Enter');
        await expect(picker).toHaveCount(0);
        await expect(editor).toBeFocused();
        await expect(editor).toContainText('Keep this draft');
        await expect(input.getByRole('img', { name: 'GPT-5' })).toBeVisible();
        await editor.press('End');
        await editor.pressSequentially('!');
        await expect(editor).toContainText('Keep this draft!');
    });
}

test('user given file and skill search previews when selecting a result then inserts it into the live input', async ({
    page,
}, testInfo) => {
    await page.goto(showcase);
    const fileSection = page
        .locator('section')
        .filter({ has: page.getByText('主窗口 · 输入框上方的文件小面板', { exact: true }) });
    const filePicker = fileSection.getByTestId('quick-search-panel');
    const composer = fileSection.getByTestId('search-bar');
    await composer.locator('.tiptap').click();
    await composer.locator('.tiptap').press('End');
    await expect(filePicker.getByText('Design tokens', { exact: true })).toBeVisible();
    const pickerBounds = (await filePicker.boundingBox())!;
    const composerBounds = (await composer.boundingBox())!;
    expect(Math.abs(pickerBounds.y + pickerBounds.height - composerBounds.y)).toBeLessThanOrEqual(
        1
    );
    expect(Math.abs(pickerBounds.width - composerBounds.width * 0.8)).toBeLessThanOrEqual(1);
    expect(
        Math.abs(
            pickerBounds.x + pickerBounds.width / 2 - composerBounds.x - composerBounds.width / 2
        )
    ).toBeLessThanOrEqual(1);
    await fileSection.screenshot({
        path: testInfo.outputPath('file-picker.png'),
        animations: 'disabled',
    });
    await filePicker.getByText('Design tokens', { exact: true }).click();
    await expect(composer.locator('[data-attachment-tag]')).toContainText('Design tokens');
    await expect(filePicker).toHaveCount(0);

    const skillSection = page
        .locator('section')
        .filter({ has: page.getByText('主窗口 · 输入框上方的技能小面板', { exact: true }) });
    const skillPicker = skillSection.getByTestId('skill-picker-panel');
    await skillSection.locator('.tiptap').click();
    await skillSection.locator('.tiptap').press('End');
    await expect(skillPicker.getByText('design-review', { exact: true })).toBeVisible();
    await skillSection.screenshot({
        path: testInfo.outputPath('skill-picker.png'),
        animations: 'disabled',
    });
    await skillPicker.getByText('design-review', { exact: true }).click();
    await expect(skillSection.getByTestId('search-bar').locator('[data-skill-tag]')).toContainText(
        'design-review'
    );
    await expect(skillPicker).toHaveCount(0);
});
