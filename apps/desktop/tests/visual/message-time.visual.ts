import { expect, type Page, test } from '@playwright/test';

test.setTimeout(90_000);
test.use({ timezoneId: 'Asia/Shanghai' });

async function openMessage(page: Page, story = 'today') {
    await page.clock.setFixedTime(new Date('2026-11-28T07:00:00Z'));
    await page.goto(
        `/iframe.html?id=views-searchview-message-attachments--${story}&viewMode=story`
    );
    await expect(page.locator('time')).toBeAttached({ timeout: 45_000 });
    await page.evaluate(() => document.fonts.ready);
}

for (const width of [420, 750]) {
    test(`user given a sent message at ${width}px when hovering its bubble then can reach the time and copy action without moving the message`, async ({
        page,
    }, testInfo) => {
        await page.setViewportSize({ width, height: 420 });
        await openMessage(page);
        const bubble = page.getByTestId('user-message-bubble');
        const row = page.locator('[data-slot="user-message-actions"]');
        const time = row.locator('time');
        const copy = row.getByRole('button');
        const initialBubble = await bubble.boundingBox();
        const initialRow = await row.boundingBox();
        await expect(row).toHaveCSS('opacity', '0');
        await page.mouse.move(4, 50);
        await expect(row).toHaveCSS('opacity', '0');

        await page.mouse.move(
            initialRow!.x + initialRow!.width / 2,
            initialRow!.y + initialRow!.height / 2
        );
        await expect(row).toHaveCSS('opacity', '1');
        await page.mouse.move(4, 400);
        await expect(row).toHaveCSS('opacity', '0');

        await bubble.hover();
        await expect(row).toHaveCSS('opacity', '1');
        await expect(time).toHaveText('8:02');
        await time.hover();
        const tooltip = page.locator('[data-slot="tooltip-content"]');
        await expect(tooltip).toBeVisible();
        await expect(tooltip).toContainText('2026年11月28日 08:02');
        await expect(time).toHaveAttribute('aria-describedby', /.+/);
        await expect(time).toHaveCSS('font-family', /Source Han Serif/);
        await page.screenshot({ path: testInfo.outputPath(`message-time-${width}.png`) });

        await time.click();
        await copy.hover();
        await expect(row).toHaveCSS('opacity', '1');
        await expect(copy).toBeEnabled();
        await page.mouse.move(4, 400);
        await expect(row).toHaveCSS('opacity', '0');
        await expect(tooltip).toHaveCount(0);
        expect(await bubble.boundingBox()).toEqual(initialBubble);
        expect(await row.boundingBox()).toEqual(initialRow);
    });
}

test('user given reduced motion when tabbing through a sent message then can read its full time and reach copy', async ({
    page,
}) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await openMessage(page, 'yesterday');
    const row = page.locator('[data-slot="user-message-actions"]');
    const time = row.locator('time');
    const copy = row.getByRole('button');
    await expect(row).toHaveCSS('opacity', '0');
    await page.keyboard.press('Tab');
    await expect(time).toBeFocused();
    await expect(time).toHaveText('昨天 13:02');
    await expect(row).toHaveCSS('opacity', '1');
    const tooltip = page.locator('[data-slot="tooltip-content"]');
    await expect(tooltip).toContainText('2026年11月27日 13:02');
    await page.keyboard.press('Escape');
    await expect(tooltip).toHaveCount(0);
    await expect(time).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(copy).toBeFocused();
    await expect(row).toHaveCSS('opacity', '1');
    await page.keyboard.press('Tab');
    await expect(row).toHaveCSS('opacity', '0');
});

test('user given an image-only message when hovering its attachment then sees the time without an empty copy action', async ({
    page,
}) => {
    await openMessage(page, 'images-without-text');
    const row = page.locator('[data-slot="user-message-actions"]');
    await expect(row).toHaveCSS('opacity', '0');
    await page.locator('[data-attachment-kind="images"]').hover();
    await expect(row).toHaveCSS('opacity', '1');
    await expect(row.locator('time')).toHaveText('8:02');
    await expect(row.getByRole('button')).toHaveCount(0);
});

test.describe('without hover', () => {
    test.use({ hasTouch: true, isMobile: true, viewport: { width: 420, height: 620 } });

    test('user given a touch screen when tapping the visible time then can read its full date', async ({
        page,
    }) => {
        await openMessage(page);
        const row = page.locator('[data-slot="user-message-actions"]');
        await expect(row).toHaveCSS('opacity', '1');
        await row.locator('time').tap();
        const tooltip = page.locator('[data-slot="tooltip-content"]');
        await expect(tooltip).toBeVisible();
        await expect(tooltip).toContainText('2026年11月28日 08:02');
        await page.touchscreen.tap(4, 400);
        await expect(tooltip).toHaveCount(0);
    });
});
