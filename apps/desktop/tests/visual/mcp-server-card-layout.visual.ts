import { expect, test } from '@playwright/test';

test.setTimeout(90_000);

test('user given a narrow MCP server list when reading a connected versioned server then sees its state and badges unbroken', async ({
    page,
}, testInfo) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.setViewportSize({ width: 420, height: 420 });
    await page.goto(
        '/iframe.html?id=views-settings-list-actions--narrow-server-card&viewMode=story'
    );
    await page.getByRole('heading', { name: 'tapd' }).waitFor({ timeout: 30_000 });
    await page.evaluate(() => document.fonts.ready);

    const card = page
        .locator('button')
        .filter({ has: page.getByRole('heading', { name: 'tapd' }) });
    const status = card.getByText('已连接', { exact: true });
    const transport = card.getByText('Stdio', { exact: true });
    const version = card.getByText('1.30.0', { exact: true });

    await expect(status).toBeVisible();
    await expect(transport).toBeVisible();
    await expect(version).toBeVisible();

    const geometry = await card.evaluate((element) => {
        const metadata = element.children[1] as HTMLElement;
        const statusText = metadata.querySelector('span')!;
        const statusRange = document.createRange();
        statusRange.selectNodeContents(statusText);
        const rect = (node: Element) => node.getBoundingClientRect();
        const centerY = (node: Element) => {
            const box = rect(node);
            return box.top + box.height / 2;
        };
        return {
            statusLines: statusRange.getClientRects().length,
            statusHeight: rect(statusText).height,
            transportHeight: rect(metadata.children[1]!).height,
            versionHeight: rect(metadata.children[2]!).height,
            statusLeft: rect(metadata.children[0]!).left,
            transportLeft: rect(metadata.children[1]!).left,
            statusCenterY: centerY(statusText),
            transportCenterY: centerY(metadata.children[1]!),
            transportTop: rect(metadata.children[1]!).top,
            versionTop: rect(metadata.children[2]!).top,
            metadataOverflow: metadata.scrollWidth - metadata.clientWidth,
            cardOverflow: element.scrollWidth - element.clientWidth,
        };
    });

    expect(geometry.statusLines).toBe(1);
    expect(geometry.statusHeight).toBeLessThan(24);
    expect(geometry.transportHeight).toBeLessThan(24);
    expect(geometry.versionHeight).toBeLessThan(24);
    expect(geometry.transportLeft).toBeGreaterThan(geometry.statusLeft);
    expect(Math.abs(geometry.transportCenterY - geometry.statusCenterY)).toBeLessThanOrEqual(1);
    expect(Math.abs(geometry.versionTop - geometry.transportTop)).toBeLessThanOrEqual(1);
    expect(geometry.metadataOverflow).toBeLessThanOrEqual(0);
    expect(geometry.cardOverflow).toBeLessThanOrEqual(0);

    await card.screenshot({
        path: testInfo.outputPath('mcp-server-card.png'),
        animations: 'disabled',
    });
});
