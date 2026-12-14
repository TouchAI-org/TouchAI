import { expect, test } from '@playwright/test';

test.setTimeout(90_000);
test.use({ viewport: { width: 464, height: 768 }, reducedMotion: 'reduce' });

for (const scale of [0.75, 1, 1.25, 1.5, 2, 3]) {
    test.describe(`${scale}x`, () => {
        test.use({ deviceScaleFactor: scale });

        test('user opens a conversation and sees the same smooth window corners as an empty card', async ({
            page,
        }) => {
            await page.goto(
                '/iframe.html?id=views-searchview-conversation-layout--short&viewMode=story'
            );
            const card = page.getByTestId('conversation-layout');
            await card.locator('.user-text').waitFor();
            await page.addStyleTag({
                content: `html, body, #storybook-root { background: transparent !important; }
                    [data-testid="conversation-layout"] { left: 0.5px; top: 0.25px; }`,
            });
            const capture = async () =>
                (await card.screenshot({ omitBackground: true, animations: 'disabled' })).toString(
                    'base64'
                );
            const conversation = await capture();
            await page.addStyleTag({
                content: '[data-testid="conversation-layout"] > * { visibility: hidden; }',
            });
            const corners = await page.evaluate(
                async ([filled, empty]) => {
                    const radius = Math.round(20 * devicePixelRatio);
                    const canvas = document.createElement('canvas');
                    canvas.width = canvas.height = radius;
                    const context = canvas.getContext('2d')!;
                    async function readCorners(source: string) {
                        const image = new Image();
                        image.src = `data:image/png;base64,${source}`;
                        await image.decode();
                        const samples = [];
                        for (const left of [0, image.width - radius]) {
                            for (const top of [0, image.height - radius]) {
                                context.clearRect(0, 0, radius, radius);
                                context.drawImage(image, -left, -top);
                                const pixels = context.getImageData(0, 0, radius, radius).data;
                                samples.push(pixels.filter((_, index) => index % 4 === 3));
                            }
                        }
                        return samples;
                    }
                    const baseline = await readCorners(empty);
                    return (await readCorners(filled)).map((alpha, corner) => ({
                        partial: alpha.filter((value) => value > 32 && value < 224).length,
                        delta: Math.max(
                            ...alpha.map((value, index) =>
                                Math.abs(value - baseline[corner]![index]!)
                            )
                        ),
                    }));
                },
                [conversation, await capture()] as const
            );
            for (const corner of corners) {
                expect(corner.partial).toBeGreaterThan(6 * scale);
                expect(corner.delta).toBeLessThanOrEqual(12);
            }
        });
    });
}
