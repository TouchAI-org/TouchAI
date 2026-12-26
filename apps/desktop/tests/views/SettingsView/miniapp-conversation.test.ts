import { installTestMiniapps } from '@tests/utils/miniappHost';
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import CustomSelect from '@/components/CustomSelect.vue';
import { setLocale } from '@/i18n';
import { miniappManagement } from '@/modules/miniapps/management.io';
import EntryInspector from '@/views/SettingsView/components/Miniapps/EntryInspector.vue';

import { installationFixture, revision } from '../../fixtures/miniapps/fixtures';
import { miniappDatabase } from '../../utils/miniappDatabase';
import { mockTauriCommand } from '../../utils/tauri';

installTestMiniapps();

enableAutoUnmount(afterEach);
let database: ReturnType<typeof miniappDatabase>;
beforeEach(() => {
    setLocale('en-US');
    database = miniappDatabase();
});
afterEach(() => {
    database.close();
    setLocale('zh-CN');
});

async function inspector() {
    const fixture = installationFixture();
    const app = {
        ...fixture,
        record: {
            ...fixture.record,
            enabled: true,
            grants: { revision, permissions: ['storage:instance'] },
        },
    };
    mockTauriCommand('miniapp_list_installed', { apps: [app], diagnostics: [], truncated: false });
    const installed = (await miniappManagement.list()).apps[0]!;
    const entry = installed.package.manifest.contributes.entries[0]!;
    const wrapper = mount(EntryInspector, {
        props: { item: installed.package, entryId: entry.id, installedApp: installed },
    });
    wrapper.findAllComponents(CustomSelect)[0]!.vm.$emit('update:modelValue', 'conversation_app');
    await wrapper.get('[aria-label="Arguments (JSON)"]').setValue('{"principal":100}');
    mockTauriCommand('miniapp_prepare_entry', {
        digest: revision,
        entry: 'conversation.html',
        html: '<main>Loan</main>',
        parameters: { principal: 100, termMonths: 12, currency: 'CNY' },
        fixedKeys: [],
    });
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    return wrapper;
}

describe('given a validated conversation application in Settings', () => {
    it('user when selecting a conversation retains validated parameters and can insert immediately', async () => {
        database.exec(
            "INSERT INTO sessions(id,session_id,title,model) VALUES(1,'saved-session','Saved session','test')"
        );
        const wrapper = await inspector();
        expect(wrapper.text()).toContain('Parameters valid');
        await wrapper
            .findAll('button')
            .find((button) => button.text() === 'Choose conversation')!
            .trigger('click');
        await flushPromises();
        wrapper.findAllComponents(CustomSelect)[1]!.vm.$emit('update:modelValue', '1');
        await flushPromises();
        expect(wrapper.text()).toContain('Parameters valid');
        expect(
            wrapper.get('[data-testid="miniapp-insert-conversation"]').attributes('disabled')
        ).toBeUndefined();
    });
    it('user when no conversation exists sees an explicit empty state and can refresh it', async () => {
        const wrapper = await inspector();
        await wrapper
            .findAll('button')
            .find((button) => button.text() === 'Choose conversation')!
            .trigger('click');
        await flushPromises();
        expect(wrapper.text()).toContain('No conversations');
        database.exec(
            "INSERT INTO sessions(id,session_id,title,model) VALUES(1,'saved-session','Saved session','test')"
        );
        await wrapper
            .findAll('button')
            .find((button) => button.text() === 'Choose conversation')!
            .trigger('click');
        await flushPromises();
        expect(wrapper.text()).not.toContain('No conversations');
        expect(wrapper.findAllComponents(CustomSelect)).toHaveLength(2);
    });
});
