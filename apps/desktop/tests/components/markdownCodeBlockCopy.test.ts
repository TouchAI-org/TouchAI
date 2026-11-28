import MarkdownContent from '@components/MarkdownContent.vue';
import { sendNotification } from '@tauri-apps/plugin-notification';
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { setLocale } from '@/i18n';

import { deferred, installProductAnalytics } from '../utils/productAnalytics';
import { mockTauriCommand } from '../utils/tauri';

vi.mock('@tauri-apps/plugin-notification', () => ({
    sendNotification: vi.fn(),
    isPermissionGranted: vi.fn(),
    requestPermission: vi.fn(),
}));

describe('user copies a rendered code block', () => {
    const originalClipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
    let telemetry: ReturnType<typeof installProductAnalytics>;
    const wrappers: ReturnType<typeof mount>[] = [];

    beforeEach(() => {
        vi.clearAllMocks();
        telemetry = installProductAnalytics();
        setLocale('en-US');
        vi.stubGlobal(
            'ResizeObserver',
            class {
                observe() {}
                unobserve() {}
                disconnect() {}
            }
        );
    });

    afterEach(() => {
        wrappers.forEach((wrapper) => wrapper.unmount());
        wrappers.length = 0;
        vi.unstubAllGlobals();
        if (originalClipboard) Object.defineProperty(navigator, 'clipboard', originalClipboard);
        else Reflect.deleteProperty(navigator, 'clipboard');
    });

    async function renderCode() {
        const wrapper = mount(MarkdownContent, {
            props: { content: '```text\nprivate code\n```', final: true },
            attachTo: document.body,
        });
        wrappers.push(wrapper);
        await vi.dynamicImportSettled();
        await flushPromises();
        return wrapper;
    }

    function nativeClipboard(
        writeText: (payload?: unknown) => Promise<unknown> = async () => undefined
    ) {
        const nativeWriteText = vi.fn(writeText);
        mockTauriCommand('write_clipboard_text', nativeWriteText);
        return nativeWriteText;
    }

    function browserClipboard(writeText?: (value: string) => Promise<void>) {
        Object.defineProperty(navigator, 'clipboard', {
            configurable: true,
            value: writeText ? { writeText } : undefined,
        });
    }

    it('user sees a successful copy only after a delayed native clipboard write finishes', async () => {
        const write = deferred<void>();
        const writeText = nativeClipboard(() => write.promise);
        const wrapper = await renderCode();

        await wrapper.get('button[aria-label="Copy"]').trigger('click');
        await flushPromises();
        expect(writeText).toHaveBeenCalledWith({ text: 'private code\n' });
        expect(sendNotification).not.toHaveBeenCalled();
        expect(telemetry.events).toEqual([]);
        expect(telemetry.active.size).toBe(1);

        write.resolve();
        await flushPromises();
        expect(telemetry.events).toEqual([
            expect.objectContaining({
                eventName: 'result.action_completed',
                operationId: 'operation-1',
                attributes: expect.objectContaining({ action: 'copy_code', result: 'success' }),
            }),
        ]);
        expect(telemetry.released).toEqual(['operation-1']);
        expect(sendNotification).toHaveBeenCalledWith({ title: 'TouchAI', body: 'Copied' });
    });

    it('user sees a copy failure when the native clipboard rejects the write', async () => {
        nativeClipboard(() => Promise.reject(new Error('clipboard denied')));
        const wrapper = await renderCode();
        await wrapper.get('button[aria-label="Copy"]').trigger('click');

        await flushPromises();
        expect(telemetry.events[0]?.attributes).toMatchObject({
            action: 'copy_code',
            result: 'failure',
        });
        expect(telemetry.active.size).toBe(0);
        expect(sendNotification).toHaveBeenCalledWith({ title: 'TouchAI', body: 'Copy failed' });
    });

    it.each(['missing', 'blocked'] as const)(
        'user gets code copied through the native clipboard when the browser clipboard is %s',
        async (browserClipboardState) => {
            const browserWriteText = vi.fn().mockRejectedValue(new Error('browser denied'));
            browserClipboard(browserClipboardState === 'blocked' ? browserWriteText : undefined);
            const nativeWriteText = nativeClipboard();
            const wrapper = await renderCode();

            await wrapper.get('button[aria-label="Copy"]').trigger('click');
            await flushPromises();

            expect(nativeWriteText).toHaveBeenCalledWith({ text: 'private code\n' });
            if (browserClipboardState === 'blocked') {
                expect(browserWriteText).not.toHaveBeenCalled();
            }
            expect(telemetry.events[0]?.attributes.result).toBe('success');
            expect(telemetry.released).toEqual(['operation-1']);
            expect(sendNotification).toHaveBeenCalledWith({ title: 'TouchAI', body: 'Copied' });
        }
    );

    it('user can collapse a rendered block and still copy its original code', async () => {
        const writeText = nativeClipboard();
        const wrapper = await renderCode();
        const collapse = wrapper.get('button[aria-pressed]');
        expect(collapse.attributes('aria-pressed')).toBe('false');
        expect(wrapper.get('.code-block-container').isVisible()).toBe(true);
        await collapse.trigger('click');
        expect(collapse.attributes('aria-pressed')).toBe('true');
        expect(wrapper.get('.code-block-container').isVisible()).toBe(false);

        await wrapper.get('button[aria-label="Copy"]').trigger('click');
        await flushPromises();
        expect(writeText).toHaveBeenCalledWith({ text: 'private code\n' });
        expect(telemetry.events[0]?.attributes.result).toBe('success');
        expect(wrapper.findAll('[role="status"]').map((status) => status.text())).toContain(
            'Copied'
        );
    });

    it('user can expand a long code preview and still copy every original line', async () => {
        const writeText = nativeClipboard();
        const code = Array.from({ length: 120 }, (_, index) => `line ${index}`).join('\n') + '\n';
        const wrapper = mount(MarkdownContent, {
            props: { content: `\`\`\`text\n${code}\`\`\``, final: true },
            attachTo: document.body,
        });
        wrappers.push(wrapper);
        await vi.dynamicImportSettled();
        await flushPromises();
        const expand = wrapper.get('button[aria-expanded]');
        expect(expand.text()).toBe('Show more');
        expect(expand.attributes('aria-expanded')).toBe('false');
        await expand.trigger('click');
        expect(expand.attributes('aria-expanded')).toBe('true');
        await wrapper.get('button[aria-label="Copy"]').trigger('click');
        await flushPromises();
        expect(writeText).toHaveBeenCalledWith({ text: code });
        await expand.trigger('click');
        expect(expand.attributes('aria-expanded')).toBe('false');
    });

    it.each(['disabled at copy start', 'revoked while the write is pending'] as const)(
        'user completes the copy without telemetry after consent is enabled again if consent was %s',
        async (initial) => {
            if (initial === 'disabled at copy start') telemetry.setEnabled(false);
            const write = deferred<void>();
            nativeClipboard(() => write.promise);
            const wrapper = await renderCode();
            await wrapper.get('button[aria-label="Copy"]').trigger('click');
            await flushPromises();

            telemetry.setEnabled(false);
            telemetry.setEnabled(true);
            write.resolve();
            await flushPromises();

            expect(telemetry.events).toEqual([]);
            expect(telemetry.released).toEqual(['operation-1']);
            expect(sendNotification).toHaveBeenCalledWith({ title: 'TouchAI', body: 'Copied' });
        }
    );
});
