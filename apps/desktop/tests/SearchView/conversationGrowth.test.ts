import {
    createAgentWindowFixture,
    network,
    responseFromDeltas,
    streamingResponse,
    waitForTaskView,
} from '@tests/utils/agentWindow';
import { useTestPrivacyWindow } from '@tests/utils/privacyWindow';
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { createPinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { nextTick } from 'vue';

import type { SessionMessage } from '@/app/api/agent/history';
import { MessageScroller } from '@/components/ui/message-scroller';
import ConversationPanel from '@/views/SearchView/components/ConversationPanel/index.vue';

useTestPrivacyWindow();
enableAutoUnmount(afterEach);

const resizeObservers = new Map<Element, Set<TestResizeObserver>>();
const scrollSettings = vi.hoisted(() => ({ mode: 'follow_output' }));

class TestResizeObserver {
    private readonly observedElements = new Set<Element>();

    constructor(private readonly callback: ResizeObserverCallback) {}

    observe(target: Element): void {
        this.observedElements.add(target);
        const observers = resizeObservers.get(target) ?? new Set<TestResizeObserver>();
        observers.add(this);
        resizeObservers.set(target, observers);
    }

    unobserve(target: Element): void {
        this.observedElements.delete(target);
        const observers = resizeObservers.get(target);
        observers?.delete(this);
        if (observers?.size === 0) resizeObservers.delete(target);
    }

    disconnect(): void {
        for (const target of this.observedElements) this.unobserve(target);
    }

    notify(target: Element): void {
        const { x, y, width, height } = target.getBoundingClientRect();
        const size = {
            inlineSize: target.clientWidth || width,
            blockSize: target.clientHeight || height,
        };
        const entry = {
            target,
            contentRect: new DOMRectReadOnly(x, y, size.inlineSize, size.blockSize),
            borderBoxSize: [size],
            contentBoxSize: [size],
            devicePixelContentBoxSize: [size],
        } satisfies ResizeObserverEntry;

        this.callback([entry], this);
    }
}

function notifySize(target: Element): void {
    for (const observer of resizeObservers.get(target) ?? []) observer.notify(target);
}

beforeEach(() => {
    resizeObservers.clear();
    scrollSettings.mode = 'follow_output';
    vi.stubGlobal('CSS', { escape: (value: string) => value });
    vi.stubGlobal('ResizeObserver', TestResizeObserver);
});
afterEach(() => vi.unstubAllGlobals());

vi.mock('@/stores/settings', async () => {
    const { ref } = await import('vue');
    return {
        useSettingsStore: () => ({
            outputScrollBehavior: ref(scrollSettings.mode),
            initialize: async () => {},
        }),
    };
});

function turn(id: string, thinking: boolean, running: boolean): SessionMessage[] {
    return [
        { id, role: 'user', content: 'Check this', parts: [], timestamp: 1 },
        {
            id: `${id}-reply`,
            role: 'assistant',
            content: '',
            isStreaming: true,
            timestamp: 2,
            parts: [
                {
                    id: 'thought',
                    type: 'reasoning',
                    content: 'Checking the result',
                    isStreaming: thinking,
                },
                {
                    id: 'command',
                    type: 'tool_call',
                    toolCall: {
                        id: 'command',
                        name: 'Bash',
                        namespacedName: 'builtin__bash',
                        source: 'builtin',
                        sourceLabel: 'Bash',
                        arguments: { command: 'echo result' },
                        status: running ? 'executing' : 'completed',
                        result: 'result',
                    },
                },
            ],
        },
    ];
}

async function start() {
    const panel = mount(ConversationPanel, {
        props: {
            messages: turn('first', true, true),
            autoCollapseContentHeight: 600,
            isLoading: true,
            isPinned: false,
            historyOpen: false,
            error: null,
            startDragging: async () => {},
        },
        global: {
            plugins: [createPinia()],
            stubs: {
                ConversationToolbar: true,
                MarkdownContent: true,
                AppIcon: true,
                UserMessage: true,
            },
        },
    });
    await flushPromises();
    const thought = () => panel.get('.reasoning-trigger');
    const bash = () => panel.get('.tool-call-log-button');
    const open = () =>
        [thought(), bash()].map((button) => button.attributes('aria-expanded') === 'true');
    const trace = panel.get('.reasoning-trace').element;
    const terminal = panel.get('.tool-call-bash-wrapper .t-acc-panel').element;
    const size = (height: number) => new DOMRect(0, 0, 700, height);
    let traceHeight = 200;
    vi.spyOn(trace, 'getBoundingClientRect').mockImplementation(() =>
        size(open()[0] ? traceHeight : 0)
    );
    vi.spyOn(terminal, 'getBoundingClientRect').mockImplementation(() => size(open()[1] ? 160 : 0));
    const body = panel.get('[role="log"]').element;
    let foldedHeight = 130;
    vi.spyOn(body, 'getBoundingClientRect').mockImplementation(() =>
        size(
            foldedHeight +
                trace.getBoundingClientRect().height +
                terminal.getBoundingClientRect().height
        )
    );
    async function growTo(height: number) {
        foldedHeight = height;
        panel.getComponent(MessageScroller).vm.recalculate();
        await nextTick();
    }
    async function replaceTraceWithAnswer(pixels: number) {
        foldedHeight += pixels;
        traceHeight -= pixels;
        notifySize(trace);
        await nextTick();
    }
    return { panel, thought, bash, open, growTo, replaceTraceWithAnswer };
}

async function startAutomaticReading({ deferSmooth = false, reducedMotion = false } = {}) {
    scrollSettings.mode = 'auto';
    vi.stubGlobal('matchMedia', () => ({
        matches: reducedMotion,
        addEventListener() {},
        removeEventListener() {},
    }));
    const { panel } = await start();
    const scroller = panel.getComponent(MessageScroller);
    const viewport = scroller.vm.getViewportElement()!;
    const scrollRequests: ScrollToOptions[] = [];
    Object.defineProperties(viewport, {
        scrollHeight: { configurable: true, value: 1_200 },
        clientHeight: { configurable: true, value: 400 },
        scrollTo: {
            configurable: true,
            value: (options: ScrollToOptions) => {
                scrollRequests.push(options);
                if (!deferSmooth || options.behavior !== 'smooth') {
                    viewport.scrollTop = options.top ?? 0;
                }
            },
        },
    });
    vi.spyOn(viewport, 'getBoundingClientRect').mockImplementation(
        () => new DOMRect(0, 0, 700, 400)
    );
    const prompt = panel.get('[data-message-id="first"]').element;
    vi.spyOn(prompt, 'getBoundingClientRect').mockImplementation(
        () => new DOMRect(0, 120 - viewport.scrollTop, 700, 80)
    );
    scroller.vm.scrollToEnd('auto');
    await flushPromises();
    return { panel, scroller, viewport, scrollRequests };
}

describe('given a conversation growing from the compact search bar', () => {
    it('user submits a new prompt after pausing output and follows the new turn', async () => {
        const { panel, viewport, scrollRequests } = await startAutomaticReading();
        viewport.dispatchEvent(new WheelEvent('wheel', { deltaY: -120, bubbles: true }));
        viewport.scrollTop = 680;
        viewport.dispatchEvent(new Event('scroll'));
        await flushPromises();

        const messages = turn('first', true, true);
        messages.push({
            id: 'follow-up',
            role: 'user',
            content: 'Continue',
            parts: [],
            timestamp: 3,
        });
        await panel.setProps({ messages });
        await flushPromises();

        expect(scrollRequests.at(-1)).toEqual({ top: 800, behavior: 'auto' });
        expect(viewport.scrollTop).toBe(800);
    });

    it('user keeps their reading position when a transient viewport growth clamps the stream', async () => {
        const { panel, scroller, viewport } = await startAutomaticReading();
        const contentHeight = 1_200;
        let clientHeight = 400;
        let requestedTop = viewport.scrollTop;
        const readingRoom = () =>
            Number.parseFloat(viewport.style.getPropertyValue('--reading-scroll-room')) || 0;
        Object.defineProperties(viewport, {
            scrollHeight: {
                configurable: true,
                get: () => contentHeight + readingRoom(),
            },
            clientHeight: {
                configurable: true,
                get: () => clientHeight,
            },
            scrollTop: {
                configurable: true,
                get: () => {
                    requestedTop = Math.min(
                        requestedTop,
                        Math.max(0, contentHeight + readingRoom() - clientHeight)
                    );
                    return requestedTop;
                },
                set: (value: number) => {
                    requestedTop = value;
                },
            },
        });
        vi.spyOn(panel.get('[role="log"]').element, 'getBoundingClientRect').mockImplementation(
            () => new DOMRect(0, 0, 700, contentHeight)
        );
        const messages = turn('first', false, false);
        messages[1]!.parts.push({
            id: 'answer',
            type: 'text',
            phase: 'final_answer',
            content: 'A long answer',
        });
        await panel.setProps({ messages, isLoading: true });
        await flushPromises();

        viewport.scrollTop = viewport.scrollHeight - viewport.clientHeight - 8;
        viewport.dispatchEvent(new WheelEvent('wheel', { deltaY: -8, bubbles: true }));
        viewport.scrollTop -= 8;
        viewport.dispatchEvent(new Event('scroll'));
        scroller.vm.recalculate();
        await nextTick();
        const readingTop = viewport.scrollTop;

        clientHeight += 32;
        expect(viewport.scrollTop).toBeLessThan(readingTop);
        notifySize(viewport);
        clientHeight -= 32;
        notifySize(viewport);
        await nextTick();

        expect(viewport.scrollTop).toBe(readingTop);
    });

    it.each([undefined, 'final_answer'] as const)(
        'user enters reading for %s text with a smooth scroll that new output does not restart',
        async (phase) => {
            const { panel, viewport, scrollRequests } = await startAutomaticReading({
                deferSmooth: true,
            });
            const messages = turn('first', false, false);
            const reply = messages[1]!;
            reply.parts.push({ id: 'answer', type: 'text', phase, content: 'The answer' });
            if (!phase) {
                reply.isStreaming = false;
                reply.runStatus = 'completed';
            }
            await panel.setProps({ messages, isLoading: Boolean(phase) });
            await flushPromises();

            expect(viewport.scrollTop).toBe(800);
            expect(scrollRequests.at(-1)).toEqual({ top: 120, behavior: 'smooth' });
            const requested = scrollRequests.at(-1);
            viewport.dispatchEvent(
                new PointerEvent('pointermove', { bubbles: true, buttons: 1, pointerType: 'mouse' })
            );
            viewport.scrollTop = 480;
            viewport.dispatchEvent(new Event('scroll'));
            const content = panel.get('[role="log"]').element;
            notifySize(content);
            await flushPromises();
            expect(viewport.scrollTop).toBe(480);
            expect(scrollRequests.at(-1)).toBe(requested);

            viewport.scrollTop = 120;
            viewport.dispatchEvent(new Event('scrollend'));
            await flushPromises();
            expect(viewport.scrollTop).toBe(120);
        }
    );

    it('user scrolling during automatic positioning interrupts the animation and keeps control', async () => {
        const { panel, viewport, scrollRequests } = await startAutomaticReading({
            deferSmooth: true,
        });
        const messages = turn('first', false, false);
        messages[1]!.parts.push({
            id: 'answer',
            type: 'text',
            phase: 'final_answer',
            content: 'Answer',
        });
        await panel.setProps({ messages });
        await flushPromises();
        expect(scrollRequests.at(-1)).toEqual({ top: 120, behavior: 'smooth' });

        viewport.scrollTop = 480;
        viewport.dispatchEvent(new WheelEvent('wheel', { deltaY: -120, bubbles: true }));
        expect(scrollRequests.at(-1)).toEqual({ top: 480, behavior: 'instant' });
        viewport.scrollTop = 360;
        await panel.setProps({
            isLoading: false,
            messages: [
                messages[0]!,
                { ...messages[1]!, isStreaming: false, runStatus: 'completed' },
            ],
        });
        await flushPromises();
        expect(viewport.scrollTop).toBe(360);
    });

    it('user sees the reserved reading space released when smooth positioning settles without a scrollend event', async () => {
        const { panel, viewport } = await startAutomaticReading({ deferSmooth: true });
        const content = panel.get('[role="log"]').element;
        vi.spyOn(content, 'getBoundingClientRect').mockImplementation(
            () => new DOMRect(0, 0, 700, 200)
        );
        const messages = turn('first', false, false);
        messages[1]!.parts.push({
            id: 'answer',
            type: 'text',
            phase: 'final_answer',
            content: 'Answer',
        });
        await panel.setProps({ messages });
        await flushPromises();

        expect(
            Number.parseFloat(viewport.style.getPropertyValue('--reading-scroll-room'))
        ).toBeGreaterThan(320);
        viewport.dispatchEvent(
            new PointerEvent('pointermove', { bubbles: true, buttons: 1, pointerType: 'mouse' })
        );
        viewport.scrollTop = 120;
        viewport.dispatchEvent(new Event('scroll'));

        await vi.waitFor(
            () => expect(viewport.style.getPropertyValue('--reading-scroll-room')).toBe('320px'),
            { timeout: 1_000 }
        );
    });

    it('user interrupts before automatic positioning is measured and keeps only the scroll range they need', async () => {
        const { panel, viewport } = await startAutomaticReading({ deferSmooth: true });
        const content = panel.get('[role="log"]').element;
        vi.spyOn(content, 'getBoundingClientRect').mockImplementation(
            () => new DOMRect(0, 0, 700, 200)
        );
        const querySelector = viewport.querySelector.bind(viewport);
        vi.spyOn(viewport, 'querySelector').mockImplementation((selector: string) =>
            selector.includes('data-message-id') ? null : querySelector(selector)
        );
        const messages = turn('first', false, false);
        messages[1]!.parts.push({
            id: 'answer',
            type: 'text',
            phase: 'final_answer',
            content: 'Answer',
        });
        await panel.setProps({ messages });
        await flushPromises();

        expect(viewport.style.getPropertyValue('--reading-scroll-room')).toBe('1200px');
        viewport.dispatchEvent(
            new PointerEvent('pointerdown', { bubbles: true, buttons: 1, pointerType: 'mouse' })
        );
        viewport.dispatchEvent(
            new PointerEvent('pointermove', { bubbles: true, buttons: 1, pointerType: 'mouse' })
        );
        viewport.scrollTop = 120;
        viewport.dispatchEvent(new Event('scroll'));
        await flushPromises();

        expect(viewport.style.getPropertyValue('--reading-scroll-room')).toBe('320px');
    });

    it('user interrupts a running smooth position and releases its reservation without a scrollend event', async () => {
        const { panel, viewport, scrollRequests } = await startAutomaticReading({
            deferSmooth: true,
        });
        const content = panel.get('[role="log"]').element;
        vi.spyOn(content, 'getBoundingClientRect').mockImplementation(
            () => new DOMRect(0, 0, 700, 200)
        );
        const messages = turn('first', false, false);
        messages[1]!.parts.push({
            id: 'answer',
            type: 'text',
            phase: 'final_answer',
            content: 'Answer',
        });
        await panel.setProps({ messages });
        await flushPromises();
        expect(scrollRequests.at(-1)).toEqual({ top: 120, behavior: 'smooth' });

        viewport.scrollTop = 480;
        viewport.dispatchEvent(new WheelEvent('wheel', { deltaY: -120, bubbles: true }));
        await flushPromises();

        expect(viewport.style.getPropertyValue('--reading-scroll-room')).toBe('680px');
    });

    it('user starts the scroll animation from the existing position when folding removes most of the content', async () => {
        const { panel, viewport, scrollRequests } = await startAutomaticReading({
            deferSmooth: true,
        });
        const content = panel.get('[role="log"]').element;
        const contentHeight = () =>
            panel.get('[data-run-trigger]').attributes('aria-expanded') === 'true' ? 1_200 : 200;
        vi.spyOn(content, 'getBoundingClientRect').mockImplementation(
            () => new DOMRect(0, 0, 700, contentHeight())
        );
        let position = viewport.scrollTop;
        Object.defineProperties(viewport, {
            scrollHeight: {
                configurable: true,
                get: () =>
                    contentHeight() +
                    (Number.parseFloat(viewport.style.getPropertyValue('--reading-scroll-room')) ||
                        0),
            },
            scrollTop: {
                configurable: true,
                get: () => {
                    position = Math.min(
                        position,
                        Math.max(0, viewport.scrollHeight - viewport.clientHeight)
                    );
                    return position;
                },
                set: (value: number) => {
                    position = value;
                },
            },
        });
        const messages = turn('first', false, false);
        messages[1]!.parts.push({
            id: 'answer',
            type: 'text',
            phase: 'final_answer',
            content: 'Answer',
        });
        await panel.setProps({ messages });
        await flushPromises();

        expect(panel.get('[data-run-trigger]').attributes('aria-expanded')).toBe('false');
        expect(viewport.scrollTop).toBe(800);
        expect(scrollRequests.at(-1)).toEqual({ top: 120, behavior: 'smooth' });
        viewport.scrollTop = 120;
        viewport.dispatchEvent(new Event('scrollend'));
        expect(viewport.scrollTop).toBe(120);
        expect(viewport.scrollHeight).toBe(520);
    });

    it('user with reduced motion reaches the answer position without a scroll animation', async () => {
        const { panel, viewport, scrollRequests } = await startAutomaticReading({
            deferSmooth: true,
            reducedMotion: true,
        });
        const messages = turn('first', false, false);
        messages[1]!.parts.push({
            id: 'answer',
            type: 'text',
            phase: 'final_answer',
            content: 'Answer',
        });
        await panel.setProps({ messages });
        await flushPromises();
        expect(viewport.scrollTop).toBe(120);
        expect(scrollRequests.at(-1)).toEqual({ top: 120, behavior: 'instant' });
    });

    it('user follows unmarked text and only returns to the prompt when the whole turn completes', async () => {
        const { panel, viewport } = await startAutomaticReading();
        const messages = turn('first', false, false);
        messages[1]!.parts.push({ id: 'answer', type: 'text', content: 'The answer' });
        await panel.setProps({ messages });
        await flushPromises();

        expect(viewport.scrollTop).toBe(800);
        expect(panel.get('[data-run-trigger]').attributes('aria-expanded')).toBe('true');
        expect(panel.emitted('automaticReadingStart')).toBeUndefined();

        await panel.setProps({
            isLoading: false,
            messages: [
                messages[0]!,
                { ...messages[1]!, isStreaming: false, runStatus: 'completed' },
            ],
        });
        await flushPromises();

        expect(viewport.scrollTop).toBe(120);
        expect(panel.get('[data-run-trigger]').attributes('aria-expanded')).toBe('false');
    });

    it.each([
        { phase: undefined, pause: 'before answer' },
        { phase: undefined, pause: 'before completion' },
        { phase: 'final_answer', pause: 'before answer' },
        { phase: 'final_answer', pause: 'before completion' },
    ] as const)(
        'user scrolls up $pause and keeps their position when $phase output finishes',
        async ({ phase, pause }) => {
            const { panel, scroller, viewport } = await startAutomaticReading();
            const scrollUp = async () => {
                const destination = 40;
                viewport.dispatchEvent(
                    new WheelEvent('wheel', {
                        deltaY: destination - viewport.scrollTop,
                        bubbles: true,
                    })
                );
                viewport.scrollTop = destination;
                viewport.dispatchEvent(new Event('scroll'));
                await nextTick();
                expect(scroller.vm.getState().following).toBe(false);
            };
            if (pause === 'before answer') await scrollUp();
            const messages = turn('first', false, false);
            messages[1]!.parts.push({ id: 'answer', type: 'text', phase, content: 'The answer' });
            await panel.setProps({ messages });
            await flushPromises();
            if (pause === 'before answer') expect(viewport.scrollTop).toBe(40);
            else await scrollUp();

            await panel.setProps({
                isLoading: false,
                messages: [
                    messages[0]!,
                    { ...messages[1]!, isStreaming: false, runStatus: 'completed' },
                ],
            });
            await flushPromises();

            expect(viewport.scrollTop).toBe(40);
            expect(scroller.vm.getState().following).toBe(false);
        }
    );

    it('user keeps their reading position when streamed text grows below them', async () => {
        const { scroller, viewport } = await startAutomaticReading();
        let scrollHeight = 1_200;
        Object.defineProperty(viewport, 'scrollHeight', {
            configurable: true,
            get: () => scrollHeight,
        });

        viewport.scrollTop = 792;
        viewport.dispatchEvent(new WheelEvent('wheel', { deltaY: -8, bubbles: true }));
        viewport.dispatchEvent(new Event('scroll'));
        scroller.vm.recalculate();
        await nextTick();

        expect(scroller.vm.getState().following).toBe(false);
        const readingTop = viewport.scrollTop;

        scrollHeight += 182;
        viewport.scrollTop = readingTop - 32;
        scroller.vm.recalculate();
        await nextTick();

        expect(viewport.scrollTop).toBe(readingTop);
    });

    it('user keeps an accepted wheel destination when streamed text grows before measurement', async () => {
        const { scroller, viewport } = await startAutomaticReading();
        let scrollHeight = 1_200;
        Object.defineProperty(viewport, 'scrollHeight', {
            configurable: true,
            get: () => scrollHeight,
        });

        viewport.scrollTop = 590;
        scroller.vm.recalculate();
        await nextTick();

        viewport.dispatchEvent(new WheelEvent('wheel', { deltaY: -40, bubbles: true }));
        viewport.scrollTop = 550;
        scrollHeight += 182;
        viewport.dispatchEvent(new Event('scroll'));
        scroller.vm.recalculate();
        await nextTick();

        expect(viewport.scrollTop).toBe(550);
        expect(scroller.vm.getState().following).toBe(false);
    });

    it('user keeps an accepted wheel destination when the viewport grows before measurement', async () => {
        const { scroller, viewport } = await startAutomaticReading();
        let clientHeight = 400;
        Object.defineProperty(viewport, 'clientHeight', {
            configurable: true,
            get: () => clientHeight,
        });

        viewport.scrollTop = 590;
        scroller.vm.recalculate();
        await nextTick();

        viewport.dispatchEvent(new WheelEvent('wheel', { deltaY: -40, bubbles: true }));
        viewport.scrollTop = 550;
        viewport.dispatchEvent(new Event('scroll'));
        clientHeight = 450;
        notifySize(viewport);
        await nextTick();

        expect(viewport.scrollTop).toBe(550);
        expect(scroller.vm.getState().following).toBe(false);
    });

    it('user keeps automatic reading when a pointer or wheel gesture does not move the viewport', async () => {
        const { scroller, viewport } = await startAutomaticReading();
        viewport.scrollTop = 0;
        scroller.vm.recalculate();
        await nextTick();

        viewport.dispatchEvent(
            new PointerEvent('pointerdown', { bubbles: true, buttons: 1, pointerType: 'mouse' })
        );
        viewport.dispatchEvent(new WheelEvent('wheel', { deltaY: -40, bubbles: true }));
        await nextTick();

        expect(scroller.vm.getState().following).toBe(true);
    });

    it('user keeps their reading position when a new streamed answer starts', async () => {
        const { panel, scroller, viewport } = await startAutomaticReading();
        viewport.dispatchEvent(new WheelEvent('wheel', { deltaY: -400, bubbles: true }));
        viewport.scrollTop = 400;
        viewport.dispatchEvent(new Event('scroll'));
        scroller.vm.recalculate();
        await nextTick();

        const readingTop = viewport.scrollTop;
        expect(scroller.vm.getState().following).toBe(false);

        const messages = turn('first', false, false);
        messages.push({
            id: 'next-reply',
            role: 'assistant',
            content: 'The next answer',
            isStreaming: true,
            timestamp: 3,
            parts: [
                {
                    id: 'next-answer',
                    type: 'text',
                    phase: 'final_answer',
                    content: 'The next answer',
                },
            ],
        });
        await panel.setProps({ messages, isLoading: true });
        await flushPromises();

        expect(viewport.scrollTop).toBe(readingTop);
        expect(scroller.vm.getState().following).toBe(false);
    });

    it('user resumes following after scrolling back to the live edge', async () => {
        const { scroller, viewport } = await startAutomaticReading();
        viewport.dispatchEvent(new WheelEvent('wheel', { deltaY: -400, bubbles: true }));
        viewport.scrollTop = 400;
        viewport.dispatchEvent(new Event('scroll'));
        scroller.vm.recalculate();
        await nextTick();
        expect(scroller.vm.getState().following).toBe(false);

        viewport.dispatchEvent(new WheelEvent('wheel', { deltaY: 400, bubbles: true }));
        viewport.scrollTop = 800;
        viewport.dispatchEvent(new Event('scroll'));
        scroller.vm.recalculate();
        await flushPromises();

        expect(scroller.vm.getState().atEnd).toBe(true);
        expect(scroller.vm.getState().following).toBe(true);
        expect(viewport.scrollTop).toBe(800);
    });

    it('user scrolls back to the bottom before the wheel listener runs and sees the next streamed paragraph', async () => {
        const { scroller, viewport } = await startAutomaticReading();
        let scrollHeight = 1_200;
        Object.defineProperty(viewport, 'scrollHeight', {
            configurable: true,
            get: () => scrollHeight,
        });
        viewport.dispatchEvent(new WheelEvent('wheel', { deltaY: -64, bubbles: true }));
        viewport.scrollTop = 736;
        viewport.dispatchEvent(new Event('scroll'));
        scroller.vm.recalculate();
        await nextTick();

        scrollHeight += 1_070;
        notifySize(viewport);
        scroller.vm.recalculate();
        expect(viewport.scrollTop).toBe(736);

        // WebView2 can apply a new wheel gesture before dispatching the passive listener.
        viewport.scrollTop = scrollHeight - viewport.clientHeight;
        viewport.dispatchEvent(new WheelEvent('wheel', { deltaY: scrollHeight, bubbles: true }));
        viewport.dispatchEvent(new Event('scroll'));
        scroller.vm.recalculate();
        await flushPromises();

        scrollHeight += 222;
        notifySize(viewport);
        await flushPromises();
        expect(viewport.scrollTop).toBe(scrollHeight - viewport.clientHeight);
    });

    it.each(['auto', 'follow_output'])(
        'user in %s mode starts an answer and only automatic reading reserves the window before work folds',
        async (mode) => {
            scrollSettings.mode = mode;
            const { panel } = await start();
            let processOpenAtReadingStart: string | undefined;
            await panel.setProps({
                onAutomaticReadingStart: () => {
                    processOpenAtReadingStart = panel
                        .get('[data-run-trigger]')
                        .attributes('aria-expanded');
                },
            });
            const messages = turn('first', false, false);
            messages[1]!.parts.push({
                id: 'answer',
                type: 'text',
                phase: 'final_answer',
                content: 'Here is the answer',
            });
            await panel.setProps({ messages });

            expect(processOpenAtReadingStart).toBe(mode === 'auto' ? 'true' : undefined);
            expect(panel.get('[data-run-trigger]').attributes('aria-expanded')).toBe('false');
        }
    );

    it('user keeps an opened thought and its reading position while sending a follow-up and receiving the next answer', async () => {
        const fixture = createAgentWindowFixture();
        const stream = streamingResponse();
        network.replies.push(
            responseFromDeltas([
                { reasoning_content: 'First thought' },
                { content: 'First answer' },
            ]),
            stream.response
        );
        try {
            const api = fixture.window.api;
            const first = await api.startTask({ prompt: 'First question' });
            await first.completion;
            const finished = api.getTaskSnapshot(first.taskId)!;
            const panel = mount(ConversationPanel, {
                props: {
                    messages: finished.sessionHistory,
                    isLoading: false,
                    isPinned: false,
                    historyOpen: false,
                    error: null,
                    startDragging: async () => {},
                },
                global: {
                    plugins: [createPinia()],
                    stubs: {
                        ConversationToolbar: true,
                        MarkdownContent: true,
                        AppIcon: true,
                        UserMessage: true,
                    },
                },
            });
            await flushPromises();
            const completedRun = panel.get('[data-run-trigger]');
            expect(completedRun.attributes('aria-expanded')).toBe('false');
            await completedRun.trigger('click');
            await panel.get('.reasoning-trigger').trigger('click');
            const original = panel.get('.reasoning-content').element;
            original.scrollTop = 21;
            const second = await api.startTask({
                sessionId: finished.sessionId!,
                prompt: 'Another question',
            });
            const checkReading = async () => {
                const snapshot = api.getTaskSnapshot(second.taskId)!;
                await panel.setProps({
                    messages: snapshot.sessionHistory,
                    isLoading: snapshot.status === 'running',
                });
                expect(panel.get('[data-run-trigger]').attributes('aria-expanded')).toBe('true');
                expect(panel.get('.reasoning-trigger').attributes('aria-expanded')).toBe('true');
                expect(panel.get('.reasoning-content').element).toBe(original);
                expect(original.scrollTop).toBe(21);
            };
            await checkReading();
            stream.delta({ content: 'Follow-up answer' });
            await waitForTaskView(
                api,
                second,
                (snapshot) =>
                    snapshot.sessionHistory.at(-1)?.content === 'Follow-up answer' &&
                    snapshot.status === 'running'
                        ? true
                        : undefined,
                'the follow-up streaming while the first thought remains open'
            );
            await checkReading();
            stream.finish();
            await second.completion;
            await checkReading();
        } finally {
            stream.finish();
            await fixture.window.dispose();
        }
    }, 30_000);

    it('user sees the first line of an untouched thought when streaming ends and the card stays open', async () => {
        const { panel, thought } = await start();
        const viewport = panel.get('.reasoning-content').element as HTMLElement;
        Object.defineProperties(viewport, {
            clientHeight: { configurable: true, value: 160 },
            scrollHeight: { configurable: true, value: 640 },
        });
        notifySize(viewport);
        expect(viewport.scrollTop).toBe(480);
        await panel.setProps({ messages: turn('first', false, true) });
        expect(thought().attributes('aria-expanded')).toBe('true');
        expect(viewport.scrollTop).toBe(0);
    });

    it('user keeps finished output open until the combined folded conversation fills the window', async () => {
        const { panel, open, growTo } = await start();
        await growTo(130);
        await panel.setProps({ messages: turn('first', false, true) });
        expect(open()).toEqual([true, true]);

        // Either detail alone could fold and leave 600px, but folding both would not.
        await growTo(550);
        await panel.setProps({ messages: turn('first', false, false) });
        expect(open()).toEqual([true, true]);
        await growTo(599);
        expect(open()).toEqual([true, true]);
        await growTo(599.75);
        expect(open()).toEqual([false, false]);

        await panel.setProps({ messages: turn('first', true, true) });
        await growTo(150);
        await panel.setProps({ messages: turn('first', false, false) });
        expect(open()).toEqual([false, false]);
    });

    it('user keeps an explicit choice and gets a fresh growth period in the next new conversation', async () => {
        const { panel, thought, bash, open, growTo } = await start();
        await thought().trigger('click');
        await thought().trigger('click');
        await bash().trigger('click');
        await panel.setProps({ messages: turn('first', false, false) });
        await growTo(650);
        expect(open()).toEqual([true, false]);
        await growTo(130);
        await panel.setProps({ messages: turn('second', true, true) });
        await panel.setProps({ messages: turn('second', false, false) });
        expect(open()).toEqual([true, true]);
        await panel.setProps({ autoCollapseContentHeight: undefined });
        expect(open()).toEqual([false, false]);
        await panel.setProps({ messages: turn('saved', false, false) });
        expect(open()).toEqual([false, false]);
    });

    it('user sees finished details fold when answer text replaces their height without resizing the conversation', async () => {
        const { panel, open, growTo, replaceTraceWithAnswer } = await start();
        await growTo(550);
        await panel.setProps({ messages: turn('first', false, false) });
        expect(open()).toEqual([true, true]);
        await replaceTraceWithAnswer(50);
        expect(open()).toEqual([false, false]);
    });
});
