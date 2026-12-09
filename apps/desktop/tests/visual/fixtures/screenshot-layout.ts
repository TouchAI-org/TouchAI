import { fileURLToPath } from 'node:url';

import type { Locator } from '@playwright/test';

const captureStylePath = fileURLToPath(new URL('./screenshot-layout.css', import.meta.url));

/** Measure oversized stories with the same scrollbar policy Chromium uses during capture. */
export async function prepareScreenshot(target: Locator): Promise<{ stylePath?: string }> {
    const page = target.page();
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
    const viewport = page.viewportSize();
    const bounds = await target.boundingBox();
    if (!viewport || !bounds) throw new Error('A visible story and a fixed viewport are required');

    // Playwright applies screenshot styles before measuring the crop, including in
    // shadow roots, and restores them afterward. CDP's hide flag alone does not
    // invalidate existing custom scrollbar gutters before that measurement.
    return bounds.width > viewport.width || bounds.height > viewport.height
        ? { stylePath: captureStylePath }
        : {};
}
