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
    attachTo?: HTMLElement,
    provides?: Record<string, ReturnType<typeof ref>>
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
        title: null,
        raw: `[**Official** documentation](${href})`,
        text: 'Official documentation',
        children,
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
        const wrapper = link('https://example.com/docs', document.body);

        await wrapper.get('a').trigger('pointerenter', { pointerType: 'mouse' });
        await vi.advanceTimersByTimeAsync(699);
        expect(document.querySelector('[data-slot="tooltip-content"]')).toBeNull();
        await vi.advanceTimersByTimeAsync(1);
        await flushPromises();

        expect(wrapper.get('[data-slot="inline-link"] a').attributes('data-state')).toBe('open');
        expect(wrapper.get('[data-slot="inline-link"]').attributes('data-preview-active')).toBe('');
        const preview = document.querySelector('[data-slot="tooltip-content"]');
        expect(preview).not.toBeNull();
        expect(preview?.textContent).toContain('example.com');
        expect(preview?.textContent).toContain('Official documentation');
        expect(preview?.querySelector('a')?.href).toBe('https://example.com/docs');
    });

    it('user given renderer-wide native hints when reading an external link then sees only its rich preview', async () => {
        const wrapper = link('https://example.com/docs', document.body, {
            markstreamShowTooltips: ref(true),
        });

        await wrapper.get('a').trigger('pointerenter', { pointerType: 'mouse' });
        await vi.advanceTimersByTimeAsync(800);
        await flushPromises();

        expect(wrapper.get('a').attributes('title')).toBeUndefined();
        expect(document.querySelector('[data-singleton-tooltip]')).toBeNull();
        expect(document.querySelectorAll('[data-slot="tooltip-content"]')).toHaveLength(1);
    });

    it('user given an external link when clicking it then opens the system browser', async () => {
        const wrapper = link('https://example.com/docs');

        await wrapper.get('a').trigger('click');

        expect(openExternalLinkMock).toHaveBeenCalledWith('https://example.com/docs');
        expect(openExternalLinkMock).toHaveBeenCalledOnce();
    });

    it('user given selected link text when clicking then keeps the selection without opening', async () => {
        const wrapper = link('https://example.com/docs', document.body);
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

    it.each([
        ['/reports/resume.PDF', 'pdf'],
        ['file:///C:/Reports/My%20Resume.PDF', 'pdf'],
        ['C:\\Reports\\budget.XLSX', 'table'],
        ['./notes/readme.md#overview', 'markdown'],
        ['report.docx', 'word'],
        ['/exports/result.unknown', 'document'],
        ['README', 'document'],
        ['\\\\server\\reports\\budget.xlsx', 'table'],
        ['/reports/', 'folder'],
        ['./My%20Resume%2Epdf?download=1', 'pdf'],
    ])(
        'user given local file %s when reading then sees a fixed %s icon beside its formatted title',
        (href, type) => {
            const wrapper = link(href);

            const icon = wrapper.get('[data-slot="inline-link"] [data-slot="file-icon"]');
            expect(icon.attributes('data-file-type')).toBe(type);
            expect(icon.attributes('aria-hidden')).toBe('true');
            expect(wrapper.get('a strong').text()).toBe('Official');
            expect(wrapper.find('img').exists()).toBe(false);
        }
    );

    it.each(['file:///C:/Reports/%E0%A4%A.pdf', './%E0%A4%A.pdf', '//example.com/report.pdf', ''])(
        'user given an invalid or nonlocal destination %s when reading then sees no misleading file icon',
        (href) => {
            const wrapper = link(href);

            expect(wrapper.find('[data-slot="file-icon"]').exists()).toBe(false);
        }
    );

    it.each([
        ['file:///D:/Reports/%E7%AE%80%E5%8E%86%20(1).pdf', 'D:\\Reports\\简历 (1).pdf', true],
        [
            'file://server/reports/%E7%AE%80%E5%8E%86%20(1).pdf',
            '\\\\server\\reports\\简历 (1).pdf',
            false,
        ],
        ['file:///home/reader/%E7%AE%80%E5%8E%86.pdf', '/home/reader/简历.pdf', true],
        ['file://localhost/C:/Reports/Resume.pdf', 'C:\\Reports\\Resume.pdf', false],
        ['file:///C:/Reports/100%25%20done%2520.pdf', 'C:\\Reports\\100% done%20.pdf', true],
        ['./notes/My%20Resume.pdf#page=2', './notes/My Resume.pdf', true],
        ['C:\\Reports\\100%20done.pdf', 'C:\\Reports\\100%20done.pdf', true],
        ['\\\\server\\reports\\Resume.pdf', '\\\\server\\reports\\Resume.pdf', false],
    ])(
        'user given local link %s when inspecting its hint then reads path %s without changing its destination',
        (href, path, allowed) => {
            const wrapper = link(href, undefined, { markstreamShowTooltips: ref(true) });
            const anchor = wrapper.get('a');

            expect(anchor.attributes('title')).toBe(path);
            expect(anchor.attributes('aria-label')).toContain(path);
            expect(anchor.attributes('href')).toBe(allowed ? href : undefined);
            expect(anchor.get('strong').text()).toBe('Official');
        }
    );

    it('user given a changing local file link when its title updates then still reads only its current path', async () => {
        const wrapper = link('file:///C:/Reports/First.pdf');
        const href = 'file:///D:/Reports/Final%20report.pdf';
        await wrapper.setProps({
            node: { ...wrapper.props('node'), href, title: 'A generated description' },
        });

        expect(wrapper.get('a').attributes('title')).toBe('D:\\Reports\\Final report.pdf');
        expect(wrapper.get('a').attributes('href')).toBe(href);
    });

    it('user given a mail link when reading then retains its destination without a file icon', () => {
        const wrapper = link('mailto:reader@example.com');

        expect(wrapper.get('a').attributes('href')).toBe('mailto:reader@example.com');
        expect(wrapper.find('[data-slot="file-icon"]').exists()).toBe(false);
    });

    it('user given an unsafe link when reading then cannot follow its script', () => {
        const wrapper = link('javascript:alert(1)');

        expect(wrapper.get('a').attributes('href')).toBeUndefined();
        expect(wrapper.find('[data-slot="inline-link"]').exists()).toBe(false);
    });
});
