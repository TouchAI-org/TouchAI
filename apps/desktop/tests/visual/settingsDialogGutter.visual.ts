import { expect, test } from '@playwright/test';

// The first story build after a cold Storybook start is slow; every visual spec here
// gives it room instead of racing the default 30s.
test.setTimeout(120_000);

test('user opening a dialog with a scrolling body sees the options keep the dialog padding instead of one scrollbar inward', async ({
    page,
}) => {
    await page.setViewportSize({ width: 900, height: 760 });
    await page.goto('/iframe.html?id=settings-scope-dialog-body--open&viewMode=story');

    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible({ timeout: 30_000 });
    await expect(dialog.getByText('Preferences')).toBeVisible({ timeout: 30_000 });

    const edges = await dialog.evaluate((element) => {
        const body = element.querySelector<HTMLElement>('.settings-scrollbar')!;
        const group = body.firstElementChild as HTMLElement;
        const footer = element.lastElementChild as HTMLElement;
        const box = element.getBoundingClientRect();
        return {
            // The dialog's own padding, which the title and the footer both honour.
            padding: Math.round(parseFloat(getComputedStyle(element).paddingLeft)),
            body: Math.round(body.getBoundingClientRect().left - box.left),
            group: Math.round(group.getBoundingClientRect().left - box.left),
            footer: Math.round(footer.getBoundingClientRect().left - box.left),
            reserved: body.offsetWidth - body.clientWidth,
            trailing: Math.round(
                body.getBoundingClientRect().right - group.getBoundingClientRect().right
            ),
        };
    });

    // The scrollport sits on the dialog padding, and its options keep that same edge.
    expect(Math.abs(edges.body - edges.padding)).toBeLessThanOrEqual(1);
    expect(Math.abs(edges.group - edges.footer)).toBeLessThanOrEqual(1);
    // Only the thumb is reserved, so the options never lose their left edge to it.
    expect(Math.abs(edges.reserved - edges.trailing)).toBeLessThanOrEqual(1);
    expect(edges.trailing).toBeGreaterThan(0);
});
