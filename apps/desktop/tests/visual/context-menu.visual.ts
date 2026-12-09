import { expect, test } from '@playwright/test';

test.setTimeout(60_000);

for (const scale of [1, 1.25, 1.5, 2]) {
    test.describe(`given a search panel at ${scale * 100}% DPI`, () => {
        test.use({ deviceScaleFactor: scale });

        test('user opens a result menu at the panel edge and can select every item inside the native input surface', async ({
            page,
        }) => {
            await page.goto(
                '/iframe.html?id=views-searchview-quick-search-results--grid-results&viewMode=story'
            );
            const result = page.getByRole('button', { name: /^Lint rules/ });
            const panel = page.locator('[data-search-input-surface]');
            await result.waitFor();
            const row = (await result.boundingBox())!;
            await result.click({
                button: 'right',
                position: { x: row.width - 4, y: row.height - 4 },
            });
            const menu = page.getByRole('menu');
            await expect(menu).toBeVisible();
            const boundary = (await panel.boundingBox())!;
            await expect
                .poll(async () => {
                    const box = (await menu.boundingBox())!;
                    return (
                        box.x >= boundary.x &&
                        box.y >= boundary.y &&
                        box.x + box.width <= boundary.x + boundary.width &&
                        box.y + box.height <= boundary.y + boundary.height
                    );
                })
                .toBe(true);

            const last = menu.getByRole('menuitem').last();
            await last.click();
            await expect(menu).toBeHidden();
        });
    });
}
