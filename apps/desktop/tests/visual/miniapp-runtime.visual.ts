import { expect, test } from '@playwright/test';

test('user opens a complete application and retains calculation input across theme changes', async ({
    page,
}) => {
    await page.goto('/iframe.html?id=miniapps-html-runtime--fixed-parameters&viewMode=story');
    const frame = page.frameLocator('iframe');
    await expect(page.getByTestId('runtime-status')).toHaveText('ready');
    await expect(frame.locator('#payment')).toHaveText('CN¥1,347.13');
    await expect(frame.locator('#currency')).toHaveText('CNY');
    await expect(frame.locator('#term')).toHaveText('360 months');
    await frame.locator('#principal').fill('600000');
    await expect(frame.locator('#payment')).toHaveText('CN¥2,694.27');
    const source = await page.locator('iframe').getAttribute('srcdoc');
    const background = await frame
        .locator('body')
        .evaluate((body) => getComputedStyle(body).backgroundColor);
    await page.getByRole('button', { name: 'Toggle theme' }).click();
    await expect(frame.locator('body')).not.toHaveCSS('background-color', background);
    await expect(frame.locator('#principal')).toHaveValue('600000');
    await expect(frame.locator('#payment')).toHaveText('CN¥2,694.27');
    await expect(page.locator('iframe')).toHaveAttribute('srcdoc', source!);
    await page.getByRole('button', { name: 'Toggle app' }).click();
    await expect(page.locator('iframe')).toHaveCount(0);
    await expect(page.getByTestId('runtime-status')).toHaveText('disposed');
    await page.getByRole('button', { name: 'Toggle app' }).click();
    await expect(page.getByTestId('runtime-status')).toHaveText('ready');
    await expect(frame.locator('#principal')).toHaveValue('300000');
});

test('user runs an app with independent styles and recovers from invalid input', async ({
    page,
}) => {
    await page.goto('/iframe.html?id=miniapps-html-runtime--independent-styles&viewMode=story');
    const frame = page.frameLocator('iframe');
    await expect(page.getByTestId('runtime-status')).toHaveText('ready');
    const background = await frame
        .locator('body')
        .evaluate((body) => getComputedStyle(body).backgroundColor);
    await frame.locator('#input').fill('broken');
    await frame.getByRole('button', { name: 'Format JSON' }).click();
    await expect(frame.getByRole('alert')).toBeVisible();
    await frame.locator('#input').fill('{"amount":12}');
    await frame.getByRole('button', { name: 'Format JSON' }).click();
    await expect(frame.getByRole('alert')).toBeHidden();
    await expect(frame.locator('#result')).toHaveText('{\n  "amount": 12\n}');
    await page.getByRole('button', { name: 'Toggle theme' }).click();
    await expect(frame.locator('body')).toHaveCSS('background-color', background);
    await expect(frame.locator('#input')).toHaveValue('{"amount":12}');
    expect(
        await frame
            .locator('html')
            .evaluate((element) => element.style.getPropertyValue('--touchai-color-text'))
    ).toBe('');
});

for (const width of [420, 900]) {
    test(`user reads the application without horizontal scrolling at ${width}px viewport width`, async ({
        page,
    }, testInfo) => {
        await page.setViewportSize({ width, height: 700 });
        await page.goto('/iframe.html?id=miniapps-html-runtime--fixed-parameters&viewMode=story');
        await expect(page.getByTestId('runtime-status')).toHaveText('ready');
        const frame = page.frameLocator('iframe');
        await expect(frame.locator('#payment')).toBeVisible();
        expect(
            await frame.locator('html').evaluate((root) => root.scrollWidth <= root.clientWidth)
        ).toBe(true);
        expect(
            await page.locator('html').evaluate((root) => root.scrollWidth <= root.clientWidth)
        ).toBe(true);
        await page.screenshot({ path: testInfo.outputPath(`loan-${width}.png`) });
    });
}

test('user runs application scripts without exposing parent content, browser storage or direct network access', async ({
    page,
}) => {
    const requests: string[] = [];
    await page.route('https://miniapp-boundary.invalid/**', async (route) => {
        requests.push(route.request().url());
        await route.abort();
    });
    await page.goto('/iframe.html?id=miniapps-html-runtime--fixed-parameters&viewMode=story');
    await expect(page.getByTestId('runtime-status')).toHaveText('ready');
    const result = await page
        .frameLocator('iframe')
        .locator('html')
        .evaluate(async () => {
            const denied: string[] = [];
            try {
                void window.parent.document.body;
            } catch {
                denied.push('parent');
            }
            try {
                localStorage.setItem('miniapp-test', 'value');
            } catch {
                denied.push('storage');
            }
            try {
                await fetch('https://miniapp-boundary.invalid/probe');
            } catch {
                denied.push('network');
            }
            return denied;
        });
    expect(result).toEqual(['parent', 'storage', 'network']);
    expect(requests).toEqual([]);
});
