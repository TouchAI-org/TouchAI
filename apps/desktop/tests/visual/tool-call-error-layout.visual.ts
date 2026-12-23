import { expect, type Locator, test } from '@playwright/test';

const showcase =
    '/iframe.html?id=views-searchview-tool-call-error-layout--long-arguments&viewMode=story';

async function expectOutputBelowArguments(output: Locator, argumentsBlock: Locator) {
    await expect(output).toBeVisible();
    await expect(output).toHaveCSS('box-shadow', /inset/);

    const argumentsBottom = await argumentsBlock.evaluate(
        (element) => element.getBoundingClientRect().bottom
    );
    const outputTextTop = await output.evaluate((element) => {
        const range = document.createRange();
        range.selectNodeContents(element);
        return range.getBoundingClientRect().top;
    });

    expect(outputTextTop).toBeGreaterThanOrEqual(argumentsBottom + 12);
}

test('user given a failed tool call with long arguments when opening its details then sees the error after the command', async ({
    page,
}) => {
    await page.setViewportSize({ width: 798, height: 900 });
    await page.goto(showcase);
    await page.waitForSelector('#storybook-root > *', { state: 'attached' });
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

    await expectOutputBelowArguments(resultBlock, argumentsBlock);

    await page.goto(showcase + '&output=status');
    await page.waitForSelector('#storybook-root > *', { state: 'attached' });
    await page.evaluate(() => document.fonts.ready);

    const statusToggle = page.locator('.tool-panel__toggle').filter({ hasText: 'bash' });
    await expect(statusToggle).toHaveCount(1);
    await statusToggle.scrollIntoViewIfNeeded();
    await statusToggle.click();

    const statusPanel = statusToggle.locator('xpath=..');
    const statusArgumentsBlock = statusPanel.locator('.tool-call-terminal-args');
    const statusBlock = statusPanel.locator('.tool-call-terminal-status');
    await expect(statusBlock).toHaveText(/.+/);
    await expectOutputBelowArguments(statusBlock, statusArgumentsBlock);
});
