import { expect, test } from '@playwright/test';

test.setTimeout(90_000);

for (const [story, initial, updated] of [
    ['live-text', 'The answer is', 'The answer is ready'],
    ['live-inline-code', 'read', 'ready'],
] as const) {
    test(`user given ${story}, when new text arrives, then sees one blur reveal`, async ({
        page,
    }) => {
        await page.emulateMedia({ reducedMotion: 'no-preference' });
        await page.setViewportSize({ width: 464, height: 768 });
        await page.goto(
            `/iframe.html?id=views-searchview-conversation-layout--${story}&viewMode=story`
        );
        const answer = page.getByTestId('live-markdown-answer');
        await expect(answer).toHaveText(initial, { timeout: 30_000 });
        await page.addStyleTag({
            content:
                '.text-node-stream-delta, .inline-code-stream-delta { animation-play-state: paused !important; }',
        });

        await page.getByTestId('append-live-answer').click();
        await expect(answer).toHaveText(updated, { timeout: 30_000 });

        const reveal = await answer.evaluate((element) => {
            const animation = element.getAnimations({ subtree: true }).find((candidate) => {
                if (!(candidate.effect instanceof KeyframeEffect)) return false;
                const target = candidate.effect.target;
                return (
                    target instanceof Element &&
                    target.matches('.text-node-stream-delta, .inline-code-stream-delta') &&
                    Number(candidate.effect.getComputedTiming().duration ?? 0) > 0
                );
            });
            if (!animation) return null;
            const target = (animation.effect as KeyframeEffect).target as Element;
            const duration = Number(animation.effect?.getComputedTiming().duration ?? 0);
            animation.pause();
            animation.currentTime = 0;
            const startOpacity = Number.parseFloat(getComputedStyle(target).opacity);
            const startFilter = getComputedStyle(target).filter;
            animation.currentTime = duration / 2;
            const middleOpacity = Number.parseFloat(getComputedStyle(target).opacity);
            animation.currentTime = (duration * 9) / 10;
            const settledFilter = getComputedStyle(target).filter;
            return { duration, startOpacity, middleOpacity, startFilter, settledFilter };
        });

        expect(reveal).not.toBeNull();
        expect(reveal!.duration).toBe(150);
        expect(reveal!.startOpacity).toBe(0);
        expect(reveal!.middleOpacity).toBeGreaterThan(0);
        expect(reveal!.middleOpacity).toBeLessThan(1);
        expect(reveal!.startFilter).toBe('blur(1.5px)');
        expect(reveal!.settledFilter).toBe('none');

        await page.getByTestId('finish-live-answer').click();
        await expect(answer).toHaveText(updated, { timeout: 30_000 });
    });

    test(`user given ${story}, when enabling app reduced motion, then sees streamed text without blur`, async ({
        page,
    }) => {
        await page.emulateMedia({ reducedMotion: 'no-preference' });
        await page.setViewportSize({ width: 464, height: 768 });
        await page.goto(
            `/iframe.html?id=views-searchview-conversation-layout--${story}&viewMode=story`
        );
        await page.evaluate(() => document.documentElement.setAttribute('data-reduced-motion', ''));
        const answer = page.getByTestId('live-markdown-answer');
        await expect(answer).toHaveText(initial, { timeout: 30_000 });
        await page.addStyleTag({
            content:
                '.text-node-stream-delta, .inline-code-stream-delta { animation-play-state: paused !important; }',
        });
        await page.getByTestId('append-live-answer').click();
        await expect(answer).toHaveText(updated, { timeout: 30_000 });

        const filters = await answer.evaluate((element) =>
            element.getAnimations({ subtree: true }).flatMap((animation) => {
                if (!(animation.effect instanceof KeyframeEffect)) return [];
                return animation.effect.getKeyframes().map((frame) => frame.filter ?? 'none');
            })
        );
        expect(filters.length).toBeGreaterThan(0);
        expect(filters.every((filter) => filter === 'none')).toBe(true);
    });
}

test('user sees streamed code settle without a layout jump', async ({ page }) => {
    await page.setViewportSize({ width: 464, height: 768 });
    await page.goto(
        '/iframe.html?id=views-searchview-conversation-layout--waiting&viewMode=story&args=streamingCode:true'
    );

    const streamingCode = page.locator('.markdown-code-streaming-pre').first();
    await expect(streamingCode).toBeVisible({ timeout: 30_000 });
    await expect(streamingCode).toContainText('console.log(42)');
    await page.getByTestId('append-streaming-code').click();
    await expect(streamingCode).toContainText('streamed');
    await page.evaluate(() => document.fonts.ready);
    const codeBlock = page.locator('.markdown-code-block').first();
    const before = await codeBlock.evaluate((element) => {
        return {
            height: element.getBoundingClientRect().height,
        };
    });

    await page.getByTestId('finish-streaming-code').click();
    await expect(page.locator('.markdown-code-streaming-pre')).toHaveCount(0);
    const settledCode = codeBlock.locator('.code-block-container');
    await expect(settledCode).toBeVisible();
    await expect(settledCode).toContainText('console.log(42)');
    await expect
        .poll(() =>
            settledCode.evaluate((element) => element.getAnimations({ subtree: true }).length)
        )
        .toBe(0);
    const after = await codeBlock.evaluate((element) => {
        return { height: element.getBoundingClientRect().height };
    });

    expect(Math.abs(after.height - before.height)).toBeLessThanOrEqual(1);
});

