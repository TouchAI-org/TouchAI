import { mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { nextTick } from 'vue';

import type { ToolCallInfo } from '@/app/api/agent/history';
import BuiltInBashToolCallItem from '@/views/SearchView/components/ConversationPanel/components/BuiltInBashToolCallItem.vue';

const mountedWrappers: Array<ReturnType<typeof mount>> = [];
let animationFrames = new Map<number, FrameRequestCallback>();
let nextAnimationFrameId = 0;
let animationFrameTime = 0;

function mountTracked(...args: Parameters<typeof mount>): ReturnType<typeof mount> {
    const wrapper = mount(...args);
    mountedWrappers.push(wrapper);
    return wrapper;
}

function unmountTracked(wrapper: ReturnType<typeof mount>): void {
    const index = mountedWrappers.indexOf(wrapper);
    if (index >= 0) mountedWrappers.splice(index, 1);
    wrapper.unmount();
}

async function advanceAnimationFrames(count: number): Promise<void> {
    for (let frame = 0; frame < count; frame += 1) {
        const callbacks = [...animationFrames.values()];
        animationFrames.clear();
        animationFrameTime += 1000 / 60;
        callbacks.forEach((callback) => callback(animationFrameTime));
        await nextTick();
    }
}

beforeEach(() => {
    animationFrames = new Map();
    nextAnimationFrameId = 0;
    animationFrameTime = performance.now();
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
        const id = ++nextAnimationFrameId;
        animationFrames.set(id, callback);
        return id;
    });
    vi.spyOn(window, 'cancelAnimationFrame').mockImplementation((id) => {
        animationFrames.delete(id);
    });
});

function createBashResult(output: string, duration = '500ms') {
    return [
        'Shell: powershell',
        'Working directory: D:\\Project\\TouchAI',
        'Exit code: none',
        `Duration: ${duration}`,
        '',
        output,
    ].join('\n');
}

function createToolCall(overrides: Partial<ToolCallInfo> = {}): ToolCallInfo {
    return {
        id: 'call-bash-1',
        name: 'Bash',
        namespacedName: 'builtin__bash',
        source: 'builtin',
        sourceLabel: '内置工具',
        arguments: {
            command: 'Write-Output "stream-1"',
        },
        status: 'completed',
        result: createBashResult('done', '900ms'),
        ...overrides,
    };
}

