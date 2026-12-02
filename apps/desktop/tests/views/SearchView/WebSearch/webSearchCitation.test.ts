import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

enableAutoUnmount((dispose) =>
    afterEach(() => {
        dispose();
        document.body.innerHTML = '';
    })
);

import type { WebSearchSource } from '@/app/api/tools/results';
import WebSearchCitation from '@/views/SearchView/components/WebSearch/WebSearchCitation.vue';
const source: WebSearchSource = {
    id: 's1',
    index: 1,
    title: 'Example page',
    url: 'https://example.com/a',
    snippet: 'Snippet',
};

async function openPreview(wrapper: ReturnType<typeof mount>) {
    await wrapper.get('a').trigger('pointerenter', { pointerType: 'mouse' });
    await vi.advanceTimersByTimeAsync(700);
    await flushPromises();
}

describe('user reads a source link', () => {
    beforeEach(() => vi.useFakeTimers());
    afterEach(() => {
        vi.useRealTimers();
    });

    it('user given a citation when reading then sees its complete title and site icon as an inline link', () => {
        const wrapper = mount(WebSearchCitation, {
            props: { source: { ...source, title: 'A very long page title here' } },
        });
        expect(wrapper.get('a').attributes('href')).toBe(source.url);
        expect(wrapper.get('.web-search-citation__label').text()).toBe(
            'A very long page title here'
        );
        expect(wrapper.get('.inline-link__icon img').attributes('alt')).toBe('');
        expect(wrapper.find('.web-search-citation__index').exists()).toBe(false);
    });
    it('user given a missing source title when reading then sees the site name', () => {
        const wrapper = mount(WebSearchCitation, { props: { source: { ...source, title: '' } } });
        expect(wrapper.get('.web-search-citation__label').text()).toBe('example');
    });
    it('user given a source inside clipped content when hovering then reads a preview outside that clipping container', async () => {
        const panel = document.createElement('div');
        panel.style.overflow = 'hidden';
        document.body.appendChild(panel);
        const wrapper = mount(WebSearchCitation, { props: { source }, attachTo: panel });
        await openPreview(wrapper);
        const preview = document.querySelector('[data-slot="tooltip-content"]');
        expect(preview).not.toBeNull();
        expect(panel.contains(preview)).toBe(false);
        expect(preview?.textContent).toContain(source.url);
        expect(preview?.textContent).not.toContain(source.title);
        expect(preview?.textContent).toContain(source.snippet);
        expect(preview?.querySelector('a')?.href).toBe(source.url);
        expect(preview?.classList.contains('web-search-citation__preview')).toBe(true);
    });

    it('user given a citation labelled with its destination when hovering then sees only the additional excerpt', async () => {
        const wrapper = mount(WebSearchCitation, {
            props: { source: { ...source, title: 'qoder.com', url: 'https://qoder.com/' } },
            attachTo: document.body,
        });
        await openPreview(wrapper);
        expect(document.querySelector('[data-slot="tooltip-content"]')?.textContent?.trim()).toBe(
            'Snippet'
        );
    });
    it('user given an open source preview when the window loses focus then sees the preview disappear', async () => {
        const wrapper = mount(WebSearchCitation, { props: { source }, attachTo: document.body });
        await openPreview(wrapper);
        expect(document.querySelector('[data-slot="tooltip-content"]')).not.toBeNull();
        window.dispatchEvent(new Event('blur'));
        await flushPromises();
        expect(document.querySelector('[data-slot="tooltip-content"]')).toBeNull();
    });
});
