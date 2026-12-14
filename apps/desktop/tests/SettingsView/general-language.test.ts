import { createSettingsPanelFixture, openSettingsSelect } from '@tests/utils/settingsPanel';
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { setLocale, tt } from '@/i18n';
import GeneralSection from '@/views/SettingsView/components/General/index.vue';
import { searchSettings } from '@/views/SettingsView/settingsSearch';

let fixture: Awaited<ReturnType<typeof createSettingsPanelFixture>>;
const wrappers: VueWrapper[] = [];
beforeEach(async () => {
    fixture = await createSettingsPanelFixture({ values: { language: 'en-US' } });
});
afterEach(async () => {
    for (const wrapper of wrappers.splice(0)) wrapper.unmount();
    await fixture.dispose();
    document.body.innerHTML = '';
    setLocale('zh-CN');
});

describe('user opens general settings', () => {
    it('user finds the font size in either language and commits a typed value to the open chat', async () => {
        setLocale('en-US');
        const wrapper = mount(GeneralSection, fixture.viewOptions);
        wrappers.push(wrapper);
        await flushPromises();
        for (const query of ['会话字号', 'Conversation font size']) {
            expect(searchSettings(query)[0]?.targetId).toBe('conversation-font-size');
        }
        const row = wrapper.get('[data-settings-search-target="conversation-font-size"]');
        expect(row.get('label').text()).toBe('Conversation font size');
        const size = row.get<HTMLInputElement>('input[role="spinbutton"]');
        expect(row.get('label').attributes('for')).toBe(size.element.id);
        expect(size.element.value).toBe('15');
        await size.setValue('1');
        expect(fixture.preferences.conversationFontSize).toBe(15);
        await size.setValue('19');
        await size.trigger('keydown', { key: 'Enter' });
        await flushPromises();
        expect(size.element.value).toBe('19');
        expect(fixture.saved('conversation_font_size')).toBe('19');
        expect(fixture.window.settings.getSnapshot().conversationFontSize).toBe(19);
        await size.setValue('');
        await size.trigger('blur');
        await flushPromises();
        expect(size.element.value).toBe('19');
        expect(fixture.saved('conversation_font_size')).toBe('19');
    });

    it('user steps through sizes with the keyboard and cannot exceed the supported range', async () => {
        const wrapper = mount(GeneralSection, fixture.viewOptions);
        wrappers.push(wrapper);
        await flushPromises();
        const row = wrapper.get('[data-settings-search-target="conversation-font-size"]');
        const size = row.get<HTMLInputElement>('input[role="spinbutton"]');
        await size.trigger('keydown', { key: 'ArrowUp' });
        await flushPromises();
        expect(size.element.value).toBe('16');
        await size.trigger('keydown', { key: 'ArrowDown' });
        await flushPromises();
        expect(size.element.value).toBe('15');
        await size.setValue('99');
        await size.trigger('blur');
        await flushPromises();
        expect(fixture.saved('conversation_font_size')).toBe('24');
        expect(row.get('button[aria-label="Increase"]').attributes('disabled')).toBeDefined();
        await size.setValue('8');
        await size.trigger('blur');
        await flushPromises();
        expect(fixture.saved('conversation_font_size')).toBe('12');
        expect(row.get('button[aria-label="Decrease"]').attributes('disabled')).toBeDefined();
    });

    it('user changes the default permissions with keyboard and saves the shared setting', async () => {
        setLocale('en-US');

        const wrapper = mount(GeneralSection, fixture.viewOptions);
        wrappers.push(wrapper);
        await flushPromises();

        const trigger = wrapper.get(
            '[data-settings-search-target="default-permission-mode"] button'
        );
        expect(trigger.attributes('id')).toBe('settings-default-permission-mode');
        await trigger.trigger('keydown', { key: 'ArrowDown' });
        await flushPromises();
        const options = document.querySelector<HTMLElement>('[data-permission-mode-options]');
        expect(options).not.toBeNull();
        expect((document.activeElement as HTMLElement).dataset.permissionMode).toBe('ask');
        await (document.activeElement as HTMLElement).dispatchEvent(
            new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true })
        );
        await flushPromises();
        expect((document.activeElement as HTMLElement).dataset.permissionMode).toBe('accept-edits');
        await (document.activeElement as HTMLElement).dispatchEvent(
            new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })
        );
        await flushPromises();

        expect(fixture.preferences.defaultPermissionMode).toBe('accept-edits');
        expect(fixture.saved('default_permission_mode')).toBe('accept-edits');
    });

    it('user manages foreground access from general permissions and persists the change', async () => {
        setLocale('en-US');

        const wrapper = mount(GeneralSection, fixture.viewOptions);
        wrappers.push(wrapper);
        await flushPromises();

        const toggle = wrapper.get('[data-testid="computer-use-foreground-toggle"]');
        expect(toggle.attributes('aria-checked')).toBe('true');
        await toggle.trigger('click');
        await flushPromises();

        expect((await fixture.client.computer.loadSettings()).allowForeground).toBe(false);
    });

    it('user sees the shortcut capture prompt from source text', () => {
        setLocale('en-US');

        expect(tt('请按下快捷键...')).toBe('Press a shortcut...');
    });

    it('user sees general settings copy and option labels in English without DOM localization', async () => {
        setLocale('en-US');

        const wrapper = mount(GeneralSection, fixture.viewOptions);
        wrappers.push(wrapper);

        await flushPromises();

        expect(wrapper.text()).toContain('General');
        expect(wrapper.text()).toContain('Startup and window');
        expect(wrapper.text()).not.toContain(
            'Control startup behavior and the default search window size'
        );
        expect(wrapper.text()).toContain('Start on boot');
        expect(wrapper.text()).toContain('Start minimized');
        expect(wrapper.text()).toContain('Window size');
        expect(wrapper.text()).toContain('Conversation experience');
        expect(wrapper.text()).toContain('Conversation scrolling');
        const scrollSelect = wrapper.get(
            '[data-settings-search-target="output-scroll"] [role="combobox"]'
        );
        expect(scrollSelect.text()).toBe('Auto');
        const options = await openSettingsSelect(scrollSelect);
        expect(options[0]?.text()).toContain(
            'Follow the work, then return to the prompt as the answer begins'
        );
        expect(options.map((option) => option.text()).join(' ')).toContain(
            'Automatically scroll to the latest content while output streams'
        );
        expect(wrapper.text()).toContain('Language');
        expect(wrapper.text()).not.toContain('Controls the display language used by TouchAI');
        expect(wrapper.text()).toContain('Interface language');
        expect(wrapper.text()).not.toContain('Activation shortcut');
        expect(wrapper.text()).not.toContain('Set the global shortcut used to open TouchAI.');
        expect(wrapper.text()).not.toContain('Toggle window maximize');
        expect(wrapper.text()).not.toContain('Toggle the search window maximized state.');
        expect(wrapper.text()).not.toContain('常规设置');
        expect(wrapper.text()).not.toContain('滚动体验');
    });
});
