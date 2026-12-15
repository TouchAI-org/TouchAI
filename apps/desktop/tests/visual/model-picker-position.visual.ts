import { expect, test } from '@playwright/test';

for (const { width, height, scale, theme } of [
    { width: 1440, height: 900, scale: 1, theme: 'light' },
    { width: 960, height: 640, scale: 1.5, theme: 'light' },
    { width: 800, height: 540, scale: 2, theme: 'dark' },
]) {
    test(`user given a ${width}px ${theme} conversation at ${scale}x when maximizing and filtering models then sees the picker attached to the editor`, async ({
        browser,
    }, testInfo) => {
        const context = await browser.newContext({
            viewport: { width, height },
            deviceScaleFactor: scale,
            reducedMotion: 'reduce',
        });
        const page = await context.newPage();
        try {
            await page.goto(
                `/iframe.html?id=views-search-overlay-position--conversation&viewMode=story&globals=theme:${theme}`
            );
            await page.evaluate(() => document.fonts.ready);
            const maximize = page.getByTestId('maximize');
            await expect(maximize).toBeVisible({ timeout: 30_000 });
            await page.evaluate((theme) => {
                document.documentElement.dataset.theme = theme;
            }, theme);
            await expect(page.locator('html')).toHaveCSS('color-scheme', theme);
            const frame = page.getByTestId('overlay-window');
            const editor = page.getByTestId('editor-row');
            const picker = page.locator('[data-model-dropdown-popover]');
            const input = picker.locator('input');
            const floatingFrame = await frame.boundingBox();
            await maximize.click();
            await expect(maximize).toHaveAttribute('aria-pressed', 'true');
            await expect.poll(async () => (await frame.boundingBox())!.height).toBe(height);
            await page.getByTestId('model-trigger').click();
            await expect(picker).toBeVisible();

            async function expectAttached(allowBelow = false) {
                await expect
                    .poll(async () => {
                        const [row, popup] = await Promise.all([
                            editor.boundingBox(),
                            picker.boundingBox(),
                        ]);
                        const above = row!.y - popup!.y - popup!.height;
                        const below = popup!.y - row!.y - row!.height;
                        return Math.round(allowBelow ? Math.max(above, below) : above);
                    })
                    .toBe(5);
                const bounds = (await picker.boundingBox())!;
                expect(bounds.y).toBeGreaterThanOrEqual(8);
                expect(bounds.x).toBeGreaterThanOrEqual(8);
                expect(bounds.x + bounds.width).toBeLessThanOrEqual(width - 8);
            }

            await expectAttached();
            await page.screenshot({ path: testInfo.outputPath('maximized-model-picker.png') });
            const permission = picker.getByTestId('model-picker-permission-mode');
            await permission.click();
            const option = page.locator('[data-permission-mode="accept-edits"]');
            await expect(option).toBeVisible();
            await option.click({ timeout: 4000 });
            await expect(picker).toBeVisible();
            await permission.press('Enter');
            await expect(option).toHaveAttribute('aria-checked', 'true');
            await page.keyboard.press('Escape');
            await expect(option).toBeHidden();
            await expect(picker).toBeVisible();
            await input.fill('Gemini');
            await expect(picker.getByRole('navigation')).toBeHidden();
            expect((await picker.boundingBox())!.width).toBe(368);
            await expect(picker.locator('.model-dropdown-row')).toHaveCount(1);
            await expectAttached();
            await picker.locator('.model-dropdown-row').click();
            await expect(picker).toBeHidden();
            await expect(page.locator('output')).toHaveText('Gemini 3 Pro');

            await maximize.click();
            await expect(maximize).toHaveAttribute('aria-pressed', 'false');
            await expect.poll(() => frame.boundingBox()).toEqual(floatingFrame);
            await page.getByTestId('model-trigger').click();
            await expect(picker).toBeVisible();
            await expectAttached(true);
        } finally {
            await context.close();
        }
    });
}

