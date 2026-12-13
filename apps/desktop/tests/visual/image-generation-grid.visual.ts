import { expect, test } from '@playwright/test';

const stories = [
    { count: 3, columns: 3, id: 'three' },
    { count: 4, columns: 2, id: 'four' },
] as const;

for (const { count, columns, id } of stories) {
    test(`user waiting for ${count} images sees the same grid the images will arrive in`, async ({
        page,
    }) => {
        await page.setViewportSize({ width: 798, height: 708 });
        await page.goto(`/iframe.html?id=conversation-generating-images--${id}&viewMode=story`);

        const grid = page.locator('[data-generated-image-grid]');
        await expect(grid).toBeVisible();
        await expect(grid).toHaveAttribute('data-count', String(count));
        await expect(grid).toHaveAttribute('data-columns', String(columns));
        await expect(page.locator('[data-image-generation-stack]')).toHaveCount(0);

        const cells = grid.locator(':scope > figure');
        await expect(cells).toHaveCount(count);
        for (const cell of await cells.all()) {
            await expect(
                cell.locator('[data-slot="image-generation"][data-state="generating"]')
            ).toHaveCount(1);
            await expect(cell.locator('canvas[data-dither-field]')).toHaveCount(1);
        }

        const positions = await cells.evaluateAll((elements) =>
            elements.map((element) => {
                const bounds = element.getBoundingClientRect();
                return {
                    x: Math.round(bounds.x),
                    y: Math.round(bounds.y),
                    width: Math.round(bounds.width),
                    height: Math.round(bounds.height),
                };
            })
        );
        expect(
            new Set(positions.map((position) => position.x)).size,
            'the cells fill the declared number of columns'
        ).toBe(columns);
        expect(
            positions[1]!.x - (positions[0]!.x + positions[0]!.width),
            'neighbouring cells keep a gap instead of touching'
        ).toBeGreaterThan(0);
        if (count === 4) {
            expect(positions[2]!.y, 'a fourth cell starts a second row').toBeGreaterThan(
                positions[0]!.y + positions[0]!.height
            );
        }

        const column = (await page.locator('[data-testid="message-column"]').boundingBox())!;
        const gridBox = (await grid.boundingBox())!;
        expect(gridBox.x - column.x, 'the grid stays at the message edge').toBeLessThanOrEqual(1);

        await expect(page.locator('p[role="status"]')).toHaveText(/\S/);

        const signature = () =>
            cells.first().evaluate((cell) => {
                const canvas = cell.querySelector<HTMLCanvasElement>('canvas');
                const context = canvas?.getContext('2d');
                if (!canvas || !context) return 0;
                const data = context.getImageData(0, 0, canvas.width, canvas.height).data;
                let value = 0;
                for (let index = 0; index < data.length; index += 251) {
                    value = (Math.imul(value, 31) + (data[index] ?? 0)) | 0;
                }
                return value;
            });

        await page.waitForTimeout(260);
        const painted = await signature();
        await expect.poll(signature, { timeout: 3000 }).not.toBe(painted);
    });
}
