import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import type { LinkNodeProps } from 'markstream-vue';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ref } from 'vue';

import WebSearchCitationLink from '@/views/SearchView/components/WebSearch/WebSearchCitationLink.vue';

const { logErrorMock, openExternalLinkMock } = vi.hoisted(() => ({
    logErrorMock: vi.fn(),
    openExternalLinkMock: vi.fn(),
}));

vi.mock('@/app/api/diagnostics', () => ({
    log: { error: logErrorMock },
}));

vi.mock('@/app/api/windows/external', () => ({
    openExternalLink: openExternalLinkMock,
}));

enableAutoUnmount((dispose) =>
    afterEach(() => {
        dispose();
        document.body.innerHTML = '';
    })
);

function link(
    href: string,
    {
        attachTo,
        provides,
        label,
        title = null,
    }: {
        attachTo?: HTMLElement;
        provides?: Record<string, ReturnType<typeof ref>>;
        label?: string;
        title?: string | null;
    } = {}
) {
    const children = [
        {
            type: 'strong',
            raw: '**Official**',
            children: [{ type: 'text', content: 'Official', raw: 'Official' }],
        },
        { type: 'text', content: ' documentation', raw: ' documentation' },
    ];
    const node: LinkNodeProps['node'] = {
        type: 'link',
        href,
        title,
        raw: `[${label ?? '**Official** documentation'}](${href})`,
        text: label ?? 'Official documentation',
        children: label ? [{ type: 'text', content: label, raw: label }] : children,
    };
    return mount(WebSearchCitationLink, {
        attachTo,
        global: provides ? { provide: provides } : undefined,
        props: {
            indexKey: 'link',
            node,
        },
    });
}

