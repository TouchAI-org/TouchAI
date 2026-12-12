import { expect, test } from '@playwright/test';

test.setTimeout(60_000);

const EMPTY_STORY = 'views-settings-built-in-tools--allowed-directories-empty';
const LIST_STORY = 'views-settings-built-in-tools--allowed-directories-list';

for (const width of [720, 420]) {
    test(`user given the Bash tool settings at ${width}px when reading the working directories then sees them last with the shared section header`, async ({
        page,
    }, testInfo) => {
        await page.emulateMedia({ reducedMotion: 'reduce' });
        await page.setViewportSize({ width, height: 900 });
        await page.goto(`/iframe.html?id=${EMPTY_STORY}&viewMode=story`);
        const section = page.getByTestId('bash-allowed-directories');
        await expect(section).toBeVisible();
        await page.evaluate(() => document.fonts.ready);

        // The list owns the bottom of the panel: nothing follows it.
        expect(
            await section.evaluate((element) => element.parentElement?.lastElementChild === element)
        ).toBe(true);

        const heading = section.getByRole('heading', { name: '允许工作目录' });
        await expect(heading).toBeVisible();
        const headingStyle = await heading.evaluate((element) => {
            const style = getComputedStyle(element);
            return { fontSize: style.fontSize, fontWeight: style.fontWeight };
        });
        expect(headingStyle.fontWeight).toBe('500');

        // Same header anatomy as the browser blocklist section: one quiet add action.
        const addButton = section.getByRole('button', { name: '添加目录' });
        expect(await addButton.count()).toBeGreaterThan(0);
        await expect(section.getByText('未限制目录')).toBeVisible();
        await expect(section.getByText('未设置时运行时允许全部路径')).toBeVisible();

        await page.locator('#storybook-root').screenshot({
            path: testInfo.outputPath(`bash-empty-${width}.png`),
            animations: 'disabled',
        });
    });

    test(`user given the Bash tool settings at ${width}px when adding a directory then sees the path row above the empty hint`, async ({
        page,
    }, testInfo) => {
        await page.emulateMedia({ reducedMotion: 'reduce' });
        await page.setViewportSize({ width, height: 900 });
        await page.goto(`/iframe.html?id=${EMPTY_STORY}&viewMode=story`);
        const section = page.getByTestId('bash-allowed-directories');
        await expect(section).toBeVisible();
        await page.evaluate(() => document.fonts.ready);

        await section.getByRole('button', { name: '添加目录' }).first().click();

        const pathField = section.getByRole('textbox');
        await expect(pathField).toHaveValue('D:\\Project\\TouchAI');
        await expect(pathField).toHaveAttribute('readonly', '');
        await expect(section.getByRole('button', { name: '选择目录' })).toBeVisible();
        await expect(section.getByRole('button', { name: '移除目录' })).toBeVisible();
        await expect(section.getByText('未限制目录')).toBeHidden();

        await page.locator('#storybook-root').screenshot({
            path: testInfo.outputPath(`bash-row-${width}.png`),
            animations: 'disabled',
        });
    });
}

test('user given stored working directories when reading the list then sees one quiet row per path above the panel edge', async ({
    page,
}, testInfo) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.setViewportSize({ width: 720, height: 900 });
    await page.goto(`/iframe.html?id=${LIST_STORY}&viewMode=story`);
    const section = page.getByTestId('bash-allowed-directories');
    await expect(section).toBeVisible();
    await page.evaluate(() => document.fonts.ready);

    const rows = section.getByRole('textbox');
    await expect(rows).toHaveCount(2);
    await expect(rows.first()).toHaveValue('D:\\Project\\TouchAI');
    expect(await section.getByText('未限制目录').count()).toBe(0);
    expect(
        await section.evaluate((element) => element.parentElement?.lastElementChild === element)
    ).toBe(true);

    await page.locator('#storybook-root').screenshot({
        path: testInfo.outputPath('bash-list.png'),
        animations: 'disabled',
    });
});
