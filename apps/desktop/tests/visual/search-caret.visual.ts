import { expect, test } from '@playwright/test';

test.setTimeout(60_000);

for (const width of [420, 750]) {
    for (const mode of ['launcher', 'conversation']) {
        test(`user given a ${width}px ${mode} when focusing and editing then sees the caret centred beside the model`, async ({
            page,
        }, testInfo) => {
            await page.setViewportSize({ width: width + 48, height: 850 });
            const story = mode === 'launcher' ? 'chinese-everything' : 'conversation';
            await page.goto(
                `/iframe.html?id=views-searchview-main-window-showcase--${story}&viewMode=story`
            );
            const field = page.getByTestId('search-bar').first();
            const editor = field.locator('.tiptap');
            await editor.waitFor({ state: 'visible' });
            await page.evaluate(() => document.fonts.ready);
            await field.evaluate((element, width) => {
                element.closest<HTMLElement>('.search-view-container')!.style.width = `${width}px`;
            }, width);

            for (const [state, draft] of [
                ['empty', ''],
                ['latin', 'Hello'],
                ['chinese', '你好'],
                ['mixed', '你好 TouchAI'],
                ['multiline', '第一行\nSecond line'],
                ['cleared', ''],
            ]) {
                await editor.fill(draft!);
                await editor.press('Control+Home');
                await expect(editor).toBeFocused();
                const geometry = await field.evaluate((element) => {
                    const selection = window.getSelection()!;
                    const range = selection.getRangeAt(0);
                    const rects = range.getClientRects();
                    // An empty editable paragraph exposes its native caret line through the BR.
                    const caret = rects.length
                        ? rects[0]!
                        : element.querySelector('.tiptap p br')!.getBoundingClientRect();
                    const logo = element
                        .querySelector('.logo-container img')!
                        .getBoundingClientRect();
                    const field = element.getBoundingClientRect();
                    return {
                        caretHeight: caret.height,
                        centreOffset: caret.top + caret.height / 2 - logo.top - logo.height / 2,
                        groupOffset: logo.top + logo.height / 2 - field.top - field.height / 2,
                    };
                });
                expect.soft(geometry.caretHeight, state).toBeGreaterThan(0);
                // The native caret moves with the text as its visible ink is centered.
                // Tolerance covers the renderer-dependent ink metrics of the prose and mono
                // stacks: the mono stack resolves to a different system face per renderer,
                // which moves the measured ink box by up to a pixel.
                expect.soft(Math.abs(geometry.centreOffset), state).toBeLessThanOrEqual(2.5);
                if (state !== 'multiline') {
                    expect.soft(Math.abs(geometry.groupOffset), state).toBeLessThanOrEqual(0.5);
                }
                if (state === 'empty' || state === 'mixed') {
                    await field.screenshot({
                        path: testInfo.outputPath(`${state}.png`),
                        animations: 'disabled',
                        caret: 'initial',
                    });
                }
            }
        });
    }
}
