import { mountComposable } from '@tests/utils/composables';
import { flushPromises } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { nextTick, ref } from 'vue';

import { SEARCH_SURFACE_MOTION, SearchWindowHeightMode } from '@/config/searchWindow';
import { calculateSearchOverlayPosition } from '@/views/SearchView/components/SearchOverlayHost/position';
import { useSearchWindowResize } from '@/views/SearchView/composables/useSearchWindowResize';
import { SEARCH_WINDOW_VISUAL_OUTSET } from '@/views/SearchView/searchWindowRegions';
import { resolveAutoSessionPanelHeight } from '@/views/SearchView/windowSizing';

const {
    currentWindowMock,
    currentMonitorMock,
    availableMonitorsMock,
    nativeMock,
    windowResizeMock,
    windowScaleMock,
    windowMoveMock,
} = vi.hoisted(() => {
    let moveListener: ((event: { payload: { x: number; y: number } }) => void) | null = null;
    let resizeListener: ((event: { payload: { width: number; height: number } }) => void) | null =
        null;
    let scaleChangedListener:
        | ((event: {
              payload: { scaleFactor: number; size: { width: number; height: number } };
          }) => void)
        | null = null;

    return {
        currentMonitorMock: vi.fn(),
        availableMonitorsMock: vi.fn(),
        currentWindowMock: {
            label: 'main',
            isVisible: vi.fn(),
            isMaximized: vi.fn(),
            maximize: vi.fn(),
            unmaximize: vi.fn(),
            onResized: vi.fn(
                async (
                    listener: (event: { payload: { width: number; height: number } }) => void
                ) => {
                    resizeListener = listener;
                    return () => undefined;
                }
            ),
            onMoved: vi.fn(
                async (listener: (event: { payload: { x: number; y: number } }) => void) => {
                    moveListener = listener;
                    return () => {
                        moveListener = null;
                    };
                }
            ),
            outerPosition: vi.fn(async () => ({ x: 0, y: 100 })),
            outerSize: vi.fn(),
            setPosition: vi
                .fn<(position: { x: number; y: number }) => Promise<void>>()
                .mockResolvedValue(undefined),
            onScaleChanged: vi.fn(
                async (
                    listener: (event: {
                        payload: {
                            scaleFactor: number;
                            size: { width: number; height: number };
                        };
                    }) => void
                ) => {
                    scaleChangedListener = listener;
                    return () => undefined;
                }
            ),
        },
        nativeMock: {
            window: {
                getSearchWindowState: vi.fn(),
                commitSearchPanelResize: vi.fn(),
                resizeWindowHeight: vi.fn(),
                resetSearchWindowBounds: vi.fn(),
                setSearchWindowAllowHeightOverride: vi.fn(),
                setSearchWindowDefaults: vi.fn(),
                setSearchWindowMinSize: vi.fn(),
            },
        },
        windowScaleMock: {
            emit(scaleFactor: number, size = { width: 2560, height: 1440 }) {
                vi.stubGlobal('devicePixelRatio', scaleFactor);
                scaleChangedListener?.({ payload: { scaleFactor, size } });
            },
            reset() {
                scaleChangedListener = null;
            },
        },
        windowResizeMock: {
            emit(width: number, height: number) {
                resizeListener?.({ payload: { width, height } });
            },
            reset() {
                resizeListener = null;
            },
        },
        windowMoveMock: {
            emit(x: number, y: number) {
                moveListener?.({ payload: { x, y } });
            },
        },
    };
});

vi.mock('@tauri-apps/api/window', () => ({
    getCurrentWindow: () => currentWindowMock,
    currentMonitor: currentMonitorMock,
    monitorFromPoint: currentMonitorMock,
    availableMonitors: availableMonitorsMock,
}));

vi.mock('@/platform/native', () => ({
    native: nativeMock,
}));

class ResizeObserverMock {
    static instances: ResizeObserverMock[] = [];

    readonly observed: Element[] = [];
    disconnected = false;

    constructor(private readonly callback: ResizeObserverCallback) {
        ResizeObserverMock.instances.push(this);
    }

    observe(target: Element) {
        this.observed.push(target);
    }

    disconnect() {
        this.disconnected = true;
    }

    emit(target: HTMLElement) {
        this.callback(
            [
                {
                    target,
                    borderBoxSize: [],
                    contentBoxSize: [],
                    contentRect: target.getBoundingClientRect(),
                    devicePixelContentBoxSize: [],
                } as unknown as ResizeObserverEntry,
            ],
            this as unknown as ResizeObserver
        );
    }
}

function createWindowState(
    overrides: Partial<{
        currentWidth: number;
        currentHeight: number;
        heightMode: SearchWindowHeightMode;
        monitorHost: boolean;
        rendererScaleFactor: number;
        physicalPanelCenter: { x: number; y: number };
    }> = {}
) {
    return {
        defaults: { width: 750, height: 60 },
        currentWidth: 750,
        currentHeight: 60,
        heightMode: SearchWindowHeightMode.Auto,
        monitorHost: true,
        ...overrides,
    };
}

function createMeasuredElement(height: number) {
    const element = document.createElement('div');
    let measuredHeight = height;

    for (const property of ['clientHeight', 'scrollHeight', 'offsetHeight'] as const) {
        Object.defineProperty(element, property, {
            configurable: true,
            get: () => measuredHeight,
        });
    }

    element.getBoundingClientRect = () =>
        ({
            width: 600,
            height: measuredHeight,
            top: 0,
            left: 0,
            right: 600,
            bottom: measuredHeight,
            x: 0,
            y: 0,
            toJSON: () => undefined,
        }) as DOMRect;

    return {
        element,
        setHeight(value: number) {
            measuredHeight = value;
        },
    };
}

function createAnimatedCard(height: number) {
    const measured = createMeasuredElement(height);
    const animations: { finish: () => void; cancel: ReturnType<typeof vi.fn> }[] = [];
    measured.element.animate = vi.fn((keyframes: Keyframe[]) => {
        const targetHeight = Number.parseFloat(String(keyframes[1]?.height ?? ''));
        let finish: () => void = () => undefined;
        let rejectAnimation: (error: Error) => void = () => undefined;
        const finished = new Promise<Animation>((resolve, reject) => {
            finish = () => {
                if (Number.isFinite(targetHeight)) measured.setHeight(targetHeight);
                resolve(animation);
            };
            rejectAnimation = reject;
        });
        const cancel = vi.fn(() => rejectAnimation(new DOMException('Cancelled', 'AbortError')));
        const animation = { finished, cancel, finish } as unknown as Animation;
        animations.push({ finish, cancel });
        return animation;
    });
    return { ...measured, animations };
}

function lastCommit() {
    const calls = nativeMock.window.commitSearchPanelResize.mock.calls;
    return calls[calls.length - 1]?.[0];
}

async function flushLifecycle() {
    await flushPromises();
    await nextTick();
}

async function advanceMeasurementTimers() {
    await vi.advanceTimersByTimeAsync(60);
    await flushLifecycle();
}

