import { expect, test } from '@playwright/test';

test.setTimeout(90_000);

for (const [width, finalPhase] of [
    [420, 'unmarked'],
    [750, 'unmarked'],
    [420, 'declared'],
    [750, 'declared'],
] as const) {
    test(`user follows work at ${width}px and sees it fold ${finalPhase === 'declared' ? 'from the first declared answer line' : 'after the unmarked reply completes'}`, async ({
        page,
    }, testInfo) => {
        await page.setViewportSize({ width: width + 48, height: 820 });
        const story =
            finalPhase === 'unmarked' ? 'automatic-scrolling-unmarked' : 'automatic-scrolling';
        await page.goto(
            `/iframe.html?id=views-searchview-conversation-layout--${story}&viewMode=story&args=width:${width}`
        );
        const card = page.getByTestId('conversation-layout');
        const viewport = card.locator('.reading-viewport');
        const bubble = viewport
            .locator('[data-message-id="live-question"]')
            .getByTestId('user-message-bubble');
        const toolbar = card.locator('.toolbar-fade-overlay');
        const reply = viewport.locator('[data-message-id="live-reply"]');
        const expectPromptAtTop = async () => {
            await expect
                .poll(async () => {
                    const bubbleBox = await bubble.boundingBox();
                    if (!bubbleBox) return Infinity;
                    const toolbarBox = (await toolbar.boundingBox())!;
                    return Math.abs(bubbleBox.y - (toolbarBox.y + toolbarBox.height + 8));
                })
                .toBeLessThanOrEqual(1);
        };
        await page.getByRole('button', { name: 'Start work' }).click({ timeout: 45_000 });
        await expect(reply.locator('[data-run-trigger]')).toHaveAttribute('aria-expanded', 'true');
        await expect
            .poll(() => viewport.evaluate((el) => el.scrollHeight - el.clientHeight - el.scrollTop))
            .toBeLessThanOrEqual(2);
        const firstAnswerFrame = reply.evaluate(
            (element) =>
                new Promise<number>((resolve) => {
                    const observer = new MutationObserver(() => {
                        if (!element.textContent?.includes('The beginning of this reply.')) return;
                        observer.disconnect();
                        requestAnimationFrame(() => {
                            resolve(
                                element.querySelector('.t-acc-panel')!.getBoundingClientRect()
                                    .height
                            );
                        });
                    });
                    observer.observe(element, {
                        childList: true,
                        characterData: true,
                        subtree: true,
                    });
                })
        );
        await page.getByRole('button', { name: 'Start final reply' }).click();
        if (finalPhase === 'declared') {
            expect(await firstAnswerFrame).toBe(0);
            await expectPromptAtTop();
        } else {
            expect(await firstAnswerFrame).toBeGreaterThan(0);
        }
        await card.screenshot({ path: testInfo.outputPath('first-answer-line.png') });
        await expect(
            reply.getByText('The beginning of this reply.', { exact: true })
        ).toBeInViewport();
        await expect(viewport.getByRole('log')).toHaveAttribute('aria-busy', 'true');
        await expect(reply.locator('[data-run-trigger]')).toHaveAttribute(
            'aria-expanded',
            finalPhase === 'declared' ? 'false' : 'true'
        );
        await page.getByRole('button', { name: 'Finish reply' }).click();
        const savedReply = viewport.locator('[data-message-id="saved-reply"]');
        await expect(savedReply.getByText('30: Details for the reader.')).toBeAttached();
        await expect(savedReply.locator('[data-run-trigger]')).toHaveAttribute(
            'aria-expanded',
            'false'
        );
        await page.evaluate(() => document.fonts.ready);
        await expectPromptAtTop();
        await card.screenshot({
            path: testInfo.outputPath('reply-at-rest.png'),
            animations: 'disabled',
        });
        await expect(
            savedReply.getByText('The beginning of this reply.', { exact: true })
        ).toBeInViewport();
    });
}

