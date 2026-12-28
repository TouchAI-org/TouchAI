import { expect, test } from '@playwright/test';

const remoteOrigin = 'https://receiver.example.test';
const remoteImage = `${remoteOrigin}/pixel?value=privacy-test`;
const responseImage =
    '<svg xmlns="http://www.w3.org/2000/svg" width="2" height="2"><rect width="2" height="2" fill="red"/></svg>';

async function interceptRemoteImage(page: import('@playwright/test').Page) {
    const requests: string[] = [];
    await page.route('**/*', async (route) => {
        const url = new URL(route.request().url());
        if (url.origin === remoteOrigin) {
            requests.push(url.href);
            await route.fulfill({ status: 200, contentType: 'image/svg+xml', body: responseImage });
            return;
        }
        await route.continue();
    });
    return requests;
}

test('user given a remote image with privacy protection when it renders then the browser sends no remote request and still loads a local asset', async ({
    page,
}) => {
    const requests = await interceptRemoteImage(page);
    await page.goto(
        '/iframe.html?id=tests-markdown-remote-images--privacy-protected&viewMode=story'
    );

    const markdown = page.locator('.touchai-markdown');
    await expect(markdown).toBeVisible({ timeout: 30_000 });
    await expect(markdown.getByRole('img', { name: 'Remote destination' })).toBeVisible();
    await expect(markdown.locator('img[alt="Remote destination"]')).toHaveCount(0);

    const localImage = markdown.locator('img[alt="Local asset"]');
    await expect(localImage).toBeVisible();
    await expect
        .poll(() =>
            localImage.evaluate((image) => {
                const element = image as HTMLImageElement;
                return element.complete && element.naturalWidth > 0;
            })
        )
        .toBe(true);
    expect(requests).toEqual([]);
});

test('user given a remote image without privacy protection when it renders then the remote destination loads', async ({
    page,
}) => {
    const requests = await interceptRemoteImage(page);
    await page.goto(
        '/iframe.html?id=tests-markdown-remote-images--privacy-disabled&viewMode=story'
    );

    const markdown = page.locator('.touchai-markdown');
    await expect(markdown).toBeVisible({ timeout: 30_000 });
    const remote = markdown.locator('img[alt="Remote destination"]');
    await expect(remote).toBeVisible();
    await expect
        .poll(() =>
            remote.evaluate((image) => {
                const element = image as HTMLImageElement;
                return element.complete && element.naturalWidth > 0;
            })
        )
        .toBe(true);
    expect(requests).toEqual([remoteImage]);
});
