import { expect, test } from '@playwright/test';

test.setTimeout(60_000);

for (const width of [420, 750]) {
    test(`user reads a bash summary as text and opens its output at ${width}px`, async ({
        page,
    }, testInfo) => {
        await page.setViewportSize({ width, height: 900 });
        await page.goto(
            '/iframe.html?id=views-searchview-main-window-showcase--everything&viewMode=story'
        );
        const bash = page.locator('.tool-call-bash-wrapper');
        const summary = bash.locator('.tool-call-log-button');
        // The showcase fixes each demo window's width independently of the viewport.
        await bash.evaluate((element, windowWidth) => {
            const window = element.closest('section')?.querySelector<HTMLElement>(':scope > div');
            if (!window) throw new Error('The conversation demo window is missing.');
            window.style.width = `${windowWidth}px`;
        }, width);
        await summary.scrollIntoViewIfNeeded();
        await page.evaluate(() => document.fonts.ready);
        await bash.screenshot({
            path: testInfo.outputPath('collapsed.png'),
            animations: 'disabled',
        });

        await expect(summary).toContainText('已执行');
        await expect(summary).toContainText('pnpm --filter @touchai/desktop lint:check');
        await expect(summary).toContainText('(2s)');
        await expect(summary).toHaveAttribute('aria-expanded', 'false');
        await expect(bash.locator('[data-slot="card"]')).toHaveCount(0);
        expect(
            await summary.evaluate((element) => {
                const style = getComputedStyle(element);
                return {
                    background: style.backgroundColor,
                    border: style.borderTopWidth,
                    shadow: style.boxShadow,
                };
            })
        ).toEqual({ background: 'rgba(0, 0, 0, 0)', border: '0px', shadow: 'none' });
        expect(
            await bash.evaluate((element) => element.getBoundingClientRect().width)
        ).toBeLessThan(width);

        await summary.click();

        await expect(summary).toHaveAttribute('aria-expanded', 'true');
        await expect(bash.locator('.tool-call-bash-output')).toContainText('0 errors, 50 warnings');
        await expect(bash.locator('.tool-call-bash-shell-text')).toHaveText('powershell');
        await expect(bash.locator('.tool-call-bash-status-text')).toHaveText(/^(成功|Success)$/);
        await bash.screenshot({
            path: testInfo.outputPath('expanded.png'),
            animations: 'disabled',
        });
        expect(await bash.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(
            true
        );

        await summary.click();

        await expect(summary).toHaveAttribute('aria-expanded', 'false');
        await expect(bash.locator('.tool-call-bash-output')).not.toBeVisible();
    });
}
