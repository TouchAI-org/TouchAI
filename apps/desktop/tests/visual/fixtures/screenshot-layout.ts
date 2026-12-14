import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

import type { Locator } from '@playwright/test';

const captureStylePath = fileURLToPath(new URL('./screenshot-layout.css', import.meta.url));

/** Measure oversized stories with the same scrollbar policy Chromium uses during capture. */
export async function prepareScreenshot(
    target: Locator
): Promise<{ stylePath?: string; animations: 'disabled' }> {
    const page = target.page();
    await target.scrollIntoViewIfNeeded();
    /*
     * Motion-driven spinners keep running through `animations: 'disabled'`, so two
     * samples can show different frames of the same spinner. Capture in the
     * product's reduced-motion state, where those animations are settled.
     */
    await page.emulateMedia({ reducedMotion: 'reduce' });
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
    //
    // `animations: 'disabled'` cancels infinite animations to their initial state. Without
    // it a spinner (or a blinking caret) is captured on whatever frame the run happened to
    // reach, so one story drifts by a few pixels between two identical runs.
    const oversized = bounds.width > viewport.width || bounds.height > viewport.height;
    if (oversized) {
        /*
         * A capture hides native scrollbars. A scrollport can observe that temporary
         * height through ResizeObserver and keep the smaller value after the capture
         * restores the gutter, so the comparison's first sample and its retry disagree.
         * Capture once and discard it so the observed layout has settled before the
         * real comparison starts sampling.
         */
        await target.screenshot({
            style: await readFile(captureStylePath, 'utf8'),
            animations: 'disabled',
        });
    }
    return oversized
        ? { stylePath: captureStylePath, animations: 'disabled' }
        : { animations: 'disabled' };
}
