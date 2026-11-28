import { expect, type Locator, type Page, test } from '@playwright/test';

test.setTimeout(60_000);

async function rowFill(page: Page, row: Locator) {
    const image = await row.screenshot({ animations: 'disabled' });
    return page.evaluate(async (source) => {
        const image = new Image();
        image.src = `data:image/png;base64,${source}`;
        await image.decode();
        const canvas = document.createElement('canvas');
        canvas.width = image.width;
        canvas.height = image.height;
        const context = canvas.getContext('2d')!;
        context.drawImage(image, 0, 0);
        return Array.from(context.getImageData(image.width - 12, image.height / 2, 1, 1).data);
    }, image.toString('base64'));
}

test('user given an answer when selecting and focusing it then sees only the letter badge change without a row background', async ({
    page,
}, testInfo) => {
    await page.setViewportSize({ width: 798, height: 480 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/iframe.html?id=views-searchview-compact-controls--questions&viewMode=story');
    const choice = page.getByRole('checkbox', { name: /提炼要点/ });
    await expect(choice).toBeVisible({ timeout: 30_000 });
    await page.evaluate(() => document.fonts.ready);
    const initialFill = await rowFill(page, choice);
    const badge = choice.getByText('A', { exact: true });
    const initialBadgeFill = await badge.evaluate(
        (element) => getComputedStyle(element).backgroundColor
    );
    await choice.click();
    await expect(choice).toHaveAttribute('aria-checked', 'true');
    await expect(badge).not.toHaveCSS('background-color', initialBadgeFill);
    const selectedBadge = await badge.evaluate((element) => {
        const style = getComputedStyle(element);
        return {
            background: style.backgroundColor.match(/\d+/g)!.slice(0, 3).map(Number),
            foreground: style.color.match(/\d+/g)!.slice(0, 3).map(Number),
        };
    });
    expect(Math.min(...selectedBadge.background)).toBeGreaterThan(70);
    expect(Math.max(...selectedBadge.background)).toBeLessThan(150);
    expect(Math.min(...selectedBadge.foreground)).toBeGreaterThan(220);
    expect(await rowFill(page, choice)).toEqual(initialFill);
    const selectedBadgeColor = await badge.evaluate(
        (element) => getComputedStyle(element).backgroundColor
    );
    await expect(choice.locator('svg')).toHaveCount(0);
    await expect(badge).toHaveCSS('text-decoration-line', 'none');
    await page.getByRole('button', { name: /完成/ }).focus();
    await page.keyboard.press('Home');
    await expect(choice).toBeFocused();
    await expect(badge).toHaveCSS('text-decoration-line', 'none');
    expect(await rowFill(page, choice)).toEqual(initialFill);
    expect(await badge.evaluate((element) => getComputedStyle(element).backgroundColor)).not.toBe(
        selectedBadgeColor
    );
    await expect(choice).toHaveAttribute('aria-checked', 'true');
    await page.getByRole('button', { name: /完成/ }).focus();
    expect(await rowFill(page, choice)).toEqual(initialFill);
    await page
        .getByTestId('compact-controls')
        .screenshot({ path: testInfo.outputPath('questions.png') });
});

test('user given a waiting approval when motion is allowed then sees a rotating ring that rests for reduced motion and a hidden window', async ({
    page,
}, testInfo) => {
    await page.setViewportSize({ width: 798, height: 480 });
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.goto('/iframe.html?id=views-searchview-compact-controls--approval&viewMode=story');
    const timer = page.getByRole('timer');
    await expect(timer).toBeVisible({ timeout: 30_000 });
    const ring = timer.locator('[data-slot="approval-wait-spinner"]');
    await expect(ring).toBeVisible();
    const transform = () => ring.evaluate((element) => getComputedStyle(element).transform);
    const initial = await transform();
    await expect.poll(transform).not.toBe(initial);
    await page
        .getByTestId('compact-controls')
        .screenshot({ path: testInfo.outputPath('approval.png') });

    await page.emulateMedia({ reducedMotion: 'reduce' });
    await expect(ring).toHaveCSS('transform', 'none');
    await expect(timer).toContainText('已等待');
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await expect.poll(transform).not.toBe('none');
    await page.evaluate(() => {
        Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
        document.dispatchEvent(new Event('visibilitychange'));
    });
    await expect(ring).toHaveCSS('transform', 'none');
    await page.evaluate(() => {
        Reflect.deleteProperty(document, 'visibilityState');
        document.dispatchEvent(new Event('visibilitychange'));
    });
    await expect.poll(transform).not.toBe('none');
});