describe('useSearchWindowResize', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        vi.useFakeTimers();
        ResizeObserverMock.instances = [];
        windowResizeMock.reset();
        windowScaleMock.reset();

        vi.stubGlobal('ResizeObserver', ResizeObserverMock);

        currentWindowMock.isVisible.mockResolvedValue(true);
        currentWindowMock.isMaximized.mockResolvedValue(false);
        currentWindowMock.maximize.mockResolvedValue(undefined);
        currentWindowMock.unmaximize.mockResolvedValue(undefined);
        vi.stubGlobal('innerHeight', 1080);
        vi.stubGlobal('innerWidth', 1920);
        currentWindowMock.outerPosition.mockResolvedValue({ x: 0, y: 0 });
        currentWindowMock.outerSize.mockResolvedValue({
            width: 750 + SEARCH_WINDOW_VISUAL_OUTSET * 2,
            height: 1080,
        });
        currentMonitorMock.mockResolvedValue({
            workArea: { position: { x: 0, y: 0 }, size: { width: 1920, height: 1080 } },
        });
        availableMonitorsMock.mockResolvedValue([]);
        currentWindowMock.setPosition.mockResolvedValue(undefined);

        nativeMock.window.getSearchWindowState.mockResolvedValue(createWindowState());
        nativeMock.window.commitSearchPanelResize.mockImplementation(
            async ({ to }: { to: { width: number; height: number } }) => ({
                ...createWindowState({ currentWidth: to.width, currentHeight: to.height }),
                monitorHost: true,
            })
        );
        nativeMock.window.resizeWindowHeight.mockResolvedValue(undefined);
        nativeMock.window.resetSearchWindowBounds.mockResolvedValue(undefined);
        nativeMock.window.setSearchWindowAllowHeightOverride.mockResolvedValue(undefined);
        nativeMock.window.setSearchWindowDefaults.mockImplementation(async (defaults) => defaults);
        nativeMock.window.setSearchWindowMinSize.mockResolvedValue(undefined);
    });

    afterEach(() => {
        vi.unstubAllGlobals();
        vi.useRealTimers();
        document.body.innerHTML = '';
    });

    async function mount(overrides: Record<string, unknown> = {}) {
        const target = ref<HTMLElement | null>(null);
        const sessionCount = ref(0);
        const quickSearchOpen = ref(false);
        const ready = ref(true);

        const mounted = await mountComposable(() =>
            useSearchWindowResize({
                target,
                sessionCount,
                quickSearchOpen,
                defaultSize: ref({ width: 750, height: 60 }),
                ready,
                ...overrides,
            })
        );

        return { mounted, target, sessionCount, quickSearchOpen, ready };
    }

    it('user given a compact window when opening and closing image preview then gets the usable viewport and returns to the input', async () => {
        const imagePreviewOpen = ref(false);
        const content = createMeasuredElement(60);
        const { mounted, target } = await mount({ imagePreviewOpen });
        target.value = content.element;
        await flushLifecycle();
        try {
            imagePreviewOpen.value = true;
            await advanceMeasurementTimers();
            expect(mounted.result.currentHeight.value).toBe(420);
            imagePreviewOpen.value = false;
            await advanceMeasurementTimers();
            expect(mounted.result.currentHeight.value).toBe(60);
        } finally {
            mounted.unmount();
        }
    });

    it('user given a manually resized conversation when closing image preview then restores the original height mode', async () => {
        const imagePreviewOpen = ref(false);
        const content = createMeasuredElement(200);
        const { mounted, target } = await mount({ imagePreviewOpen, sessionCount: ref(1) });
        target.value = content.element;
        await flushLifecycle();
        nativeMock.window.getSearchWindowState.mockResolvedValue(
            createWindowState({
                currentHeight: 240,
                heightMode: SearchWindowHeightMode.ManualOverride,
            })
        );
        await mounted.result.syncWindowState();
        try {
            imagePreviewOpen.value = true;
            await advanceMeasurementTimers();
            expect(mounted.result.currentHeight.value).toBe(420);
            imagePreviewOpen.value = false;
            await flushLifecycle();
            expect(lastCommit()).toMatchObject({
                to: { height: 240 },
                auto: false,
                respectManualOverride: false,
            });
        } finally {
            mounted.unmount();
        }
    });

    it('user given an already expanded reply when opening image preview then keeps its current height and preview minimum', async () => {
        const imagePreviewOpen = ref(false);
        const content = createMeasuredElement(600);
        const { mounted, target } = await mount({
            imagePreviewOpen,
            sessionCount: ref(1),
        });
        target.value = content.element;
        await flushLifecycle();
        nativeMock.window.getSearchWindowState.mockResolvedValue(
            createWindowState({ currentHeight: 600 })
        );
        await mounted.result.syncWindowState();

        try {
            expect(mounted.result.minimumLogicalPanelSize.value).toEqual({
                width: 750,
                height: 60,
            });
            imagePreviewOpen.value = true;
            await advanceMeasurementTimers();
            expect(mounted.result.currentHeight.value).toBe(600);
            expect(mounted.result.minimumLogicalPanelSize.value).toEqual({
                width: 750,
                height: 420,
            });
        } finally {
            mounted.unmount();
        }
    });

    it('user given no conversation when expanding skills then can use the same available space as files', async () => {
        const { mounted } = await mount({ skillAutocompleteOpen: ref(true) });
        await flushLifecycle();
        try {
            expect(mounted.result.skillPickerMaxHeight.value).toBeGreaterThan(500);
            expect(mounted.result.skillPickerMaxHeight.value).toBe(
                mounted.result.filePickerMaxHeight.value
            );
        } finally {
            mounted.unmount();
        }
    });

    it('user given a conversation when its floating picker opens then leaves twenty percent above the editor visible without resizing the card', async () => {
        const input = createMeasuredElement(60);
        const picker = createMeasuredElement(200);
        const { mounted } = await mount({
            inputArea: ref(input.element),
            picker: ref(picker.element),
            floatingPicker: ref(true),
            sessionCount: ref(2),
            skillAutocompleteOpen: ref(true),
        });
        await flushLifecycle();
        nativeMock.window.getSearchWindowState.mockResolvedValue(
            createWindowState({ currentHeight: 420 })
        );
        await mounted.result.syncWindowState();
        try {
            expect(mounted.result.skillPickerMaxHeight.value).toBeCloseTo(287.2);
            expect(mounted.result.filePickerMaxHeight.value).toBeCloseTo(287.2);
            picker.setHeight(320);
            for (const observer of ResizeObserverMock.instances) {
                if (!observer.disconnected && observer.observed.includes(picker.element))
                    observer.emit(picker.element);
            }
            await nextTick();
            expect(mounted.result.skillPickerMaxHeight.value).toBeCloseTo(287.2);
            expect(mounted.result.currentHeight.value).toBe(420);
            input.setHeight(140);
            for (const observer of ResizeObserverMock.instances) {
                if (!observer.disconnected && observer.observed.includes(input.element))
                    observer.emit(input.element);
            }
            await nextTick();
            expect(mounted.result.skillPickerMaxHeight.value).toBeCloseTo(223.2);
        } finally {
            mounted.unmount();
        }
    });

    it.each([
        { panelHeight: 420, editorHeight: 60, expected: 315 },
        { panelHeight: 600, editorHeight: 60, expected: 450 },
        { panelHeight: 420, editorHeight: 140, expected: 279 },
    ])(
        'user given a $panelHeight px conversation when questions open above a $editorHeight px editor then keeps the panel within three quarters of the window and the available space',
        async ({ panelHeight, editorHeight, expected }) => {
            const input = createMeasuredElement(editorHeight);
            const { mounted } = await mount({
                inputArea: ref(input.element),
                floatingPicker: ref(true),
                sessionCount: ref(1),
                askUserOpen: ref(true),
            });
            await flushLifecycle();
            nativeMock.window.getSearchWindowState.mockResolvedValue(
                createWindowState({ currentHeight: panelHeight })
            );
            await mounted.result.syncWindowState();
            try {
                expect(mounted.result.askUserMaxHeight.value).toBe(expected);
                expect(mounted.result.currentHeight.value).toBe(panelHeight);
            } finally {
                mounted.unmount();
            }
        }
    );

    it('user given a question panel when maximizing and restoring then follows the visible window height rather than the transparent host', async () => {
        const { mounted } = await mount({
            inputArea: ref(createMeasuredElement(60).element),
            sessionCount: ref(1),
            askUserOpen: ref(true),
        });
        await flushLifecycle();
        try {
            await mounted.result.playSessionExpandAnimation(600);
            expect(mounted.result.askUserMaxHeight.value).toBe(450);
            await mounted.result.toggleMaximize();
            expect(mounted.result.askUserMaxHeight.value).toBe(810);
            await mounted.result.toggleMaximize();
            expect(mounted.result.askUserMaxHeight.value).toBe(450);
        } finally {
            mounted.unmount();
        }
    });

    it.each([
        { displayHeight: 1080, scale: 1, expected: 299.5 },
        { displayHeight: 840, scale: 1.5, expected: 169.5 },
    ])(
        'user retains conversation space when a skill picker opens on a $displayHeight pixel display at $scale scale',
        async ({ displayHeight, scale, expected }) => {
            vi.stubGlobal('innerHeight', displayHeight / scale);
            vi.stubGlobal('devicePixelRatio', scale);
            currentMonitorMock.mockResolvedValue({
                workArea: {
                    position: { x: 0, y: 0 },
                    size: { width: 1920, height: displayHeight },
                },
            });
            const { mounted } = await mount({
                inputArea: ref(createMeasuredElement(380).element),
                picker: ref(createMeasuredElement(320).element),
                sessionCount: ref(2),
                skillAutocompleteOpen: ref(true),
            });
            await flushLifecycle();

            try {
                expect(mounted.result.skillPickerMaxHeight?.value).toBe(expected);
            } finally {
                mounted.unmount();
            }
        }
    );

    it('user keeps the editor and conversation inside a manually sized card while choosing a skill', async () => {
        const { mounted } = await mount({
            inputArea: ref(createMeasuredElement(160).element),
            picker: ref(createMeasuredElement(100).element),
            sessionCount: ref(2),
            skillAutocompleteOpen: ref(true),
        });
        await flushLifecycle();
        nativeMock.window.getSearchWindowState.mockResolvedValue(
            createWindowState({
                currentHeight: 260,
                heightMode: SearchWindowHeightMode.ManualOverride,
            })
        );
        await mounted.result.syncWindowState();

        try {
            expect(mounted.result.skillPickerMaxHeight?.value).toBe(99.5);
            expect(mounted.result.currentHeight.value).toBe(260);
        } finally {
            mounted.unmount();
        }
    });

    it('user gets a smaller skill list when their multiline editor takes more of the shared space', async () => {
        const input = createMeasuredElement(340);
        const picker = createMeasuredElement(280);
        const { mounted } = await mount({
            inputArea: ref(input.element),
            picker: ref(picker.element),
            sessionCount: ref(1),
            skillAutocompleteOpen: ref(true),
        });
        await flushLifecycle();

        try {
            expect(mounted.result.skillPickerMaxHeight?.value).toBe(299.5);
            input.setHeight(440);
            for (const observer of ResizeObserverMock.instances) {
                if (!observer.disconnected && observer.observed.includes(input.element)) {
                    observer.emit(input.element);
                }
            }
            await nextTick();
            expect(mounted.result.skillPickerMaxHeight?.value).toBe(249.5);
        } finally {
            mounted.unmount();
        }
    });

    it('user can grow a skills-only result panel without enabling manual conversation sizing', async () => {
        const skillAutocompleteOpen = ref(false);
        const { mounted } = await mount({ skillAutocompleteOpen });
        await flushLifecycle();
        skillAutocompleteOpen.value = true;
        await flushLifecycle();

        try {
            expect(nativeMock.window.setSearchWindowMinSize).toHaveBeenLastCalledWith({
                minWidth: 750,
                minHeight: 60,
                maxHeight: null,
            });
            expect(mounted.result.allowLogicalPanelHeightResize.value).toBe(false);
        } finally {
            mounted.unmount();
        }
    });

    it('user opens a hidden native-sized window, then its panel has measurable bounds before WebKit allocates the viewport', async () => {
        vi.stubGlobal('innerWidth', 0);
        vi.stubGlobal('innerHeight', 0);
        nativeMock.window.getSearchWindowState.mockResolvedValue(
            createWindowState({ monitorHost: false })
        );
        const { mounted } = await mount();
        await flushLifecycle();

        expect(mounted.result.panelStyle.value).toMatchObject({
            width: '750px',
            height: '60px',
        });
        mounted.unmount();
    });

    it('applies the idle defaults and pins the min-height to the configured idle height', async () => {
        const { mounted } = await mount();

        await flushLifecycle();

        expect(nativeMock.window.setSearchWindowDefaults).toHaveBeenCalledWith({
            width: 750,
            height: 60,
        });
        expect(nativeMock.window.resetSearchWindowBounds).toHaveBeenCalled();
        expect(nativeMock.window.setSearchWindowAllowHeightOverride).toHaveBeenCalledWith(false);

        mounted.unmount();
    });

    it('user sees intrinsic content fit even when the previous card left space above it', async () => {
        const measured = createMeasuredElement(240);
        measured.element.getBoundingClientRect = () =>
            ({ top: 300, bottom: 540, height: 240 }) as DOMRect;
        const card = createMeasuredElement(540);
        const { mounted, target } = await mount({ card: ref(card.element) });
        await flushLifecycle();
        target.value = measured.element;
        await flushLifecycle();
        await mounted.result.remeasureTargetHeight();

        expect(mounted.result.currentHeight.value).toBe(240);
        mounted.unmount();
    });

    it('user can hold first-open measurements until the conversation replaces the old results', async () => {
        const measured = createMeasuredElement(60);
        const { mounted, target } = await mount();
        await flushLifecycle();
        target.value = measured.element;
        await flushLifecycle();
        mounted.result.measurementHold.value = true;
        measured.setHeight(620);
        await mounted.result.remeasureTargetHeight();
        expect(mounted.result.currentHeight.value).toBe(60);

        measured.setHeight(260);
        mounted.result.measurementHold.value = false;
        await advanceMeasurementTimers();
        expect(mounted.result.currentHeight.value).toBe(260);
        mounted.unmount();
    });

    it('user keeps manual geometry during direct overlay remeasurement', async () => {
        const measured = createMeasuredElement(311);
        const card = createAnimatedCard(60);
        const overlayRequiredViewportHeight = ref<number | null>(null);
        const { mounted, target } = await mount({
            card: ref(card.element),
            sessionCount: ref(2),
            overlayRequiredViewportHeight,
        });
        await flushLifecycle();
        card.setHeight(850);
        nativeMock.window.getSearchWindowState.mockResolvedValue(
            createWindowState({
                currentHeight: 850,
                heightMode: SearchWindowHeightMode.ManualOverride,
            })
        );
        await mounted.result.syncWindowState();
        target.value = measured.element;
        await flushLifecycle();
        nativeMock.window.commitSearchPanelResize.mockClear();
        nativeMock.window.commitSearchPanelResize.mockImplementation(async () => ({
            ...createWindowState({
                currentHeight: 850,
                heightMode: SearchWindowHeightMode.ManualOverride,
            }),
        }));

        overlayRequiredViewportHeight.value = 1100;
        const remeasure = mounted.result.remeasureTargetHeight();
        await flushLifecycle();
        const animated = card.animations.length;
        card.animations.forEach((animation) => animation.finish());
        await remeasure;

        expect(animated).toBe(0);
        expect(mounted.result.cardHeight.value).toBe(850);
        expect(nativeMock.window.commitSearchPanelResize).not.toHaveBeenCalled();
        mounted.unmount();
    });

    it.each([false, true])(
        'user given a manually sized window with monitor host %s when approval opens then keeps the conversation geometry',
        async (monitorHost) => {
            const askUserOpen = ref(false);
            const measured = createMeasuredElement(420);
            const { mounted, target, sessionCount } = await mount({ askUserOpen });
            await flushLifecycle();
            sessionCount.value = 1;
            let state = createWindowState({
                monitorHost,
                currentHeight: 420,
                heightMode: SearchWindowHeightMode.ManualOverride,
            });
            nativeMock.window.getSearchWindowState.mockImplementation(async () => state);
            nativeMock.window.commitSearchPanelResize.mockImplementation(
                async ({ to, auto, respectManualOverride = true }) => {
                    if (
                        auto &&
                        respectManualOverride &&
                        state.heightMode === SearchWindowHeightMode.ManualOverride
                    )
                        return state;
                    state = { ...state, currentHeight: to.height };
                    return state;
                }
            );
            nativeMock.window.resizeWindowHeight.mockImplementation(
                async ({ targetHeight, respectManualOverride = true }) => {
                    if (!respectManualOverride) {
                        state = { ...state, currentHeight: targetHeight };
                    }
                }
            );
            await mounted.result.syncWindowState();
            target.value = measured.element;
            await flushLifecycle();

            measured.setHeight(620);
            askUserOpen.value = true;
            await flushLifecycle();
            await advanceMeasurementTimers();

            expect(mounted.result.cardHeight.value).toBe(420);
            expect(state.currentHeight).toBe(420);
            mounted.unmount();
        }
    );

    it.each([false, true])(
        'user gets no automatic resize retry loop after a native failure with an overlay %s',
        async (withOverlay) => {
            const measured = createMeasuredElement(240);
            const overlayTarget = ref<HTMLElement | null>(null);
            const { mounted, target } = await mount({ overlayTarget });
            await flushLifecycle();
            mounted.result.measurementHold.value = true;
            if (withOverlay) {
                overlayTarget.value = createMeasuredElement(1100).element;
            }
            target.value = measured.element;
            await flushLifecycle();
            nativeMock.window.commitSearchPanelResize.mockRejectedValue(
                new Error('native unavailable')
            );
            mounted.result.measurementHold.value = false;
            await vi.advanceTimersByTimeAsync(350);
            expect(nativeMock.window.commitSearchPanelResize).toHaveBeenCalledTimes(1);
            for (let i = 0; i < 3; i++) {
                ResizeObserverMock.instances[ResizeObserverMock.instances.length - 1]?.emit(
                    measured.element
                );
                await advanceMeasurementTimers();
            }
            await vi.advanceTimersByTimeAsync(350);
            expect(nativeMock.window.commitSearchPanelResize).toHaveBeenCalledTimes(1);

            nativeMock.window.commitSearchPanelResize.mockResolvedValue(
                createWindowState({ currentHeight: 260 })
            );
            measured.setHeight(260);
            overlayTarget.value = null;
            ResizeObserverMock.instances[ResizeObserverMock.instances.length - 1]?.emit(
                measured.element
            );
            await advanceMeasurementTimers();
            expect(mounted.result.currentHeight.value).toBe(260);
            mounted.unmount();
        }
    );

    it('user opening a new session on a non-monitor host clears manual sizing and uses accepted bounds', async () => {
        const { mounted } = await mount();
        await flushLifecycle();
        nativeMock.window.getSearchWindowState.mockResolvedValue(
            createWindowState({
                currentHeight: 850,
                heightMode: SearchWindowHeightMode.ManualOverride,
                monitorHost: false,
            })
        );
        await mounted.result.syncWindowState();
        nativeMock.window.getSearchWindowState.mockResolvedValue(
            createWindowState({
                currentHeight: 280,
                monitorHost: false,
            })
        );
        await mounted.result.playSessionExpandAnimation(311);

        expect(nativeMock.window.resizeWindowHeight).toHaveBeenCalledWith(
            expect.objectContaining({
                targetHeight: 311,
                respectManualOverride: false,
            })
        );
        expect(mounted.result.currentHeight.value).toBe(280);
        mounted.unmount();
    });

    it('user keeps the input within the monitor work area at 150 percent scale', async () => {
        currentMonitorMock.mockResolvedValue({
            workArea: { position: { x: 0, y: 0 }, size: { width: 1920, height: 1040 } },
        });
        const { mounted, target } = await mount();
        await flushLifecycle();
        windowScaleMock.emit(1.5);
        await mounted.result.syncWindowState();
        mounted.result.measurementHold.value = true;
        target.value = createMeasuredElement(1000).element;
        await flushLifecycle();

        expect(mounted.result.measureTargetHeight()).toBe(533);
        await mounted.result.playSessionExpandAnimation(660);
        expect(lastCommit()?.to.height).toBe(533);
        mounted.unmount();
    });

    it('user gets window constraints only after the view becomes ready', async () => {
        const ready = ref(false);
        const { mounted } = await mount({ ready });
        await flushLifecycle();

        expect(nativeMock.window.setSearchWindowDefaults).not.toHaveBeenCalled();
        expect(mounted.result.contentReady.value).toBe(false);

        ready.value = true;
        await flushLifecycle();

        expect(nativeMock.window.setSearchWindowDefaults).toHaveBeenCalledWith({
            width: 750,
            height: 60,
        });
        expect(mounted.result.contentReady.value).toBe(true);
        mounted.unmount();
    });

    it('user gets updated width constraints without reapplying an unchanged preset', async () => {
        const defaultSize = ref({ width: 750, height: 60 });
        const { mounted } = await mount({ defaultSize });
        await flushLifecycle();
        nativeMock.window.setSearchWindowDefaults.mockClear();

        defaultSize.value = { width: 750, height: 60 };
        await flushLifecycle();
        expect(nativeMock.window.setSearchWindowDefaults).not.toHaveBeenCalled();

        defaultSize.value = { width: 900, height: 60 };
        await flushLifecycle();
        expect(nativeMock.window.setSearchWindowDefaults).toHaveBeenCalledWith(defaultSize.value);
        mounted.unmount();
    });

    it('user can replace and remove the content without leaving stale observers', async () => {
        const first = createMeasuredElement(180);
        const second = createMeasuredElement(240);
        const { mounted, target } = await mount();

        target.value = first.element;
        await flushLifecycle();
        const firstObserver =
            ResizeObserverMock.instances[ResizeObserverMock.instances.length - 1]!;

        target.value = second.element;
        await flushLifecycle();
        const secondObserver =
            ResizeObserverMock.instances[ResizeObserverMock.instances.length - 1]!;
        expect(firstObserver.disconnected).toBe(true);
        expect(secondObserver.observed).toEqual([second.element]);

        target.value = null;
        await flushLifecycle();
        expect(secondObserver.disconnected).toBe(true);
        mounted.unmount();
    });

    it('commits the measured content height when the content grows', async () => {
        const measured = createMeasuredElement(60);
        const { mounted, target } = await mount();

        target.value = measured.element;
        await flushLifecycle();

        measured.setHeight(240);
        ResizeObserverMock.instances[0]?.emit(measured.element);
        await advanceMeasurementTimers();

        expect(nativeMock.window.commitSearchPanelResize).toHaveBeenCalledWith(
            expect.objectContaining({ to: { width: 750, height: 240 }, auto: true })
        );

        mounted.unmount();
    });

    it('does not re-send the same measured height', async () => {
        const measured = createMeasuredElement(240);
        const { mounted, target } = await mount();

        target.value = measured.element;
        await flushLifecycle();
        await advanceMeasurementTimers();
        nativeMock.window.commitSearchPanelResize.mockClear();

        ResizeObserverMock.instances[0]?.emit(measured.element);
        await advanceMeasurementTimers();

        expect(nativeMock.window.commitSearchPanelResize).not.toHaveBeenCalled();

        mounted.unmount();
    });

    it('clamps a long conversation to the auto conversation cap', async () => {
        const measured = createMeasuredElement(10);
        const { mounted, target, sessionCount } = await mount();
        sessionCount.value = 1;

        target.value = measured.element;
        await flushLifecycle();

        measured.setHeight(5000);
        ResizeObserverMock.instances[0]?.emit(measured.element);
        await advanceMeasurementTimers();

        const commit = lastCommit();
        expect(commit?.to.height).toBe(resolveAutoSessionPanelHeight({ searchBarHeight: 60 }));

        mounted.unmount();
    });

    it('user starts reading an automatic answer and keeps the work height until the answer outgrows it', async () => {
        const sessionId = ref<number | null>(null);
        const measured = createMeasuredElement(480);
        const { mounted, target } = await mount({ sessionId, sessionCount: ref(2) });
        try {
            await flushLifecycle();
            target.value = measured.element;
            await flushLifecycle();
            await mounted.result.remeasureTargetHeight();
            expect(mounted.result.currentHeight.value).toBe(480);

            // The answer phase begins before the process body is folded away.
            mounted.result.retainConversationHeight();
            measured.setHeight(180);
            await mounted.result.remeasureTargetHeight();
            expect(mounted.result.currentHeight.value).toBe(480);

            sessionId.value = 1;
            measured.setHeight(320);
            await flushLifecycle();
            await mounted.result.remeasureTargetHeight();
            expect(mounted.result.currentHeight.value).toBe(480);

            measured.setHeight(590);
            await mounted.result.remeasureTargetHeight();
            expect(mounted.result.currentHeight.value).toBe(590);

            mounted.result.retainConversationHeight();
            measured.setHeight(220);
            await mounted.result.remeasureTargetHeight();
            expect(mounted.result.currentHeight.value).toBe(590);

            sessionId.value = 2;
            await advanceMeasurementTimers();
            expect(mounted.result.currentHeight.value).toBe(220);

            mounted.result.retainConversationHeight();
            measured.setHeight(60);
            await mounted.result.collapseSessionToIdle();
            await advanceMeasurementTimers();
            expect(mounted.result.currentHeight.value).toBe(60);
        } finally {
            mounted.unmount();
        }
    });

    it('user keeps the conversation height while editing and still fits a smaller display', async () => {
        const measured = createMeasuredElement(480);
        const input = createMeasuredElement(60);
        const { mounted, target } = await mount({
            inputArea: ref(input.element),
            sessionCount: ref(2),
        });
        try {
            await flushLifecycle();
            target.value = measured.element;
            await flushLifecycle();
            mounted.result.retainConversationHeight();
            measured.setHeight(180);
            input.setHeight(120);
            for (const observer of ResizeObserverMock.instances) {
                if (!observer.disconnected && observer.observed.includes(input.element))
                    observer.emit(input.element);
            }
            await advanceMeasurementTimers();
            expect(mounted.result.currentHeight.value).toBe(540);

            measured.setHeight(600);
            await mounted.result.remeasureTargetHeight();
            mounted.result.retainConversationHeight();
            currentMonitorMock.mockResolvedValue({
                workArea: { position: { x: 0, y: 0 }, size: { width: 1920, height: 640 } },
            });
            measured.setHeight(180);
            await mounted.result.syncWindowState();
            await advanceMeasurementTimers();
            expect(mounted.result.currentHeight.value).toBe(448);
        } finally {
            mounted.unmount();
        }
    });

    it('user gets the full native host height as soon as content grows', async () => {
        const measured = createMeasuredElement(60);
        const { mounted, target } = await mount();

        target.value = measured.element;
        await flushLifecycle();

        measured.setHeight(300);
        ResizeObserverMock.instances[0]?.emit(measured.element);
        await advanceMeasurementTimers();

        // The content is already laid out at the new height, so the host has to apply it
        // immediately instead of animating and clipping the content it is catching up to.
        expect(lastCommit()?.to).toEqual({ width: 750, height: 300 });
        expect(mounted.result.currentHeight.value).toBe(300);

        mounted.unmount();
    });

    it('opens a session with one commit of the measured target', async () => {
        const measured = createMeasuredElement(60);
        const { mounted, target } = await mount();

        target.value = measured.element;
        await flushLifecycle();
        nativeMock.window.commitSearchPanelResize.mockClear();

        measured.setHeight(290);
        await mounted.result.playSessionExpandAnimation(290);

        expect(nativeMock.window.commitSearchPanelResize).toHaveBeenCalledTimes(1);
        expect(nativeMock.window.commitSearchPanelResize).toHaveBeenCalledWith(
            expect.objectContaining({ to: { width: 750, height: 290 } })
        );

        mounted.unmount();
    });

    it('collapses a session back to the compact height', async () => {
        const measured = createMeasuredElement(290);
        const { mounted, target, sessionCount } = await mount();
        sessionCount.value = 1;

        target.value = measured.element;
        await flushLifecycle();
        await mounted.result.remeasureTargetHeight();
        nativeMock.window.commitSearchPanelResize.mockClear();

        measured.setHeight(60);
        const collapse = mounted.result.collapseSessionToIdle();
        await vi.advanceTimersByTimeAsync(SEARCH_SURFACE_MOTION.durationMs + 20);
        await collapse;

        expect(nativeMock.window.commitSearchPanelResize).toHaveBeenCalledWith(
            expect.objectContaining({ to: { width: 750, height: 60 } })
        );
        expect(mounted.result.isCardGrowing.value).toBe(false);

        mounted.unmount();
    });

    it('user given stale compact native height when the card is expanded then collapses the rendered card to idle', async () => {
        const card = createAnimatedCard(60);
        const { mounted } = await mount({ card: ref(card.element) });
        await flushLifecycle();
        await mounted.result.playSessionExpandAnimation(290);
        card.animations[0]!.finish();
        await flushLifecycle();
        card.setHeight(290);

        nativeMock.window.getSearchWindowState.mockResolvedValue(
            createWindowState({ currentHeight: 60 })
        );
        await mounted.result.syncWindowState();
        nativeMock.window.commitSearchPanelResize.mockClear();

        const collapse = mounted.result.collapseSessionToIdle();
        await flushLifecycle();

        expect(nativeMock.window.commitSearchPanelResize).toHaveBeenCalledWith(
            expect.objectContaining({ to: { width: 750, height: 60 } })
        );
        card.animations[1]!.finish();
        await collapse;
        expect(mounted.result.currentHeight.value).toBe(60);
        mounted.unmount();
    });

    it('user closing a conversation then delayed measurements stay folded until idle reset settles', async () => {
        const card = createAnimatedCard(60);
        const { mounted, target } = await mount({ card: ref(card.element) });
        await flushLifecycle();
        await mounted.result.playSessionExpandAnimation(290);
        card.animations[0]!.finish();
        await flushLifecycle();
        card.setHeight(290);
        nativeMock.window.commitSearchPanelResize.mockClear();

        const collapse = mounted.result.collapseSessionToIdle();
        await flushLifecycle();
        const commitsBeforeMeasurement =
            nativeMock.window.commitSearchPanelResize.mock.calls.length;

        const staleContent = createMeasuredElement(290);
        target.value = staleContent.element;
        await flushLifecycle();
        mounted.result.scheduleMeasurement(staleContent.element);
        await advanceMeasurementTimers();

        expect(nativeMock.window.commitSearchPanelResize).toHaveBeenCalledTimes(
            commitsBeforeMeasurement
        );
        card.animations[card.animations.length - 1]!.finish();
        await collapse;
        await advanceMeasurementTimers();
        expect(nativeMock.window.commitSearchPanelResize).toHaveBeenCalledTimes(
            commitsBeforeMeasurement
        );
        expect(mounted.result.currentHeight.value).toBe(60);
        mounted.unmount();
    });

    it('user waits for the growing window to reach its cap before finished output can fold', async () => {
        const card = createAnimatedCard(60);
        const { mounted } = await mount({ card: ref(card.element), sessionCount: ref(2) });
        try {
            await flushLifecycle();
            await mounted.result.playSessionExpandAnimation(660);
            expect(mounted.result.currentHeight.value).toBe(660);
            expect(mounted.result.autoCollapseContentHeight.value).toBe(Infinity);
            card.animations[0]!.finish();
            await flushLifecycle();
            expect(mounted.result.autoCollapseContentHeight.value).toBe(600);
        } finally {
            mounted.unmount();
        }
    });

    it('user keeps conversation content until the collapse finishes', async () => {
        const card = createAnimatedCard(60);
        const { mounted } = await mount({ card: ref(card.element) });
        await flushLifecycle();
        await mounted.result.playSessionExpandAnimation(290);
        card.animations[0]!.finish();
        await flushLifecycle();
        card.setHeight(290);
        let mayClearContent = false;
        const collapse = mounted.result.collapseSessionToIdle().then(() => {
            mayClearContent = true;
        });
        await flushLifecycle();
        expect(mayClearContent).toBe(false);
        card.animations[1]!.finish();
        await collapse;
        expect(mayClearContent).toBe(true);
        expect(mounted.result.cardHeight.value).toBe(60);
        mounted.unmount();
    });

    it('resets to the native idle bounds on demand', async () => {
        const { mounted } = await mount();

        await flushLifecycle();
        nativeMock.window.resetSearchWindowBounds.mockClear();

        await mounted.result.resetSearchWindowBounds();

        expect(nativeMock.window.resetSearchWindowBounds).toHaveBeenCalledTimes(1);

        mounted.unmount();
    });

    it('user given a dragged panel when resetting after work-area changes then keeps the accepted centre through the next sync', async () => {
        let state = createWindowState({
            rendererScaleFactor: 1,
            physicalPanelCenter: { x: 960, y: 540 },
        });
        nativeMock.window.getSearchWindowState.mockImplementation(async () => state);
        const { mounted } = await mount();
        try {
            await flushLifecycle();
            await mounted.result.beginPanelDrag();
            mounted.result.movePanelDrag(200, 40);
            state = createWindowState({
                rendererScaleFactor: 1,
                physicalPanelCenter: { x: 1160, y: 580 },
            });
            nativeMock.window.commitSearchPanelResize.mockResolvedValue(state);
            await mounted.result.endPanelDrag(false);
            nativeMock.window.resetSearchWindowBounds.mockImplementation(async () => {
                state = createWindowState({
                    rendererScaleFactor: 1,
                    physicalPanelCenter: { x: 960, y: 500 },
                });
            });
            expect(await mounted.result.resetSearchWindowBounds()).toBe(true);
            const centered = { left: '585px', top: '470px', width: '750px', height: '60px' };
            expect(mounted.result.panelStyle.value).toMatchObject(centered);
            await mounted.result.syncWindowState();
            expect(mounted.result.panelStyle.value).toMatchObject(centered);
        } finally {
            mounted.unmount();
        }
    });

    it('never repairs the idle height on its own', async () => {
        const { mounted, quickSearchOpen, sessionCount } = await mount();

        await flushLifecycle();
        nativeMock.window.resetSearchWindowBounds.mockClear();

        quickSearchOpen.value = true;
        await flushLifecycle();
        quickSearchOpen.value = false;
        await flushLifecycle();
        sessionCount.value = 1;
        await flushLifecycle();
        sessionCount.value = 0;
        await flushLifecycle();

        expect(nativeMock.window.resetSearchWindowBounds).not.toHaveBeenCalled();

        mounted.unmount();
    });

    it('user sees the compact panel centered inside the stable viewport', async () => {
        const { mounted } = await mount();

        await flushLifecycle();

        expect(mounted.result.panelStyle.value).toMatchObject({
            position: 'fixed',
            width: '750px',
            height: '60px',
            left: '585px',
            right: 'auto',
            top: '510px',
            bottom: 'auto',
        });
        expect(mounted.result.panelStyle.value).not.toHaveProperty('top', 'calc(50% - 30px)');

        mounted.unmount();
    });

    it('user sees the panel follow resizing and recovers the original size when cancelling', async () => {
        const { mounted } = await mount();

        await flushLifecycle();
        nativeMock.window.commitSearchPanelResize.mockClear();

        mounted.result.beginLogicalPanelResize();
        await mounted.result.previewLogicalPanelResize(
            { width: 760, height: 320 },
            { x: 10, y: 20 }
        );
        expect(mounted.result.cardHeight.value).toBe(320);

        await mounted.result.commitLogicalPanelResize();
        expect(nativeMock.window.commitSearchPanelResize).toHaveBeenCalledWith(
            expect.objectContaining({
                to: { width: 760, height: 320 },
                physicalOrigin: { x: 10, y: 20 },
                placement: 'preserve-origin',
                deferScale: true,
            })
        );
        expect(lastCommit()).toMatchObject({
            from: { width: 760, height: 320 },
            to: { width: 760, height: 320 },
            auto: true,
            respectManualOverride: true,
        });
        expect(lastCommit().deferScale).not.toBe(true);

        nativeMock.window.commitSearchPanelResize.mockClear();
        mounted.result.beginLogicalPanelResize();
        await mounted.result.previewLogicalPanelResize(
            { width: 800, height: 400 },
            { x: -30, y: -60 }
        );
        await mounted.result.cancelLogicalPanelResize({ x: 10, y: 20 });
        expect(lastCommit()).toMatchObject({
            to: { width: 760, height: 320 },
            physicalOrigin: { x: 10, y: 20 },
            auto: true,
            respectManualOverride: false,
        });
        expect(mounted.result.cardHeight.value).toBe(320);
        expect(mounted.result.isLogicalPanelResizing.value).toBe(false);

        mounted.unmount();
    });

    it('user maximizes and restores within the same native viewport', async () => {
        const { mounted } = await mount();

        await flushLifecycle();
        nativeMock.window.commitSearchPanelResize.mockClear();

        await mounted.result.toggleMaximize();

        expect(mounted.result.panelStyle.value).toMatchObject({
            left: '0px',
            top: '0px',
            width: '1920px',
            height: '1080px',
        });
        await mounted.result.toggleMaximize();
        expect(mounted.result.panelStyle.value).toMatchObject({
            left: '585px',
            top: '510px',
            width: '750px',
            height: '60px',
        });
        expect(nativeMock.window.commitSearchPanelResize).not.toHaveBeenCalled();
        expect(currentWindowMock.setPosition).not.toHaveBeenCalled();

        mounted.unmount();
    });

    it.each([1, 1.5, 2])(
        'user given a conversation at scale %s when maximizing and opening the model list then sees it next to the editor and restores the floating bounds',
        async (scale) => {
            vi.stubGlobal('devicePixelRatio', scale);
            vi.stubGlobal('innerWidth', 1920 / scale);
            vi.stubGlobal('innerHeight', 1080 / scale);
            nativeMock.window.getSearchWindowState.mockResolvedValue(
                createWindowState({ rendererScaleFactor: scale })
            );
            const { mounted } = await mount({ sessionCount: ref(1) });
            await flushLifecycle();
            const floatingLimit = mounted.result.overlayMaxViewportHeight.value;

            try {
                await mounted.result.toggleMaximize();
                const panel = mounted.result.panelStyle.value;
                const panelBottom = Number.parseFloat(panel.top) + Number.parseFloat(panel.height);
                const editor = {
                    left: Number.parseFloat(panel.left),
                    right: Number.parseFloat(panel.left) + Number.parseFloat(panel.width),
                    width: Number.parseFloat(panel.width),
                    top: panelBottom - 60,
                    bottom: panelBottom,
                    height: 60,
                };

                for (const height of [376, 120]) {
                    const position = calculateSearchOverlayPosition({
                        anchor: editor,
                        overlay: { width: 320, height },
                        viewport: { width: window.innerWidth, height: window.innerHeight },
                        preferredSide: 'bottom',
                        allowFlip: false,
                        gap: 5,
                        maxViewportHeight: mounted.result.overlayMaxViewportHeight.value,
                        minViewportTop: mounted.result.overlayMinViewportTop.value,
                    });

                    expect(position.side).toBe('top');
                    expect(editor.top - (position.top + height)).toBeCloseTo(5);
                    expect(position.top).toBeGreaterThanOrEqual(8);
                    expect(position.top + height).toBeLessThanOrEqual(panelBottom - 8);
                }

                await mounted.result.toggleMaximize();
                expect(mounted.result.overlayMaxViewportHeight.value).toBe(floatingLimit);
            } finally {
                mounted.unmount();
            }
        }
    );

    it('user keeps the dragged panel centre on screen when the host DPI changes', async () => {
        const { mounted } = await mount();
        await flushLifecycle();
        await mounted.result.beginPanelDrag();
        mounted.result.movePanelDrag(100, 40);
        await mounted.result.endPanelDrag(false);
        windowScaleMock.emit(1.5);
        await vi.advanceTimersByTimeAsync(150);
        const style = mounted.result.panelStyle.value;
        expect((Number.parseFloat(style.left) + 375) * 1.5).toBeCloseTo(1060);
        expect((Number.parseFloat(style.top) + 30) * 1.5).toBeCloseTo(580);
        mounted.unmount();
    });

    it('user given mixed DPI displays when dragging across them then keeps logical size and physical centre without a native DPI event', async () => {
        const { mounted } = await mount();
        await flushLifecycle();
        try {
            await mounted.result.beginPanelDrag();
            mounted.result.movePanelDrag(1920, 40);
            const state = createWindowState({ rendererScaleFactor: 2 });
            nativeMock.window.commitSearchPanelResize.mockResolvedValue(state);
            nativeMock.window.getSearchWindowState.mockResolvedValue(state);
            currentMonitorMock.mockResolvedValue({
                scaleFactor: 2,
                workArea: { position: { x: 1920, y: 0 }, size: { width: 3840, height: 2160 } },
            });
            vi.stubGlobal('innerWidth', 2880);
            vi.stubGlobal('innerHeight', 1080);
            await mounted.result.endPanelDrag(false);

            const style = mounted.result.panelStyle.value;
            expect(style.width).toBe('750px');
            expect(style.height).toBe('60px');
            expect((Number.parseFloat(style.left) + 375) * 2).toBeCloseTo(2880);
            expect((Number.parseFloat(style.top) + 30) * 2).toBeCloseTo(580);
            await mounted.result.toggleMaximize();
            expect(mounted.result.panelStyle.value).toMatchObject({
                left: '960px',
                width: '1920px',
                height: '1080px',
            });
            await mounted.result.toggleMaximize();
            expect(mounted.result.panelStyle.value).toMatchObject(style);
        } finally {
            mounted.unmount();
        }
    });

    it('user given a desktop-wide host when first opening on a secondary monitor then sees the panel on that monitor', async () => {
        vi.stubGlobal('innerWidth', 2880);
        vi.stubGlobal('innerHeight', 1080);
        nativeMock.window.getSearchWindowState.mockResolvedValue(
            createWindowState({
                rendererScaleFactor: 2,
                physicalPanelCenter: { x: 3840, y: 1080 },
            })
        );
        currentMonitorMock.mockImplementation(async (x?: number) =>
            x === 3840
                ? { workArea: { position: { x: 1920, y: 0 }, size: { width: 3840, height: 2160 } } }
                : { workArea: { position: { x: 0, y: 0 }, size: { width: 1920, height: 1080 } } }
        );
        const { mounted } = await mount();
        try {
            await flushLifecycle();
            const style = mounted.result.panelStyle.value;
            expect((Number.parseFloat(style.left) + 375) * 2).toBe(3840);
            expect((Number.parseFloat(style.top) + 30) * 2).toBe(1080);
        } finally {
            mounted.unmount();
        }
    });

    it.each(['before', 'after'] as const)(
        'user given a narrower high DPI display when its scale event arrives %s the drag reply then keeps the accepted physical centre',
        async (order) => {
            const { mounted } = await mount();
            await flushLifecycle();
            try {
                await mounted.result.beginPanelDrag();
                mounted.result.movePanelDrag(1920, 40);
                const state = createWindowState({
                    currentWidth: 558,
                    rendererScaleFactor: 2,
                    physicalPanelCenter: { x: 2880, y: 580 },
                });
                nativeMock.window.commitSearchPanelResize.mockImplementation(async () => {
                    if (order === 'before') windowScaleMock.emit(2);
                    return state;
                });
                nativeMock.window.getSearchWindowState.mockResolvedValue(state);
                currentMonitorMock.mockResolvedValue({
                    scaleFactor: 2,
                    workArea: { position: { x: 1920, y: 0 }, size: { width: 1500, height: 2160 } },
                });
                vi.stubGlobal('innerWidth', 1710);
                await mounted.result.endPanelDrag(false);
                if (order === 'after') windowScaleMock.emit(2);
                await vi.advanceTimersByTimeAsync(150);
                const style = mounted.result.panelStyle.value;
                expect(style.width).toBe('558px');
                expect((Number.parseFloat(style.left) + 279) * 2).toBeCloseTo(2880);
                expect((Number.parseFloat(style.top) + 30) * 2).toBeCloseTo(580);
            } finally {
                mounted.unmount();
            }
        }
    );

    it('user given a manual resize preview when native bounds clamp its width then keeps the requested left edge', async () => {
        const { mounted } = await mount();
        await flushLifecycle();
        try {
            mounted.result.beginLogicalPanelResize();
            nativeMock.window.commitSearchPanelResize.mockResolvedValue(
                createWindowState({
                    currentWidth: 750,
                    currentHeight: 320,
                    rendererScaleFactor: 1,
                    physicalPanelCenter: { x: 696, y: 356 },
                })
            );
            await mounted.result.previewLogicalPanelResize(
                { width: 800, height: 320 },
                { x: 200, y: 100 }
            );
            expect(mounted.result.panelStyle.value).toMatchObject({
                left: '296px',
                top: '196px',
                width: '750px',
                height: '320px',
            });
        } finally {
            mounted.unmount();
        }
    });

    it('user given a dragged panel when its response grows then keeps the same screen centre for monitor selection', async () => {
        const { mounted } = await mount();
        try {
            await flushLifecycle();
            await mounted.result.beginPanelDrag();
            mounted.result.movePanelDrag(100, 40);
            await mounted.result.endPanelDrag(false);
            await mounted.result.playSessionExpandAnimation(290);
            const commit = lastCommit();
            expect(commit.physicalOrigin.x + 96 + commit.to.width / 2).toBe(1060);
            expect(commit.physicalOrigin.y + 96 + commit.to.height / 2).toBe(580);
        } finally {
            mounted.unmount();
        }
    });

    it('user restores with the new default width after changing it while maximized', async () => {
        const defaultSize = ref({ width: 750, height: 60 });
        let state = createWindowState();
        nativeMock.window.getSearchWindowState.mockImplementation(async () => state);
        nativeMock.window.resetSearchWindowBounds.mockImplementation(async () => {
            state = createWindowState({
                currentWidth: defaultSize.value.width,
                currentHeight: defaultSize.value.height,
            });
        });
        const { mounted } = await mount({ defaultSize });
        await flushLifecycle();
        try {
            await mounted.result.toggleMaximize();
            defaultSize.value = { width: 900, height: 60 };
            await flushLifecycle();
            expect(mounted.result.panelStyle.value.width).toBe('1920px');
            await mounted.result.toggleMaximize();
            expect(mounted.result.panelStyle.value.width).toBe('900px');
            expect(mounted.result.effectiveWindowMaximized.value).toBe(false);
        } finally {
            mounted.unmount();
        }
    });

    it.each([false, true])(
        'user given a panel maximized %s when its display disconnects then can still reach and restore it',
        async (maximized) => {
            vi.stubGlobal('innerWidth', 3840);
            const { mounted } = await mount();
            await flushLifecycle();
            try {
                await mounted.result.beginPanelDrag();
                mounted.result.movePanelDrag(1920, 0);
                currentMonitorMock.mockResolvedValue({
                    workArea: { position: { x: 1920, y: 0 }, size: { width: 1920, height: 1080 } },
                });
                await mounted.result.endPanelDrag(false);
                expect(Number.parseFloat(mounted.result.panelStyle.value.left)).toBeGreaterThan(
                    1920
                );
                if (maximized) await mounted.result.toggleMaximize();

                // Tauri uses MONITOR_DEFAULTTONULL for a point on a removed display.
                currentMonitorMock.mockImplementation(async (...point: number[]) =>
                    point.length > 0
                        ? null
                        : {
                              workArea: {
                                  position: { x: 0, y: 0 },
                                  size: { width: 1920, height: 1080 },
                              },
                          }
                );
                vi.stubGlobal('innerWidth', 1920);
                windowResizeMock.emit(1920, 1080);
                await vi.advanceTimersByTimeAsync(150);
                if (maximized) await mounted.result.toggleMaximize();
                const style = mounted.result.panelStyle.value;
                expect(Number.parseFloat(style.left)).toBeGreaterThanOrEqual(0);
                expect(
                    Number.parseFloat(style.left) + Number.parseFloat(style.width)
                ).toBeLessThanOrEqual(1920);
                expect(Number.parseFloat(style.top)).toBeGreaterThanOrEqual(0);
                expect(
                    Number.parseFloat(style.top) + Number.parseFloat(style.height)
                ).toBeLessThanOrEqual(1080);
            } finally {
                mounted.unmount();
            }
        }
    );

    it.each([
        { maximized: false, scale: 1 },
        { maximized: true, scale: 1 },
        { maximized: false, scale: 2 },
        { maximized: true, scale: 2 },
    ])(
        'user given several displays and maximized $maximized when one disconnects then recovers on the nearest display at scale $scale and restores coherent bounds',
        async ({ maximized, scale }) => {
            const primary = {
                position: { x: 0, y: 0 },
                size: { width: 3840, height: 2160 },
                workArea: { position: { x: 0, y: 0 }, size: { width: 3840, height: 2160 } },
                scaleFactor: 2,
            };
            const nearest = {
                position: { x: 3840, y: 0 },
                size: { width: 1500, height: 1080 },
                workArea: { position: { x: 3840, y: 0 }, size: { width: 1500, height: 1080 } },
                scaleFactor: scale,
            };
            const removed = {
                position: { x: 5340, y: 0 },
                size: { width: 1920, height: 1080 },
                workArea: { position: { x: 5340, y: 0 }, size: { width: 1920, height: 1080 } },
                scaleFactor: 1,
            };
            let disconnected = false;
            let state = createWindowState({
                rendererScaleFactor: 1,
                physicalPanelCenter: { x: 6300, y: 540 },
            });
            vi.stubGlobal('innerWidth', 7260);
            vi.stubGlobal('innerHeight', 2160);
            vi.stubGlobal('devicePixelRatio', 1);
            currentMonitorMock.mockImplementation(async (x?: number) => {
                if (x === undefined) return primary;
                if (x >= 5340) return disconnected ? null : removed;
                return x >= 3840 ? nearest : primary;
            });
            availableMonitorsMock.mockImplementation(async () =>
                disconnected ? [primary, nearest] : [primary, nearest, removed]
            );
            nativeMock.window.getSearchWindowState.mockImplementation(async () => state);
            nativeMock.window.commitSearchPanelResize.mockImplementation(async (resize) => {
                const previousScale = state.rendererScaleFactor!;
                state = createWindowState({
                    currentWidth: Math.min(resize.to.width, 1500 / scale - 192),
                    currentHeight: resize.to.height,
                    rendererScaleFactor: scale,
                    physicalPanelCenter: {
                        x: resize.physicalOrigin.x + (96 + resize.to.width / 2) * previousScale,
                        y: resize.physicalOrigin.y + 96 + (resize.to.height / 2) * previousScale,
                    },
                });
                vi.stubGlobal('innerWidth', 5340 / scale);
                vi.stubGlobal('innerHeight', 2160 / scale);
                windowScaleMock.emit(scale);
                return state;
            });
            const { mounted } = await mount();
            try {
                await flushLifecycle();
                if (maximized) await mounted.result.toggleMaximize();
                disconnected = true;
                vi.stubGlobal('innerWidth', 5340);
                windowResizeMock.emit(5340, 2160);
                await vi.advanceTimersByTimeAsync(250);
                expect(state.physicalPanelCenter).toEqual({ x: 4590, y: 540 });
                expect(state.rendererScaleFactor).toBe(scale);
                if (maximized) {
                    expect(mounted.result.panelStyle.value.width).toBe(`${1500 / scale}px`);
                    await mounted.result.toggleMaximize();
                }
                const style = mounted.result.panelStyle.value;
                expect(
                    (Number.parseFloat(style.left) + Number.parseFloat(style.width) / 2) * scale
                ).toBeCloseTo(4590);
                expect(
                    (Number.parseFloat(style.top) + Number.parseFloat(style.height) / 2) * scale
                ).toBeCloseTo(540);
                expect(Number.parseFloat(style.width)).toBe(state.currentWidth);
                expect(Number.parseFloat(style.left) * scale).toBeGreaterThanOrEqual(3840);
                expect(
                    (Number.parseFloat(style.left) + Number.parseFloat(style.width)) * scale
                ).toBeLessThanOrEqual(5340);
            } finally {
                mounted.unmount();
            }
        }
    );

    it('user ends a drag with native size constraints following the new panel position', async () => {
        const { mounted } = await mount();
        await flushLifecycle();
        try {
            await mounted.result.beginPanelDrag();
            mounted.result.movePanelDrag(100, 40);
            await mounted.result.endPanelDrag(false);
            expect(lastCommit()).toMatchObject({
                from: { width: 750, height: 60 },
                to: { width: 750, height: 60 },
                auto: true,
                physicalOrigin: { x: 589, y: 454 },
            });
            expect(mounted.result.panelStyle.value).toMatchObject({
                left: '685px',
                top: '550px',
                width: '750px',
                height: '60px',
            });
            expect(currentWindowMock.setPosition).not.toHaveBeenCalled();
        } finally {
            mounted.unmount();
        }
    });

    it('user keeps the dragged panel at the same physical position when a left display is added', async () => {
        const { mounted } = await mount();
        await flushLifecycle();
        await mounted.result.beginPanelDrag();
        mounted.result.movePanelDrag(100, 40);
        await mounted.result.endPanelDrag(false);
        currentWindowMock.outerPosition.mockResolvedValue({ x: -1920, y: 0 });
        windowMoveMock.emit(-1920, 0);
        await vi.advanceTimersByTimeAsync(150);
        expect(Number.parseFloat(mounted.result.panelStyle.value.left) - 1920).toBe(685);
        mounted.unmount();
    });

    it('user keeps the maximized window when an overlay triggers content measurement', async () => {
        const measured = createMeasuredElement(290);
        const { mounted, target, sessionCount } = await mount();
        sessionCount.value = 1;
        target.value = measured.element;
        await flushLifecycle();
        await mounted.result.toggleMaximize();
        nativeMock.window.commitSearchPanelResize.mockClear();

        measured.setHeight(900);
        await mounted.result.remeasureTargetHeight();

        expect(nativeMock.window.commitSearchPanelResize).not.toHaveBeenCalled();
        expect(mounted.result.effectiveWindowMaximized.value).toBe(true);
        mounted.unmount();
    });

    it('user returns to compact mode when a reset interrupts a delayed maximize', async () => {
        const preparePanelTransition = vi.fn<() => Promise<void>>(async () => undefined);
        const { mounted } = await mount({ preparePanelTransition });
        await flushLifecycle();
        let acknowledge!: () => void;
        preparePanelTransition.mockImplementationOnce(
            () => new Promise((resolve) => (acknowledge = resolve))
        );
        const maximize = mounted.result.toggleMaximize();
        await flushLifecycle();
        const reset = mounted.result.resetSearchWindowBounds();
        acknowledge();
        await Promise.all([maximize, reset]);

        expect(mounted.result.effectiveWindowMaximized.value).toBe(false);
        expect(mounted.result.isLogicalPanelResizing.value).toBe(false);
        expect(mounted.result.cardHeight.value).toBe(60);
        await mounted.result.playSessionExpandAnimation(290);
        expect(mounted.result.cardHeight.value).toBe(290);
        mounted.unmount();
    });

    it('user keeps maximized mode when restoring idle bounds fails', async () => {
        const { mounted } = await mount();
        await flushLifecycle();
        await mounted.result.toggleMaximize();
        nativeMock.window.resetSearchWindowBounds.mockClear();
        nativeMock.window.resetSearchWindowBounds.mockRejectedValue(new Error('Host failed'));

        await mounted.result.resetSearchWindowBounds();

        expect(mounted.result.effectiveWindowMaximized.value).toBe(true);
        expect(nativeMock.window.resetSearchWindowBounds).toHaveBeenCalledTimes(2);
        await mounted.result.toggleMaximize();
        expect(mounted.result.effectiveWindowMaximized.value).toBe(false);
        mounted.unmount();
    });

    it('user recovers when the first idle bounds reset is interrupted', async () => {
        const { mounted } = await mount();
        await flushLifecycle();
        await mounted.result.playSessionExpandAnimation(290);
        nativeMock.window.resetSearchWindowBounds.mockClear();
        nativeMock.window.resetSearchWindowBounds.mockRejectedValueOnce(new Error('Host failed'));

        expect(await mounted.result.resetSearchWindowBounds()).toBe(true);

        expect(nativeMock.window.resetSearchWindowBounds).toHaveBeenCalledTimes(2);
        expect(mounted.result.cardHeight.value).toBe(60);
        mounted.unmount();
    });

    it('user given a delayed idle reset when dragging the panel then keeps the newer position', async () => {
        const { mounted } = await mount();
        await flushLifecycle();
        let acknowledge!: () => void;
        nativeMock.window.resetSearchWindowBounds.mockClear();
        nativeMock.window.resetSearchWindowBounds.mockImplementationOnce(
            () => new Promise<void>((resolve) => (acknowledge = resolve))
        );

        try {
            const reset = mounted.result.resetSearchWindowBounds();
            await flushLifecycle();
            await mounted.result.beginPanelDrag();
            mounted.result.movePanelDrag(0, 150);
            const draggedStyle = { ...mounted.result.panelStyle.value };
            acknowledge();

            expect(await reset).toBe(false);
            expect(mounted.result.panelStyle.value).toEqual(draggedStyle);
            expect(nativeMock.window.resetSearchWindowBounds).toHaveBeenCalledOnce();
            await mounted.result.endPanelDrag(false);
            expect(mounted.result.panelStyle.value).toEqual(draggedStyle);
        } finally {
            mounted.unmount();
        }
    });

    it.each([60, 290])(
        'user given a maximized conversation with saved height %s when starting anew then returns to compact search bounds',
        async (savedHeight) => {
            const { mounted } = await mount({ sessionCount: ref(1) });
            await flushLifecycle();
            try {
                await mounted.result.playSessionExpandAnimation(savedHeight);
                await mounted.result.toggleMaximize();
                expect(mounted.result.panelStyle.value.width).toBe('1920px');

                expect(await mounted.result.collapseSessionToIdle()).toBe(true);
                expect(mounted.result.effectiveWindowMaximized.value).toBe(false);
                expect(mounted.result.panelStyle.value).toMatchObject({
                    left: '585px',
                    top: '510px',
                    width: '750px',
                    height: '60px',
                });
                expect(mounted.result.nativeRegionViewport.value).toBeNull();
            } finally {
                mounted.unmount();
            }
        }
    );

    it.each(['maximizing', 'restoring'])(
        'user given a conversation that is %s when starting anew then cancels the old transition and returns to compact bounds',
        async (direction) => {
            const preparePanelTransition = vi.fn<() => Promise<void>>(async () => undefined);
            const { mounted } = await mount({ preparePanelTransition, sessionCount: ref(1) });
            await flushLifecycle();
            try {
                if (direction === 'restoring') await mounted.result.toggleMaximize();
                let acknowledge!: () => void;
                preparePanelTransition.mockImplementationOnce(
                    () => new Promise((resolve) => (acknowledge = resolve))
                );
                const toggle = mounted.result.toggleMaximize();
                await flushLifecycle();
                const collapse = mounted.result.collapseSessionToIdle();
                acknowledge();
                await toggle;

                expect(await collapse).toBe(true);
                expect(mounted.result.effectiveWindowMaximized.value).toBe(false);
                expect(mounted.result.panelStyle.value).toMatchObject({
                    width: '750px',
                    height: '60px',
                });
                expect(mounted.result.nativeRegionViewport.value).toBeNull();
            } finally {
                mounted.unmount();
            }
        }
    );

    it('user keeps hidden bounds stable until the surface becomes visible again', async () => {
        const resizeEnabled = ref(false);
        const measured = createMeasuredElement(240);
        const { mounted, target } = await mount({ resizeEnabled });
        target.value = measured.element;
        await flushLifecycle();
        await mounted.result.remeasureTargetHeight();
        ResizeObserverMock.instances[0]?.emit(measured.element);
        await advanceMeasurementTimers();
        expect(mounted.result.cardHeight.value).toBe(60);

        nativeMock.window.resetSearchWindowBounds.mockClear();
        await mounted.result.resetSearchWindowBounds();
        expect(nativeMock.window.resetSearchWindowBounds).toHaveBeenCalledOnce();

        resizeEnabled.value = true;
        await flushLifecycle();
        await advanceMeasurementTimers();
        expect(mounted.result.cardHeight.value).toBe(240);
        mounted.unmount();
    });

    it('centres the surface when it grows on its own', async () => {
        const measured = createMeasuredElement(60);
        const { mounted, target, quickSearchOpen } = await mount();

        target.value = measured.element;
        await flushLifecycle();
        currentWindowMock.setPosition.mockClear();

        // The results list is the surface growing, not a popup: it keeps the centring.
        quickSearchOpen.value = true;
        measured.setHeight(240);
        ResizeObserverMock.instances[0]?.emit(measured.element);
        await advanceMeasurementTimers();
        await vi.advanceTimersByTimeAsync(SEARCH_SURFACE_MOTION.durationMs + 100);

        const style = mounted.result.panelStyle.value!;
        expect(Number.parseFloat(style.top) + mounted.result.cardHeight.value / 2).toBe(540);
        expect(currentWindowMock.setPosition).not.toHaveBeenCalled();

        mounted.unmount();
    });

    it('leaves the window alone when a popup owns the layout', async () => {
        const measured = createMeasuredElement(60);
        const overlayTarget = ref<HTMLElement | null>(createMeasuredElement(40).element);
        const { mounted, target } = await mount({ overlayTarget });

        target.value = measured.element;
        await flushLifecycle();
        currentWindowMock.setPosition.mockClear();

        measured.setHeight(240);
        ResizeObserverMock.instances[0]?.emit(measured.element);
        await advanceMeasurementTimers();
        await vi.advanceTimersByTimeAsync(SEARCH_SURFACE_MOTION.durationMs + 100);

        expect(currentWindowMock.setPosition).not.toHaveBeenCalled();

        mounted.unmount();
    });

    it('leaves the window alone for a popup that has not been measured yet', async () => {
        // The model picker flips its state before its element exists, so the growth that opens it
        // must already know a popup is there.
        const measured = createMeasuredElement(60);
        const overlayRequiredViewportHeight = ref(600);
        const { mounted, target } = await mount({ overlayRequiredViewportHeight });

        target.value = measured.element;
        await flushLifecycle();
        currentWindowMock.setPosition.mockClear();

        measured.setHeight(240);
        ResizeObserverMock.instances[0]?.emit(measured.element);
        await advanceMeasurementTimers();
        await vi.advanceTimersByTimeAsync(SEARCH_SURFACE_MOTION.durationMs + 100);

        expect(currentWindowMock.setPosition).not.toHaveBeenCalled();

        mounted.unmount();
    });

    it('user keeps the card reveal running when an overlay reserves more space', async () => {
        const card = createAnimatedCard(60);
        const overlayRequiredViewportHeight = ref<number | null>(null);
        const { mounted } = await mount({
            card: ref(card.element),
            overlayRequiredViewportHeight,
        });
        await flushLifecycle();

        await mounted.result.playSessionExpandAnimation(290);
        await vi.advanceTimersByTimeAsync(50);
        overlayRequiredViewportHeight.value = 600;
        await mounted.result.playSessionExpandAnimation(290);

        expect(mounted.result.isSessionExpandAnimating.value).toBe(true);
        card.animations[0]!.finish();
        await flushLifecycle();
        await vi.advanceTimersByTimeAsync(SEARCH_SURFACE_MOTION.durationMs + 20);
        expect(mounted.result.isCardGrowing.value).toBe(false);
        expect(card.animations[0]!.cancel).toHaveBeenCalled();
        mounted.unmount();
    });

    it('user gets a stable window after an overlay finishes reserving space', async () => {
        const measured = createMeasuredElement(60);
        const overlayRequiredViewportHeight = ref<number | null>(null);
        const { mounted, target } = await mount({ overlayRequiredViewportHeight });
        target.value = measured.element;
        await flushLifecycle();

        overlayRequiredViewportHeight.value = 600;
        await mounted.result.playSessionExpandAnimation(60);
        nativeMock.window.commitSearchPanelResize.mockClear();
        await vi.advanceTimersByTimeAsync(500);

        expect(nativeMock.window.commitSearchPanelResize).not.toHaveBeenCalled();
        mounted.unmount();
    });

    it('user keeps the manual size when an older expansion acknowledgement arrives late', async () => {
        const card = createAnimatedCard(60);
        const { mounted } = await mount({ card: ref(card.element) });
        await flushLifecycle();
        let acknowledgeExpansion!: (state: ReturnType<typeof createWindowState>) => void;
        nativeMock.window.commitSearchPanelResize.mockImplementationOnce(
            () => new Promise((resolve) => (acknowledgeExpansion = resolve))
        );

        const expansion = mounted.result.playSessionExpandAnimation(290);
        await flushLifecycle();
        mounted.result.beginLogicalPanelResize();
        mounted.result.previewLogicalPanelResize({ width: 800, height: 400 });
        const manualResize = mounted.result.commitLogicalPanelResize();
        await flushLifecycle();
        acknowledgeExpansion(createWindowState({ currentHeight: 290 }));
        await Promise.all([expansion, manualResize]);

        expect(mounted.result.currentHeight.value).toBe(400);
        expect(mounted.result.cardHeight.value).toBe(400);
        expect(mounted.result.isSessionExpandAnimating.value).toBe(false);
        expect(card.animations).toHaveLength(0);
        mounted.unmount();
    });

    it('user keeps the manual frame when interrupting a card reveal', async () => {
        const origin = { x: 0, y: 0 };
        currentWindowMock.outerPosition.mockImplementation(async () => origin);
        const card = createAnimatedCard(60);
        const { mounted } = await mount({ card: ref(card.element) });
        await flushLifecycle();
        const expansion = mounted.result.playSessionExpandAnimation(290);
        await flushLifecycle();
        nativeMock.window.commitSearchPanelResize.mockImplementationOnce(async ({ to }) => {
            return createWindowState({ currentWidth: to.width, currentHeight: to.height });
        });
        mounted.result.beginLogicalPanelResize();
        const preview = mounted.result.previewLogicalPanelResize(
            { width: 800, height: 400 },
            { x: 200, y: 300 }
        );
        const manualResize = mounted.result.commitLogicalPanelResize();
        await flushLifecycle();
        await Promise.all([expansion, preview, manualResize]);
        await vi.advanceTimersByTimeAsync(500);

        expect(origin).toEqual({ x: 0, y: 0 });
        expect(Number.parseFloat(mounted.result.panelStyle.value!.left)).toBe(296);
        expect(Number.parseFloat(mounted.result.panelStyle.value!.top)).toBe(396);
        expect(mounted.result.cardHeight.value).toBe(400);
        mounted.unmount();
    });

    it('user keeps the dragged centre when an expanded conversation grows again', async () => {
        let origin = { x: 0, y: 0 };
        currentWindowMock.outerPosition.mockImplementation(async () => origin);
        currentWindowMock.setPosition.mockImplementation(async (position) => {
            origin = { x: position.x, y: position.y };
        });
        const { mounted } = await mount();
        await flushLifecycle();
        await mounted.result.playSessionExpandAnimation(290);
        await vi.advanceTimersByTimeAsync(400);
        nativeMock.window.getSearchWindowState.mockResolvedValue(
            createWindowState({ currentHeight: 290 })
        );
        await mounted.result.beginPanelDrag();
        mounted.result.movePanelDrag(200, 85);
        await mounted.result.endPanelDrag(false);
        await mounted.result.playSessionExpandAnimation(320);
        await vi.advanceTimersByTimeAsync(400);

        expect(origin).toEqual({ x: 0, y: 0 });
        expect(origin.y + Number.parseFloat(mounted.result.panelStyle.value!.top) + 320 / 2).toBe(
            625
        );
        mounted.unmount();
    });

    it.each([
        { hostY: 300, top: 0, bottom: 684, midpoint: 390 },
        { hostY: -300, top: 300, bottom: 984, midpoint: 690 },
    ])(
        'user given an overlay when dragging the host to $hostY then keeps it inside the visible work area',
        async ({ hostY, top, bottom, midpoint }) => {
            currentWindowMock.outerPosition.mockResolvedValue({ x: 0, y: hostY });
            const { mounted } = await mount();
            await flushLifecycle();
            expect(mounted.result.overlayMinViewportTop.value).toBe(top);
            expect(mounted.result.overlayMaxViewportHeight.value).toBe(bottom);
            expect(mounted.result.compactWorkAreaMidpoint.value).toBe(midpoint);
            mounted.unmount();
        }
    );

    it('user keeps manual dimensions when moving the conversation below the screen', async () => {
        const { mounted, sessionCount } = await mount();
        sessionCount.value = 1;
        let state = createWindowState({
            currentHeight: 660,
            heightMode: SearchWindowHeightMode.ManualOverride,
        });
        nativeMock.window.getSearchWindowState.mockImplementation(async () => state);
        nativeMock.window.commitSearchPanelResize.mockImplementation(
            async ({ to, auto, respectManualOverride = true }) => {
                if (
                    auto &&
                    respectManualOverride &&
                    state.heightMode === SearchWindowHeightMode.ManualOverride
                )
                    return state;
                state = {
                    ...state,
                    currentHeight: to.height,
                    heightMode: auto
                        ? SearchWindowHeightMode.Auto
                        : SearchWindowHeightMode.ManualOverride,
                };
                return state;
            }
        );
        await mounted.result.syncWindowState();
        const initialStyle = { ...mounted.result.panelStyle.value };
        await mounted.result.beginPanelDrag();
        mounted.result.movePanelDrag(0, 500);
        await mounted.result.endPanelDrag(false);
        await vi.advanceTimersByTimeAsync(200);
        expect(mounted.result.cardHeight.value).toBe(660);
        expect(mounted.result.panelStyle.value).toEqual({
            ...initialStyle,
            top: `${Number.parseFloat(initialStyle.top) + 500}px`,
        });
        expect(state.heightMode).toBe(SearchWindowHeightMode.ManualOverride);
        mounted.unmount();
    });

    it('user drags to the screen edge without the card resizing or moving inside the host', async () => {
        const { mounted } = await mount();
        await mounted.result.playSessionExpandAnimation(660);
        nativeMock.window.getSearchWindowState.mockResolvedValue(
            createWindowState({ currentHeight: 660 })
        );
        await mounted.result.prepareForNativeDrag();
        const initial = { ...mounted.result.panelStyle.value };
        nativeMock.window.commitSearchPanelResize.mockClear();
        for (const y of [500, 900, 1030]) {
            currentWindowMock.outerPosition.mockResolvedValue({ x: 0, y });
            windowMoveMock.emit(0, y);
            await vi.advanceTimersByTimeAsync(100);
            expect(mounted.result.panelStyle.value).toEqual(initial);
            expect(mounted.result.cardHeight.value).toBe(660);
            expect(nativeMock.window.commitSearchPanelResize).not.toHaveBeenCalled();
        }
        mounted.unmount();
    });

    it('user keeps content mounted until a fallback bounds reset finishes animating', async () => {
        const card = createAnimatedCard(60);
        const { mounted } = await mount({ card: ref(card.element) });
        await flushLifecycle();
        await mounted.result.playSessionExpandAnimation(290);
        card.animations[0]!.finish();
        await flushLifecycle();
        card.setHeight(290);
        let settled = false;
        const reset = mounted.result.resetSearchWindowBounds().then(() => {
            settled = true;
        });
        await flushLifecycle();
        expect(settled).toBe(false);
        card.animations[1]!.finish();
        await reset;
        expect(settled).toBe(true);
        mounted.unmount();
    });

    it('user keeps content mounted when a second close arrives during the same fold', async () => {
        const card = createAnimatedCard(60);
        const { mounted } = await mount({ card: ref(card.element) });
        await flushLifecycle();
        await mounted.result.playSessionExpandAnimation(290);
        card.animations[0]!.finish();
        await flushLifecycle();
        card.setHeight(290);
        const first = mounted.result.collapseSessionToIdle();
        await flushLifecycle();
        let closed = false;
        const second = mounted.result.collapseSessionToIdle().then(() => {
            closed = true;
        });
        await flushLifecycle();
        const closedBeforeFold = closed;
        card.animations[1]!.finish();
        await Promise.all([first, second]);
        mounted.unmount();
        expect(closedBeforeFold).toBe(false);
    });

    it.each(
        [SearchWindowHeightMode.Auto, SearchWindowHeightMode.ManualOverride].flatMap((heightMode) =>
            [
                { x: -800, y: 0 },
                { x: 1800, y: 0 },
                { x: 0, y: -800 },
                { x: 0, y: 500 },
                { x: 0, y: 1060 },
            ].map((origin) => ({ ...origin, heightMode }))
        )
    )(
        'user releases an edge drag at $x/$y and retains the $heightMode panel dimensions and placement',
        async ({ x, y, heightMode }) => {
            const { mounted, target, sessionCount } = await mount();
            await flushLifecycle();
            sessionCount.value = 1;
            let state = createWindowState({ currentHeight: 660, heightMode });
            let origin = { x: 0, y: 0 };
            currentWindowMock.outerPosition.mockImplementation(async () => origin);
            nativeMock.window.getSearchWindowState.mockImplementation(async () => state);
            nativeMock.window.commitSearchPanelResize.mockImplementation(
                async ({ to, auto, respectManualOverride = true, placement }) => {
                    if (placement === 'idle') origin = { x: 0, y: 0 };
                    if (
                        !auto ||
                        !respectManualOverride ||
                        state.heightMode !== SearchWindowHeightMode.ManualOverride
                    ) {
                        state = {
                            ...state,
                            currentWidth: to.width,
                            currentHeight: Math.max(60, to.height),
                        };
                    }
                    return state;
                }
            );
            await mounted.result.syncWindowState();
            target.value = createMeasuredElement(660).element;
            await flushLifecycle();
            await mounted.result.beginPanelDrag();
            const initialStyle = { ...mounted.result.panelStyle.value };
            nativeMock.window.commitSearchPanelResize.mockClear();
            mounted.result.movePanelDrag(x, y);
            await vi.advanceTimersByTimeAsync(100);
            await mounted.result.endPanelDrag(false);
            await vi.advanceTimersByTimeAsync(200);
            await mounted.result.remeasureTargetHeight();
            await vi.advanceTimersByTimeAsync(200);

            expect(mounted.result.cardHeight.value).toBe(660);
            expect(mounted.result.panelStyle.value).toEqual({
                ...initialStyle,
                left: `${Number.parseFloat(initialStyle.left) + x}px`,
                top: `${Number.parseFloat(initialStyle.top) + y}px`,
            });
            expect(origin).toEqual({ x: 0, y: 0 });
            expect(state).toMatchObject({ currentWidth: 750, currentHeight: 660, heightMode });
            expect(lastCommit()).toMatchObject({
                from: { width: 750, height: 660 },
                to: { width: 750, height: 660 },
                auto: true,
                respectManualOverride: true,
            });
            mounted.unmount();
        }
    );

    it('user retains manual sizing when the monitor capacity shrinks after a drag', async () => {
        const { mounted, sessionCount } = await mount();
        await flushLifecycle();
        sessionCount.value = 1;
        let state = createWindowState({
            currentHeight: 850,
            heightMode: SearchWindowHeightMode.ManualOverride,
        });
        nativeMock.window.getSearchWindowState.mockImplementation(async () => state);
        nativeMock.window.commitSearchPanelResize.mockImplementation(async ({ to, auto }) => {
            if (!auto) state = { ...state, currentHeight: to.height };
            return state;
        });
        await mounted.result.syncWindowState();
        await mounted.result.prepareForNativeDrag();
        currentMonitorMock.mockResolvedValue({
            workArea: { position: { x: 0, y: 0 }, size: { width: 1920, height: 800 } },
        });
        vi.stubGlobal('innerHeight', 800);
        currentWindowMock.outerPosition.mockResolvedValue({ x: 0, y: 300 });
        windowMoveMock.emit(0, 300);
        await mounted.result.finishNativeDrag();
        await vi.advanceTimersByTimeAsync(200);
        expect(mounted.result.cardHeight.value).toBe(608);
        expect(state.heightMode).toBe(SearchWindowHeightMode.ManualOverride);
        mounted.unmount();
    });

    it('user keeps the conversation centre across a delayed native acknowledgement', async () => {
        const origin = { x: 0, y: 0 };
        currentWindowMock.outerPosition.mockImplementation(async () => origin);
        currentMonitorMock.mockResolvedValue({
            workArea: { position: { x: 0, y: 0 }, size: { width: 1920, height: 1080 } },
        });
        const { mounted } = await mount();
        await flushLifecycle();
        nativeMock.window.commitSearchPanelResize.mockImplementationOnce(async ({ to }) => {
            await new Promise((resolve) => setTimeout(resolve, 24));
            windowMoveMock.emit(origin.x, origin.y);
            const state = createWindowState({ currentHeight: to.height });
            nativeMock.window.getSearchWindowState.mockResolvedValue(state);
            return state;
        });
        const expansion = mounted.result.playSessionExpandAnimation(660);
        await vi.advanceTimersByTimeAsync(500);
        await expansion;

        expect(origin.y + Number.parseFloat(mounted.result.panelStyle.value!.top) + 660 / 2).toBe(
            540
        );
        mounted.unmount();
    });

    it.each([
        { top: 0, height: 1080, scale: 1, startY: 0 },
        { top: -900, height: 900, scale: 1.5, startY: -850 },
        { top: 0, height: 1080, scale: 1, startY: 900 },
    ])(
        'user keeps expansion within host capacity without changing off-screen placement ($startY, $scale DPI)',
        async ({ top, height, scale, startY }) => {
            let origin = { x: 0, y: startY };
            currentWindowMock.outerPosition.mockImplementation(async () => origin);
            currentWindowMock.setPosition.mockImplementation(async (position) => {
                origin = { ...position };
            });
            vi.stubGlobal('innerHeight', height / scale);
            currentWindowMock.outerSize.mockResolvedValue({
                width: Math.ceil((750 + SEARCH_WINDOW_VISUAL_OUTSET * 2) * scale),
                height,
            });
            currentMonitorMock.mockResolvedValue({
                workArea: { position: { x: 0, y: top }, size: { width: 1920, height } },
            });
            let state = createWindowState();
            nativeMock.window.getSearchWindowState.mockImplementation(async () => state);
            nativeMock.window.commitSearchPanelResize.mockImplementation(async ({ to }) => {
                state = createWindowState({ currentWidth: to.width, currentHeight: to.height });
                return state;
            });
            const { mounted } = await mount();
            await flushLifecycle();
            windowScaleMock.emit(scale);
            windowMoveMock.emit(0, startY);

            await mounted.result.playSessionExpandAnimation(660);
            await vi.advanceTimersByTimeAsync(400);

            const panelTop =
                origin.y + Number.parseFloat(mounted.result.panelStyle.value!.top) * scale;
            const panelBottom = panelTop + mounted.result.cardHeight.value * scale;
            expect(origin.y).toBe(startY);
            expect(panelTop).toBeGreaterThanOrEqual(startY);
            expect(panelBottom).toBeLessThanOrEqual(startY + height);
            expect(mounted.result.cardHeight.value).toBe(
                Math.min(660, Math.floor(height / scale - 96 / scale - 96))
            );
            mounted.unmount();
        }
    );

    it('user keeps the previous position and size when collapsing the native window fails', async () => {
        let origin = { x: 0, y: 500 };
        currentWindowMock.outerPosition.mockImplementation(async () => origin);
        currentWindowMock.setPosition.mockImplementation(async (position) => {
            origin = { x: position.x, y: position.y };
        });
        const card = createAnimatedCard(60);
        const { mounted } = await mount({ card: ref(card.element) });
        await flushLifecycle();
        await mounted.result.playSessionExpandAnimation(290);
        card.animations[0]!.finish();
        await vi.advanceTimersByTimeAsync(400);
        const before = { ...origin };
        card.setHeight(290);
        nativeMock.window.commitSearchPanelResize.mockRejectedValueOnce(new Error('Host failed'));
        const collapse = mounted.result.collapseSessionToIdle();
        await flushLifecycle();
        await vi.advanceTimersByTimeAsync(400);
        await collapse;
        await vi.advanceTimersByTimeAsync(400);

        expect(origin).toEqual(before);
        expect(mounted.result.cardHeight.value).toBe(290);
        mounted.unmount();
    });

    it('user can resize again after a collapsed host commit fails', async () => {
        const card = createAnimatedCard(60);
        const { mounted } = await mount({ card: ref(card.element) });
        await flushLifecycle();
        await mounted.result.playSessionExpandAnimation(290);
        card.animations[0]!.finish();
        await flushLifecycle();
        await vi.advanceTimersByTimeAsync(SEARCH_SURFACE_MOTION.durationMs + 20);
        card.setHeight(290);
        nativeMock.window.commitSearchPanelResize.mockRejectedValueOnce(new Error('Host failed'));

        const collapse = mounted.result.collapseSessionToIdle();
        await flushLifecycle();
        expect(await collapse).toBe(false);

        expect(card.animations).toHaveLength(1);
        expect(mounted.result.cardHeight.value).toBe(290);
        expect(mounted.result.isSessionExpandAnimating.value).toBe(false);
        expect(mounted.result.isCardGrowing.value).toBe(false);
        mounted.unmount();
    });

    it('user opens search results at their content height after dragging near the screen bottom', async () => {
        const { mounted, target, quickSearchOpen } = await mount();
        await flushLifecycle();
        await mounted.result.beginPanelDrag();
        mounted.result.movePanelDrag(0, 900);
        await mounted.result.endPanelDrag(false);
        nativeMock.window.commitSearchPanelResize.mockImplementation(async ({ to }) =>
            createWindowState({ currentHeight: Math.max(60, to.height) })
        );
        nativeMock.window.commitSearchPanelResize.mockClear();
        quickSearchOpen.value = true;
        target.value = createMeasuredElement(290).element;
        await flushLifecycle();
        await vi.advanceTimersByTimeAsync(100);
        const calls = nativeMock.window.commitSearchPanelResize.mock.calls.length;
        await vi.advanceTimersByTimeAsync(100);
        expect(nativeMock.window.commitSearchPanelResize.mock.calls.length).toBe(calls);
        expect(mounted.result.cardHeight.value).toBe(290);
        expect(Number.parseFloat(mounted.result.panelStyle.value!.top)).toBe(1295);
        mounted.unmount();
    });

    it('user keeps an almost off-screen window in place when content grows', async () => {
        const { mounted, target, quickSearchOpen } = await mount();
        await flushLifecycle();
        await mounted.result.beginPanelDrag();
        mounted.result.movePanelDrag(0, 1050);
        await mounted.result.endPanelDrag(false);
        await vi.advanceTimersByTimeAsync(100);
        nativeMock.window.commitSearchPanelResize.mockImplementation(async ({ to, placement }) => {
            if (placement === 'idle')
                currentWindowMock.outerPosition.mockResolvedValue({ x: 0, y: 0 });
            return createWindowState({ currentHeight: Math.max(60, to.height) });
        });
        quickSearchOpen.value = true;
        target.value = createMeasuredElement(290).element;
        await flushLifecycle();
        await vi.advanceTimersByTimeAsync(100);
        expect(nativeMock.window.commitSearchPanelResize).not.toHaveBeenCalledWith(
            expect.objectContaining({ placement: 'idle' })
        );
        expect(await currentWindowMock.outerPosition()).toEqual({ x: 0, y: 0 });
        expect(mounted.result.cardHeight.value).toBe(290);
        const top = Number.parseFloat(mounted.result.panelStyle.value!.top);
        expect(top + mounted.result.cardHeight.value / 2).toBe(1590);
        mounted.unmount();
    });

    it('user finishes starting a new session when an overlay disappears during the fallback fold', async () => {
        const card = createAnimatedCard(60);
        const overlayTarget = ref<HTMLElement | null>(null);
        const { mounted, target, sessionCount } = await mount({
            card: ref(card.element),
            overlayTarget,
        });
        await flushLifecycle();
        await mounted.result.playSessionExpandAnimation(290);
        card.animations[0]!.finish();
        await flushLifecycle();
        card.setHeight(290);
        sessionCount.value = 1;
        target.value = createMeasuredElement(290).element;
        overlayTarget.value = createMeasuredElement(200).element;
        await flushLifecycle();
        expect(await mounted.result.collapseSessionToIdle()).toBe(false);

        const reset = mounted.result.resetSearchWindowBounds();
        await flushLifecycle();
        overlayTarget.value = null;
        await mounted.result.remeasureTargetHeight();
        await advanceMeasurementTimers();
        card.animations[1]!.finish();
        await flushLifecycle();

        expect(await reset).toBe(true);
        expect(mounted.result.cardHeight.value).toBe(60);
        mounted.unmount();
    });

    it('user completes a fallback fold even when native constraints acknowledge after its duration', async () => {
        const card = createAnimatedCard(60);
        const { mounted, target, sessionCount } = await mount({ card: ref(card.element) });
        await flushLifecycle();
        sessionCount.value = 1;
        target.value = createMeasuredElement(290).element;
        await flushLifecycle();
        await mounted.result.playSessionExpandAnimation(290);
        card.animations[card.animations.length - 1]!.finish();
        await flushLifecycle();
        card.setHeight(290);
        let release!: () => void;
        nativeMock.window.setSearchWindowMinSize.mockImplementationOnce(
            () =>
                new Promise<void>((resolve) => {
                    release = resolve;
                })
        );
        const fold = mounted.result.resetSearchWindowBounds();
        await flushLifecycle();
        card.animations[card.animations.length - 1]!.finish();
        await vi.advanceTimersByTimeAsync(500);
        release();
        await flushLifecycle();
        card.animations[card.animations.length - 1]!.finish();
        await flushLifecycle();

        expect(await fold).toBe(true);
        expect(mounted.result.cardHeight.value).toBe(60);
        mounted.unmount();
    });

    it('user closes the view without leaving a running card animation', async () => {
        const card = createAnimatedCard(60);
        const { mounted } = await mount({ card: ref(card.element) });
        await flushLifecycle();
        await mounted.result.playSessionExpandAnimation(290);

        mounted.unmount();
        await flushLifecycle();

        expect(card.animations[0]!.cancel).toHaveBeenCalled();
        expect(mounted.result.isCardGrowing.value).toBe(false);
    });

    it('user keeps the previous card until the native transition region is ready', async () => {
        const card = createAnimatedCard(60);
        let releaseRegion!: () => void;
        const preparePanelTransition = vi.fn<() => Promise<void>>(async () => undefined);
        const { mounted } = await mount({ card: ref(card.element), preparePanelTransition });
        await flushLifecycle();
        preparePanelTransition.mockImplementationOnce(
            () =>
                new Promise<void>((resolve) => {
                    releaseRegion = resolve;
                })
        );
        const expansion = mounted.result.playSessionExpandAnimation(290);
        await flushLifecycle();
        expect(mounted.result.cardHeight.value).toBe(60);
        expect(card.animations).toHaveLength(0);

        releaseRegion();
        await expansion;
        expect(card.animations).toHaveLength(1);
        card.animations[0]!.finish();
        await flushLifecycle();
        expect(mounted.result.cardHeight.value).toBe(290);
        mounted.unmount();
    });

    it('user who prefers reduced motion reaches the expanded size and position without intermediate frames', async () => {
        vi.stubGlobal(
            'matchMedia',
            vi.fn(() => ({
                matches: true,
                addEventListener: vi.fn(),
                removeEventListener: vi.fn(),
            }))
        );
        let origin = { x: 0, y: 500 };
        currentWindowMock.outerPosition.mockImplementation(async () => origin);
        currentWindowMock.setPosition.mockImplementation(async (position) => {
            origin = { x: position.x, y: position.y };
        });
        const card = createAnimatedCard(60);
        const { mounted } = await mount({ card: ref(card.element) });
        await flushLifecycle();
        currentWindowMock.setPosition.mockClear();

        await mounted.result.playSessionExpandAnimation(290);
        await flushLifecycle();

        expect(mounted.result.cardHeight.value).toBe(290);
        expect(mounted.result.isSessionExpandAnimating.value).toBe(false);
        expect(card.animations).toHaveLength(0);
        expect(origin).toEqual({ x: 0, y: 500 });
        expect(currentWindowMock.setPosition).not.toHaveBeenCalled();
        mounted.unmount();
    });

    it('user closes the view before movement registration completes without leaving an active listener', async () => {
        let register!: (unlisten: () => void) => void;
        const unlisten = vi.fn();
        currentWindowMock.onMoved.mockReturnValueOnce(
            new Promise((resolve) => {
                register = resolve;
            })
        );
        const { mounted } = await mount();
        mounted.unmount();
        register(unlisten);
        await flushLifecycle();

        expect(unlisten).toHaveBeenCalledOnce();
    });
    it('user switches to reduced motion during a shrink and still reaches the final native size', async () => {
        let mediaListener!: (event: { matches: boolean }) => void;
        vi.stubGlobal(
            'matchMedia',
            vi.fn(() => ({
                matches: false,
                addEventListener: (_: string, listener: typeof mediaListener) => {
                    mediaListener = listener;
                },
                removeEventListener: vi.fn(),
            }))
        );
        const card = createAnimatedCard(60);
        const { mounted } = await mount({ card: ref(card.element) });
        await flushLifecycle();
        await mounted.result.playSessionExpandAnimation(290);
        card.animations[0]!.finish();
        await flushLifecycle();
        card.setHeight(290);
        const collapse = mounted.result.collapseSessionToIdle();
        await flushLifecycle();
        mediaListener({ matches: true });
        await collapse;
        await vi.advanceTimersByTimeAsync(40);
        expect(mounted.result.cardHeight.value).toBe(60);
        expect(mounted.result.isSessionExpandAnimating.value).toBe(false);
        expect(mounted.result.isCardGrowing.value).toBe(false);
        mounted.unmount();
    });
});
