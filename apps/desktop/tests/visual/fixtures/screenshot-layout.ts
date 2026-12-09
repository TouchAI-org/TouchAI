import type { Locator } from '@playwright/test';

/** Keep Chromium's capture-time scrollbar policy in place while measuring the crop. */
export async function withScreenshotLayout<T>(
    target: Locator,
    capture: () => Promise<T>
): Promise<T> {
    const page = target.page();
    const viewport = page.viewportSize();
    const bounds = await target.boundingBox();
    if (!viewport || !bounds) throw new Error('A visible story and a fixed viewport are required');

    // Chromium hides scrollbars for captureBeyondViewport after Playwright measures
    // the crop. Apply that same setting first so native gutters cannot change its size.
    const oversized = bounds.width > viewport.width || bounds.height > viewport.height;
    const cdp = oversized ? await page.context().newCDPSession(page) : undefined;
    try {
        await cdp?.send('Emulation.setScrollbarsHidden', { hidden: true });
        await target.scrollIntoViewIfNeeded();
        // Code enhancement schedules nextTick and two layout animation frames.
        await page.evaluate(
            () =>
                new Promise<void>((resolve) =>
                    requestAnimationFrame(() =>
                        requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
                    )
                )
        );
        return await capture();
    } finally {
        if (cdp) {
            try {
                await cdp.send('Emulation.setScrollbarsHidden', { hidden: false });
            } finally {
                await cdp.detach();
            }
        }
    }
}
