import { afterEach, describe, expect, it, vi } from 'vitest';

import { createNativeWindowPresentation } from '@/platform/windows/presentation';

const { current, monitorAtPoint, monitors, hostMonitor } = vi.hoisted(() => ({
    monitorAtPoint: vi.fn(),
    monitors: vi.fn(),
    hostMonitor: vi.fn(),
    current: {
        label: 'main',
        scaleFactor: vi.fn(async () => 1),
        onScaleChanged: vi.fn(async () => () => undefined),
    },
}));
vi.mock('@tauri-apps/api/window', () => ({
    getCurrentWindow: () => current,
    monitorFromPoint: monitorAtPoint,
    availableMonitors: monitors,
    currentMonitor: hostMonitor,
}));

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

    it('user disconnects a left display and recovers onto the nearest surviving display rather than the desktop host display', async () => {
        const makeMonitor = (x: number, width: number, scaleFactor: number) => ({
            position: { x, y: 0 },
            size: { width, height: 1080 },
            workArea: { position: { x, y: 0 }, size: { width, height: 1040 } },
            scaleFactor,
        });
        const primary = makeMonitor(0, 3840, 2);
        const left = makeMonitor(-1920, 1920, 1);
        monitorAtPoint.mockResolvedValue(null);
        monitors.mockResolvedValue([primary, left]);
        hostMonitor.mockResolvedValue(primary);
        const search = createNativeWindowPresentation().search;
        expect(await search.currentMonitor({ x: -2500, y: 500 })).toEqual(left);
        monitors.mockResolvedValue([]);
        expect(await search.currentMonitor({ x: -2500, y: 500 })).toEqual(primary);
    });
});
