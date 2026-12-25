import { expect, type Page, test } from '@playwright/test';

test.setTimeout(90_000);

const NARROW_SERVER_STORY =
    '/iframe.html?id=views-settings-list-actions--narrow-server-card&viewMode=story';

async function openNarrowServerCard(page: Page, oversized = false) {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.setViewportSize({ width: 420, height: 420 });
    await page.goto(oversized ? `${NARROW_SERVER_STORY}&args=oversized:true` : NARROW_SERVER_STORY);
    await page.getByRole('heading', { name: 'tapd' }).waitFor({ timeout: 30_000 });
    await page.evaluate(() => document.fonts.ready);
    return page.locator('button').filter({ has: page.getByRole('heading', { name: 'tapd' }) });
}

test('user given a narrow MCP server list when reading a connected versioned server then sees its state and badges unbroken', async ({
    page,
}, testInfo) => {
    const card = await openNarrowServerCard(page);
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

test('user given an oversized MCP server version when reading its card then sees the version wrap whole and truncate without overflowing', async ({
    page,
}) => {
    const versionText = '1.30.0-release-candidate-20261225-build-1234567890';
    const card = await openNarrowServerCard(page, true);
    const status = card.getByText('已连接', { exact: true });
    const transport = card.getByText('Stdio', { exact: true });
    const version = card.getByText(versionText, { exact: true });

    await expect(status).toBeVisible();
    await expect(transport).toBeVisible();
    await expect(version).toBeVisible();

    const geometry = await card.evaluate((element) => {
        const metadata = element.children[1] as HTMLElement;
        const statusGroup = metadata.children[0] as HTMLElement;
        const statusText = statusGroup.querySelector('span')!;
        const transportBadge = metadata.children[1] as HTMLElement;
        const versionBadge = metadata.children[2] as HTMLElement;
        const rect = (node: Element) => node.getBoundingClientRect();
        const lineRects = (node: Element) => {
            const range = document.createRange();
            const text = [...node.childNodes].find(
                (child) => child.nodeType === Node.TEXT_NODE && child.textContent?.trim()
            );
            range.selectNodeContents(text ?? node);
            return range.getClientRects().length;
        };
        const versionStyle = getComputedStyle(versionBadge);
        return {
            statusLines: lineRects(statusText),
            transportLines: lineRects(transportBadge),
            versionHeight: rect(versionBadge).height,
            transportBottom: rect(transportBadge).bottom,
            versionTop: rect(versionBadge).top,
            versionLeft: rect(versionBadge).left,
            versionRight: rect(versionBadge).right,
            metadataLeft: rect(metadata).left,
            metadataRight: rect(metadata).right,
            metadataOverflow: metadata.scrollWidth - metadata.clientWidth,
            cardOverflow: element.scrollWidth - element.clientWidth,
            versionTruncated: versionBadge.scrollWidth > versionBadge.clientWidth,
            versionTextOverflow: versionStyle.textOverflow,
            versionOverflow: versionStyle.overflow,
            versionWhiteSpace: versionStyle.whiteSpace,
        };
    });

    expect(geometry.statusLines).toBe(1);
    expect(geometry.transportLines).toBe(1);
    expect(geometry.versionHeight).toBeLessThan(24);
    expect(geometry.versionTop).toBeGreaterThanOrEqual(geometry.transportBottom);
    expect(geometry.versionLeft).toBeGreaterThanOrEqual(geometry.metadataLeft - 0.5);
    expect(geometry.versionRight).toBeLessThanOrEqual(geometry.metadataRight + 0.5);
    expect(geometry.metadataOverflow).toBeLessThanOrEqual(0);
    expect(geometry.cardOverflow).toBeLessThanOrEqual(0);
    expect(geometry.versionTruncated).toBe(true);
    expect(geometry.versionTextOverflow).toBe('ellipsis');
    expect(geometry.versionOverflow).toBe('hidden');
    expect(geometry.versionWhiteSpace).toBe('nowrap');
});