test('user keeps work open and follows its latest output when tools resume after unmarked answer text', async ({
    page,
}) => {
    await page.goto(
        '/iframe.html?id=views-searchview-conversation-layout--automatic-scrolling-unmarked&viewMode=story'
    );
    const viewport = page.locator('.reading-viewport');
    const trigger = viewport.locator('[data-message-id="live-reply"] [data-run-trigger]');
    for (let attempt = 0; attempt < 2; attempt += 1) {
        await page
            .getByRole('button', { name: attempt === 0 ? 'Start work' : 'Resume work' })
            .click({ timeout: 45_000 });
        await expect(trigger).toHaveAttribute('aria-expanded', 'true');
        await expect
            .poll(() => viewport.evaluate((el) => el.scrollHeight - el.clientHeight - el.scrollTop))
            .toBeLessThanOrEqual(2);
        await expect(page.getByRole('button', { name: '滚动到最新消息' })).toHaveCount(0);
        await page.getByRole('button', { name: 'Start final reply' }).click();
        await expect(trigger).toHaveAttribute('aria-expanded', 'true');
        await expect(
            viewport.getByText('The beginning of this reply.', { exact: true })
        ).toBeInViewport();
    }
});

test('user reading earlier messages stays there when the live process folds', async ({ page }) => {
    await page.setViewportSize({ width: 798, height: 820 });
    await page.goto(
        '/iframe.html?id=views-searchview-conversation-layout--automatic-scrolling&viewMode=story'
    );
    const viewport = page.locator('.reading-viewport');
    await page.getByRole('button', { name: 'Start work' }).click({ timeout: 45_000 });
    await page.evaluate(() => document.fonts.ready);
    await expect
        .poll(() => viewport.evaluate((el) => el.scrollHeight - el.clientHeight - el.scrollTop))
        .toBeLessThanOrEqual(2);
    await viewport.focus();
    await page.keyboard.press('Home');
    const earlierMessage = viewport.locator('[data-message-id="question-0"]');
    await expect(earlierMessage).toBeInViewport({ ratio: 0.97 });
    await expect(earlierMessage).toHaveCSS('pointer-events', 'auto');
    // Row measurements can compensate the Home scroll. Preserve the settled reading position.
    const readingOffset = () =>
        earlierMessage.evaluate(
            (el) =>
                el.getBoundingClientRect().top -
                el.closest('[data-slot="message-scroller-viewport"]')!.getBoundingClientRect().top
        );
    const before = await readingOffset();
    await page.getByRole('button', { name: 'Start final reply' }).click();
    await expect(viewport.getByRole('log')).toHaveAttribute('aria-busy', 'true');
    expect(await readingOffset()).toBe(before);
    await page.getByRole('button', { name: 'Finish reply' }).click();
    await expect(viewport.getByRole('log')).toHaveAttribute('aria-busy', 'false');
    await expect(earlierMessage).toBeInViewport({ ratio: 0.97 });
    expect(await readingOffset()).toBe(before);
});

test('user opening a long conversation can reach either end without mounting the entire history', async ({
    page,
}) => {
    await page.goto(
        '/iframe.html?id=views-searchview-conversation-layout--follow-up&viewMode=story&args=previousTurns:100'
    );
    const viewport = page.locator('.reading-viewport');
    const rows = viewport.locator('[data-message-role]');
    await expect(viewport).toBeVisible({ timeout: 45_000 });
    await viewport.focus();
    for (const [key, id] of [
        ['End', 'answer-99'],
        ['Home', 'question-0'],
    ] as const) {
        await page.keyboard.press(key);
        await expect(viewport.locator(`[data-message-id="${id}"]`)).toBeInViewport();
        expect(await rows.count()).toBeLessThan(100);
    }
});

