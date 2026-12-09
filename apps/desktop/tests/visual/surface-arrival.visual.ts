import { fileURLToPath } from 'node:url';

import { expect, test } from '@playwright/test';

const motionStyles = fileURLToPath(new URL('../../src/styles/motion.css', import.meta.url));

test.describe('given the launcher and dialog surfaces', () => {
    test.beforeEach(async ({ page }) => {
        await page.setContent(`
            <main class="t-window-arrival" data-surface-arrival="prepared">
                <input aria-label="Search" />
            </main>
            <section class="t-modal" data-state="closed" role="dialog" hidden>
                <button type="button">Cancel</button>
            </section>
        `);
        await page.addStyleTag({ path: motionStyles });
    });

    test('user can type while the launcher sharpens without moving', async ({ page }) => {
        const launcher = page.getByRole('main');
        const preparedBounds = await launcher.boundingBox();
        await expect(launcher).toHaveCSS('filter', /^blur\([1-9]/);

        const openingFilter = await launcher.evaluate((card) => {
            card.dataset.surfaceArrival = 'shown';
            const [entrance] = card.getAnimations();
            if (!entrance) throw new Error('Launcher entrance did not start');
            entrance.pause();
            entrance.currentTime = 0;
            return getComputedStyle(card).filter;
        });
        expect(openingFilter).toMatch(/^blur\([1-9]/);
        expect(await launcher.boundingBox()).toEqual(preparedBounds);
        const search = launcher.getByRole('textbox', { name: 'Search' });
        await search.focus();
        await page.keyboard.type('ready');
        await expect(search).toHaveValue('ready');

        await launcher.evaluate((card) => card.getAnimations()[0]?.finish());
        await expect(launcher).toHaveCSS('filter', 'none');
        expect(await launcher.boundingBox()).toEqual(preparedBounds);
    });

    test('user sees the dialog card sharpen while its action is reachable', async ({ page }) => {
        const openingFilter = await page.evaluate(() => {
            const card = document.querySelector<HTMLElement>('[role="dialog"]')!;
            card.hidden = false;
            card.dataset.state = 'open';
            const [entrance] = card.getAnimations();
            if (!entrance) throw new Error('Dialog entrance did not start');
            entrance.pause();
            entrance.currentTime = 0;
            return getComputedStyle(card).filter;
        });
        expect(openingFilter).toMatch(/^blur\([1-9]/);
        const dialog = page.getByRole('dialog');
        const cancel = dialog.getByRole('button', { name: 'Cancel' });
        await cancel.focus();
        await expect(cancel).toBeFocused();
        await dialog.evaluate((card) => card.getAnimations()[0]?.finish());
        await expect(dialog).toHaveCSS('filter', 'none');
    });
});
