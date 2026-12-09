import { expect, test } from '@playwright/test';

test.setTimeout(60_000);

for (const width of [420, 750]) {
    test(`user given a ${width}px composer when choosing a model then sees a filled tag aligned with the logo and can remove it without losing the draft`, async ({
        page,
    }, testInfo) => {
        await page.setViewportSize({ width: width + 48, height: 1000 });
        const story = width === 420 ? 'narrow-conversation' : 'conversation';
        await page.goto(
            `/iframe.html?id=views-searchview-main-window-showcase--${story}&viewMode=story`
        );
        const input = page.getByTestId('search-bar');
        const editor = input.locator('.tiptap');
        await editor.fill('Keep this draft');
        await input.getByRole('button', { name: '切换模型选择' }).click();
        await page
            .locator('[data-search-overlay-host="true"]')
            .getByText('DeepSeek V3', { exact: true })
            .click();
        const tag = input.locator('[data-model-tag]');
        await expect(tag).toContainText('DeepSeek V3');
        await page.evaluate(() => document.fonts.ready);

        const geometry = await input.evaluate((element) => {
            const tag = element.querySelector('[data-model-tag]')!;
            const surface = tag.querySelector('[data-slot="badge"]') ?? tag;
            const logo = element.querySelector('.logo-container img')!;
            const close = tag.querySelector('button')!;
            const glyph = close.querySelector('svg')!;
            const label = tag.querySelector('[translate="no"]')!;
            const center = (node: Element) => {
                const rect = node.getBoundingClientRect();
                return rect.top + rect.height / 2;
            };
            return {
                labelFont: getComputedStyle(label).fontFamily,
                labelLineHeight: parseFloat(getComputedStyle(label).lineHeight),
                labelFontSize: parseFloat(getComputedStyle(label).fontSize),
                background: getComputedStyle(surface).backgroundColor,
                canvas: getComputedStyle(element).backgroundColor,
                logoOffset: center(surface) - center(logo),
                rowOffset: center(logo) - center(element),
                closeOffset: center(close) - center(surface),
                glyphOffset: center(glyph) - center(surface),
                closeSideSpacing: (() => {
                    const buttonRect = close.getBoundingClientRect();
                    const labelRect = label.getBoundingClientRect();
                    const surfaceRect = surface.getBoundingClientRect();
                    return (
                        buttonRect.left - labelRect.right - (surfaceRect.right - buttonRect.right)
                    );
                })(),
                glyphHorizontalOffset: (() => {
                    const buttonRect = close.getBoundingClientRect();
                    const glyphRect = glyph.getBoundingClientRect();
                    return (
                        glyphRect.left +
                        glyphRect.width / 2 -
                        buttonRect.left -
                        buttonRect.width / 2
                    );
                })(),
                editorOverflow:
                    element.querySelector('.tiptap')!.scrollWidth >
                    element.querySelector('.tiptap')!.clientWidth,
            };
        });
        expect(geometry.background).toBe('rgb(239, 238, 233)');
        expect(geometry.labelFont).toContain('TouchAI Source Han Serif SC');
        expect(geometry.labelLineHeight).toBeGreaterThanOrEqual(geometry.labelFontSize * 1.5);
        expect(geometry.background).not.toBe(geometry.canvas);
        expect(Math.abs(geometry.logoOffset)).toBeLessThanOrEqual(0.5);
        expect(Math.abs(geometry.rowOffset)).toBeLessThanOrEqual(0.5);
        expect(Math.abs(geometry.closeOffset)).toBeLessThanOrEqual(0.5);
        expect(Math.abs(geometry.glyphOffset)).toBeLessThanOrEqual(1);
        expect(Math.abs(geometry.closeSideSpacing)).toBeLessThanOrEqual(0.5);
        expect(Math.abs(geometry.glyphHorizontalOffset)).toBeLessThanOrEqual(0.5);
        expect(geometry.editorOverflow).toBe(false);
        await input.screenshot({ path: testInfo.outputPath('model-tag.png') });

        const remove = tag.getByRole('button', { name: '移除模型 DeepSeek V3' });
        await page.clock.install();
        for (const target of [tag.getByText('DeepSeek V3', { exact: true }), remove]) {
            await target.hover();
            await page.clock.runFor(650);
            await expect(page.getByRole('tooltip')).toHaveCount(0);
        }
        await remove.focus();
        await remove.press('Enter');
        await expect(tag).toHaveCount(0);
        await expect(editor).toHaveText('Keep this draft');
    });
}
