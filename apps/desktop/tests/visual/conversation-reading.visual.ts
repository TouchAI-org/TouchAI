import { expect, type Locator, test } from '@playwright/test';

test.setTimeout(90_000);

async function renderedCodeFontSize(container: Locator): Promise<string | null> {
    return container.evaluate((element) => {
        const roots: Array<Element | ShadowRoot> = [element];
        const seenShadows = new Set<ShadowRoot>();

        for (let index = 0; index < roots.length; index += 1) {
            const root = roots[index]!;
            if (root instanceof Element && root.shadowRoot && !seenShadows.has(root.shadowRoot)) {
                seenShadows.add(root.shadowRoot);
                roots.push(root.shadowRoot);
            }
            const textWalker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
            let text = textWalker.nextNode();
            while (text) {
                if (text.textContent?.trim()) {
                    const range = document.createRange();
                    range.selectNodeContents(text);
                    const parent = text.parentElement;
                    if (parent && range.getClientRects().length > 0) {
                        return getComputedStyle(parent).fontSize;
                    }
                }
                text = textWalker.nextNode();
            }

            for (const host of root.querySelectorAll('*')) {
                if (host.shadowRoot && !seenShadows.has(host.shadowRoot)) {
                    seenShadows.add(host.shadowRoot);
                    roots.push(host.shadowRoot);
                }
            }
        }

        return null;
    });
}

test('user sees streamed code reveal as it arrives then settle without a line-height change', async ({
    page,
}) => {
    await page.setViewportSize({ width: 464, height: 768 });
    await page.goto(
        '/iframe.html?id=views-searchview-conversation-layout--waiting&viewMode=story&args=streamingCode:true'
    );

    const streamingCode = page.locator('.markdown-code-streaming-pre').first();
    await expect(streamingCode).toBeVisible({ timeout: 30_000 });
    await expect(streamingCode).toContainText('console.log(42)');
    await page.getByTestId('append-streaming-code').click();
    await expect(streamingCode).toContainText('streamed');
    const reveal = await streamingCode.evaluate((element) => {
        const animation = element
            .getAnimations({ subtree: true })
            .find((candidate) => Number(candidate.effect?.getComputedTiming().duration ?? 0) > 0);
        if (!animation || !(animation.effect instanceof KeyframeEffect)) return null;

        const timing = animation.effect.getComputedTiming();
        animation.pause();
        animation.currentTime = Number(timing.delay ?? 0) + Number(timing.duration) / 2;
        const target = animation.effect.target;
        if (!(target instanceof HTMLElement)) return null;
        const style = getComputedStyle(target);
        return { opacity: Number.parseFloat(style.opacity), filter: style.filter };
    });
    expect(reveal).not.toBeNull();
    expect(reveal!.opacity).toBeGreaterThan(0);
    expect(reveal!.opacity).toBeLessThan(1);
    expect(reveal!.filter).toMatch(/blur\(/);
    await page.evaluate(() => document.fonts.ready);
    const codeBlock = page.locator('.markdown-code-block').first();
    const streamingFontSize = await renderedCodeFontSize(streamingCode);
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
    const settledFontSize = await renderedCodeFontSize(settledCode);
    const after = await codeBlock.evaluate((element) => {
        return { height: element.getBoundingClientRect().height };
    });

    expect(streamingFontSize).not.toBeNull();
    expect(settledFontSize).toBe(streamingFontSize);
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
