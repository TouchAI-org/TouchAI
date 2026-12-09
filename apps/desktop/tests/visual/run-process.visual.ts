import { expect, type Locator, test } from '@playwright/test';

test.setTimeout(60_000);

function hasVisibleDivider(row: Locator): Promise<boolean> {
    return row.evaluate((element) => {
        const { borderBottomWidth, borderBottomColor } = getComputedStyle(element);
        return Number.parseFloat(borderBottomWidth) > 0 && borderBottomColor !== 'rgba(0, 0, 0, 0)';
    });
}

for (const state of ['active', 'completed', 'interrupted']) {
    test(`user sees the divider only on the completed, collapsible row (${state})`, async ({
        page,
    }) => {
        await page.setViewportSize({ width: 750, height: 700 });
        await page.clock.setFixedTime(new Date('2026-10-26T12:00:00.000Z'));
        const story = state === 'interrupted' ? 'completed' : state;
        const args = state === 'interrupted' ? '&args=canCollapse:false' : '';
        await page.goto(
            `/iframe.html?id=conversation-runprocessblock--${story}&viewMode=story${args}`
        );
        await page.waitForSelector('#storybook-root > *', { state: 'attached' });
        const row = page.locator('[data-run-row]');
        const trigger = page.locator('[data-run-trigger]');
        const clock = page.locator('[data-run-time]');
        await expect(trigger).toBeVisible();
        if (state !== 'completed') {
            await expect(trigger).toHaveAttribute('aria-disabled', 'true');
            await expect(trigger.locator('svg')).toHaveCount(0);
        }
        expect(await hasVisibleDivider(row)).toBe(state === 'completed');
        await expect(clock).toHaveCSS('opacity', '0');
        await trigger.hover();
        await expect(trigger).toHaveCSS('cursor', 'pointer');
        await expect(clock).toHaveCSS('opacity', '1');
        await page.mouse.move(0, 0);
        await expect(clock).toHaveCSS('opacity', '0');

        await page.keyboard.press('Tab');
        await expect(trigger).toBeFocused();
        await expect(clock).toHaveCSS('opacity', '1');
        await page.keyboard.press('Enter');
        await expect(trigger).toHaveAttribute('aria-expanded', 'true');
        await expect(page.getByText('Process output')).toBeVisible();
        expect(await hasVisibleDivider(row)).toBe(state === 'completed');
        await page.keyboard.press('Space');
        await expect(trigger).toHaveAttribute('aria-expanded', String(state !== 'completed'));
        expect(await hasVisibleDivider(row)).toBe(state === 'completed');
        if (state !== 'completed') {
            const bounds = await trigger.boundingBox();
            if (!bounds) throw new Error('Elapsed row is missing');
            await page.mouse.click(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
            await expect(trigger).toHaveAttribute('aria-expanded', 'true');
        }
    });

    test(`user selects the ${state} timestamp without toggling the process`, async ({ page }) => {
        await page.clock.setFixedTime(new Date('2026-10-26T12:00:00.000Z'));
        const story = state === 'interrupted' ? 'completed' : state;
        const args = state === 'interrupted' ? '&args=canCollapse:false' : '';
        await page.goto(
            `/iframe.html?id=conversation-runprocessblock--${story}&viewMode=story${args}`
        );
        const trigger = page.locator('[data-run-trigger]');
        const clock = page.locator('[data-run-time]');
        await trigger.hover();
        await expect(clock).toHaveCSS('opacity', '1');
        const text = (await clock.innerText()).trim();
        const bounds = await clock.evaluate((element) => {
            const range = document.createRange();
            range.selectNodeContents(element);
            const rect = range.getBoundingClientRect();
            return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
        });

        await page.mouse.move(bounds.x + bounds.width - 1, bounds.y + bounds.height / 2);
        await page.mouse.down();
        await page.mouse.move(bounds.x - 30, bounds.y + bounds.height / 2, { steps: 10 });
        await page.mouse.up();

        await expect
            .poll(() => page.evaluate(() => window.getSelection()?.toString().trim()))
            .toBe(text);
        await expect(trigger).toHaveAttribute('aria-expanded', String(state !== 'completed'));
        await clock.click();
        await expect(trigger).toHaveAttribute('aria-expanded', String(state !== 'completed'));
    });
}

test('user sees the process collapse as the answer starts and the divider appear after it finishes', async ({
    page,
}) => {
    await page.goto('/iframe.html?id=conversation-runprocessblock--active&viewMode=story');
    await page.waitForSelector('#storybook-root > *', { state: 'attached' });
    await page.evaluate(async () => {
        const fixturePath = '/tests/visual/fixtures/run-process.ts';
        const { mountStreamingRun } = await import(fixturePath);
        mountStreamingRun();
    });
    const fixture = page.locator('[data-streaming-run-fixture]');
    await expect(fixture.getByText('Process output')).toBeVisible();
    const row = fixture.locator('[data-run-row]');
    expect(await hasVisibleDivider(row)).toBe(false);
    const firstAnswerFrame = page.evaluate(
        () =>
            new Promise<{ expanded: string | null; height: number }>((resolve) => {
                const root = document.querySelector('[data-streaming-run-fixture]')!;
                const observer = new MutationObserver(() => {
                    if (!root.querySelector('[data-final-answer]')) return;
                    observer.disconnect();
                    requestAnimationFrame(() => {
                        resolve({
                            expanded: root
                                .querySelector('[data-run-trigger]')!
                                .getAttribute('aria-expanded'),
                            height: root.querySelector('.t-acc-panel')!.getBoundingClientRect()
                                .height,
                        });
                    });
                });
                observer.observe(root, { childList: true, subtree: true });
            })
    );
    await fixture.getByRole('button', { name: 'Start answer' }).click();

    expect(await firstAnswerFrame).toEqual({ expanded: 'false', height: 0 });
    await expect(fixture.getByText('Final answer')).toBeVisible();
    expect(await hasVisibleDivider(row)).toBe(false);
    await fixture.getByRole('button', { name: 'Finish answer' }).click();
    await expect(fixture.locator('[data-run-process]')).toHaveAttribute('aria-busy', 'false');
    expect(await hasVisibleDivider(row)).toBe(true);
});
