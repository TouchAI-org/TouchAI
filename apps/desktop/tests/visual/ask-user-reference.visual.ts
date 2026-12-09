import { expect, test } from '@playwright/test';

test.setTimeout(60_000);

test('user given an empty focused composer can navigate questions and choices without clicking the panel', async ({
    page,
}) => {
    await page.goto(
        '/iframe.html?id=views-searchview-compact-controls--reference-questions&viewMode=story'
    );
    const panel = page.locator('.ask-user-questions-root');
    const composer = page.locator('[data-testid="search-editor-host"] [contenteditable="true"]');
    const question = panel.getByRole('heading');
    await expect(panel).toBeVisible({ timeout: 30_000 });
    await expect(question).toHaveText('你希望使用哪种身份验证方式？');
    await composer.focus();
    await page.keyboard.press('ArrowRight');
    await expect(question).toHaveText('需要支持哪些登录方式？');
    await page.keyboard.press('ArrowLeft');
    await expect(question).toHaveText('你希望使用哪种身份验证方式？');
    await composer.focus();
    await page.keyboard.press('ArrowUp');
    await expect(panel.getByRole('textbox')).toBeFocused();
    await composer.focus();
    await page.keyboard.press('ArrowDown');
    const first = panel.getByRole('radio', { name: 'Session Cookie' });
    const second = panel.getByRole('radio', { name: 'JWT Bearer' });
    await expect(first).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect(second).toBeFocused();
    await page.keyboard.press('ArrowUp');
    await expect(first).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(first).toHaveAttribute('aria-checked', 'true');
    await page.keyboard.press('ArrowRight');
    await expect(question).toHaveText('需要支持哪些登录方式？');
    await page.keyboard.press('ArrowRight');
    await expect(question).toHaveText('登录状态需要保留多久？');
    await page.keyboard.press('ArrowRight');
    await expect(page.locator('output')).toBeEmpty();
    await panel.getByRole('button', { name: '返回', exact: true }).click();
    await panel.getByRole('button', { name: '返回', exact: true }).click();
    await expect(first).toHaveAttribute('aria-checked', 'true');
});

test('user given a draft or a custom answer can move the caret without leaving the question', async ({
    page,
}) => {
    await page.goto(
        '/iframe.html?id=views-searchview-compact-controls--reference-questions&viewMode=story'
    );
    const panel = page.locator('.ask-user-questions-root');
    const composer = page.locator('[data-testid="search-editor-host"] [contenteditable="true"]');
    await composer.fill('ac');
    await composer.press('End');
    await composer.press('ArrowLeft');
    await page.keyboard.type('b');
    await expect(composer).toHaveText('abc');
    const other = panel.getByRole('textbox');
    await other.fill('xz');
    await other.press('ArrowLeft');
    await page.keyboard.type('y');
    await other.press('ArrowRight');
    await expect(other).toHaveValue('xyz');
    await expect(panel.getByText('1 / 3', { exact: true })).toBeVisible();
});

