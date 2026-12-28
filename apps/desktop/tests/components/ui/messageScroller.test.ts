import {
    DOMWrapper,
    enableAutoUnmount,
    flushPromises,
    mount,
    type VueWrapper,
} from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

enableAutoUnmount((dispose) =>
    afterEach(() => {
        dispose();
        document.body.innerHTML = '';
    })
);
import { nextTick } from 'vue';

import {
    MessageScroller,
    type MessageScrollerHandle,
    type MessageScrollerItem,
    type MessageScrollerScrollOptions,
    type MessageScrollerState,
} from '@/components/ui/message-scroller';

const items: MessageScrollerItem[] = [
    {
        id: 'm1',
        label: 'How should the first release work?',
        description: 'Start with the smallest complete workflow.',
        role: 'user',
    },
    {
        id: 'a1',
        label: 'Start with the smallest complete workflow.',
        role: 'assistant',
    },
    {
        id: 'm2',
        label: 'What should happen while the answer streams?',
        role: 'user',
    },
];

let resizeCallbacks: ResizeObserverCallback[] = [];
let animationFrames: FrameRequestCallback[] = [];

class ResizeObserverStub {
    constructor(callback: ResizeObserverCallback) {
        resizeCallbacks.push(callback);
    }

    observe(): void {}

    unobserve(): void {}

    disconnect(): void {}
}

function flushAnimationFrames(): void {
    const callbacks = animationFrames.splice(0);
    callbacks.forEach((callback) => callback(performance.now()));
}

async function settleLayout(): Promise<void> {
    // Programmatic scroll timers can enqueue a measurement frame after the current frame batch.
    for (let pass = 0; pass < 6; pass += 1) {
        await nextTick();
        flushAnimationFrames();
        await nextTick();
        await flushPromises();
        if (animationFrames.length === 0) break;
    }
}

function triggerResize(): void {
    resizeCallbacks.forEach((callback) => {
        callback([], {} as ResizeObserver);
    });
}

function mountScroller(
    options: {
        followOutput?: boolean;
        preserveScrollPosition?: boolean;
        smooth?: boolean;
        scrollerItems?: MessageScrollerItem[];
        slotHtml?: string;
        footerHtml?: string;
        itemScrollTarget?: (id: string, options: MessageScrollerScrollOptions) => boolean;
    } = {}
) {
    const scrollerItems = options.scrollerItems ?? items;
    return mount(MessageScroller, {
        attachTo: document.body,
        props: {
            items: scrollerItems,
            label: 'Conversation',
            navigationLabel: 'Message navigation',
            emptyLabel: 'Message',
            navigation: 'rail',
            followOutput: options.followOutput ?? false,
            preserveScrollPosition: options.preserveScrollPosition ?? false,
            smooth: options.smooth ?? false,
            itemScrollTarget: options.itemScrollTarget,
        },
        slots: {
            default:
                options.slotHtml ??
                scrollerItems
                    .map(
                        (item) => `<div data-message-scroller-item="${item.id}">${item.label}</div>`
                    )
                    .join(''),
            ...(options.footerHtml ? { footer: options.footerHtml } : {}),
        },
    });
}

function viewportOf(wrapper: VueWrapper): HTMLElement {
    return wrapper.get('section').element as HTMLElement;
}

function setScrollMetrics(
    element: HTMLElement,
    metrics: { scrollTop?: number; scrollHeight?: number; clientHeight?: number }
): void {
    setScrollHeight(element, metrics.scrollHeight ?? 1_000);
    Object.defineProperty(element, 'clientHeight', {
        configurable: true,
        value: metrics.clientHeight ?? 400,
    });
    element.scrollTop = metrics.scrollTop ?? 0;
}

function setScrollHeight(element: HTMLElement, scrollHeight: number): void {
    Object.defineProperty(element, 'scrollHeight', {
        configurable: true,
        writable: true,
        value: scrollHeight,
    });
}

function stubScrollTo(element: HTMLElement): ReturnType<typeof vi.fn> {
    const scrollTo = vi.fn(({ top }: ScrollToOptions) => {
        element.scrollTop = top ?? 0;
    });
    Object.defineProperty(element, 'scrollTo', {
        configurable: true,
        value: scrollTo,
    });
    return scrollTo;
}

function stubRect(element: HTMLElement, rect: { top: number; height: number }): void {
    Object.defineProperty(element, 'getBoundingClientRect', {
        configurable: true,
        value: () => ({
            top: rect.top,
            height: rect.height,
            bottom: rect.top + rect.height,
            left: 0,
            right: 0,
            width: 0,
            x: 0,
            y: rect.top,
            toJSON: () => ({}),
        }),
    });
}

function pointerEvent(type: string, pointerType: 'mouse' | 'touch', target: HTMLElement): void {
    const event = new PointerEvent(type, {
        bubbles: type !== 'pointerenter',
        pointerType,
        buttons: type === 'pointerdown' ? 1 : 0,
    });
    target.dispatchEvent(event);
}

function dragScrollbar(target: HTMLElement): void {
    for (const type of ['pointerdown', 'pointermove']) {
        target.dispatchEvent(
            new PointerEvent(type, {
                bubbles: true,
                buttons: 1,
                pointerType: 'mouse',
            })
        );
    }
}

beforeEach(() => {
    resizeCallbacks = [];
    animationFrames = [];
    vi.stubGlobal('ResizeObserver', ResizeObserverStub);
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
        animationFrames.push(callback);
        return animationFrames.length;
    });
    vi.stubGlobal('cancelAnimationFrame', () => undefined);
});

afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
});