for (const previousTurns of [1, 5, 7]) {
    test(`user continuing after ${previousTurns} turns keeps the preceding answer in place through the first token`, async ({
        page,
    }) => {
        await page.goto(
            `/iframe.html?id=views-searchview-conversation-layout--follow-up&viewMode=story&args=previousTurns:${previousTurns}`
        );
        const answer = page.locator(`[data-message-id="answer-${previousTurns - 1}"]`);
        await expect(answer).toBeVisible({ timeout: 45_000 });
        await page.evaluate(() => document.fonts.ready);
        await answer.scrollIntoViewIfNeeded();
        const original = (await answer.elementHandle())!;
        const offset = () =>
            answer.evaluate((el) => {
                const viewport = el.closest('section')!;
                return (
                    el.getBoundingClientRect().top -
                    viewport.getBoundingClientRect().top +
                    viewport.scrollTop
                );
            });
        const before = await offset();
        for (const action of ['Send follow-up', 'Receive first token']) {
            await page.getByRole('button', { name: action }).click();
            const nextAnswer = page.locator('[data-message-id="next-answer"]');
            if (action === 'Send follow-up') {
                await expect(nextAnswer.locator('[data-run-row]')).toBeVisible();
            } else {
                await expect(nextAnswer).toContainText('Next answer');
            }
            expect(await original.evaluate((el) => el.isConnected)).toBe(true);
            expect(Math.abs((await offset()) - before)).toBeLessThanOrEqual(1);
        }
    });
}

