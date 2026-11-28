import { expect, type Locator, test } from '@playwright/test';

test.setTimeout(60_000);

for (const width of [420, 750]) {
    for (const kind of ['approval', 'questions']) {
        test(`user given a ${width}px conversation when ${kind} opens and closes then its messages and input stay in place`, async ({
            page,
        }, testInfo) => {
            await page.setViewportSize({ width: width + 48, height: 800 });
            await page.goto(
                `/iframe.html?id=views-searchview-conversation-layout--${kind}&viewMode=story&args=width:${width}`
            );
            const conversation = page.getByTestId('conversation-panel-host');
            const input = page.getByTestId('search-bar');
            await expect(input.locator('.tiptap')).toBeVisible({ timeout: 30_000 });
            await page.evaluate(() => document.fonts.ready);
            const before = {
                conversation: await conversation.boundingBox(),
                input: await input.boundingBox(),
            };
            await page.getByRole('button', { name: '显示请求' }).click();
            const panel = page.getByTestId('ask-user-panel');
            await expect(panel).toBeVisible();
            if (kind === 'approval') {
                await expect(panel.getByRole('button', { name: '允许' })).toBeEnabled();
            } else {
                await expect(panel.getByRole('radio', { name: /提炼要点/ })).toBeVisible();
            }
            await page.getByTestId('conversation-layout').screenshot({
                path: testInfo.outputPath(`${kind}-${width}.png`),
            });
            expect(await conversation.boundingBox()).toEqual(before.conversation);
            expect(await input.boundingBox()).toEqual(before.input);
            const bounds = (await panel.boundingBox())!;
            const windowBounds = (await page.getByTestId('conversation-layout').boundingBox())!;
            expect(bounds.height).toBeLessThan(windowBounds.height * 0.75);
            const editor = before.input!;
            expect(bounds.y).toBeLessThan(before.conversation!.y + before.conversation!.height);
            expect(bounds.y + bounds.height).toBeGreaterThanOrEqual(editor.y);
            expect(bounds.y + bounds.height).toBeLessThanOrEqual(editor.y + 1);
            await page.keyboard.press('Escape');
            await expect(panel).toBeHidden();
            expect(await conversation.boundingBox()).toEqual(before.conversation);
            expect(await input.boundingBox()).toEqual(before.input);
        });
    }
}

test('user given a skill picker when reviewing approval or questions then sees the same paper material and backdrop blur', async ({
    page,
}) => {
    const material = (element: Locator) =>
        element.evaluate((node) => {
            const style = getComputedStyle(node);
            return {
                colour: style.backgroundColor,
                blur: style.backdropFilter,
                border: style.borderTopColor,
                shadow: style.boxShadow,
            };
        });
    await page.goto('/iframe.html?id=views-searchview-compact-controls--skills&viewMode=story');
    const editor = page.getByTestId('search-bar').locator('.tiptap');
    await expect(editor).toHaveText('/', { timeout: 30_000 });
    await editor.press('Control+End');
    const skills = page.locator('[data-slot="result-panel"]');
    await expect(skills).toBeVisible({ timeout: 30_000 });
    const expected = await material(skills);
    const inputMaterial = await material(page.getByTestId('search-bar'));
    expect(expected.blur).not.toBe('none');
    expect(expected.shadow).toBe('none');
    for (const mode of ['approval', 'questions']) {
        await page.goto(
            `/iframe.html?id=views-searchview-compact-controls--${mode}&viewMode=story`
        );
        const panel = page.locator('.composer-panel');
        await expect(panel).toBeVisible();
        expect(await material(panel)).toEqual(expected);
        expect(await material(page.getByTestId('search-bar'))).toEqual(inputMaterial);
    }
});