describe('user navigates a long conversation', () => {
    it('user sees one rail tick for every message when the transcript overflows', async () => {
        const wrapper = mountScroller();
        const viewport = viewportOf(wrapper);
        setScrollMetrics(viewport, { scrollHeight: 1_200, clientHeight: 400 });

        triggerResize();
        await settleLayout();

        expect(wrapper.find('nav').attributes('aria-label')).toBe('Message navigation');
        expect(wrapper.findAll('[data-slot="message-scroller-rail-item"]')).toHaveLength(
            items.length
        );
    });

    it('user sees equal tick lengths and visible-message colouring without hovering', async () => {
        const wrapper = mountScroller();
        const viewport = viewportOf(wrapper);
        setScrollMetrics(viewport, { scrollHeight: 1_200, clientHeight: 400 });
        stubRect(viewport, { top: 0, height: 400 });
        stubRect(wrapper.get('[data-message-scroller-item="m1"]').element as HTMLElement, {
            top: -60,
            height: 180,
        });
        stubRect(wrapper.get('[data-message-scroller-item="a1"]').element as HTMLElement, {
            top: 100,
            height: 180,
        });
        stubRect(wrapper.get('[data-message-scroller-item="m2"]').element as HTMLElement, {
            top: 800,
            height: 180,
        });
        triggerResize();
        await settleLayout();

        const ticks = wrapper.findAll('[data-slot="message-scroller-rail-item"]');
        const lines = wrapper.findAll('[data-slot="message-scroller-tick"]');

        expect(new Set(lines.map((line) => line.attributes('style') ?? '')).size).toBe(1);
        expect(ticks[0]!.classes()).toEqual(ticks[1]!.classes());
        expect(ticks[0]!.classes()).not.toEqual(ticks[2]!.classes());
    });

    it('user sees no rail when every message already fits', async () => {
        const wrapper = mountScroller();
        const viewport = viewportOf(wrapper);
        setScrollMetrics(viewport, { scrollHeight: 400, clientHeight: 400 });

        triggerResize();
        await settleLayout();

        expect(wrapper.find('nav').exists()).toBe(false);
    });

    it('user keeps the same message width when navigation appears or disappears', async () => {
        const wrapper = mountScroller();
        const viewport = viewportOf(wrapper);
        setScrollMetrics(viewport, { scrollHeight: 400, clientHeight: 400 });
        triggerResize();
        await settleLayout();
        const viewportClasses = viewport.className;

        setScrollHeight(viewport, 1_200);
        triggerResize();
        await settleLayout();

        expect(wrapper.find('nav').exists()).toBe(true);
        expect(viewport.className).toBe(viewportClasses);

        setScrollHeight(viewport, 400);
        triggerResize();
        await settleLayout();
        expect(wrapper.find('nav').exists()).toBe(false);
        expect(viewport.className).toBe(viewportClasses);
    });

    it('user sees no rail for a single message', async () => {
        const wrapper = mountScroller({ scrollerItems: [items[0]!] });
        const viewport = viewportOf(wrapper);
        setScrollMetrics(viewport, { scrollHeight: 1_200, clientHeight: 400 });

        triggerResize();
        await settleLayout();

        expect(wrapper.find('nav').exists()).toBe(false);
    });

    it('user sees every tick fit within a compressed rail', async () => {
        const manyItems = Array.from({ length: 40 }, (_, index) => ({
            id: `many-${index + 1}`,
            label: `Message ${index + 1}`,
        }));
        const wrapper = mountScroller({ scrollerItems: manyItems });
        const viewport = viewportOf(wrapper);
        setScrollMetrics(viewport, { scrollHeight: 4_000, clientHeight: 400 });
        triggerResize();
        await settleLayout();

        const rail = wrapper.get('[data-slot="message-scroller-rail"]').element as HTMLElement;
        Object.defineProperty(rail, 'clientHeight', {
            configurable: true,
            value: 100,
        });
        (wrapper.vm as unknown as MessageScrollerHandle).recalculate();
        await nextTick();

        const heights = wrapper
            .findAll('[data-slot="message-scroller-rail-item"]')
            .map((tick) => Number.parseFloat((tick.element as HTMLElement).style.height));

        expect(heights).toHaveLength(manyItems.length);
        expect(heights.every((height) => height < 14)).toBe(true);
        expect(Math.ceil(heights.reduce((total, height) => total + height, 0))).toBeLessThanOrEqual(
            92
        );
    });

    it('user sees complete previews at either end of the rail', async () => {
        const previewItems: MessageScrollerItem[] = [
            items[0]!,
            ...Array.from({ length: 38 }, (_, index) => ({
                id: `preview-${index + 1}`,
                label: `Preview message ${index + 1}`,
            })),
            items[2]!,
        ];
        const wrapper = mountScroller({ scrollerItems: previewItems });
        const viewport = viewportOf(wrapper);
        setScrollMetrics(viewport, { scrollHeight: 1_200, clientHeight: 400 });
        triggerResize();
        await settleLayout();

        const rail = wrapper.get('[data-slot="message-scroller-rail"]').element as HTMLElement;
        Object.defineProperty(rail, 'clientHeight', {
            configurable: true,
            value: 300,
        });
        (wrapper.vm as unknown as MessageScrollerHandle).recalculate();
        await settleLayout();

        const firstTick = wrapper.findAll('[data-slot="message-scroller-rail-item"]')[0]!;
        pointerEvent('pointerenter', 'mouse', firstTick.element as HTMLElement);
        await nextTick();
        await flushPromises();

        const preview = new DOMWrapper(document.body).get('[data-slot="message-scroller-preview"]');
        expect(preview.text()).toContain('How should the first release work?');
        expect(preview.text()).toContain('Start with the smallest complete workflow.');
        expect(preview.element.closest('[data-slot="tooltip-content"]')).not.toBeNull();
        expect(preview.get('p').classes()).toContain('truncate');
        expect(
            new DOMWrapper(document.body)
                .get('[data-slot="message-scroller-preview-description"]')
                .classes()
        ).toContain('line-clamp-3');

        pointerEvent('pointerleave', 'mouse', firstTick.element as HTMLElement);
        const ticks = wrapper.findAll('[data-slot="message-scroller-rail-item"]');
        const lastTick = ticks[ticks.length - 1]!;
        pointerEvent('pointerenter', 'mouse', lastTick.element as HTMLElement);
        await nextTick();
        await flushPromises();

        expect(
            new DOMWrapper(document.body).get('[data-slot="message-scroller-preview"]').text()
        ).toContain(items[2]!.label);
    });

    it('user sees neighbouring ticks rise in a wave when pointing at a tick', async () => {
        const waveItems: MessageScrollerItem[] = Array.from({ length: 7 }, (_, index) => ({
            id: `wave-${index + 1}`,
            label: `Message ${index + 1}`,
        }));
        const wrapper = mountScroller({ scrollerItems: waveItems });
        const viewport = viewportOf(wrapper);
        setScrollMetrics(viewport, { scrollHeight: 1_600, clientHeight: 400 });
        triggerResize();
        await settleLayout();

        const ticks = wrapper.findAll('[data-slot="message-scroller-rail-item"]');
        pointerEvent('pointerenter', 'mouse', ticks[3]!.element as HTMLElement);
        await nextTick();
        await flushPromises();

        const scales = wrapper
            .findAll('[data-slot="message-scroller-tick"]')
            .map((tick) => Number(tick.attributes('data-tick-scale')));

        expect(scales[3]).toBe(1.5);
        expect(scales[2]).toBe(1.28);
        expect(scales[4]).toBe(1.28);
        expect(scales[1]).toBe(1.12);
        expect(scales[5]).toBe(1.12);
    });

    it('user sees a long preview shortened before it covers the conversation', async () => {
        const longItems: MessageScrollerItem[] = [
            {
                id: 'long',
                label: 'A very long question that keeps going with enough words to cross the preview boundary',
                description:
                    'A very long answer that also keeps going with enough words to cross the description boundary',
            },
        ];
        const wrapper = mountScroller({
            scrollerItems: [...longItems, { id: 'short', label: 'Short follow-up' }],
        });
        const viewport = viewportOf(wrapper);
        setScrollMetrics(viewport, { scrollHeight: 1_200, clientHeight: 400 });
        triggerResize();
        await settleLayout();

        const tick = wrapper.findAll('[data-slot="message-scroller-rail-item"]')[0]!;
        pointerEvent('pointerenter', 'mouse', tick.element as HTMLElement);
        await nextTick();
        await flushPromises();

        const preview = new DOMWrapper(document.body).get('[data-slot="message-scroller-preview"]');
        const description = new DOMWrapper(document.body).get(
            '[data-slot="message-scroller-preview-description"]'
        );
        expect(preview.get('p').text()).toContain('...');
        expect(description.text()).toContain('...');
    });

    it('user sees the rest of a long message when it has no separate description', async () => {
        const longItem: MessageScrollerItem = {
            id: 'long',
            label: 'A very long question that keeps going with enough words to cross the preview boundary and continue into the description',
        };
        const wrapper = mountScroller({
            scrollerItems: [longItem, { id: 'short', label: 'Short follow-up' }],
        });
        const viewport = viewportOf(wrapper);
        setScrollMetrics(viewport, { scrollHeight: 1_200, clientHeight: 400 });
        triggerResize();
        await settleLayout();

        const tick = wrapper.findAll('[data-slot="message-scroller-rail-item"]')[0]!;
        pointerEvent('pointerenter', 'mouse', tick.element as HTMLElement);
        await nextTick();
        await flushPromises();

        const preview = new DOMWrapper(document.body).get('[data-slot="message-scroller-preview"]');
        expect(preview.get('p').text()).toContain('...');
        expect(
            new DOMWrapper(document.body)
                .get('[data-slot="message-scroller-preview-description"]')
                .text()
        ).toContain('description');
    });

    it('user jumps to a message when selecting its tick', async () => {
        const wrapper = mountScroller();
        const viewport = viewportOf(wrapper);
        setScrollMetrics(viewport, { scrollHeight: 1_600, clientHeight: 400 });
        const scrollTo = stubScrollTo(viewport);
        stubRect(viewport, { top: 0, height: 400 });
        const secondMessage = wrapper.get('[data-message-scroller-item="a1"]')
            .element as HTMLElement;
        stubRect(secondMessage, { top: 800, height: 100 });
        triggerResize();
        await settleLayout();

        await wrapper.findAll('[data-slot="message-scroller-rail-item"]')[1]!.trigger('click');
        await nextTick();

        expect(scrollTo).toHaveBeenCalledWith({ top: 650, behavior: 'auto' });
    });

    it('user sees the latest message highlighted when at the live edge', async () => {
        const wrapper = mountScroller();
        const viewport = viewportOf(wrapper);
        setScrollMetrics(viewport, {
            scrollTop: 800,
            scrollHeight: 1_200,
            clientHeight: 400,
        });
        triggerResize();
        await settleLayout();

        viewport.dispatchEvent(new Event('scroll'));
        await settleLayout();

        const ticks = wrapper.findAll('[data-slot="message-scroller-rail-item"]');
        expect(ticks[ticks.length - 1]!.attributes('aria-current')).toBe('location');
    });

    it('user can use the exposed navigation controls', async () => {
        const wrapper = mountScroller();
        const viewport = viewportOf(wrapper);
        setScrollMetrics(viewport, {
            scrollTop: 100,
            scrollHeight: 1_600,
            clientHeight: 400,
        });
        const scrollTo = stubScrollTo(viewport);
        stubRect(viewport, { top: 0, height: 400 });
        stubRect(wrapper.get('[data-message-scroller-item="a1"]').element as HTMLElement, {
            top: 800,
            height: 100,
        });
        await settleLayout();

        const scroller = wrapper.vm as unknown as MessageScrollerHandle;
        expect(scroller.getState().scrollTop).toBe(100);
        expect(scroller.isAtEnd()).toBe(false);

        scroller.focus();
        expect(document.activeElement).toBe(viewport);

        scroller.scrollBy(50);
        await settleLayout();
        expect(viewport.scrollTop).toBe(150);

        scroller.recalculate();
        expect(scroller.scrollToItem('missing', { behavior: 'auto' })).toBe(false);
        expect(
            scroller.scrollToItem('a1', {
                align: 'end',
                offset: 10,
                behavior: 'auto',
            })
        ).toBe(true);
        expect(scrollTo).toHaveBeenLastCalledWith({ top: 640, behavior: 'auto' });
    });

    it('user jumps to the final message by selecting the latest navigation tick', async () => {
        const wrapper = mountScroller();
        const viewport = viewportOf(wrapper);
        setScrollMetrics(viewport, { scrollHeight: 1_600, clientHeight: 400 });
        const scrollTo = stubScrollTo(viewport);
        stubRect(viewport, { top: 0, height: 400 });
        stubRect(wrapper.get('[data-message-scroller-item="m2"]').element as HTMLElement, {
            top: 1_300,
            height: 100,
        });
        triggerResize();
        await settleLayout();

        const ticks = wrapper.findAll('[data-slot="message-scroller-rail-item"]');
        await ticks[ticks.length - 1]!.trigger('click');
        await nextTick();

        expect(scrollTo).toHaveBeenLastCalledWith({ top: 1_150, behavior: 'auto' });
    });

    it('user can dismiss a preview with touch, keyboard, or focus changes', async () => {
        const wrapper = mountScroller();
        const viewport = viewportOf(wrapper);
        setScrollMetrics(viewport, { scrollHeight: 1_200, clientHeight: 400 });
        triggerResize();
        await settleLayout();

        const tick = wrapper.findAll('[data-slot="message-scroller-rail-item"]')[0]!;
        const tickElement = tick.element as HTMLElement;
        pointerEvent('pointerenter', 'mouse', tickElement);
        await nextTick();
        expect(
            new DOMWrapper(document.body).find('[data-slot="message-scroller-preview"]').exists()
        ).toBe(true);

        pointerEvent('pointerleave', 'mouse', tickElement);
        await nextTick();
        expect(
            new DOMWrapper(document.body).find('[data-slot="message-scroller-preview"]').exists()
        ).toBe(false);

        pointerEvent('pointerdown', 'touch', tickElement);
        await nextTick();
        expect(
            new DOMWrapper(document.body).find('[data-slot="message-scroller-preview"]').exists()
        ).toBe(true);

        document.body.dispatchEvent(
            new PointerEvent('pointerdown', { bubbles: true, pointerType: 'touch' })
        );
        await nextTick();
        expect(
            new DOMWrapper(document.body).find('[data-slot="message-scroller-preview"]').exists()
        ).toBe(false);

        pointerEvent('pointerdown', 'touch', tickElement);
        await nextTick();
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
        await nextTick();
        expect(
            new DOMWrapper(document.body).find('[data-slot="message-scroller-preview"]').exists()
        ).toBe(false);

        Object.defineProperty(tickElement, 'matches', {
            configurable: true,
            value: (selector: string) => selector === ':focus-visible',
        });
        tickElement.dispatchEvent(new FocusEvent('focus'));
        await nextTick();
        expect(
            new DOMWrapper(document.body).find('[data-slot="message-scroller-preview"]').exists()
        ).toBe(true);

        tickElement.dispatchEvent(new FocusEvent('blur', { relatedTarget: null }));
        await nextTick();
        expect(
            new DOMWrapper(document.body).find('[data-slot="message-scroller-preview"]').exists()
        ).toBe(false);
    });
});

