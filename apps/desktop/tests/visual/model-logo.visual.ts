import { expect, test } from '@playwright/test';

test.setTimeout(60_000);

for (const reducedMotion of ['no-preference', 'reduce'] as const) {
    test(`user given ${reducedMotion} motion when hovering the model then sees only its circular surround expand`, async ({
        page,
    }, testInfo) => {
        await page.emulateMedia({ reducedMotion });
        await page.goto(
            '/iframe.html?id=views-searchview-main-window-showcase--chinese-everything&viewMode=story'
        );
        const field = page.getByTestId('search-bar').first();
        const button = field.locator('.logo-container button');
        const halo = button.locator('[data-slot="logo-surround"]');
        const logo = button.locator('img');
        await expect(logo).toHaveAttribute('alt', 'Claude Sonnet 4.5', { timeout: 15_000 });
        const editor = field.locator('.tiptap');
        for (const draft of ['Draft', '']) {
            await editor.fill(draft);
            await expect(halo).toBeVisible();
            await expect(logo).toHaveCSS('border-top-style', 'solid');
        }
        await field.scrollIntoViewIfNeeded();
        await page.mouse.move(0, 0);
        const logoBefore = await logo.boundingBox();
        const buttonBefore = await button.boundingBox();
        await expect.poll(async () => (await halo.boundingBox())?.width).toBeCloseTo(36, 1);
        expect(
            await halo.evaluate((element) => parseFloat(getComputedStyle(element).borderRadius))
        ).toBeGreaterThanOrEqual(18);
        expect(await halo.evaluate((element) => getComputedStyle(element).backgroundColor)).toBe(
            'rgb(234, 233, 228)'
        );
        await field.screenshot({ path: testInfo.outputPath('rest.png') });

        await button.hover();
        await expect(button).not.toHaveAttribute('aria-description');
        await expect.poll(async () => (await halo.boundingBox())?.width).toBeCloseTo(38, 1);
        expect(await logo.boundingBox()).toEqual(logoBefore);
        expect(await button.boundingBox()).toEqual(buttonBefore);
        expect(await button.evaluate((element) => getComputedStyle(element).backgroundColor)).toBe(
            'rgba(0, 0, 0, 0)'
        );
        await field.screenshot({ path: testInfo.outputPath('hover.png') });

        await page.mouse.move(0, 0);
        await expect.poll(async () => (await halo.boundingBox())?.width).toBeCloseTo(36, 1);
        await button.focus();
        await expect.poll(async () => (await halo.boundingBox())?.width).toBeCloseTo(38, 1);
        expect(await button.evaluate((element) => getComputedStyle(element).outlineStyle)).toBe(
            'none'
        );
        expect(
            await halo.evaluate((element) => getComputedStyle(element).backgroundImage)
        ).not.toBe('none');
    });
}
