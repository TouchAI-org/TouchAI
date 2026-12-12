import { expect, type Locator, test } from '@playwright/test';

async function expectIndicatorAligned(group: Locator) {
    await expect
        .poll(async () =>
            group.evaluate((element) => {
                const indicator = element.querySelector('[data-visual-choice-indicator]');
                const selected = element.querySelector('[role="radio"][aria-checked="true"]');
                if (!indicator || !selected) return Number.POSITIVE_INFINITY;
                const surface = indicator.getBoundingClientRect();
                const option = selected.getBoundingClientRect();
                return Math.max(
                    Math.abs(surface.left - option.left),
                    Math.abs(surface.top - option.top),
                    Math.abs(surface.right - option.right),
                    Math.abs(surface.bottom - option.bottom)
                );
            })
        )
        .toBeLessThanOrEqual(1);
}

async function expectCompactSearchChoices(group: Locator, stacked: boolean) {
    const cards = await group.getByRole('radio').evaluateAll((elements) =>
        elements.map((element) => {
            const card = element.getBoundingClientRect();
            const image = element.querySelector('img')!.getBoundingClientRect();
            const label = element.querySelector('span:last-child')!;
            const text = document.createRange();
            text.selectNodeContents(label);
            return {
                x: card.x,
                y: card.y,
                width: card.width,
                height: card.height,
                imageWidth: image.width,
                imageHeight: image.height,
                imageOffset: Math.abs(image.x + image.width / 2 - card.x - card.width / 2),
                labelFits: text.getBoundingClientRect().width <= label.clientWidth,
            };
        })
    );
    expect(cards).toHaveLength(3);
    for (const card of cards) {
        expect(card.imageWidth).toBeLessThanOrEqual(128);
        expect(card.imageHeight).toBeLessThanOrEqual(96);
        expect(card.height).toBeLessThanOrEqual(150);
        expect(card.imageOffset).toBeLessThanOrEqual(1);
        expect(card.labelFits).toBe(true);
        expect(Math.abs(card.width - cards[0]!.width)).toBeLessThanOrEqual(1);
        expect(Math.abs(card.height - cards[0]!.height)).toBeLessThanOrEqual(1);
        expect(
            Math.abs((stacked ? card.x : card.y) - (stacked ? cards[0]!.x : cards[0]!.y))
        ).toBeLessThanOrEqual(1);
    }
    const gaps = cards.slice(1).map((card, index) => {
        const previous = cards[index]!;
        return stacked
            ? card.y - previous.y - previous.height
            : card.x - previous.x - previous.width;
    });
    expect(gaps[0]).toBeGreaterThan(0);
    expect(Math.abs(gaps[0]! - gaps[1]!)).toBeLessThanOrEqual(1);
}

for (const { width, theme } of [
    { width: 800, theme: 'light' },
    { width: 420, theme: 'dark' },
]) {
    test(`user given ${theme} choice cards at ${width}px when selecting and resizing then sees the raised surface aligned with its option`, async ({
        page,
    }, testInfo) => {
        await page.emulateMedia({ reducedMotion: 'reduce' });
        await page.setViewportSize({ width, height: 1100 });
        await page.goto('/iframe.html?id=views-settings-controls--choice-groups&viewMode=story');
        await page.evaluate((value) => {
            document.documentElement.dataset.theme = value;
        }, theme);
        const groups = page.locator('[data-slot="visual-choice-group"]');
        await expect(groups).toHaveCount(2);
        await page.evaluate(async () => {
            await document.fonts.ready;
            await Promise.all([...document.images].map((image) => image.decode()));
        });
        await page.getByTestId('settings-choice-groups').screenshot({
            path: testInfo.outputPath(`choices-${width}-${theme}.png`),
            animations: 'disabled',
        });
        await expectCompactSearchChoices(groups.first(), width === 420);

        for (const group of await groups.all()) {
            await expectIndicatorAligned(group);
            const options = group.getByRole('radio');
            for (const option of await options.all()) {
                await option.click();
                await expect(option).toHaveAttribute('aria-checked', 'true');
                await expectIndicatorAligned(group);
            }
            await options.last().focus();
            await page.keyboard.press('ArrowLeft');
            await expect(options.nth((await options.count()) - 2)).toHaveAttribute(
                'aria-checked',
                'true'
            );
            await expectIndicatorAligned(group);
        }
        await page.setViewportSize({ width: width === 800 ? 420 : 800, height: 1100 });
        await expectCompactSearchChoices(groups.first(), width === 800);
        for (const group of await groups.all()) await expectIndicatorAligned(group);
    });
}

for (const { width, theme, enabled } of [
    { width: 1000, theme: 'light', enabled: true },
    { width: 420, theme: 'dark', enabled: true },
    { width: 1000, theme: 'light', enabled: false },
]) {
    test(`user given ${theme} privacy settings at ${width}px with protection ${enabled ? 'enabled' : 'disabled'} when viewing the mode row then sees complete illustrated choices inside the settings group`, async ({
        page,
    }, testInfo) => {
        await page.emulateMedia({ reducedMotion: 'reduce' });
        await page.setViewportSize({ width, height: 1000 });
        await page.goto(
            `/iframe.html?id=views-settings-controls--privacy-settings&viewMode=story&args=enabled:${enabled}`
        );
        await page.evaluate((value) => {
            document.documentElement.dataset.theme = value;
        }, theme);
        const row = page.locator('[data-settings-search-target="privacy-filter-mode"]');
        const group = row.locator('[data-slot="visual-choice-group"]');
        await expect(group.getByRole('radio')).toHaveCount(2);
        await page.evaluate(async () => {
            await document.fonts.ready;
            await Promise.all([...document.images].map((image) => image.decode()));
        });
        await row.locator('..').screenshot({
            path: testInfo.outputPath(`privacy-basic-${width}-${enabled}.png`),
            animations: 'disabled',
        });
        const bounds = await group.boundingBox();
        expect(bounds!.width).toBeGreaterThanOrEqual(280);
        const options = group.getByRole('radio');
        const boxes = [];
        for (const option of await options.all()) {
            const box = (await option.boundingBox())!;
            boxes.push(box);
            const image = (await option.locator('img').boundingBox())!;
            expect(image.width).toBeGreaterThanOrEqual(100);
            expect(image.height).toBeGreaterThanOrEqual(75);
            expect(box.x).toBeGreaterThanOrEqual(bounds!.x);
            expect(box.x + box.width).toBeLessThanOrEqual(bounds!.x + bounds!.width);
            expect(
                await option
                    .locator('span')
                    .last()
                    .evaluate((label) => {
                        const range = document.createRange();
                        range.selectNodeContents(label);
                        return range.getBoundingClientRect().width <= label.clientWidth;
                    })
            ).toBe(true);
            if (enabled) await expect(option).toBeEnabled();
            else await expect(option).toBeDisabled();
        }
        // Both illustrations fit alongside one another in the desktop control column.
        if (width === 1000) expect(boxes[0]!.y).toBe(boxes[1]!.y);
        await expectIndicatorAligned(group);
        if (enabled) {
            for (const option of await options.all()) {
                await option.click();
                await expect(option).toHaveAttribute('aria-checked', 'true');
                await expectIndicatorAligned(group);
            }
            await options.last().focus();
            await page.keyboard.press('ArrowLeft');
            await expect(options.first()).toHaveAttribute('aria-checked', 'true');
            await expectIndicatorAligned(group);
        }
    });
}
