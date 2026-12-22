import { expect, test } from '@playwright/test';

const showcase =
    '/iframe.html?id=views-searchview-tool-call-error-layout--long-arguments&viewMode=story';

test('user given a failed tool call with long arguments when opening its details then sees the error after the command', async ({
    page,
}) => {
    await page.setViewportSize({ width: 798, height: 900 });
    await page.goto(showcase);
    await page.evaluate(() => document.fonts.ready);

    const toggle = page.locator('.tool-panel__toggle').filter({ hasText: 'bash' });
    await expect(toggle).toHaveCount(1);
    await toggle.scrollIntoViewIfNeeded();
    await toggle.click();

    const panel = toggle.locator('xpath=..');
    const argumentsBlock = panel.locator('.tool-call-terminal-args');
    const resultBlock = panel.locator('.tool-call-terminal-output');
    await expect(resultBlock).toHaveText('未找到工具：bash');
    await expect(argumentsBlock).toHaveCSS('overflow-y', 'auto');
    expect(
        await argumentsBlock.evaluate((element) => element.scrollHeight > element.clientHeight)
    ).toBe(true);

    const argumentsBounds = (await argumentsBlock.boundingBox())!;
    const resultTextTop = await resultBlock.evaluate((element) => {
        const range = document.createRange();
        range.selectNodeContents(element);
        return range.getBoundingClientRect().top;
    });
    expect(resultTextTop).toBeGreaterThanOrEqual(argumentsBounds.y + argumentsBounds.height + 12);
});
