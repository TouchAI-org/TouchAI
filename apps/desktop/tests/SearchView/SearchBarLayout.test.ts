import { createTestSearchHost } from '@tests/utils/searchHost';
import { mockTauriCommand } from '@tests/utils/tauri';
import { EditorContent } from '@tiptap/vue-3';
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { createPinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { searchApiKey } from '@/app/api/search/queries';
import { setLocale } from '@/i18n';
import SearchBar from '@/views/SearchView/components/SearchBar/index.vue';
import { insertModelTag } from '@/views/SearchView/components/SearchBar/tags/model';

enableAutoUnmount(afterEach);
const rangeDescriptors = ['getClientRects', 'getBoundingClientRect'].map((name) => ({
    name,
    descriptor: Object.getOwnPropertyDescriptor(Range.prototype, name),
}));

describe('given the main input displays a draft', () => {
    beforeEach(() => {
        setLocale('en-US');
        mockTauriCommand('database_query', { rows: [], rowsAffected: 0, lastInsertId: null });
        Object.defineProperties(Range.prototype, {
            getClientRects: { configurable: true, value: () => [] },
            getBoundingClientRect: { configurable: true, value: () => new DOMRect() },
        });
    });
    afterEach(async () => {
        setLocale('en-US');
        await new Promise(requestAnimationFrame);
        for (const { name, descriptor } of rangeDescriptors) {
            if (descriptor) Object.defineProperty(Range.prototype, name, descriptor);
            else Reflect.deleteProperty(Range.prototype, name);
        }
    });

    async function mountSearchBar() {
        const wrapper = mount(SearchBar, {
            props: {
                startDragging: vi.fn().mockResolvedValue(undefined),
                queryText: 'Draft',
            },
            global: {
                plugins: [createPinia()],
                provide: { [searchApiKey as symbol]: createTestSearchHost().api },
            },
        });
        await flushPromises();
        return wrapper;
    }

    it('user given the TouchAI logo when editing or clearing a draft then sees no surround and can still open the picker', async () => {
        const wrapper = await mountSearchBar();
        const logoButton = wrapper.get('.logo-container button');

        for (const queryText of ['', 'Draft', '']) {
            await wrapper.setProps({ queryText });
            const logo = logoButton.get('img[alt="TouchAI"]');
            expect(logo.classes()).not.toContain('hairline');
            expect(logoButton.find('[data-slot="logo-surround"]').exists()).toBe(false);
        }
        await logoButton.trigger('click');
        expect(wrapper.emitted('requestToggleModelDropdown')).toHaveLength(1);
    });

    it('user opens a single-line draft and sees it vertically centred in the window', async () => {
        const wrapper = await mountSearchBar();
        const searchBar = wrapper.get('[data-testid="search-bar"]');

        expect(wrapper.get('.ProseMirror').text()).toBe('Draft');
        expect(searchBar.classes()).toContain('items-center');
        expect(searchBar.classes()).not.toContain('items-start');
    });

    it('user clicks the model tag and sees the model picker request', async () => {
        const wrapper = await mountSearchBar();
        const editor = wrapper.getComponent(EditorContent).props('editor');
        insertModelTag(editor, { modelId: 'gpt-5', modelName: 'GPT-5', providerId: 7 });
        await flushPromises();

        await wrapper.get('[data-model-tag]').trigger('click');

        expect(wrapper.emitted('requestToggleModelDropdown')).toHaveLength(1);
    });

    it('user opens the composer and sees no secondary toolbar panel', async () => {
        const wrapper = await mountSearchBar();

        expect(wrapper.find('[data-testid="search-toolbar"]').exists()).toBe(false);
        expect(wrapper.find('[data-testid="search-toolbar-handle"]').exists()).toBe(false);
    });

    it('user given an empty input when changing language and entering a conversation then sees the matching prompt', async () => {
        const wrapper = await mountSearchBar();
        await wrapper.setProps({ queryText: '' });
        const placeholder = () => wrapper.get('.ProseMirror p').attributes('data-placeholder');
        expect(placeholder()).toBe('Search files or ask AI…');

        setLocale('zh-CN');
        await flushPromises();
        expect(placeholder()).toBe('搜索文件，或向 AI 提问…');

        await wrapper.setProps({ conversation: true });
        expect(placeholder()).toBe('继续对话…');

        await wrapper.setProps({ stopRequestConfirmationActive: true });
        expect(placeholder()).toBe('再按一次 ESC 停止请求');
        await wrapper.setProps({ stopRequestConfirmationActive: false });
        expect(placeholder()).toBe('继续对话…');

        setLocale('en-US');
        await flushPromises();
        expect(placeholder()).toBe('Continue the conversation…');
        await wrapper.setProps({ stopRequestConfirmationActive: true });
        expect(placeholder()).toBe('Press Esc again to stop the request');
        await wrapper.setProps({ stopRequestConfirmationActive: false });
        await wrapper.setProps({ queryText: 'Keep this draft', conversation: false });
        expect(wrapper.get('.ProseMirror').text()).toBe('Keep this draft');
        await wrapper.setProps({ queryText: '' });
        expect(placeholder()).toBe('Search files or ask AI…');
    });

    it('user opens the input and sees a content-sized row instead of a full-height panel', async () => {
        const wrapper = await mountSearchBar();
        const searchBar = wrapper.get('[data-testid="search-bar"]');

        expect(searchBar.classes()).not.toContain('h-full');
        expect(searchBar.classes()).toContain('min-h-15');
    });

    it('user restores a multiline draft and sees the input row align to its top', async () => {
        const wrapper = await mountSearchBar();
        wrapper.vm.restoreInputHistorySnapshot({
            text: 'First line\nSecond line',
            attachments: [],
        });
        await flushPromises();
        const searchBar = wrapper.get('[data-testid="search-bar"]');

        expect(wrapper.findAll('.ProseMirror p')).toHaveLength(2);
        expect(searchBar.classes()).toContain('items-start');
        expect(searchBar.classes()).not.toContain('items-center');
    });
});