test('user given a short screen when searching across providers then sees the picker resize continuously against the same editor edge', async ({
    page,
}) => {
    await page.setViewportSize({ width: 1138, height: 581 });
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.goto('/iframe.html?id=views-model-picker--compact&viewMode=story');
    const editor = page.getByTestId('editor-row');
    await expect(editor).toBeVisible({ timeout: 30_000 });
    const edge = (await editor.boundingBox())!.y - 5;
    const available = edge - 8;
    await editor.getByRole('button', { name: '切换模型选择' }).click();
    const picker = page.locator('[data-model-dropdown-popover]');
    await expect(picker).toBeVisible();
    await expect.poll(async () => (await picker.boundingBox())!.height).toBeCloseTo(available, 0);
    const frames = await picker.evaluate(async (element) => {
        const input = element.querySelector('input')!;
        const measure = () => {
            const { width, height, bottom } = element.getBoundingClientRect();
            return { width, height, bottom };
        };
        await Promise.allSettled(document.getAnimations().map((animation) => animation.finished));
        const samples = [measure()];
        input.value = 'GPT';
        input.dispatchEvent(new Event('input', { bubbles: true }));
        do {
            await new Promise(requestAnimationFrame);
            samples.push(measure());
        } while (element.getAnimations().length);
        return samples;
    });
    expect(frames[0]?.width).toBe(420);
    expect(frames.at(-1)?.width).toBe(368);
    expect(frames.at(-1)?.height).toBe(208);
    expect(
        frames.some(
            ({ width, height }) => width > 368 && width < 420 && height > 208 && height < available
        )
    ).toBe(true);
    expect(frames.every(({ bottom }) => Math.abs(bottom - edge) < 1)).toBe(true);
    await expect(picker.getByRole('navigation')).toBeHidden();
    await expect(picker.locator('[data-model-list]')).toContainText('GPT-5');
    const gaps = await picker.evaluate(async (element) => {
        const input = element.querySelector('input')!;
        input.value = '';
        input.dispatchEvent(new Event('input', { bubbles: true }));
        const samples = [];
        do {
            await new Promise(requestAnimationFrame);
            const rail = element.querySelector('nav')!.getBoundingClientRect();
            const header = element.querySelector('header')!.getBoundingClientRect();
            samples.push(header.left - rail.right);
        } while (element.getAnimations().length);
        return samples;
    });
    expect(gaps.every((gap) => Math.abs(gap) < 1)).toBe(true);
    await expect(picker.getByRole('navigation')).toBeVisible();
    await expect
        .poll(() => picker.boundingBox())
        .toMatchObject({ width: 420, height: available, y: 8 });
    const offsets = await picker.evaluate(async (element) => {
        const origin = element.querySelector('[data-provider-index="1"]')!;
        const destination = element.querySelector('[data-provider-index="2"]')!;
        const distance =
            destination.getBoundingClientRect().top - origin.getBoundingClientRect().top;
        const samples = [];
        element
            .querySelector('input')!
            .dispatchEvent(
                new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true })
            );
        do {
            await new Promise(requestAnimationFrame);
            const indicator = element.querySelector('[data-provider-selection]')!;
            samples.push(
                (indicator.getBoundingClientRect().top - origin.getBoundingClientRect().top) /
                    distance
            );
        } while (element.getAnimations({ subtree: true }).length);
        return samples;
    });
    expect(Math.min(...offsets)).toBeGreaterThanOrEqual(-0.02);
    expect(Math.max(...offsets)).toBeLessThanOrEqual(1.02);
    await page.keyboard.press('Shift+Tab');
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('End');
    for (let index = 0; index < 4; index++) await page.keyboard.press('ArrowDown');
    await expect(picker.getByRole('slider').last()).toBeFocused();
    await expect(picker.locator('[data-model-id]').last()).toBeInViewport({ ratio: 1 });
});
