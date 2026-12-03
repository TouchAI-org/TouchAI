import { expect, test } from '@playwright/test';

test.setTimeout(60_000);

for (const state of ['active', 'completed', 'interrupted']) {
    test(`user keeps the ${state} elapsed row divider visible while using hover and keyboard controls`, async ({
        page,
    }) => {
        await page.setViewportSize({ width: 900, height: 700 });
        await page.clock.setFixedTime(new Date('2026-10-26T12:00:00.000Z'));
        const story = state === 'interrupted' ? 'completed' : state;
        const args = state === 'interrupted' ? '&args=isCompleted:false' : '';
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
        await expect(row).toHaveCSS('border-bottom-width', '1px');
        await expect(row).toHaveCSS('border-bottom-style', 'solid');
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
        await expect(row).toHaveCSS('border-bottom-width', '1px');
        await page.keyboard.press('Space');
        await expect(trigger).toHaveAttribute('aria-expanded', String(state !== 'completed'));
        await expect(row).toHaveCSS('border-bottom-width', '1px');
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
        const args = state === 'interrupted' ? '&args=isCompleted:false' : '';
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

test('user sees the process fully collapsed on the first frame of answer text', async ({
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
});
