import { afterEach, describe, expect, it, vi } from 'vitest';

import { createNativeWindowPresentation } from '@/platform/windows/presentation';

const { current } = vi.hoisted(() => ({
    current: {
        label: 'main',
        scaleFactor: vi.fn(async () => 1),
        onScaleChanged: vi.fn(async () => () => undefined),
    },
}));
vi.mock('@tauri-apps/api/window', () => ({ getCurrentWindow: () => current }));

describe('given a stationary search host with monitor-compensating zoom', () => {
    afterEach(() => vi.unstubAllGlobals());

    it('user moves to a higher DPI display and gets renderer coordinates for preparation and resize', async () => {
        vi.stubGlobal('devicePixelRatio', 2);
        const search = createNativeWindowPresentation().search;
        expect(await search.scaleFactor()).toBe(2);
    });

    it('user changes monitor scale without moving the host and receives the browser scale change once', async () => {
        vi.stubGlobal('devicePixelRatio', 1);
        const scales: number[] = [];
        const search = createNativeWindowPresentation().search;
        const stop = await search.onScaleChanged(({ payload }) => scales.push(payload.scaleFactor));
        try {
            vi.stubGlobal('devicePixelRatio', 1.5);
            window.dispatchEvent(new Event('resize'));
            window.dispatchEvent(new Event('resize'));
            expect(scales).toEqual([1.5]);
            stop();
            vi.stubGlobal('devicePixelRatio', 2);
            window.dispatchEvent(new Event('resize'));
            expect(scales).toEqual([1.5]);
        } finally {
            stop();
        }
    });
});