describe('user follows streamed output', () => {
    it('user keeps a wheel move when streamed growth runs before its scroll event', async () => {
        const wrapper = mountScroller({ followOutput: false, preserveScrollPosition: true });
        const viewport = viewportOf(wrapper);
        setScrollMetrics(viewport, {
            scrollTop: 590,
            scrollHeight: 1_400,
            clientHeight: 400,
        });
        await settleLayout();
        const initialRevision = wrapper.vm.getState().userScrollRevision;

        viewport.dispatchEvent(new WheelEvent('wheel', { deltaY: -40, bubbles: true }));
        viewport.scrollTop = 550;
        await wrapper.setProps({
            items: [...items, { id: 'streamed', label: 'New streamed text' }],
        });
        viewport.dispatchEvent(new Event('scroll'));
        await settleLayout();

        expect(wrapper.vm.getState().userScrollRevision).toBe(initialRevision + 1);
        expect(viewport.scrollTop).toBe(550);
    });

    it('user reverses a wheel attempt at the top without losing the valid scroll destination', async () => {
        const wrapper = mountScroller({ followOutput: false, preserveScrollPosition: true });
        const viewport = viewportOf(wrapper);
        setScrollMetrics(viewport, {
            scrollTop: 600,
            scrollHeight: 1_000,
            clientHeight: 400,
        });
        await settleLayout();
        viewport.dispatchEvent(new WheelEvent('wheel', { deltaY: -600, bubbles: true }));
        viewport.scrollTop = 0;
        viewport.dispatchEvent(new Event('scroll'));
        await settleLayout();

        viewport.dispatchEvent(new WheelEvent('wheel', { deltaY: -120, bubbles: true }));
        viewport.dispatchEvent(new WheelEvent('wheel', { deltaY: 40, bubbles: true }));
        setScrollHeight(viewport, 1_200);
        viewport.scrollTop = 40;
        viewport.dispatchEvent(new Event('scroll'));
        triggerResize();
        await settleLayout();

        expect(viewport.scrollTop).toBe(40);
    });

    it('user keeps following when a wheel gesture does not move the viewport', async () => {
        const wrapper = mountScroller({ followOutput: true });
        const viewport = viewportOf(wrapper);
        const scroller = wrapper.vm as unknown as MessageScrollerHandle;
        setScrollMetrics(viewport, {
            scrollTop: 600,
            scrollHeight: 1_000,
            clientHeight: 400,
        });
        stubScrollTo(viewport);
        await settleLayout();
        viewport.scrollTop = 0;
        await settleLayout();

        viewport.dispatchEvent(new WheelEvent('wheel', { deltaY: -40, bubbles: true }));
        await settleLayout();

        expect(scroller.getState().following).toBe(true);
    });

    it('user receives a new message without briefly being reported away from the live edge', async () => {
        const wrapper = mountScroller({ followOutput: true });
        const viewport = viewportOf(wrapper);
        setScrollMetrics(viewport, { scrollTop: 600, scrollHeight: 1_000, clientHeight: 400 });
        stubScrollTo(viewport);
        await settleLayout();
        const previousEvents = wrapper.emitted('stateChange')?.length ?? 0;

        setScrollHeight(viewport, 1_200);
        await wrapper.setProps({ items: [...items, { id: 'a2', label: 'New answer' }] });
        await settleLayout();

        const states = (wrapper.emitted('stateChange') ?? [])
            .slice(previousEvents)
            .map(([state]) => state as MessageScrollerState);
        expect(states.length).toBeGreaterThan(0);
        expect(states.every((state) => state.atEnd)).toBe(true);
        expect(viewport.scrollTop).toBe(800);
    });

    it.each([
        { scrollHeight: 1_200, clientHeight: 400 },
        { scrollHeight: 1_000, clientHeight: 300 },
    ])(
        'user stays at the live edge without a false away state after a layout resize (%o)',
        async (metrics) => {
            const wrapper = mountScroller({ followOutput: true });
            const viewport = viewportOf(wrapper);
            setScrollMetrics(viewport, {
                scrollTop: 600,
                scrollHeight: 1_000,
                clientHeight: 400,
            });
            stubScrollTo(viewport);
            await settleLayout();
            const previousEvents = wrapper.emitted('stateChange')?.length ?? 0;

            setScrollMetrics(viewport, { scrollTop: 600, ...metrics });
            triggerResize();
            await settleLayout();

            const states = (wrapper.emitted('stateChange') ?? [])
                .slice(previousEvents)
                .map(([state]) => state as MessageScrollerState);
            expect(states.length).toBeGreaterThan(0);
            expect(states.every((state) => state.atEnd)).toBe(true);
            expect(viewport.scrollTop).toBe(metrics.scrollHeight - metrics.clientHeight);
        }
    );

    it('user stays at the live edge while output grows', async () => {
        const wrapper = mountScroller({ followOutput: true });
        const viewport = viewportOf(wrapper);
        setScrollMetrics(viewport, {
            scrollTop: 600,
            scrollHeight: 1_000,
            clientHeight: 400,
        });
        const scrollTo = stubScrollTo(viewport);
        await settleLayout();
        scrollTo.mockClear();

        setScrollHeight(viewport, 1_200);
        triggerResize();
        await settleLayout();

        expect(scrollTo).toHaveBeenCalledWith({ top: 800, behavior: 'auto' });
        expect(viewport.scrollTop).toBe(800);
    });

    it('user keeps following through repeated streamed growth', async () => {
        const wrapper = mountScroller({ followOutput: true });
        const viewport = viewportOf(wrapper);
        const scroller = wrapper.vm as unknown as MessageScrollerHandle;
        setScrollMetrics(viewport, {
            scrollTop: 600,
            scrollHeight: 1_000,
            clientHeight: 400,
        });
        stubScrollTo(viewport);
        await settleLayout();

        for (const scrollHeight of [1_080, 1_160, 1_240, 1_320, 1_400]) {
            setScrollHeight(viewport, scrollHeight);
            triggerResize();
            await settleLayout();
            expect(viewport.scrollTop).toBe(scrollHeight - 400);
        }

        expect(scroller.getState().following).toBe(true);
    });

    it('user sees a pending footer stay outside the streamed reading viewport', async () => {
        const wrapper = mountScroller({
            followOutput: true,
            footerHtml: '<div data-testid="pending-tail">Queued message</div>',
        });
        const viewport = viewportOf(wrapper);
        const content = wrapper.get('[data-slot="message-scroller-content"]')
            .element as HTMLElement;
        const footer = wrapper.get('[data-slot="message-scroller-footer"]');
        setScrollMetrics(viewport, {
            scrollTop: 600,
            scrollHeight: 1_000,
            clientHeight: 400,
        });
        stubScrollTo(viewport);
        stubRect(content, { top: 0, height: 500 });
        stubRect(footer.element as HTMLElement, { top: 500, height: 0 });
        triggerResize();
        await settleLayout();

        expect(viewport.contains(footer.element)).toBe(false);
        const previousEvents = wrapper.emitted('contentResize')?.length ?? 0;
        stubRect(footer.element as HTMLElement, { top: 500, height: 96 });
        triggerResize();
        await settleLayout();

        expect(wrapper.emitted('contentResize')?.slice(previousEvents)).toEqual([[596]]);
    });

    it('user sees a wrapped streamed line pinned before the next paint', async () => {
        const wrapper = mountScroller({ followOutput: true });
        const viewport = viewportOf(wrapper);
        setScrollMetrics(viewport, {
            scrollTop: 600,
            scrollHeight: 1_000,
            clientHeight: 400,
        });
        const scrollTo = stubScrollTo(viewport);
        await settleLayout();
        scrollTo.mockClear();

        setScrollHeight(viewport, 1_200);
        triggerResize();

        expect(scrollTo).toHaveBeenCalledWith({ top: 800, behavior: 'auto' });
        expect(viewport.scrollTop).toBe(800);
    });

    it('user gets one follow scroll for one streamed line wrap', async () => {
        const wrapper = mountScroller({ followOutput: true });
        const viewport = viewportOf(wrapper);
        setScrollMetrics(viewport, {
            scrollTop: 600,
            scrollHeight: 1_000,
            clientHeight: 400,
        });
        const scrollTo = stubScrollTo(viewport);
        await settleLayout();
        scrollTo.mockClear();

        setScrollHeight(viewport, 1_020);
        triggerResize();
        triggerResize();
        await settleLayout();

        expect(scrollTo).toHaveBeenCalledTimes(1);
        expect(viewport.scrollTop).toBe(620);
    });

    it('user keeps following when layout delivers a scroll event alongside growth', async () => {
        const wrapper = mountScroller({ followOutput: true });
        const viewport = viewportOf(wrapper);
        setScrollMetrics(viewport, { scrollTop: 600 });
        stubScrollTo(viewport);
        await settleLayout();
        const previousEvents = wrapper.emitted('stateChange')?.length ?? 0;

        setScrollHeight(viewport, 1_400);
        viewport.dispatchEvent(new Event('scroll'));
        triggerResize();
        await settleLayout();

        expect(viewport.scrollTop).toBe(1_000);
        const states = (wrapper.emitted('stateChange') ?? [])
            .slice(previousEvents)
            .map(([state]) => state as MessageScrollerState);
        expect(states.length).toBeGreaterThan(0);
        expect(states.every((state) => state.atEnd && state.following)).toBe(true);
    });

    it('user keeps their reading position after scrolling away', async () => {
        const wrapper = mountScroller({ followOutput: true });
        const viewport = viewportOf(wrapper);
        setScrollMetrics(viewport, {
            scrollTop: 600,
            scrollHeight: 1_000,
            clientHeight: 400,
        });
        const scrollTo = stubScrollTo(viewport);
        await settleLayout();

        dragScrollbar(viewport);
        viewport.scrollTop = 100;
        viewport.dispatchEvent(new Event('scroll'));
        await settleLayout();
        scrollTo.mockClear();

        setScrollHeight(viewport, 1_200);
        triggerResize();
        await settleLayout();

        expect(viewport.scrollTop).toBe(100);
        expect(scrollTo).not.toHaveBeenCalled();
    });

    it('user presses Home during a stream and sees the space above the first virtualized message', async () => {
        const wrapper = mountScroller({
            followOutput: true,
            preserveScrollPosition: true,
            itemScrollTarget: () => {
                // Aligning the first row with the viewport hides the conversation's top inset.
                viewport.scrollTop = 56;
                return true;
            },
        });
        const viewport = viewportOf(wrapper);
        setScrollMetrics(viewport, {
            scrollTop: 600,
            scrollHeight: 1_000,
            clientHeight: 400,
        });
        stubScrollTo(viewport);
        await settleLayout();

        viewport.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true }));
        await settleLayout();

        expect(viewport.scrollTop).toBe(0);
        setScrollHeight(viewport, 1_200);
        triggerResize();
        await settleLayout();
        expect(viewport.scrollTop).toBe(0);
        expect(wrapper.vm.getState().following).toBe(false);
    });

    it('user presses Home in a mounted conversation and reaches the viewport origin', async () => {
        const wrapper = mountScroller({ followOutput: true });
        const viewport = viewportOf(wrapper);
        setScrollMetrics(viewport, {
            scrollTop: 600,
            scrollHeight: 1_000,
            clientHeight: 400,
        });
        stubScrollTo(viewport);
        await settleLayout();

        viewport.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true }));
        await settleLayout();

        expect(viewport.scrollTop).toBe(0);
    });

    it('user presses Home without moving and keeps following output', async () => {
        const wrapper = mountScroller({ followOutput: true });
        const viewport = viewportOf(wrapper);
        stubScrollTo(viewport);
        await settleLayout();
        setScrollMetrics(viewport, {
            scrollTop: 0,
            scrollHeight: 1_000,
            clientHeight: 400,
        });
        wrapper.vm.recalculate();
        await nextTick();

        viewport.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true }));
        await settleLayout();

        expect(viewport.scrollTop).toBe(0);
        expect(wrapper.vm.getState().following).toBe(true);
    });

    it('user drags the scrollbar upward and keeps that position when output grows before the next frame', async () => {
        const wrapper = mountScroller({ followOutput: true });
        const viewport = viewportOf(wrapper);
        setScrollMetrics(viewport, { scrollTop: 600 });
        stubScrollTo(viewport);
        await settleLayout();

        dragScrollbar(viewport);
        viewport.scrollTop = 100;
        viewport.dispatchEvent(new Event('scroll'));
        setScrollHeight(viewport, 1_200);
        triggerResize();
        await settleLayout();

        expect(viewport.scrollTop).toBe(100);
        expect(wrapper.emitted('followChange')).toContainEqual([false]);
    });

    it('user keeps following when virtualization compensates the position upward without a layout change', async () => {
        const wrapper = mountScroller({ followOutput: true });
        const viewport = viewportOf(wrapper);
        const scroller = wrapper.vm as unknown as MessageScrollerHandle;
        setScrollMetrics(viewport, {
            scrollTop: 600,
            scrollHeight: 1_000,
            clientHeight: 400,
        });
        stubScrollTo(viewport);
        await settleLayout();

        // A finished detail above collapses while the answer grows by the same
        // amount, so the virtualizer keeps its anchor by moving the position up.
        viewport.scrollTop = 480;
        viewport.dispatchEvent(new Event('scroll'));
        await settleLayout();

        expect(scroller.getState().following).toBe(true);
        expect(viewport.scrollTop).toBe(600);

        setScrollHeight(viewport, 1_200);
        triggerResize();
        await settleLayout();

        expect(viewport.scrollTop).toBe(800);
    });

    it('user keeps following when a finished detail above the reply collapses', async () => {
        const wrapper = mountScroller({ followOutput: true });
        const viewport = viewportOf(wrapper);
        setScrollMetrics(viewport, {
            scrollTop: 1_000,
            scrollHeight: 1_400,
            clientHeight: 400,
        });
        stubScrollTo(viewport);
        await settleLayout();

        setScrollMetrics(viewport, {
            scrollTop: 600,
            scrollHeight: 1_200,
            clientHeight: 400,
        });
        triggerResize();
        await settleLayout();

        expect(viewport.scrollTop).toBe(800);
    });

    it.each([1, 8, 20, 64])(
        'user moves the scrollbar up %i pixels and stays paused through output until returning to the live edge',
        async (distance) => {
            const wrapper = mountScroller({ followOutput: true });
            const viewport = viewportOf(wrapper);
            const scroller = wrapper.vm as unknown as MessageScrollerHandle;
            setScrollMetrics(viewport, { scrollTop: 600 });
            stubScrollTo(viewport);
            await settleLayout();

            dragScrollbar(viewport);
            viewport.scrollTop -= distance;
            viewport.dispatchEvent(new Event('scroll'));
            expect(scroller.getState().following).toBe(false);

            setScrollHeight(viewport, 1_200);
            triggerResize();
            await settleLayout();
            expect(viewport.scrollTop).toBe(600 - distance);

            viewport.scrollTop = 792;
            viewport.dispatchEvent(new Event('scroll'));
            await settleLayout();
            expect(scroller.getState().following).toBe(false);

            viewport.scrollTop = 800;
            viewport.dispatchEvent(new Event('scroll'));
            await settleLayout();
            expect(scroller.getState().following).toBe(true);

            setScrollHeight(viewport, 1_400);
            triggerResize();
            await settleLayout();
            expect(viewport.scrollTop).toBe(1_000);
        }
    );

    it('user stays in place when an upward scroll is followed by a resize', async () => {
        const wrapper = mountScroller({ followOutput: true });
        const viewport = viewportOf(wrapper);
        setScrollMetrics(viewport, {
            scrollTop: 600,
            scrollHeight: 1_000,
            clientHeight: 400,
        });
        const scrollTo = stubScrollTo(viewport);
        await settleLayout();
        scrollTo.mockClear();

        viewport.dispatchEvent(new WheelEvent('wheel', { deltaY: -10, bubbles: true }));
        viewport.scrollTop = 590;
        viewport.dispatchEvent(new Event('scroll'));
        setScrollHeight(viewport, 1_200);
        triggerResize();
        await settleLayout();

        expect(scrollTo).not.toHaveBeenCalled();
        expect(viewport.scrollTop).toBe(590);
    });

    it('user stays away after a small upward wheel delivers its scroll event', async () => {
        const wrapper = mountScroller({ followOutput: true });
        const viewport = viewportOf(wrapper);
        setScrollMetrics(viewport, {
            scrollTop: 600,
            scrollHeight: 1_000,
            clientHeight: 400,
        });
        const scrollTo = stubScrollTo(viewport);
        await settleLayout();
        scrollTo.mockClear();

        viewport.dispatchEvent(new WheelEvent('wheel', { deltaY: -10, bubbles: true }));
        viewport.scrollTop = 590;
        viewport.dispatchEvent(new Event('scroll'));
        await settleLayout();

        setScrollHeight(viewport, 1_200);
        triggerResize();
        await settleLayout();

        expect(scrollTo).not.toHaveBeenCalled();
        expect(viewport.scrollTop).toBe(590);
    });

    it('user keeps their reading position when a virtualizer adjusts it after streaming layout changed', async () => {
        const wrapper = mountScroller({ followOutput: true, preserveScrollPosition: true });
        const viewport = viewportOf(wrapper);
        setScrollMetrics(viewport, {
            scrollTop: 600,
            scrollHeight: 1_000,
            clientHeight: 400,
        });
        stubScrollTo(viewport);
        await settleLayout();

        viewport.dispatchEvent(new WheelEvent('wheel', { deltaY: -10, bubbles: true }));
        viewport.scrollTop = 590;
        viewport.dispatchEvent(new Event('scroll'));
        await settleLayout();

        setScrollHeight(viewport, 1_200);
        triggerResize();
        await settleLayout();

        viewport.scrollTop = 558;
        viewport.dispatchEvent(new Event('scroll'));
        await settleLayout();

        expect(viewport.scrollTop).toBe(590);

        viewport.dispatchEvent(new WheelEvent('wheel', { deltaY: -40, bubbles: true }));
        viewport.scrollTop = 550;
        viewport.dispatchEvent(new Event('scroll'));
        await settleLayout();

        expect(viewport.scrollTop).toBe(550);
    });

    it('user given output grows before the resize observer then keeps their reading position after browser anchoring', async () => {
        const wrapper = mountScroller({ followOutput: true, preserveScrollPosition: true });
        const viewport = viewportOf(wrapper);
        setScrollMetrics(viewport, {
            scrollTop: 600,
            scrollHeight: 1_000,
            clientHeight: 400,
        });
        stubScrollTo(viewport);
        await settleLayout();

        viewport.dispatchEvent(new WheelEvent('wheel', { deltaY: -10, bubbles: true }));
        viewport.scrollTop = 590;
        viewport.dispatchEvent(new Event('scroll'));
        await settleLayout();

        setScrollHeight(viewport, 1_200);
        viewport.scrollTop = 558;
        viewport.dispatchEvent(new Event('scroll'));
        await settleLayout();

        expect(viewport.scrollTop).toBe(590);
    });

    it('user keeps their reading position through repeated virtualizer adjustments after output grows', async () => {
        const wrapper = mountScroller({ followOutput: true, preserveScrollPosition: true });
        const viewport = viewportOf(wrapper);
        setScrollMetrics(viewport, {
            scrollTop: 600,
            scrollHeight: 1_000,
            clientHeight: 400,
        });
        stubScrollTo(viewport);
        await settleLayout();

        viewport.dispatchEvent(new WheelEvent('wheel', { deltaY: -10, bubbles: true }));
        viewport.scrollTop = 590;
        viewport.dispatchEvent(new Event('scroll'));
        await settleLayout();

        setScrollHeight(viewport, 1_200);
        triggerResize();
        await settleLayout();

        for (const compensation of [32, 24]) {
            viewport.scrollTop = 590 - compensation;
            viewport.dispatchEvent(new Event('scroll'));
            await settleLayout();

            expect(viewport.scrollTop).toBe(590);
        }
    });

    it('user given a wheel scroll when output resizes in the same frame then keeps the requested position', async () => {
        const wrapper = mountScroller({ followOutput: true, preserveScrollPosition: true });
        const viewport = viewportOf(wrapper);
        setScrollMetrics(viewport, {
            scrollTop: 600,
            scrollHeight: 1_000,
            clientHeight: 400,
        });
        stubScrollTo(viewport);
        await settleLayout();

        viewport.dispatchEvent(new WheelEvent('wheel', { deltaY: -10, bubbles: true }));
        setScrollHeight(viewport, 1_200);
        viewport.scrollTop = 558;
        triggerResize();
        viewport.dispatchEvent(new Event('scroll'));
        await settleLayout();

        expect(viewport.scrollTop).toBe(590);
    });

    it('user given a completed wheel scroll before output resizes then keeps the wheel destination', async () => {
        const wrapper = mountScroller({ followOutput: true, preserveScrollPosition: true });
        const viewport = viewportOf(wrapper);
        setScrollMetrics(viewport, {
            scrollTop: 600,
            scrollHeight: 1_000,
            clientHeight: 400,
        });
        stubScrollTo(viewport);
        await settleLayout();

        viewport.dispatchEvent(new WheelEvent('wheel', { deltaY: -10, bubbles: true }));
        viewport.scrollTop = 590;
        viewport.dispatchEvent(new Event('scroll'));
        await settleLayout();
        expect(viewport.scrollTop).toBe(590);

        setScrollHeight(viewport, 1_200);
        viewport.scrollTop = 558;
        viewport.dispatchEvent(new Event('scroll'));
        await settleLayout();

        expect(viewport.scrollTop).toBe(590);
    });

    it('user reverses an accepted wheel scroll then records the new reading position', async () => {
        const wrapper = mountScroller({ followOutput: false, preserveScrollPosition: true });
        const viewport = viewportOf(wrapper);
        const scroller = wrapper.vm as unknown as MessageScrollerHandle;
        setScrollMetrics(viewport, {
            scrollTop: 400,
            scrollHeight: 1_000,
            clientHeight: 400,
        });
        await settleLayout();

        viewport.dispatchEvent(new WheelEvent('wheel', { deltaY: 40, bubbles: true }));
        viewport.scrollTop = 440;
        viewport.dispatchEvent(new Event('scroll'));
        await settleLayout();

        viewport.dispatchEvent(new WheelEvent('wheel', { deltaY: -40, bubbles: true }));
        viewport.scrollTop = 400;
        viewport.dispatchEvent(new Event('scroll'));
        await settleLayout();

        expect(scroller.getState().userScrollRevision).toBe(2);
        expect(viewport.scrollTop).toBe(400);
    });

    it.each(['End', 'ArrowDown', 'PageDown', ' ', 'toolbar'])(
        'user uses %s at a resized live edge and resumes following without movement',
        async (control) => {
            const wrapper = mountScroller({ followOutput: true });
            const viewport = viewportOf(wrapper);
            const scroller = wrapper.vm as unknown as MessageScrollerHandle;
            setScrollMetrics(viewport, {
                scrollTop: 600,
                scrollHeight: 1_000,
                clientHeight: 400,
            });
            stubScrollTo(viewport);
            await settleLayout();

            viewport.dispatchEvent(new WheelEvent('wheel', { deltaY: -100, bubbles: true }));
            viewport.scrollTop = 500;
            viewport.dispatchEvent(new Event('scroll'));
            await settleLayout();
            setScrollHeight(viewport, 900);
            triggerResize();
            await settleLayout();

            const revisionBeforeReturn = scroller.getState().userScrollRevision;
            if (control === 'toolbar') {
                scroller.scrollBy(8);
            } else {
                viewport.dispatchEvent(
                    new KeyboardEvent('keydown', {
                        key: control,
                        bubbles: true,
                        cancelable: true,
                    })
                );
            }
            await settleLayout();

            expect(scroller.getState().following).toBe(true);
            expect(scroller.getState().userScrollRevision).toBe(revisionBeforeReturn + 1);
        }
    );

    it('user given paused output, when pressing Shift+Space, then keeps output paused', async () => {
        const wrapper = mountScroller({ followOutput: false });
        const viewport = viewportOf(wrapper);
        const scroller = wrapper.vm as unknown as MessageScrollerHandle;
        setScrollMetrics(viewport, {
            scrollTop: 600,
            scrollHeight: 1_000,
            clientHeight: 400,
        });
        await settleLayout();
        const revisionBeforeKey = scroller.getState().userScrollRevision;

        viewport.dispatchEvent(
            new KeyboardEvent('keydown', {
                key: ' ',
                shiftKey: true,
                bubbles: true,
                cancelable: true,
            })
        );
        await settleLayout();

        expect(scroller.getState().following).toBe(false);
        expect(scroller.getState().userScrollRevision).toBe(revisionBeforeKey);
    });

    it('user keeps their reading position when streamed output resizes after the wheel gesture settles', async () => {
        const wrapper = mountScroller({ followOutput: true, preserveScrollPosition: true });
        const viewport = viewportOf(wrapper);
        setScrollMetrics(viewport, {
            scrollTop: 600,
            scrollHeight: 1_000,
            clientHeight: 400,
        });
        stubScrollTo(viewport);
        await settleLayout();

        viewport.dispatchEvent(new WheelEvent('wheel', { deltaY: -10, bubbles: true }));
        viewport.scrollTop = 590;
        viewport.dispatchEvent(new Event('scroll'));
        await settleLayout();

        const futureNow = Date.now() + 1_000;
        const now = vi.spyOn(Date, 'now').mockReturnValue(futureNow);
        try {
            for (const [scrollHeight, compensation] of [
                [1_200, 32],
                [1_400, 64],
            ] as const) {
                setScrollHeight(viewport, scrollHeight);
                viewport.scrollTop = 590 - compensation;
                triggerResize();
                await settleLayout();

                expect(viewport.scrollTop).toBe(590);
            }
        } finally {
            now.mockRestore();
        }
    });

    it('user scrolling a nested output region keeps following new conversation output', async () => {
        const wrapper = mountScroller({
            followOutput: true,
            slotHtml: '<div id="nested-output" style="overflow-y:auto"><p>Long output</p></div>',
        });
        const viewport = viewportOf(wrapper);
        const nestedOutput = wrapper.get<HTMLElement>('#nested-output').element;
        setScrollMetrics(viewport, {
            scrollTop: 600,
            scrollHeight: 1_000,
            clientHeight: 400,
        });
        Object.defineProperties(nestedOutput, {
            clientHeight: { configurable: true, value: 100 },
            scrollHeight: { configurable: true, value: 300 },
            scrollTop: { configurable: true, value: 100, writable: true },
        });
        const scrollTo = stubScrollTo(viewport);
        await settleLayout();
        scrollTo.mockClear();

        nestedOutput.dispatchEvent(new WheelEvent('wheel', { deltaY: -20, bubbles: true }));
        nestedOutput.scrollTop -= 20;
        setScrollHeight(viewport, 1_200);
        triggerResize();
        await settleLayout();

        expect(scrollTo).toHaveBeenCalledWith({ top: 800, behavior: 'auto' });
        expect(viewport.scrollTop).toBe(800);
    });

    it('user moving a nested output region with the keyboard keeps following new conversation output', async () => {
        const wrapper = mountScroller({
            followOutput: true,
            slotHtml:
                '<div id="nested-output" style="overflow-y:auto" tabindex="0">Long output</div>',
        });
        const viewport = viewportOf(wrapper);
        const nestedOutput = wrapper.get<HTMLElement>('#nested-output').element;
        setScrollMetrics(viewport, {
            scrollTop: 600,
            scrollHeight: 1_000,
            clientHeight: 400,
        });
        Object.defineProperties(nestedOutput, {
            clientHeight: { configurable: true, value: 100 },
            scrollHeight: { configurable: true, value: 300 },
            scrollTop: { configurable: true, value: 100, writable: true },
        });
        const scrollTo = stubScrollTo(viewport);
        await settleLayout();
        scrollTo.mockClear();

        nestedOutput.dispatchEvent(
            new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true, cancelable: true })
        );
        nestedOutput.scrollTop -= 20;
        setScrollHeight(viewport, 1_200);
        triggerResize();
        await settleLayout();

        expect(scrollTo).toHaveBeenCalledWith({ top: 800, behavior: 'auto' });
        expect(viewport.scrollTop).toBe(800);
    });

    it('user moving a nested output region by touch keeps following new conversation output', async () => {
        const wrapper = mountScroller({
            followOutput: true,
            slotHtml: '<div id="nested-output" style="overflow-y:auto">Long output</div>',
        });
        const viewport = viewportOf(wrapper);
        const nestedOutput = wrapper.get<HTMLElement>('#nested-output').element;
        setScrollMetrics(viewport, {
            scrollTop: 600,
            scrollHeight: 1_000,
            clientHeight: 400,
        });
        Object.defineProperties(nestedOutput, {
            clientHeight: { configurable: true, value: 100 },
            scrollHeight: { configurable: true, value: 300 },
            scrollTop: { configurable: true, value: 100, writable: true },
        });
        const scrollTo = stubScrollTo(viewport);
        await settleLayout();
        scrollTo.mockClear();

        nestedOutput.dispatchEvent(new Event('touchstart', { bubbles: true }));
        nestedOutput.scrollTop -= 20;
        nestedOutput.dispatchEvent(new Event('touchmove', { bubbles: true }));
        setScrollHeight(viewport, 1_200);
        triggerResize();
        await settleLayout();

        expect(scrollTo).toHaveBeenCalledWith({ top: 800, behavior: 'auto' });
        expect(viewport.scrollTop).toBe(800);
    });

    it.each([1, 8])(
        'user scrolls up %i pixels near the live edge and is not pulled back by later output',
        async (distance) => {
            const wrapper = mountScroller({ followOutput: true });
            const viewport = viewportOf(wrapper);
            setScrollMetrics(viewport, { scrollTop: 600 });
            stubScrollTo(viewport);
            await settleLayout();

            viewport.dispatchEvent(new WheelEvent('wheel', { deltaY: -distance, bubbles: true }));
            viewport.scrollTop -= distance;
            viewport.dispatchEvent(new Event('scroll'));
            await settleLayout();
            setScrollHeight(viewport, 1_200);
            triggerResize();
            await settleLayout();

            expect(viewport.scrollTop).toBe(600 - distance);
        }
    );

    it('user scrolls up during window expansion and stays paused when the larger viewport clamps their position', async () => {
        const wrapper = mountScroller({ followOutput: true });
        const viewport = viewportOf(wrapper);
        setScrollMetrics(viewport, { scrollTop: 600 });
        stubScrollTo(viewport);
        await settleLayout();

        viewport.dispatchEvent(new WheelEvent('wheel', { deltaY: -8, bubbles: true }));
        viewport.scrollTop = 592;
        viewport.dispatchEvent(new Event('scroll'));
        await settleLayout();
        setScrollMetrics(viewport, { scrollTop: 540, clientHeight: 460 });
        viewport.dispatchEvent(new Event('scroll'));
        triggerResize();
        await settleLayout();
        (wrapper.vm as unknown as MessageScrollerHandle).recalculate();
        setScrollHeight(viewport, 1_200);
        triggerResize();
        await settleLayout();

        expect(viewport.scrollTop).toBe(540);
    });

    it('user scrolls the toolbar up one pixel and stays at that reading position during output', async () => {
        const wrapper = mountScroller({ followOutput: true });
        const viewport = viewportOf(wrapper);
        setScrollMetrics(viewport, { scrollTop: 600 });
        stubScrollTo(viewport);
        await settleLayout();

        (wrapper.vm as unknown as MessageScrollerHandle).scrollBy(-1);
        await settleLayout();
        setScrollHeight(viewport, 1_200);
        triggerResize();
        await settleLayout();

        expect(viewport.scrollTop).toBe(599);
    });

    it('user scrolls with the toolbar while reading then stays at the requested position', async () => {
        const wrapper = mountScroller({ followOutput: true, preserveScrollPosition: true });
        const viewport = viewportOf(wrapper);
        setScrollMetrics(viewport, { scrollTop: 600 });
        stubScrollTo(viewport);
        await settleLayout();

        viewport.dispatchEvent(new WheelEvent('wheel', { deltaY: -10, bubbles: true }));
        viewport.scrollTop = 590;
        viewport.dispatchEvent(new Event('scroll'));
        await settleLayout();

        (wrapper.vm as unknown as MessageScrollerHandle).scrollBy(-80);
        viewport.dispatchEvent(new Event('scroll'));

        expect(viewport.scrollTop).toBe(510);
    });

    it('user jumps to a message after scrolling then keeps the selected message in view during output', async () => {
        const wrapper = mountScroller({
            followOutput: true,
            preserveScrollPosition: true,
            itemScrollTarget: () => {
                const viewport = document.querySelector<HTMLElement>(
                    '[data-slot="message-scroller-viewport"]'
                );
                if (!viewport) return false;
                viewport.scrollTop = 420;
                return true;
            },
        });
        const viewport = viewportOf(wrapper);
        setScrollMetrics(viewport, { scrollTop: 600 });
        stubScrollTo(viewport);
        await settleLayout();

        viewport.dispatchEvent(new WheelEvent('wheel', { deltaY: -10, bubbles: true }));
        viewport.scrollTop = 590;
        viewport.dispatchEvent(new Event('scroll'));
        await settleLayout();

        expect((wrapper.vm as unknown as MessageScrollerHandle).scrollToItem('m2')).toBe(true);
        viewport.dispatchEvent(new Event('scroll'));
        triggerResize();
        await settleLayout();

        expect(viewport.scrollTop).toBe(420);
    });

    it.each(['wheel', 'keyboard', 'toolbar'])(
        'user deliberately scrolls down with the %s at a resized live edge and resumes following',
        async (gesture) => {
            const wrapper = mountScroller({ followOutput: true });
            const viewport = viewportOf(wrapper);
            setScrollMetrics(viewport, { scrollTop: 600 });
            stubScrollTo(viewport);
            await settleLayout();
            viewport.dispatchEvent(new WheelEvent('wheel', { deltaY: -8, bubbles: true }));
            viewport.scrollTop = 592;
            viewport.dispatchEvent(new Event('scroll'));
            await settleLayout();
            setScrollMetrics(viewport, { scrollTop: 540, clientHeight: 460 });
            viewport.dispatchEvent(new Event('scroll'));
            triggerResize();
            await settleLayout();

            if (gesture === 'wheel') {
                viewport.dispatchEvent(new WheelEvent('wheel', { deltaY: 8, bubbles: true }));
            } else if (gesture === 'keyboard') {
                viewport.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true }));
            } else {
                (wrapper.vm as unknown as MessageScrollerHandle).scrollBy(8);
            }
            await settleLayout();
            setScrollHeight(viewport, 1_200);
            triggerResize();
            await settleLayout();

            expect(viewport.scrollTop).toBe(740);
        }
    );

    it('user resumes following when returning to the live edge in the same frame output grows', async () => {
        const wrapper = mountScroller({ followOutput: true });
        const viewport = viewportOf(wrapper);
        const scroller = wrapper.vm as unknown as MessageScrollerHandle;
        setScrollMetrics(viewport, {
            scrollTop: 600,
            scrollHeight: 1_000,
            clientHeight: 400,
        });
        stubScrollTo(viewport);
        await settleLayout();

        dragScrollbar(viewport);
        viewport.scrollTop = 500;
        viewport.dispatchEvent(new Event('scroll'));
        await settleLayout();
        expect(scroller.getState().following).toBe(false);

        // Streaming output keeps changing the layout, so a return to the bottom
        // usually shares its scroll event with growth.
        setScrollHeight(viewport, 1_200);
        viewport.scrollTop = 800;
        viewport.dispatchEvent(new Event('scroll'));
        await settleLayout();
        expect(scroller.getState().following).toBe(true);

        setScrollHeight(viewport, 1_400);
        triggerResize();
        await settleLayout();

        expect(viewport.scrollTop).toBe(1_000);
    });

    it('user keeps following when growth moves the position down in the same frame', async () => {
        const wrapper = mountScroller({ followOutput: true });
        const viewport = viewportOf(wrapper);
        setScrollMetrics(viewport, {
            scrollTop: 600,
            scrollHeight: 1_000,
            clientHeight: 400,
        });
        stubScrollTo(viewport);
        await settleLayout();

        // Virtualization compensation moves the position down while content grows.
        setScrollHeight(viewport, 1_400);
        viewport.scrollTop = 660;
        viewport.dispatchEvent(new Event('scroll'));
        triggerResize();
        await settleLayout();

        const scroller = wrapper.vm as unknown as MessageScrollerHandle;
        expect(scroller.getState().following).toBe(true);
        expect(viewport.scrollTop).toBe(1_000);
    });

    it('user keeps following when measured streamed growth is followed by browser compensation', async () => {
        const wrapper = mountScroller({ followOutput: true });
        const viewport = viewportOf(wrapper);
        const scroller = wrapper.vm as unknown as MessageScrollerHandle;
        setScrollMetrics(viewport, {
            scrollTop: 600,
            scrollHeight: 1_000,
            clientHeight: 400,
        });
        stubScrollTo(viewport);
        await settleLayout();

        // The layout observer can publish the new height before the browser or
        // virtualizer dispatches the scroll compensation for that same growth.
        setScrollHeight(viewport, 1_400);
        scroller.recalculate();
        viewport.scrollTop = 660;
        viewport.dispatchEvent(new Event('scroll'));
        await settleLayout();

        expect(scroller.getState().following).toBe(true);

        setScrollHeight(viewport, 1_600);
        triggerResize();
        await settleLayout();

        expect(viewport.scrollTop).toBe(1_200);
    });

    it('user resumes following after returning to the live edge', async () => {
        const wrapper = mountScroller({ followOutput: true });
        const viewport = viewportOf(wrapper);
        setScrollMetrics(viewport, {
            scrollTop: 600,
            scrollHeight: 1_000,
            clientHeight: 400,
        });
        stubScrollTo(viewport);
        await settleLayout();

        dragScrollbar(viewport);
        viewport.scrollTop = 100;
        viewport.dispatchEvent(new Event('scroll'));
        await settleLayout();

        viewport.scrollTop = 600;
        viewport.dispatchEvent(new Event('scroll'));
        await settleLayout();

        expect(wrapper.emitted('followChange')).toContainEqual([false]);
        expect(wrapper.emitted('followChange')).toContainEqual([true]);
    });

    it('user keeps following immediately after a scrollbar drag returns to the live edge', async () => {
        const wrapper = mountScroller({ followOutput: true });
        const viewport = viewportOf(wrapper);
        const scroller = wrapper.vm as unknown as MessageScrollerHandle;
        setScrollMetrics(viewport, {
            scrollTop: 600,
            scrollHeight: 1_000,
            clientHeight: 400,
        });
        stubScrollTo(viewport);
        await settleLayout();

        dragScrollbar(viewport);
        viewport.scrollTop = 500;
        viewport.dispatchEvent(new Event('scroll'));
        expect(scroller.getState().following).toBe(false);

        viewport.scrollTop = 600;
        viewport.dispatchEvent(new Event('scroll'));
        expect(scroller.getState().following).toBe(true);

        // The virtualizer compensates for a detail above collapsing. The drag
        // gesture that ended at the live edge must not pause follow again.
        viewport.scrollTop = 480;
        viewport.dispatchEvent(new Event('scroll'));
        await settleLayout();

        expect(scroller.getState().following).toBe(true);
        expect(viewport.scrollTop).toBe(600);
    });

    it('user is taken to the latest output when follow mode is enabled', async () => {
        const wrapper = mountScroller({ followOutput: false });
        const viewport = viewportOf(wrapper);
        setScrollMetrics(viewport, {
            scrollTop: 0,
            scrollHeight: 1_000,
            clientHeight: 400,
        });
        const scrollTo = stubScrollTo(viewport);

        await wrapper.setProps({ followOutput: true });
        await settleLayout();

        expect(scrollTo).toHaveBeenCalledWith({ top: 600, behavior: 'auto' });
    });

    it('user leaves follow mode when it is turned off', async () => {
        const wrapper = mountScroller({ followOutput: true });
        const viewport = viewportOf(wrapper);
        setScrollMetrics(viewport, {
            scrollTop: 600,
            scrollHeight: 1_000,
            clientHeight: 400,
        });
        stubScrollTo(viewport);
        await settleLayout();

        await wrapper.setProps({ followOutput: false });
        await settleLayout();

        expect(wrapper.emitted('followChange')).toContainEqual([false]);
    });

    it('user sees the rail update when the conversation changes', async () => {
        const wrapper = mountScroller();
        const viewport = viewportOf(wrapper);
        setScrollMetrics(viewport, { scrollHeight: 1_200, clientHeight: 400 });
        triggerResize();
        await settleLayout();

        await wrapper.setProps({
            items: [...items, { id: 'a2', label: 'Then ship it.' }],
        });
        await settleLayout();

        expect(wrapper.findAll('[data-slot="message-scroller-rail-item"]')).toHaveLength(
            items.length + 1
        );
    });

    it('user can still reach the end when the scroll API is unavailable', async () => {
        const wrapper = mountScroller();
        const viewport = viewportOf(wrapper);
        setScrollMetrics(viewport, { scrollHeight: 1_000, clientHeight: 400 });
        const scroller = wrapper.vm as unknown as MessageScrollerHandle;
        Object.defineProperty(viewport, 'scrollTo', {
            configurable: true,
            value: undefined,
        });

        scroller.scrollToEnd('auto');
        expect(viewport.scrollTop).toBe(600);

        Object.defineProperty(viewport, 'scrollTo', {
            configurable: true,
            value: vi.fn(() => {
                throw new Error('unsupported');
            }),
        });
        viewport.scrollTop = 0;
        scroller.scrollToEnd('auto');
        expect(viewport.scrollTop).toBe(600);
    });
});

