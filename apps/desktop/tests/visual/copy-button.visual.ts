import { expect, test } from '@playwright/test';

test('user copying a slow image sees a spinning loading icon before the check', async ({
    page,
}) => {
    await page.goto('/iframe.html?id=primitives-copybutton--slow-copy&viewMode=story');

    const button = page.locator('[data-copy-button]');
    await expect(button).toBeVisible();
    await button.click();

    const loading = button.locator('[data-copy-state="copying"]');
    await expect(loading).toBeVisible();
    await expect(button).toHaveAttribute('aria-busy', 'true');
    await expect(button.locator('[data-copy-state="copied"]')).toHaveCount(0);
    expect(
        await loading.locator('svg').evaluate((glyph) => glyph.getAnimations().length),
        'the loading icon spins while the copy runs'
    ).toBeGreaterThan(0);

    const copied = button.locator('[data-copy-state="copied"]');
    await expect(copied).toBeVisible({ timeout: 5000 });
    await expect(loading).toHaveCount(0);
    await expect(button).toHaveAttribute('aria-busy', 'false');
    await expect(button).toHaveAttribute('aria-label', 'Copied');
});

test('user copying content sees the check morph in and the copy icon return after two seconds', async ({
    page,
}, testInfo) => {
    await page.goto('/iframe.html?id=primitives-copybutton--code&viewMode=story');

    const button = page.locator('[data-copy-button]');
    await expect(button).toBeVisible();
    await button.evaluate((element) => {
        const target = window as Window & {
            __copyMotionSamples?: Array<{ opacity: number; transform: string }>;
        };
        target.__copyMotionSamples = [];
        let startedAt: number | undefined;
        const capture = (timestamp: number) => {
            startedAt ??= timestamp;
            const icon = element.querySelector<HTMLElement>('[data-copy-state="copied"]');
            if (!icon) return;
            const style = getComputedStyle(icon);
            target.__copyMotionSamples?.push({
                opacity: Number.parseFloat(style.opacity),
                transform: style.transform,
            });
            if (timestamp - startedAt < 250) requestAnimationFrame(capture);
        };

        const observer = new MutationObserver(() => {
            if (startedAt === undefined && element.querySelector('[data-copy-state="copied"]')) {
                requestAnimationFrame(capture);
            }
        });
        observer.observe(element, { childList: true, subtree: true });
    });
    await button.click();

    const successColor = await page.evaluate(() => {
        const probe = document.createElement('span');
        probe.style.cssText =
            'position:absolute;visibility:hidden;color:var(--color-status-success)';
        document.body.appendChild(probe);
        const color = getComputedStyle(probe).color;
        probe.remove();
        return color;
    });

    await expect(button).toHaveAttribute('aria-label', 'Copied');
    const copiedIcon = button.locator('[data-copy-state="copied"]');
    await expect(copiedIcon).toBeVisible();
    await expect(copiedIcon).toHaveCSS('opacity', '1');
    await expect(copiedIcon).toHaveCSS('color', successColor);
    await page.screenshot({ path: testInfo.outputPath('copy-success.png') });

    await page.waitForTimeout(500);
    const motionSamples = await page.evaluate(() => {
        const target = window as Window & {
            __copyMotionSamples?: Array<{ opacity: number; transform: string }>;
        };
        return target.__copyMotionSamples ?? [];
    });
    expect(
        motionSamples.some(
            ({ opacity, transform }) => opacity < 1 || (transform !== 'none' && transform !== '')
        )
    ).toBe(true);

    await expect(button).toHaveAttribute('aria-label', 'Copy', { timeout: 3000 });
    await expect(button.locator('[data-copy-state="copy"]')).toBeVisible();
});
