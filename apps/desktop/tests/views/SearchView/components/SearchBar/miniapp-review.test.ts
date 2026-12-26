import { closeTestDatabases } from '@tests/database/sqliteHarness';
import { createTestSearchHost } from '@tests/utils/searchHost';
import { createSettingsWindowFixture } from '@tests/utils/settingsWindow';
import { installSkillCommands } from '@tests/utils/skills';
import { mockTauriCommand } from '@tests/utils/tauri';
import { EditorContent } from '@tiptap/vue-3';
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, expect, it } from 'vitest';

import { searchApiKey } from '@/app/api/search/queries';
import SearchBar from '@/views/SearchView/components/SearchBar/index.vue';

let preferences: ReturnType<typeof createSettingsWindowFixture>;
afterEach(() => {
    preferences?.dispose();
    closeTestDatabases();
});

it('user given selected launch input when review disables and restores the editor then retains the same input version until editing', async () => {
    preferences = createSettingsWindowFixture();
    await preferences.initialize();
    installSkillCommands();
    mockTauriCommand('database_query', { rows: [], rowsAffected: 0, lastInsertId: null });
    const wrapper = mount(SearchBar, {
        props: { queryText: 'selected input', startDragging: async () => {} },
        global: {
            plugins: [preferences.pinia],
            provide: {
                ...preferences.viewOptions.global.provide,
                [searchApiKey as symbol]: createTestSearchHost().api,
            },
        },
    });
    try {
        await flushPromises();
        const editor = wrapper.getComponent(EditorContent).props('editor')!;
        editor.commands.setTextSelection({ from: 1, to: 9 });
        const selection = wrapper.vm.captureSearchActivationInput();
        const versions = wrapper.emitted('activationInputChange')?.slice() ?? [];
        expect(selection).toEqual({ text: 'selected', files: [] });
        await wrapper.setProps({ disabled: true });
        expect(wrapper.get('.ProseMirror').attributes('contenteditable')).toBe('false');
        expect(wrapper.vm.captureSearchActivationInput()).toEqual(selection);
        expect(wrapper.emitted('activationInputChange')).toEqual(versions);
        await wrapper.setProps({ disabled: false });
        expect(wrapper.get('.ProseMirror').attributes('contenteditable')).toBe('true');
        expect(wrapper.emitted('activationInputChange')).toEqual(versions);
        editor.commands.insertContent('replacement');
        expect(wrapper.emitted('activationInputChange')!.length).toBeGreaterThan(versions.length);
        expect(wrapper.get('.ProseMirror').text()).toContain('replacement');
    } finally {
        wrapper.unmount();
    }
});
