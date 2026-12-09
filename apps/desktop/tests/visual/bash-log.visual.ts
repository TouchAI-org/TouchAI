import { expect, test } from '@playwright/test';

test.setTimeout(60_000);

for (const width of [420, 750]) {
    test(`user reads a bash summary as text and opens its output at ${width}px`, async ({
        context,
        page,
    }, testInfo) => {
        await context.grantPermissions(['clipboard-read', 'clipboard-write']);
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
        const headerFontSizes = await bash.evaluate((element) => {
            const fontSize = (selector: string) => {
                const target = element.querySelector(selector);
                if (!target) throw new Error(`Missing bash header item: ${selector}`);
                return getComputedStyle(target).fontSize;
            };
            return {
                shell: fontSize('.tool-call-bash-shell-text'),
                status: fontSize('.tool-call-bash-status-text'),
                duration: fontSize('.tool-call-bash-panel-header-duration'),
            };
        });
        expect(headerFontSizes.shell).toBe(headerFontSizes.status);
        expect(headerFontSizes.shell).toBe(headerFontSizes.duration);
        const selectableText = [
            bash.locator('.tool-call-log-content'),
            bash.locator('.tool-call-bash-command'),
            bash.locator('.tool-call-bash-output'),
        ];
        for (const locator of selectableText) {
            const selection = await locator.evaluate((element) => {
                const range = document.createRange();
                range.selectNodeContents(element);
                const currentSelection = window.getSelection();
                currentSelection?.removeAllRanges();
                currentSelection?.addRange(range);

                return {
                    selectedText: currentSelection?.toString() ?? '',
                    text: element.textContent ?? '',
                    userSelect: getComputedStyle(element).userSelect,
                };
            });

            expect(selection.userSelect).toBe('text');
            expect(selection.selectedText).not.toBe('');
            expect(selection.selectedText).toBe(selection.text);
        }
        const outputText = await bash.locator('.tool-call-bash-output').textContent();
        await page.keyboard.press('Control+C');
        const copiedOutput = await page.evaluate(() => navigator.clipboard.readText());
        expect(copiedOutput.replace(/\s+/g, ' ').trim()).toBe(
            (outputText ?? '').replace(/\s+/g, ' ').trim()
        );

        await summary.locator('.tool-call-log-content').evaluate((element) => {
            const range = document.createRange();
            range.selectNodeContents(element);
            window.getSelection()?.removeAllRanges();
            window.getSelection()?.addRange(range);
        });
        await summary.dispatchEvent('click');
        await expect(summary).toHaveAttribute('aria-expanded', 'true');

        const commandToggle = bash.locator('.tool-call-bash-command-toggle');
        await commandToggle.click();
        await expect(commandToggle).toHaveAttribute('aria-expanded', 'true');
        await bash.locator('.tool-call-bash-command').evaluate((element) => {
            const range = document.createRange();
            range.selectNodeContents(element);
            window.getSelection()?.removeAllRanges();
            window.getSelection()?.addRange(range);
        });
        await commandToggle.dispatchEvent('click');
        await expect(commandToggle).toHaveAttribute('aria-expanded', 'true');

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