describe('user prefers reduced motion', () => {
    it('user gets an instant jump when reduced motion is requested', async () => {
        vi.stubGlobal(
            'matchMedia',
            vi.fn().mockReturnValue({
                matches: true,
                media: '(prefers-reduced-motion: reduce)',
                addEventListener: vi.fn(),
                removeEventListener: vi.fn(),
            })
        );
        const wrapper = mountScroller();
        const viewport = viewportOf(wrapper);
        setScrollMetrics(viewport, { scrollHeight: 1_600, clientHeight: 400 });
        const scrollTo = stubScrollTo(viewport);
        stubRect(viewport, { top: 0, height: 400 });
        const secondMessage = wrapper.get('[data-message-scroller-item="a1"]')
            .element as HTMLElement;
        stubRect(secondMessage, { top: 800, height: 100 });
        triggerResize();
        await settleLayout();

        await wrapper.findAll('[data-slot="message-scroller-rail-item"]')[1]!.trigger('click');
        await nextTick();

        expect(scrollTo).toHaveBeenCalledWith({ top: 650, behavior: 'auto' });
    });

    it('user gets an instant jump to the latest message even when smooth scrolling was requested', () => {
        vi.stubGlobal(
            'matchMedia',
            vi.fn().mockReturnValue({
                matches: true,
                media: '(prefers-reduced-motion: reduce)',
                addEventListener: vi.fn(),
                removeEventListener: vi.fn(),
            })
        );
        const wrapper = mountScroller();
        const viewport = viewportOf(wrapper);
        setScrollMetrics(viewport, { scrollHeight: 1_600, clientHeight: 400 });
        const scrollTo = stubScrollTo(viewport);

        const scroller = wrapper.vm as unknown as MessageScrollerHandle;
        scroller.scrollToEnd('smooth');

        expect(scrollTo).toHaveBeenCalledWith({ top: 1_200, behavior: 'auto' });
    });
});