describe('user reads ordinary links alongside citations', () => {
    beforeEach(() => {
        vi.useFakeTimers();
        logErrorMock.mockReset();
        openExternalLinkMock.mockReset().mockResolvedValue(undefined);
    });

    afterEach(() => {
        vi.useRealTimers();
        window.getSelection()?.removeAllRanges();
    });

    it('user given an external link when reading then sees an icon and formatted title', () => {
        const wrapper = link('https://example.com/docs');

        expect(wrapper.find('[data-slot="inline-link"]').exists()).toBe(true);
        expect(wrapper.find('[aria-hidden="true"] img').exists()).toBe(true);
        expect(wrapper.get('a').text()).toBe('Official documentation');
        expect(wrapper.get('a strong').text()).toBe('Official');
        expect(wrapper.get('a').attributes('rel')).toContain('noopener');
    });

    it('user given an external link when hovering then sees its destination preview', async () => {
        const wrapper = link('https://example.com/docs', { attachTo: document.body });

        await wrapper.get('a').trigger('pointerenter', { pointerType: 'mouse' });
        await vi.advanceTimersByTimeAsync(699);
        expect(document.querySelector('[data-slot="tooltip-content"]')).toBeNull();
        await vi.advanceTimersByTimeAsync(1);
        await flushPromises();

        const preview = document.querySelector('[data-slot="tooltip-content"]');
        expect(preview).not.toBeNull();
        expect(preview?.textContent?.trim()).toBe('https://example.com/docs');
        expect(preview?.querySelector('a')?.href).toBe('https://example.com/docs');
    });

    it('user given renderer-wide native hints when reading an external link then sees only its rich preview', async () => {
        const wrapper = link('https://example.com/docs', {
            attachTo: document.body,
            provides: { markstreamShowTooltips: ref(true) },
        });

        await wrapper.get('a').trigger('pointerenter', { pointerType: 'mouse' });
        await vi.advanceTimersByTimeAsync(800);
        await flushPromises();

        expect(wrapper.get('a').attributes('title')).toBeUndefined();
        expect(document.querySelector('[data-singleton-tooltip]')).toBeNull();
        expect(document.querySelectorAll('[data-slot="tooltip-content"]')).toHaveLength(1);
    });

    it.each(['qoder.com', 'QODER.com/', 'https://qoder.com/'])(
        'user given the visible destination %s when hovering or focusing then gets no redundant hint',
        async (label) => {
            const wrapper = link('https://qoder.com', {
                label,
                title: 'qoder.com',
                attachTo: document.body,
                provides: { markstreamShowTooltips: ref(true) },
            });
            const anchor = wrapper.get('a');
            await anchor.trigger('pointerenter', { pointerType: 'mouse' });
            await anchor.trigger('focus');
            await vi.advanceTimersByTimeAsync(800);
            await flushPromises();

            expect(
                document.querySelector('[data-slot="tooltip-content"], [data-singleton-tooltip]')
            ).toBeNull();
            expect(anchor.attributes('title')).toBeUndefined();
            await anchor.trigger('click');
            expect(openExternalLinkMock).toHaveBeenCalledWith('https://qoder.com');
        }
    );

    it('user given a domain label pointing to a particular page when hovering then sees the full destination and distinct title', async () => {
        const url = 'https://qoder.com:8443/Guide?q=Vue#Install';
        const wrapper = link(url, {
            label: 'qoder.com',
            title: 'Installation guide',
            attachTo: document.body,
        });
        await wrapper.get('a').trigger('pointerenter', { pointerType: 'mouse' });
        await vi.advanceTimersByTimeAsync(800);
        await flushPromises();

        const preview = document.querySelector('[data-slot="tooltip-content"]');
        expect(preview?.textContent).toContain(url);
        expect(preview?.textContent).toContain('Installation guide');
    });

    it('user given a bold domain when focusing it then keeps the emphasis without a duplicate preview', async () => {
        const wrapper = link('https://qoder.com', { attachTo: document.body });
        const children = [
            {
                type: 'strong',
                raw: '**qoder.com**',
                children: [{ type: 'text', raw: 'qoder.com', content: 'qoder.com' }],
            },
        ];
        await wrapper.setProps({
            node: {
                ...wrapper.props('node'),
                raw: '[**qoder.com**](https://qoder.com)',
                text: '**qoder.com**',
                children,
            },
        });
        await wrapper.get('a').trigger('focus');
        await vi.advanceTimersByTimeAsync(800);
        await flushPromises();

        expect(wrapper.get('a strong').text()).toBe('qoder.com');
        expect(document.querySelector('[data-slot="tooltip-content"]')).toBeNull();
    });

    it('user given an external link when clicking it then opens the system browser', async () => {
        const wrapper = link('https://example.com/docs');

        await wrapper.get('a').trigger('click');

        expect(openExternalLinkMock).toHaveBeenCalledWith('https://example.com/docs');
        expect(openExternalLinkMock).toHaveBeenCalledOnce();
    });

    it('user given selected link text when clicking then keeps the selection without opening', async () => {
        const wrapper = link('https://example.com/docs', { attachTo: document.body });
        const anchor = wrapper.get('a').element;
        const range = document.createRange();
        range.selectNodeContents(anchor);
        const selection = window.getSelection()!;
        selection.removeAllRanges();
        selection.addRange(range);

        anchor.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
        anchor.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));

        expect(openExternalLinkMock).not.toHaveBeenCalled();
        expect(selection.isCollapsed).toBe(false);
    });

    it('user given an unavailable system browser when clicking then the answer remains usable', async () => {
        openExternalLinkMock.mockRejectedValueOnce(new Error('opener unavailable'));
        const wrapper = link('https://example.com/docs');

        await wrapper.get('a').trigger('click');
        await flushPromises();

        expect(logErrorMock).toHaveBeenCalled();
        expect(wrapper.get('a').attributes('href')).toBe('https://example.com/docs');
    });

    it('user given a local anchor when reading then retains the original destination', () => {
        const wrapper = link('#section');

        expect(wrapper.get('a').attributes('href')).toBe('#section');
        expect(wrapper.find('[data-slot="inline-link"]').exists()).toBe(false);
    });

    it('user given an unsafe link when reading then cannot follow its script', () => {
        const wrapper = link('javascript:alert(1)');

        expect(wrapper.get('a').attributes('href')).toBeUndefined();
        expect(wrapper.find('[data-slot="inline-link"]').exists()).toBe(false);
    });
});