describe('user reviews a bash command in the conversation', () => {
    afterEach(() => {
        mountedWrappers.splice(0).forEach((wrapper) => wrapper.unmount());
        vi.useRealTimers();
        vi.restoreAllMocks();
        animationFrames.clear();
    });

    it('user auto-expands and shows live output while the bash tool is executing', async () => {
        const wrapper = mountTracked(BuiltInBashToolCallItem, {
            props: {
                toolCall: createToolCall({
                    status: 'executing',
                    result: createBashResult('stream-1'),
                }),
                verbText: '正在执行',
                summaryText: 'Write-Output "stream-1"',
                durationText: null,
            },
        });

        await nextTick();

        expect(wrapper.find('.tool-call-log-button').attributes('aria-expanded')).toBe('true');
        expect(wrapper.find('.tool-call-bash-output').text()).toContain('stream-1');
    });

    it('user updates the displayed duration every second while the bash tool is running', async () => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date('2026-05-29T00:00:00.000Z'));

        const wrapper = mountTracked(BuiltInBashToolCallItem, {
            props: {
                toolCall: createToolCall({
                    status: 'executing',
                    startedAt: Date.now(),
                    result: createBashResult('stream-1'),
                }),
                verbText: '正在执行',
                summaryText: 'Write-Output "stream-1"',
                durationText: null,
            },
        });

        await nextTick();
        expect(wrapper.find('.tool-call-log-duration').text()).toContain('0s');

        await vi.advanceTimersByTimeAsync(3_100);
        await nextTick();

        expect(wrapper.find('.tool-call-log-duration').text()).toContain('3s');
        expect(wrapper.find('.tool-call-bash-panel-header-duration').text()).toBe('3s');
    });

    it('user resumes the duration timer when returning to a hidden command', async () => {
        const intervalSpy = vi.spyOn(window, 'setInterval');
        Object.defineProperty(document, 'visibilityState', {
            configurable: true,
            value: 'hidden',
        });

        const wrapper = mountTracked(BuiltInBashToolCallItem, {
            props: {
                toolCall: createToolCall({
                    status: 'executing',
                    startedAt: Date.now(),
                    result: createBashResult('stream-1'),
                }),
                verbText: '正在执行',
                summaryText: 'Write-Output "stream-1"',
                durationText: null,
            },
        });

        await nextTick();
        expect(intervalSpy).not.toHaveBeenCalled();

        Object.defineProperty(document, 'visibilityState', {
            configurable: true,
            value: 'visible',
        });
        document.dispatchEvent(new Event('visibilitychange'));
        await nextTick();
        expect(intervalSpy).toHaveBeenCalled();

        unmountTracked(wrapper);
        intervalSpy.mockRestore();
        delete (document as { visibilityState?: string }).visibilityState;
    });

    it('user auto-expands and keeps a live timer while awaiting approval', async () => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date('2026-05-29T00:00:00.000Z'));

        const wrapper = mountTracked(BuiltInBashToolCallItem, {
            props: {
                toolCall: createToolCall({
                    status: 'awaiting_approval',
                    startedAt: Date.now(),
                    result: createBashResult(''),
                }),
                verbText: '等待批准',
                summaryText: 'Write-Output "stream-1"',
                durationText: null,
            },
        });

        await nextTick();
        expect(wrapper.find('.tool-call-log-button').attributes('aria-expanded')).toBe('true');
        expect(wrapper.find('.tool-call-bash-output').text()).toContain('等待用户批准后继续执行');
        expect(wrapper.find('.tool-call-log-duration').text()).toContain('0s');

        await vi.advanceTimersByTimeAsync(2_100);
        await nextTick();

        expect(wrapper.find('.tool-call-log-duration').text()).toContain('2s');
    });

    it('user formats settled durations with day precision', async () => {
        const durationMs = (((10 * 24 + 20) * 60 + 30) * 60 + 20) * 1000;
        const wrapper = mountTracked(BuiltInBashToolCallItem, {
            props: {
                toolCall: createToolCall({
                    status: 'completed',
                    durationMs,
                    result: createBashResult('done', `${durationMs}ms`),
                }),
                verbText: '已执行',
                summaryText: 'Write-Output "done"',
                durationText: null,
            },
        });

        await nextTick();

        expect(wrapper.find('.tool-call-log-duration').text()).toContain('10d 20h 30m 20s');
        await wrapper.find('.tool-call-log-button').trigger('click');
        await nextTick();
        expect(wrapper.find('.tool-call-bash-panel-header-duration').text()).toBe(
            '10d 20h 30m 20s'
        );
    });

    it('user given a long command sees its duration outside the clipped summary', () => {
        const wrapper = mountTracked(BuiltInBashToolCallItem, {
            props: {
                toolCall: createToolCall({ result: createBashResult('done', '2000ms') }),
                verbText: '已执行',
                summaryText: 'Write-Output "a deliberately long command summary" '.repeat(8),
                durationText: '2s',
            },
        });

        const content = wrapper.get('.tool-call-log-content');
        const tail = wrapper.get('.tool-call-log-tail');
        expect(content.element.nextElementSibling).toBe(tail.element);
        expect(tail.get('.tool-call-log-duration').text()).toBe('(2s)');
    });

    it('user sees a pointer over the expandable command summary', () => {
        const wrapper = mountTracked(BuiltInBashToolCallItem, {
            props: {
                toolCall: createToolCall(),
                verbText: 'Executed',
                summaryText: 'Write-Output "done"',
                durationText: null,
            },
        });

        expect(wrapper.get('.tool-call-log-button').classes()).toContain('cursor-pointer');
        expect(wrapper.get('.tool-call-log-content').classes()).toContain('cursor-pointer');
    });

    it('user auto-collapses after execution finishes when the user has not overridden the state', async () => {
        const wrapper = mountTracked(BuiltInBashToolCallItem, {
            props: {
                toolCall: createToolCall({
                    status: 'executing',
                    result: createBashResult('stream-1'),
                }),
                verbText: '正在执行',
                summaryText: 'Write-Output "stream-1"',
                durationText: null,
            },
        });

        await nextTick();
        expect(wrapper.find('.tool-call-log-button').attributes('aria-expanded')).toBe('true');

        await wrapper.setProps({
            toolCall: createToolCall({
                status: 'completed',
                result: createBashResult('stream-1\nstream-2', '1000ms'),
            }),
        });
        await nextTick();

        expect(wrapper.find('.tool-call-log-button').attributes('aria-expanded')).toBe('false');
    });

    it('user auto-collapses after execution fails when the user has not overridden the state', async () => {
        const wrapper = mountTracked(BuiltInBashToolCallItem, {
            props: {
                toolCall: createToolCall({
                    status: 'executing',
                    result: createBashResult('stream-1'),
                }),
                verbText: '正在执行',
                summaryText: 'Write-Output "stream-1"',
                durationText: null,
            },
        });

        await nextTick();
        expect(wrapper.find('.tool-call-log-button').attributes('aria-expanded')).toBe('true');

        await wrapper.setProps({
            toolCall: createToolCall({
                status: 'error',
                result: createBashResult('stream-1\nboom', '1000ms'),
            }),
        });
        await nextTick();

        expect(wrapper.find('.tool-call-log-button').attributes('aria-expanded')).toBe('false');
    });

    it('user auto-collapses after execution is cancelled when the user has not overridden the state', async () => {
        const wrapper = mountTracked(BuiltInBashToolCallItem, {
            props: {
                toolCall: createToolCall({
                    status: 'executing',
                    result: createBashResult('stream-1'),
                }),
                verbText: '正在执行',
                summaryText: 'Write-Output "stream-1"',
                durationText: null,
            },
        });

        await nextTick();
        expect(wrapper.find('.tool-call-log-button').attributes('aria-expanded')).toBe('true');

        await wrapper.setProps({
            toolCall: createToolCall({
                status: 'cancelled',
                result: createBashResult('stream-1', '1000ms'),
            }),
        });
        await nextTick();

        expect(wrapper.find('.tool-call-log-button').attributes('aria-expanded')).toBe('false');
    });

    it('user auto-collapses after execution is rejected when the user has not overridden the state', async () => {
        const wrapper = mountTracked(BuiltInBashToolCallItem, {
            props: {
                toolCall: createToolCall({
                    status: 'awaiting_approval',
                    result: createBashResult('stream-1'),
                }),
                verbText: '等待批准',
                summaryText: 'Write-Output "stream-1"',
                durationText: null,
            },
        });

        await nextTick();
        expect(wrapper.find('.tool-call-log-button').attributes('aria-expanded')).toBe('true');

        await wrapper.setProps({
            toolCall: createToolCall({
                status: 'rejected',
                result: createBashResult('stream-1', '1000ms'),
            }),
        });
        await nextTick();

        expect(wrapper.find('.tool-call-log-button').attributes('aria-expanded')).toBe('false');
    });

    it('user keeps the manual expanded state after execution finishes', async () => {
        const wrapper = mountTracked(BuiltInBashToolCallItem, {
            props: {
                toolCall: createToolCall({
                    status: 'executing',
                    result: createBashResult('stream-1'),
                }),
                verbText: '正在执行',
                summaryText: 'Write-Output "stream-1"',
                durationText: null,
            },
        });

        await nextTick();
        expect(wrapper.find('.tool-call-log-button').attributes('aria-expanded')).toBe('true');

        await wrapper.find('.tool-call-log-button').trigger('click');
        await nextTick();
        expect(wrapper.find('.tool-call-log-button').attributes('aria-expanded')).toBe('false');

        await wrapper.find('.tool-call-log-button').trigger('click');
        await nextTick();
        expect(wrapper.find('.tool-call-log-button').attributes('aria-expanded')).toBe('true');

        await wrapper.setProps({
            toolCall: createToolCall({
                status: 'completed',
                result: createBashResult('stream-1\nstream-2', '1000ms'),
            }),
        });
        await nextTick();

        expect(wrapper.find('.tool-call-log-button').attributes('aria-expanded')).toBe('true');
    });

    it('user keeps the manual collapsed state when execution status changes again', async () => {
        const wrapper = mountTracked(BuiltInBashToolCallItem, {
            props: {
                toolCall: createToolCall({
                    status: 'executing',
                    result: createBashResult('stream-1'),
                }),
                verbText: '正在执行',
                summaryText: 'Write-Output "stream-1"',
                durationText: null,
            },
        });

        await nextTick();
        expect(wrapper.find('.tool-call-log-button').attributes('aria-expanded')).toBe('true');

        await wrapper.find('.tool-call-log-button').trigger('click');
        await nextTick();
        expect(wrapper.find('.tool-call-log-button').attributes('aria-expanded')).toBe('false');

        await wrapper.setProps({
            toolCall: createToolCall({
                status: 'completed',
                result: createBashResult('stream-1\nstream-2', '1000ms'),
            }),
        });
        await nextTick();

        await wrapper.setProps({
            toolCall: createToolCall({
                status: 'executing',
                result: createBashResult('stream-3', '1200ms'),
            }),
        });
        await nextTick();

        expect(wrapper.find('.tool-call-log-button').attributes('aria-expanded')).toBe('false');
    });

    it('user follows growing output to the bottom while the user has not scrolled up', async () => {
        const wrapper = mountTracked(BuiltInBashToolCallItem, {
            props: {
                toolCall: createToolCall({
                    status: 'executing',
                    result: createBashResult('stream-1'),
                }),
                verbText: '正在执行',
                summaryText: 'Write-Output "stream-1"',
                durationText: null,
            },
        });

        await nextTick();

        const output = wrapper.find('.tool-call-bash-output').element as HTMLElement;
        let scrollTop = 0;
        Object.defineProperties(output, {
            clientHeight: { configurable: true, value: 160 },
            scrollHeight: { configurable: true, value: 640 },
            scrollTop: {
                configurable: true,
                get: () => scrollTop,
                set: (value: number) => {
                    scrollTop = value;
                },
            },
        });
        await wrapper.setProps({
            toolCall: createToolCall({
                status: 'executing',
                result: createBashResult('stream-1\nstream-2'),
            }),
        });
        await nextTick();

        expect(scrollTop).toBe(480);

        await advanceAnimationFrames(1);

        expect(scrollTop).toBe(480);
    });

    it('user follows the latest buffered output while staying at the bottom', async () => {
        const initialOutput = 'starting output';
        const outputText = Array.from({ length: 40 }, (_, index) => `line ${index}`).join('\n');
        const wrapper = mountTracked(BuiltInBashToolCallItem, {
            props: {
                toolCall: createToolCall({
                    status: 'executing',
                    result: createBashResult(initialOutput),
                }),
                verbText: '正在执行',
                summaryText: 'Write-Output "stream-1"',
                durationText: null,
            },
        });
        await nextTick();

        const output = wrapper.find('.tool-call-bash-output').element as HTMLElement;
        let scrollTop = 0;
        Object.defineProperties(output, {
            clientHeight: { configurable: true, value: 80 },
            scrollHeight: {
                configurable: true,
                get: () =>
                    output.textContent && output.textContent.length > initialOutput.length
                        ? 200
                        : 80,
            },
            scrollTop: {
                configurable: true,
                get: () => scrollTop,
                set: (value: number) => {
                    scrollTop = value;
                },
            },
        });
        expect(output.scrollHeight).toBe(80);
        expect(scrollTop).toBe(0);

        await wrapper.setProps({
            toolCall: createToolCall({
                status: 'executing',
                result: createBashResult(`${initialOutput}\n${outputText}`),
            }),
        });
        await nextTick();
        expect(output.textContent).toContain(initialOutput);
        expect(output.textContent).not.toContain(outputText);
        expect(scrollTop).toBe(0);

        await advanceAnimationFrames(12);
        await nextTick();

        expect(output.textContent).toContain(initialOutput);
        expect(output.textContent).toContain(outputText);
        expect(scrollTop).toBe(120);
    });

    it('user stops following growing output after the user scrolls up', async () => {
        const wrapper = mountTracked(BuiltInBashToolCallItem, {
            props: {
                toolCall: createToolCall({
                    status: 'executing',
                    result: createBashResult('stream-1'),
                }),
                verbText: '正在执行',
                summaryText: 'Write-Output "stream-1"',
                durationText: null,
            },
        });

        await nextTick();

        const output = wrapper.find('.tool-call-bash-output').element as HTMLElement;
        let scrollTop = 0;
        let scrollHeight = 640;
        Object.defineProperties(output, {
            clientHeight: { configurable: true, value: 160 },
            scrollHeight: {
                configurable: true,
                get: () => scrollHeight,
            },
            scrollTop: {
                configurable: true,
                get: () => scrollTop,
                set: (value: number) => {
                    scrollTop = value;
                },
            },
        });

        await wrapper.setProps({
            toolCall: createToolCall({
                status: 'executing',
                result: createBashResult('stream-1\nstream-2'),
            }),
        });
        await nextTick();
        expect(scrollTop).toBe(480);

        scrollTop = 120;
        await wrapper.find('.tool-call-bash-output').trigger('scroll');

        scrollHeight = 800;
        await wrapper.setProps({
            toolCall: createToolCall({
                status: 'executing',
                result: createBashResult('stream-1\nstream-2\nstream-3'),
            }),
        });
        await nextTick();

        expect(scrollTop).toBe(120);
    });

    it('user resumes following output when the user scrolls back to the bottom', async () => {
        const wrapper = mountTracked(BuiltInBashToolCallItem, {
            props: {
                toolCall: createToolCall({
                    status: 'executing',
                    result: createBashResult('stream-1'),
                }),
                verbText: '正在执行',
                summaryText: 'Write-Output "stream-1"',
                durationText: null,
            },
        });

        await nextTick();

        const output = wrapper.find('.tool-call-bash-output').element as HTMLElement;
        let scrollTop = 0;
        let scrollHeight = 640;
        Object.defineProperties(output, {
            clientHeight: { configurable: true, value: 160 },
            scrollHeight: {
                configurable: true,
                get: () => scrollHeight,
            },
            scrollTop: {
                configurable: true,
                get: () => scrollTop,
                set: (value: number) => {
                    scrollTop = value;
                },
            },
        });

        await wrapper.setProps({
            toolCall: createToolCall({
                status: 'executing',
                result: createBashResult('stream-1\nstream-2'),
            }),
        });
        await nextTick();
        expect(scrollTop).toBe(480);

        scrollTop = 120;
        await wrapper.find('.tool-call-bash-output').trigger('scroll');

        scrollTop = 480;
        await wrapper.find('.tool-call-bash-output').trigger('scroll');

        scrollHeight = 800;
        await wrapper.setProps({
            toolCall: createToolCall({
                status: 'executing',
                result: createBashResult('stream-1\nstream-2\nstream-3'),
            }),
        });
        await nextTick();

        expect(scrollTop).toBe(640);
    });
});
