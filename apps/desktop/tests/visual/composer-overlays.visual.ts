import { expect, type Locator, test } from '@playwright/test';

test.setTimeout(120_000);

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

test('user switching between composer panels sees the same lifted paper above a clean join with the input', async ({
    page,
}, testInfo) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const material = (element: Locator) =>
        element.evaluate((node) => {
            const style = getComputedStyle(node);
            return {
                colour: style.backgroundColor,
                blur: style.backdropFilter,
                border: style.borderTopColor,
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
    for (const mode of ['skills', 'files', 'approval', 'questions']) {
        if (mode !== 'skills') {
            await page.goto(
                `/iframe.html?id=views-searchview-compact-controls--${mode}&viewMode=story`
            );
        }
        if (mode === 'files') {
            await expect(editor).toContainText('@touchai-visual-fixture');
            await editor.press('Control+End');
        }
        const panel = page.locator('.composer-panel');
        await expect(panel).toBeVisible();
        await page.evaluate(() => document.fonts.ready);
        expect(await material(panel)).toEqual(expected);
        expect(await material(page.getByTestId('search-bar'))).toEqual(inputMaterial);
        const frame = page.getByTestId('compact-controls');
        const bounds = (await panel.boundingBox())!;
        const x = Math.round(bounds.x + bounds.width / 2);
        const strip = (y: number) => page.screenshot({ clip: { x, y, width: 32, height: 8 } });
        const above = Math.floor(bounds.y) - 8;
        const below = Math.ceil(bounds.y + bounds.height);
        const lifted = await strip(above);
        const join = await strip(below);
        await frame.screenshot({ path: testInfo.outputPath(`panel-${mode}.png`) });
        await frame.evaluate((node) => node.style.setProperty('--shadow-composer-panel', 'none'));
        expect
            .soft(lifted.equals(await strip(above)), `${mode}: visible shadow above the panel`)
            .toBe(false);
        expect.soft(join.equals(await strip(below)), `${mode}: no shadow on the input`).toBe(true);
    }
});

test('user given a pending approval without clicking can approve with Enter without the dialog taking focus', async ({
    page,
}) => {
    await page.goto('/iframe.html?id=views-searchview-compact-controls--approval&viewMode=story');
    const dialog = page.getByRole('alertdialog');
    await expect(dialog).toBeVisible({ timeout: 30_000 });
    await expect(dialog).not.toBeFocused();

    await page.keyboard.press('Enter');
    await expect(page.locator('output')).toHaveText('approved');
});

test('user given a pending approval can click the composer and keep typing a draft', async ({
    page,
}) => {
    await page.goto('/iframe.html?id=views-searchview-compact-controls--approval&viewMode=story');
    const editor = page.getByTestId('search-bar').locator('.tiptap');
    await expect(editor).toBeVisible({ timeout: 30_000 });

    await editor.click();
    await editor.pressSequentially('Draft stays editable');
    await expect(editor).toContainText('Draft stays editable');
});
