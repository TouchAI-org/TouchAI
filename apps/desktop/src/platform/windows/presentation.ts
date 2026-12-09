import { getCurrentWebviewWindow } from '@tauri-apps/api/webviewWindow';
import {
    availableMonitors,
    currentMonitor,
    getCurrentWindow,
    type Monitor,
    monitorFromPoint,
} from '@tauri-apps/api/window';
import { exit } from '@tauri-apps/plugin-process';

import { native } from '@/platform/native';

function distanceToMonitor(point: { x: number; y: number }, monitor: Monitor) {
    const dx = Math.max(
        monitor.position.x - point.x,
        0,
        point.x - monitor.position.x - monitor.size.width
    );
    const dy = Math.max(
        monitor.position.y - point.y,
        0,
        point.y - monitor.position.y - monitor.size.height
    );
    return dx * dx + dy * dy;
}

/** The SDK handles stay in platform; callers receive declared commands and value events only. */
export function createNativeWindowPresentation() {
    const current = getCurrentWindow();
    return {
        label: current.label,
        chrome: {
            minimize: () => current.minimize(),
            close: () => current.close(),
            isMaximized: () => current.isMaximized(),
            maximize: () => current.maximize(),
            unmaximize: () => current.unmaximize(),
            setTitle: (title: string) => current.setTitle(title),
            onResized: (listener: () => void) => current.onResized(listener),
        },
        search: {
            openAttachmentFiles: () => native.dialog.openAttachmentFiles(),
            isAlwaysOnTop: () => current.isAlwaysOnTop(),
            setAlwaysOnTop: (value: boolean) => current.setAlwaysOnTop(value),
            // Logical visibility, not window-server visibility: a warm-parked
            // macOS window is ordered in but not presented to the user.
            isVisible: () => native.window.isSearchSurfaceVisible(),
            isFocused: () => current.isFocused(),
            startDragging: () => current.startDragging(),
            outerPosition: async () => {
                const { x, y } = await current.outerPosition();
                return { x, y };
            },
            innerSize: async () => {
                const { width, height } = await current.innerSize();
                return { width, height };
            },
            // DOM measurements use CSS pixels, including monitor-compensating WebView zoom.
            scaleFactor: async () => window.devicePixelRatio,
            currentMonitor: async (physicalPoint?: { x: number; y: number }) => {
                let pointedMonitor = physicalPoint
                    ? await monitorFromPoint(physicalPoint.x, physicalPoint.y)
                    : null;
                // Tauri returns null outside a display; match the native host's nearest-monitor rule.
                if (physicalPoint && !pointedMonitor) {
                    const monitors = await availableMonitors();
                    pointedMonitor = monitors.reduce<Monitor | null>(
                        (nearest, candidate) =>
                            !nearest ||
                            distanceToMonitor(physicalPoint, candidate) <
                                distanceToMonitor(physicalPoint, nearest)
                                ? candidate
                                : nearest,
                        null
                    );
                }
                const monitor = pointedMonitor ?? (await currentMonitor());
                return monitor
                    ? {
                          position: { ...monitor.position },
                          size: { ...monitor.size },
                          workArea: {
                              position: { ...monitor.workArea.position },
                              size: { ...monitor.workArea.size },
                          },
                          scaleFactor: monitor.scaleFactor,
                      }
                    : null;
            },
            onMoved: (listener: (event: { payload: { x: number; y: number } }) => void) =>
                current.onMoved(({ payload }) =>
                    listener({ payload: { x: payload.x, y: payload.y } })
                ),
            onScaleChanged: async (
                listener: (event: { payload: { scaleFactor: number } }) => void
            ) => {
                let previous = window.devicePixelRatio;
                const changed = () => {
                    const scaleFactor = window.devicePixelRatio;
                    if (scaleFactor === previous) return;
                    previous = scaleFactor;
                    listener({ payload: { scaleFactor } });
                };
                const stopNative = await current.onScaleChanged(changed);
                // A stationary HWND emits no native DPI event when its WebView zoom changes.
                window.addEventListener('resize', changed);
                return () => {
                    stopNative();
                    window.removeEventListener('resize', changed);
                };
            },
            ...native.window,
            registerGlobalShortcut: (shortcut: string) =>
                native.shortcut.registerGlobalShortcut(shortcut),
            setSearchSurfaceShortcuts: (entries: { actionId: string; shortcut: string }[]) =>
                native.shortcut.setSearchSurfaceShortcuts(entries),
        },
        settings: {
            getShortcutStatus: () => native.shortcut.getShortcutStatus(),
            startResizeDragging: (direction: Parameters<typeof current.startResizeDragging>[0]) =>
                current.startResizeDragging(direction),
        },
        tray: {
            showSearch: () => native.window.showSearchWindow(),
            openSettings: () => native.window.openSettingsWindow(),
            quit: () => exit(0),
            closeMenu: () => native.window.closeTrayMenu(),
            onBlur: (listener: () => void) =>
                getCurrentWebviewWindow().listen('tauri://blur', listener),
        },
        glow: {
            readFeedback: () => native.computerUse.feedback(),
            onFeedback: (
                listener: (
                    feedback: Awaited<ReturnType<typeof native.computerUse.feedback>>
                ) => void
            ) =>
                getCurrentWebviewWindow().listen<
                    Awaited<ReturnType<typeof native.computerUse.feedback>>
                >('computer-use-glow-pulse', ({ payload }) => listener(payload)),
        },
    };
}
