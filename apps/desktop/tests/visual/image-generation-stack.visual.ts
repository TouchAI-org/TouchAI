import { expect, test } from '@playwright/test';

const stories = [
    { count: 3, id: 'three' },
    { count: 4, id: 'four' },
] as const;

for (const { count, id } of stories) {
    test(`user waiting for ${count} images sees a three-card deck with visible edges where the grid will be`, async ({
        page,
    }) => {
        await page.setViewportSize({ width: 798, height: 708 });
        await page.goto(`/iframe.html?id=conversation-generating-images--${id}&viewMode=story`);

        const stack = page.locator('[data-image-generation-stack]');
        await expect(stack).toBeVisible();
        const layers = stack.locator('[data-image-generation-stack-layer]');
        await expect(layers).toHaveCount(3);

        await expect(layers.first().locator('canvas[data-dither-field]')).toHaveCount(1);
        for (const layer of (await layers.all()).slice(1)) {
            await expect(layer.locator('canvas[data-dither-field]')).toHaveCount(0);
        }

        const edges = await layers.first().evaluate((layer) => {
            const style = getComputedStyle(layer);
            return { width: style.borderTopWidth, color: style.borderTopColor };
        });
        expect(Number.parseFloat(edges.width), 'a card keeps a visible edge').toBeGreaterThan(0);
        expect(edges.color, 'the card edge is painted, not transparent').not.toBe(
            'rgba(0, 0, 0, 0)'
        );

        const backEdge = await layers.nth(1).evaluate((layer) => {
            const style = getComputedStyle(layer);
            return { width: style.borderTopWidth, color: style.borderTopColor };
        });
        expect(
            Number.parseFloat(backEdge.width),
            'a back card keeps a visible edge'
        ).toBeGreaterThan(0);
        expect(backEdge.color, 'the back card edge is painted, not transparent').not.toBe(
            'rgba(0, 0, 0, 0)'
        );

        const positions = await layers.evaluateAll((elements) =>
            elements.map((element) => {
                const bounds = element.getBoundingClientRect();
                return `${Math.round(bounds.x)},${Math.round(bounds.y)}`;
            })
        );
        expect(new Set(positions).size, 'every card is offset in the deck').toBe(3);

        const rotation = await layers.nth(1).evaluate((layer) => {
            const matrix = new DOMMatrixReadOnly(getComputedStyle(layer).transform);
            return { skewX: matrix.b, skewY: matrix.c };
        });
        expect(Math.abs(rotation.skewX), 'a back card is not rotated').toBeLessThan(0.001);
        expect(Math.abs(rotation.skewY), 'a back card is not rotated').toBeLessThan(0.001);

        const column = (await page.locator('[data-testid="message-column"]').boundingBox())!;
        const stackBox = (await stack.boundingBox())!;
        expect(
            stackBox.x - column.x,
            'the stack stays where the finished grid will be instead of centring'
        ).toBeLessThanOrEqual(1);

        const badge = stack.locator('[data-image-generation-count]');
        if (count > 3) {
            await expect(badge).toHaveText(String(count));
        } else {
            await expect(badge).toHaveCount(0);
        }

        const signature = () =>
            layers.first().evaluate((layer) => {
                const canvas = layer.querySelector<HTMLCanvasElement>('canvas');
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