for (const width of [420, 750]) {
    test(`user waiting for the first reply at ${width}px sees balanced space above the bubble and below loading`, async ({
        page,
    }, testInfo) => {
        await page.setViewportSize({ width: width + 48, height: 580 });
        await page.goto(
            `/iframe.html?id=views-searchview-conversation-layout--waiting&viewMode=story&args=width:${width}`
        );
        const card = page.getByTestId('conversation-layout');
        const bubble = card.getByTestId('user-message-bubble');
        const workHeader = card.locator('[data-run-row]');
        await expect(workHeader).toBeVisible({ timeout: 45_000 });
        await expect(card.getByTestId('search-bar').locator('.tiptap')).toBeVisible();
        await page.evaluate(() => document.fonts.ready);
        const bubbleBox = (await bubble.boundingBox())!;
        const header = (await workHeader.boundingBox())!;
        const loading = card.getByRole('status', { name: '等待模型响应' });
        await expect(loading).toBeVisible();
        const loadingBox = (await loading.boundingBox())!;
        const toolbar = (await card.locator('.toolbar-fade-overlay').boundingBox())!;
        const leadingIcon = (await card
            .locator('.toolbar-fade-overlay svg')
            .first()
            .boundingBox())!;
        const composer = (await card.getByTestId('search-bar').boundingBox())!;
        const upperGap = bubbleBox.y - (toolbar.y + toolbar.height);
        const lowerGap = composer.y - (loadingBox.y + loadingBox.height);
        await card.screenshot({ path: testInfo.outputPath(`waiting-${width}.png`) });
        await testInfo.attach('visible-gaps', {
            body: JSON.stringify({ upperGap, lowerGap }),
            contentType: 'application/json',
        });
        expect(Math.abs(upperGap - 24)).toBeLessThanOrEqual(1);
        expect(Math.abs(lowerGap - 24)).toBeLessThanOrEqual(1);
        expect(Math.abs(header.x - leadingIcon.x)).toBeLessThanOrEqual(1);

        await page.getByRole('button', { name: '显示首行回复' }).click();
        const answer = card.getByRole('paragraph').filter({ hasText: '可以。' }).first();
        await expect(answer).toBeVisible();
        await expect(loading).toHaveCount(0);
        expect(Math.abs((await bubble.boundingBox())!.y - bubbleBox.y)).toBeLessThanOrEqual(1);
        await card.screenshot({ path: testInfo.outputPath(`answered-${width}.png`) });
    });

    test(`user given a conversation at ${width}px when reading and scrolling then sees aligned edges without an outer scrollbar`, async ({
        page,
    }, testInfo) => {
        await page.emulateMedia({ reducedMotion: 'reduce' });
        await page.setViewportSize({ width: width + 48, height: 760 });
        await page.goto(
            '/iframe.html?id=views-searchview-conversation-layout--scrolling&viewMode=story'
        );
        const card = page.getByTestId('conversation-layout');
        const viewport = card.locator('.reading-viewport');
        const content = card.locator('[data-slot="message-scroller-content"]');
        await expect(viewport).toBeVisible({ timeout: 45_000 });
        await page.evaluate(() => document.fonts.ready);
        await viewport.focus();
        await page.keyboard.press('Home');
        await expect.poll(() => viewport.evaluate((el) => el.scrollTop)).toBe(0);
        await card.screenshot({ path: testInfo.outputPath('conversation.png') });

        const insets = await content.evaluate((element) => {
            const frame = element.closest('[data-slot="reading-frame"]')!.getBoundingClientRect();
            const box = element.getBoundingClientRect();
            const bubble = element.querySelector('[data-testid="user-message-bubble"]')!;
            return {
                left: box.left - frame.left,
                right: frame.right - box.right,
                bubbleRight: frame.right - bubble.getBoundingClientRect().right,
            };
        });
        for (const [edge, inset] of Object.entries(insets)) {
            expect.soft(inset, edge).toBe(24);
        }

        const toolbar = card.locator('.toolbar-fade-overlay');
        await toolbar.hover({ position: { x: width / 2, y: 20 } });
        await expect.soft(toolbar).toHaveCSS('cursor', 'default');
        await page.mouse.down();
        await expect.soft(toolbar).toHaveCSS('cursor', 'default');
        await page.mouse.up();

        const expectHiddenScrollbar = async () => {
            expect
                .soft(
                    await viewport.evaluate((el) => {
                        const element = el as HTMLElement;
                        return {
                            display: getComputedStyle(element, '::-webkit-scrollbar').display,
                            gutter: element.offsetWidth - element.clientWidth,
                        };
                    })
                )
                .toEqual({ display: 'none', gutter: 0 });
        };
        await viewport.hover({ position: { x: 60, y: 140 } });
        await page.mouse.wheel(0, 160);
        await expect.poll(() => viewport.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
        await expectHiddenScrollbar();
        await viewport.focus();
        await page.keyboard.press('Home');
        await expect.poll(() => viewport.evaluate((el) => el.scrollTop)).toBe(0);
        await expect(viewport).toBeFocused();
        // scrollTop rounds to zero before the native Home scroll and Virtua settle.
        await expect(viewport.locator('[data-message-id="user-1"]')).toHaveCSS(
            'pointer-events',
            'auto'
        );
        await viewport.press('PageDown');
        await expect.poll(() => viewport.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
        await expectHiddenScrollbar();

        const code = card.locator('.code-editor-container').first();
        await code.scrollIntoViewIfNeeded();
        await expect(code.locator('diffs-container')).toBeAttached();
        await expect
            .poll(() => code.evaluate((el) => el.scrollWidth - el.clientWidth))
            .toBeGreaterThan(0);
        await code.hover();
        await expect
            .poll(() =>
                code.evaluate(
                    (el) => getComputedStyle(el, '::-webkit-scrollbar-thumb').backgroundColor
                )
            )
            .not.toMatch(/(?:\/ 0\)|rgba\([^)]*, 0\))$/);
        const codeBar = await code.evaluate((el) => {
            const track = getComputedStyle(el, '::-webkit-scrollbar');
            const thumb = getComputedStyle(el, '::-webkit-scrollbar-thumb');
            return {
                display: track.display,
                size: parseFloat(track.height) - parseFloat(thumb.borderTopWidth) * 2,
            };
        });
        expect(codeBar).toEqual({ display: 'block', size: 3 });
        // Hover can scroll the outer list. Virtua disables row input until that scroll settles.
        await expect(code).toHaveCSS('pointer-events', 'auto');
        await page.mouse.wheel(120, 0);
        await expect.poll(() => code.evaluate((el) => el.scrollLeft)).toBeGreaterThan(0);
        await expectHiddenScrollbar();

        const rail = card.locator('[data-slot="message-scroller-rail"]');
        const railBounds = (await rail.boundingBox())!;
        const contentBounds = (await content.boundingBox())!;
        expect.soft(railBounds.x).toBeGreaterThanOrEqual(contentBounds.x + contentBounds.width);
        await rail.locator('button').first().hover();
        const tick = rail.locator('[data-slot="message-scroller-tick"]').first();
        await expect
            .poll(async () => (await tick.boundingBox())!.x)
            .toBeGreaterThanOrEqual(contentBounds.x + contentBounds.width);
    });
}
