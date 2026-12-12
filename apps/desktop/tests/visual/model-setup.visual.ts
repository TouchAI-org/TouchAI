import { expect, test } from '@playwright/test';

for (const width of [420, 750]) {
    test(`user given a ${width}px conversation when shown setup replies then sees bubble-sized titles and bounded cards`, async ({
        page,
    }, testInfo) => {
        await page.setViewportSize({ width, height: 1200 });
        await page.goto(
            '/iframe.html?id=conversation-assistantreplycard--model-setup&viewMode=story'
        );
        const cards = page.locator('[role="group"]');
        await expect(cards).toHaveCount(3);
        const bubbleFont = await page
            .locator('[data-bubble-type]')
            .evaluate((element) => getComputedStyle(element).fontSize);
        for (const card of await cards.all()) {
            const geometry = await card.evaluate((element) => {
                const bounds = element.getBoundingClientRect();
                const column = element.parentElement!;
                const columnStyle = getComputedStyle(column);
                const available =
                    column.clientWidth -
                    parseFloat(columnStyle.paddingLeft) -
                    parseFloat(columnStyle.paddingRight);
                return {
                    ratio: bounds.width / available,
                    overflow: element.scrollWidth > element.clientWidth,
                    buttonsContained: [...element.querySelectorAll('button')].every(
                        (button) =>
                            button.getBoundingClientRect().right <= bounds.right &&
                            button.getBoundingClientRect().left >= bounds.left
                    ),
                    buttonMetrics: [...element.querySelectorAll('button')].map((button) => ({
                        height: button.getBoundingClientRect().height,
                        fontSize: getComputedStyle(button).fontSize,
                    })),
                };
            });
            expect(geometry.ratio).toBeCloseTo(0.7, 2);
            expect(geometry.overflow).toBe(false);
            expect(geometry.buttonsContained).toBe(true);
            if (geometry.buttonMetrics.length > 1) {
                const [first, ...rest] = geometry.buttonMetrics;
                for (const sibling of rest) {
                    expect(Math.abs(sibling.height - first!.height)).toBeLessThanOrEqual(0.5);
                    expect(sibling.fontSize).toBe(first!.fontSize);
                }
            }
            await expect(card.locator('[data-reply-empty] > p').first()).toHaveCSS(
                'font-size',
                bubbleFont
            );
            await expect(card.locator('[data-reply-empty]')).toHaveCSS('padding-top', '40px');
            await expect(card.locator('[data-reply-empty]')).toHaveCSS('padding-bottom', '40px');
        }
        await page.screenshot({ path: testInfo.outputPath('model-setup.png'), fullPage: true });
    });
}

test('user prefers reduced motion when locating the default action then sees a steady focused button without blinking', async ({
    page,
}) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto(
        '/iframe.html?id=conversation-assistantreplycard--default-guide&viewMode=story'
    );
    await page.getByRole('button', { name: 'Locate default action' }).click();
    const button = page.locator('.settings-card button').first();
    await expect(button).toBeFocused();
    await expect(button).toHaveCSS('opacity', '1');
    expect(await button.evaluate((element) => element.getAnimations().length)).toBe(0);
});
