import { expect, test } from '@playwright/test';

test.setTimeout(90_000);
const transparentThumb = /(?:\/ 0\)|rgba\([^)]*, 0\))$/;

for (const width of [420, 750]) {
    test(`user follows a ${width}px live thought without a flashing scrollbar and can revisit it`, async ({
        page,
    }) => {
        await page.setViewportSize({ width, height: 700 });
        await page.emulateMedia({ reducedMotion: 'reduce' });
        await page.goto(
            '/iframe.html?id=views-searchview-conversation-layout--live-reasoning&viewMode=story'
        );
        const trace = page.locator('.reasoning-content');
        const button = page.locator('.reasoning-trigger');
        const append = page.getByRole('button', { name: 'Append paragraphs' });
        await expect(button).toBeVisible({ timeout: 30_000 });
        const remaining = () =>
            trace.evaluate((el) => el.scrollHeight - el.clientHeight - el.scrollTop);
        const top = () => trace.evaluate((el) => el.scrollTop);
        const thumb = () =>
            trace.evaluate(
                (el) => getComputedStyle(el, '::-webkit-scrollbar-thumb').backgroundColor
            );
        await expect(trace.getByText(/^Thought 18:/)).toBeAttached();
        await expect.poll(top).toBeGreaterThan(0);
        await expect.poll(thumb).toMatch(transparentThumb);
        const appendButton = await append.elementHandle();
        for (const last of [36, 54]) {
            const paint = await trace.evaluate(
                (el, control) =>
                    new Promise<string>((resolve) => {
                        el.addEventListener(
                            'scroll',
                            () => {
                                requestAnimationFrame(() => {
                                    requestAnimationFrame(() => {
                                        resolve(
                                            getComputedStyle(el, '::-webkit-scrollbar-thumb')
                                                .backgroundColor
                                        );
                                    });
                                });
                            },
                            { once: true }
                        );
                        if (!(control instanceof HTMLButtonElement)) {
                            throw new Error('Expected the story append button');
                        }
                        control.click();
                    }),
                appendButton
            );
            await expect(trace.getByText(new RegExp(`^Thought ${last}:`))).toBeAttached();
            await expect.poll(remaining).toBeLessThanOrEqual(1);
            expect(paint).toMatch(transparentThumb);
        }
        await page.getByRole('button', { name: 'Finish' }).click();
        await expect(button).toHaveAttribute('aria-expanded', 'false');
        await button.click();
        await expect(trace.getByText(/^Thought 54:/)).toBeAttached();
        await expect.poll(top).toBe(0);
        await trace.hover();
        await expect.poll(thumb).not.toMatch(transparentThumb);
        await page.mouse.wheel(0, 180);
        await expect.poll(top).toBeGreaterThan(0);
        const readAt = await top();
        await button.click();
        await button.click();
        await expect.poll(top).toBe(readAt);
    });

    test(`user scrolling up through a ${width}px live thought keeps their place until returning to the end`, async ({
        page,
    }) => {
        await page.setViewportSize({ width, height: 700 });
        await page.goto(
            '/iframe.html?id=views-searchview-conversation-layout--live-reasoning&viewMode=story'
        );
        const trace = page.locator('.reasoning-content');
        await expect(trace).toBeVisible({ timeout: 30_000 });
        const top = () => trace.evaluate((el) => el.scrollTop);
        const remaining = () =>
            trace.evaluate((el) => el.scrollHeight - el.clientHeight - el.scrollTop);
        await expect.poll(top).toBeGreaterThan(100);
        await trace.hover();
        await page.mouse.wheel(0, -140);
        await expect.poll(remaining).toBeGreaterThan(100);
        const bookmark = await top();
        await page.getByRole('button', { name: 'Append paragraphs' }).click();
        await expect(trace.getByText(/^Thought 36:/)).toBeAttached();
        expect(await top()).toBe(bookmark);
        await trace.hover();
        await page.mouse.wheel(0, 2000);
        await expect.poll(remaining).toBeLessThanOrEqual(1);
        await page.getByRole('button', { name: 'Append paragraphs' }).click();
        await expect(trace.getByText(/^Thought 54:/)).toBeAttached();
        await expect.poll(remaining).toBeLessThanOrEqual(1);
    });

    test(`user browsing skill and file results at ${width}px sees equal insets even when the list scrolls`, async ({
        page,
    }, testInfo) => {
        await page.setViewportSize({ width: width + 48, height: 850 });
        const story = width === 420 ? 'narrow-everything' : 'everything';
        await page.goto(
            `/iframe.html?id=views-searchview-main-window-showcase--${story}&viewMode=story`
        );
        await page.addStyleTag({
            content: `
                [data-testid="skill-picker-panel"] [data-slot="result-panel-viewport"],
                [data-testid="quick-search-panel"] [data-slot="result-panel-viewport"] {
                    height: 50px !important;
                    max-height: 50px !important;
                }
            `,
        });
        for (const [name, panelId] of [
            ['主窗口 · 输入框上方的技能小面板', 'skill-picker-panel'],
            ['搜索窗口 · 文件结果', 'quick-search-panel'],
        ] as const) {
            const section = page
                .locator('section')
                .filter({ has: page.getByText(name, { exact: true }) });
            const panel = section.getByTestId(panelId);
            const viewport = panel.locator('[data-slot="result-panel-viewport"]');
            await section.locator('.tiptap').click();
            await section.locator('.tiptap').press('End');
            const row = panel.locator('[data-slot="result-item"]').first();
            await expect(row).toBeVisible();
            if (await panel.locator('.quick-search-grid').count()) {
                await panel.getByTestId('quick-search-view-toggle').click();
                await expect(panel.locator('.quick-search-grid')).toHaveCount(0);
            }
            // Keep the result rows overflowing while the component reports content-size changes.
            await expect
                .poll(() => viewport.evaluate((el) => el.scrollHeight - el.clientHeight))
                .toBeGreaterThan(0);
            const bounds = (await panel.boundingBox())!;
            const fill = (await row.boundingBox())!;
            const left = fill.x - bounds.x;
            const right = bounds.x + bounds.width - fill.x - fill.width;
            await panel.screenshot({ path: testInfo.outputPath(`${panelId}.png`) });
            expect.soft(Math.abs(left - right)).toBeLessThanOrEqual(1);
            await viewport.hover();
            await page.mouse.wheel(0, 100);
            await expect.poll(() => viewport.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
        }
    });
}