for (const width of [420, 750]) {
    test(`user given a ${width}px question card when reviewing answers then selects by letter and confirms without losing earlier choices`, async ({
        page,
    }, testInfo) => {
        await page.setViewportSize({ width: width + 48, height: 650 });
        await page.goto(
            `/iframe.html?id=views-searchview-compact-controls--reference-questions&viewMode=story&args=width:${width}`
        );
        const panel = page.locator('.ask-user-questions-root');
        await expect(panel).toBeVisible({ timeout: 30_000 });
        await page.evaluate(() => document.fonts.ready);
        const rows = panel.getByRole('radio');
        await expect(rows).toHaveCount(3);
        for (const [index, label] of ['A', 'B', 'C'].entries()) {
            await expect(rows.nth(index).getByText(label, { exact: true })).toBeVisible();
        }
        await expect(panel.getByText('1 / 3', { exact: true })).toBeVisible();
        const continueButton = panel.locator('[data-slot="ask-user-continue"]');
        await expect(continueButton).toBeDisabled();
        const bounds = (await panel.boundingBox())!;
        const surface = (await page.getByTestId('compact-controls').boundingBox())!;
        expect(bounds.height).toBeLessThanOrEqual(surface.height * 0.75 + 1);
        const alignment = await panel.evaluate((element) => {
            const heading = element
                .querySelector('[data-slot="ask-user-heading"]')!
                .getBoundingClientRect();
            const row = element.querySelector('[role="radio"]')!.getBoundingClientRect();
            const footer = element.querySelector('[data-slot="ask-user-footer"]')!;
            const footerBounds = footer.getBoundingClientRect();
            const style = getComputedStyle(footer);
            return {
                heading: [heading.left, heading.right],
                row: [row.left, row.right],
                footer: [
                    footerBounds.left + parseFloat(style.paddingLeft),
                    footerBounds.right - parseFloat(style.paddingRight),
                ],
                horizontalOverflow: element.scrollWidth > element.clientWidth,
            };
        });
        expect(alignment.row).toEqual(alignment.heading);
        expect(alignment.footer).toEqual(alignment.heading);
        expect(alignment.horizontalOverflow).toBe(false);
        const buttonFont = await continueButton.evaluate(
            (element) => getComputedStyle(element).fontSize
        );
        await expect(panel.getByText('1 / 3', { exact: true })).toHaveCSS('font-size', buttonFont);
        await page.getByTestId('compact-controls').screenshot({
            path: testInfo.outputPath(`reference-default-${width}.png`),
        });

        const jwt = panel.getByRole('radio', { name: 'JWT Bearer' });
        await jwt.focus();
        await jwt.press('b');
        await expect(jwt).toHaveAttribute('aria-checked', 'true');
        await expect(panel.getByText('1 / 3', { exact: true })).toBeVisible();
        await expect(page.locator('output')).toBeEmpty();
        await expect(continueButton).toBeEnabled();
        await page.getByTestId('compact-controls').screenshot({
            path: testInfo.outputPath(`reference-selected-${width}.png`),
        });
        await jwt.press('Control+Enter');
        await expect(panel.getByText('2 / 3', { exact: true })).toBeVisible();
        const email = panel.getByRole('checkbox', { name: '邮箱与密码' });
        await expect(email).toBeFocused();
        await email.press('a');
        await email.press('b');
        await expect(panel.getByRole('checkbox', { checked: true })).toHaveCount(2);
        const optionBounds = await panel.getByRole('checkbox').evaluateAll((elements) =>
            elements.map((element) => {
                const rect = element.getBoundingClientRect();
                return { top: rect.top, bottom: rect.bottom };
            })
        );
        expect(optionBounds[1]!.top - optionBounds[0]!.bottom).toBeGreaterThanOrEqual(8);
        await page.getByTestId('compact-controls').screenshot({
            path: testInfo.outputPath(`reference-multiple-${width}.png`),
        });
        await panel.getByRole('button', { name: '返回', exact: true }).click();
        await expect(jwt).toHaveAttribute('aria-checked', 'true');
        await continueButton.click();
        await expect(panel.getByRole('checkbox', { checked: true })).toHaveCount(2);
        await continueButton.click();
        await expect(panel.getByText('3 / 3', { exact: true })).toBeVisible();
        await panel.getByRole('radio', { name: '一周', exact: true }).click();
        await expect(page.locator('output')).toBeEmpty();
        await continueButton.click();
        await expect(page.locator('output')).toHaveText('answered');
    });
}

test('user given question shortcuts when pressing Escape or activating a footer button then skips or continues the current question once', async ({
    page,
}) => {
    test.setTimeout(120_000);
    await page.goto(
        '/iframe.html?id=views-searchview-compact-controls--reference-questions&viewMode=story'
    );
    const panel = page.locator('.ask-user-questions-root');
    await expect(panel).toBeVisible({ timeout: 30_000 });
    const firstChoice = panel.getByRole('radio', { name: 'Session Cookie' });
    const skip = panel.getByRole('button', { name: '跳过', exact: true });
    await expect(skip).toHaveAttribute('aria-keyshortcuts', 'Escape');
    await expect(skip).toContainText('Esc');
    await firstChoice.press('Escape');
    await expect(panel.getByText('2 / 3', { exact: true })).toBeVisible();
    await expect(page.locator('output')).toBeEmpty();
    await panel.getByRole('button', { name: '返回', exact: true }).click();
    await expect(panel.getByText('1 / 3', { exact: true })).toBeVisible();
    await firstChoice.focus();
    await firstChoice.press('Tab');
    await expect(panel.getByRole('textbox')).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(panel.getByRole('button', { name: '下一题', exact: true })).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(skip).toBeFocused();
    await skip.press('Enter');
    await expect(panel.getByText('2 / 3', { exact: true })).toBeVisible();
    await expect(page.locator('output')).toBeEmpty();

    const email = panel.getByRole('checkbox', { name: '邮箱与密码' });
    await email.focus();
    await email.press('a');
    await expect(email).toHaveAttribute('aria-checked', 'true');
    await skip.focus();
    await skip.press('Tab');
    const continueButton = panel.getByRole('button', { name: '继续', exact: true });
    await expect(continueButton).toBeFocused();
    await continueButton.press('Enter');
    await expect(panel.getByText('3 / 3', { exact: true })).toBeVisible();
    await expect(page.locator('output')).toBeEmpty();

    await panel.getByRole('button', { name: '返回', exact: true }).click();
    await expect(email).toHaveAttribute('aria-checked', 'true');
    await email.press('Enter');
    await expect(panel.getByText('3 / 3', { exact: true })).toBeVisible();
    const week = panel.getByRole('radio', { name: '一周', exact: true });
    await week.press('Enter');
    await expect(week).toHaveAttribute('aria-checked', 'true');
    await expect(page.locator('output')).toBeEmpty();
    await week.press('Enter');
    await expect(page.locator('output')).toHaveText('answered');
});
