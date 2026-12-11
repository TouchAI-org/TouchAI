import { expect, test } from '@playwright/test';

const stories = [
    { count: 3, id: 'three' },
    { count: 4, id: 'four' },
] as const;

for (const { count, id } of stories) {
    test(`user waiting for ${count} images sees ${count} separately animated cards with visible edges where the grid will be`, async ({
        page,
    }) => {
        await page.setViewportSize({ width: 798, height: 708 });
        await page.goto(`/iframe.html?id=conversation-generating-images--${id}&viewMode=story`);

        const stack = page.locator('[data-image-generation-stack]');
        await expect(stack).toBeVisible();
        const layers = stack.locator('[data-image-generation-stack-layer]');
        await expect(layers).toHaveCount(count);
        for await (const layer of await layers.all()) {
            await expect(layer.locator('canvas[data-dither-field]')).toHaveCount(1);
        }

        const edges = await layers.first().evaluate((layer) => {
            const style = getComputedStyle(layer);
            return { width: style.borderTopWidth, color: style.borderTopColor };
        });
        expect(Number.parseFloat(edges.width), 'a card keeps a visible edge').toBeGreaterThan(0);
        expect(edges.color, 'the card edge is painted, not transparent').not.toBe(
            'rgba(0, 0, 0, 0)'
        );

        const positions = await layers.evaluateAll((elements) =>
            elements.map((element) => {
                const bounds = element.getBoundingClientRect();
                return `${Math.round(bounds.x)},${Math.round(bounds.y)}`;
            })
        );
        expect(
            new Set(positions).size,
            'every card is offset, so the number of cards can be counted'
        ).toBe(count);

        const column = (await page.locator('[data-testid="message-column"]').boundingBox())!;
        const stackBox = (await stack.boundingBox())!;
        expect(
            stackBox.x - column.x,
            'the stack stays where the finished grid will be instead of centring'
        ).toBeLessThanOrEqual(1);

        const signatures = () =>
            layers.evaluateAll((elements) =>
                elements.map((element) => {
                    const canvas = element.querySelector<HTMLCanvasElement>('canvas');
                    const context = canvas?.getContext('2d');
                    if (!canvas || !context) return 0;
                    const data = context.getImageData(0, 0, canvas.width, canvas.height).data;
                    let signature = 0;
                    for (let index = 0; index < data.length; index += 251) {
                        signature = (Math.imul(signature, 31) + (data[index] ?? 0)) | 0;
                    }
                    return signature;
                })
            );

        await page.waitForTimeout(260);
        const painted = await signatures();
        expect(new Set(painted).size, 'each card runs its own animation').toBe(count);
        await expect
            .poll(async () => (await signatures())[0], { timeout: 3000 })
            .not.toBe(painted[0]);
    });
}