test('user changes conversation size and existing questions and replies reflow without resizing the editor', async ({
    page,
}) => {
    await page.setViewportSize({ width: 464, height: 768 });
    await page.goto(
        '/iframe.html?id=views-searchview-conversation-layout--waiting&viewMode=story&args=streamingCode:true'
    );
    const question = page.locator('.user-text');
    const reply = page.locator('.touchai-markdown p').filter({ visible: true }).first();
    const code = page.locator('.touchai-markdown pre').filter({ hasText: 'console.log(42)' });
    const restored = page
        .locator('.touchai-markdown pre code')
        .getByTestId('privacy-protected-text');
    const editor = page.locator('.tiptap');
    const fontSize = page.getByRole('spinbutton');
    await question.waitFor();
    await expect(fontSize).toHaveValue('15');
    await expect(question).toHaveCSS('font-size', '15px');
    await expect(reply).toHaveCSS('font-size', '15px');
    await expect(code).toHaveCSS('font-size', '14px');
    await expect(restored).toHaveText('ada@example.test');
    const editorSize = await editor.evaluate((element) => getComputedStyle(element).fontSize);
    for (const size of [24, 12, 15]) {
        await fontSize.fill(String(size));
        await fontSize.press('Enter');
        await expect(fontSize).toHaveValue(String(size));
        await expect(question).toHaveCSS('font-size', `${size}px`);
        await expect(reply).toHaveCSS('font-size', `${size}px`);
        const codeSize = Math.max(12, size - 1);
        await expect(code).toHaveCSS('font-size', `${codeSize}px`);
        await expect(restored).toHaveCSS('font-size', `${codeSize}px`);
        const lineHeight = await code.evaluate((element) => getComputedStyle(element).lineHeight);
        expect(parseFloat(lineHeight)).toBeGreaterThan(codeSize);
        await expect(restored).toHaveCSS('line-height', lineHeight);
        await expect(editor).toHaveCSS('font-size', editorSize);
    }
});

for (const width of [420, 750]) {
    test(`user reads an inline path in replies and thoughts as mono code inside serif prose at ${width}px`, async ({
        page,
    }, testInfo) => {
        await page.setViewportSize({ width, height: 620 });
        await page.goto(
            '/iframe.html?id=views-searchview-conversation-layout--reading-type&viewMode=story'
        );
        await page.locator('.reasoning-trigger').click();
        const paths = page.locator('p code');
        await expect(paths).toHaveCount(2);
        await page.evaluate(() => document.fonts.ready);
        await page.screenshot({ path: testInfo.outputPath('paths.png'), animations: 'disabled' });
        /*
         * DESIGN.md § 3.3: inline code pills use `--font-mono`; only prose and dates stay
         * serif. Assert the declared stacks rather than the platform font, because the mono
         * stack resolves to a different system face on every renderer.
         */
        await expect(paths.first()).toHaveCSS('font-family', /JetBrains Mono/u);
        await expect(page.locator('.touchai-markdown p').first()).toHaveCSS(
            'font-family',
            /TouchAI Source Han Serif SC/u
        );
        const literals = page
            .getByText('literal_output_01', { exact: true })
            .filter({ visible: true });
        await expect(literals).toHaveCount(2);
        for (const literal of await literals.all()) {
            await expect(literal).toHaveCSS('font-family', /mono|consolas|courier/i);
        }
    });

    test(`user hovers a rejected command at ${width}px and reads a neutral history entry without a tooltip`, async ({
        page,
    }, testInfo) => {
        await page.setViewportSize({ width, height: 720 });
        await page.goto(
            '/iframe.html?id=views-searchview-main-window-showcase--conversation&viewMode=story'
        );
        const row = page.locator('[data-approval-status="rejected"]');
        await row.scrollIntoViewIfNeeded();
        const expected = await row
            .locator('.tool-call-log-line')
            .evaluate((el) => getComputedStyle(el).color);
        expect
            .soft(
                await row
                    .locator('.tool-call-log-verb')
                    .evaluate((el) => getComputedStyle(el).color)
            )
            .toBe(expected);
        await page.clock.install();
        await row.locator('.tool-call-log-verb').hover();
        await page.clock.runFor(750);
        await page.screenshot({ path: testInfo.outputPath('rejected.png') });
        await expect(page.getByRole('tooltip')).toHaveCount(0);
        await expect(row).not.toHaveAttribute('title');
    });
}
