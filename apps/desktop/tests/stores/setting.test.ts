import { createSettingsPanelFixture } from '@tests/utils/settingsPanel';
import { afterEach, describe, expect, it } from 'vitest';
import { ref } from 'vue';

import {
    applyGeneralSettingValue,
    applyPersistedGeneralSettingValue,
    cloneGeneralSettingsSnapshot,
    createDefaultGeneralSettings,
    getGeneralSettingDefinition,
    getGeneralSettingEventValue,
    serializeGeneralSetting,
    SettingsErrorCode,
} from '@/app/api/settings/preferences';
import { createGeneralSettingsComputedRefs } from '@/stores/settingBindings';

let fixture: Awaited<ReturnType<typeof createSettingsPanelFixture>> | undefined;
afterEach(async () => {
    await fixture?.dispose();
    fixture = undefined;
});

describe('given ordinary preferences have public normalization and projection contracts', () => {
    it.each([
        [null, 15],
        ['', 15],
        ['18px', 15],
        ['Infinity', 15],
        ['11', 12],
        ['18', 18],
        ['19.6', 20],
        ['32', 24],
    ] as const)(
        'user reopens a chat with saved font size %s and reads at %i pixels',
        (raw, size) => {
            const settings = createDefaultGeneralSettings();
            applyPersistedGeneralSettingValue(settings, 'conversation_font_size', raw);
            expect(cloneGeneralSettingsSnapshot(settings).conversationFontSize).toBe(size);
            expect(getGeneralSettingEventValue(settings, 'conversation_font_size')).toBe(size);
        }
    );

    it('user sees both windows roll back a failed font size save and can retry successfully', async () => {
        let rejectSave = true;
        fixture = await createSettingsPanelFixture({
            values: { conversation_font_size: '17' },
            query: {
                beforeQuery({ sql, params }) {
                    if (
                        rejectSave &&
                        sql.startsWith('insert') &&
                        params[0] === 'conversation_font_size'
                    ) {
                        throw new Error('Storage unavailable');
                    }
                },
            },
        });
        await expect(fixture.preferences.updateConversationFontSize(21)).rejects.toMatchObject({
            code: SettingsErrorCode.PersistenceFailed,
        });
        expect(fixture.saved('conversation_font_size')).toBe('17');
        expect(fixture.preferences.conversationFontSize).toBe(17);
        expect(fixture.client.settings.getSnapshot().conversationFontSize).toBe(17);
        expect(fixture.window.settings.getSnapshot().conversationFontSize).toBe(17);

        rejectSave = false;
        await fixture.preferences.updateConversationFontSize(21);
        expect(fixture.saved('conversation_font_size')).toBe('21');
        expect(fixture.preferences.conversationFontSize).toBe(21);
        expect(fixture.client.settings.getSnapshot().conversationFontSize).toBe(21);
        expect(fixture.window.settings.getSnapshot().conversationFontSize).toBe(21);
    });

    it.each([
        [null, 880],
        ['', 880],
        ['broken', 880],
        ['Infinity', 880],
        ['602', 640],
        ['1198', 1200],
        ['2800', 2400],
    ] as const)(
        'user loads a saved width of %s and gets a reading limit of %i pixels',
        (raw, width) => {
            const settings = createDefaultGeneralSettings();
            applyPersistedGeneralSettingValue(settings, 'conversation_content_width', raw);
            expect(settings.conversationContentWidth).toBe(width);
            expect(cloneGeneralSettingsSnapshot(settings).conversationContentWidth).toBe(width);
        }
    );

    it('user changes the reading width and another window receives the normalized saved preference', async () => {
        fixture = await createSettingsPanelFixture({
            values: { language: 'en-US', conversation_content_width: '1600' },
        });
        expect(fixture.preferences.conversationContentWidth).toBe(1600);
        await fixture.preferences.updateConversationContentWidth(1198);
        expect(fixture.saved('conversation_content_width')).toBe('1200');
        expect(fixture.client.settings.getSnapshot().conversationContentWidth).toBe(1200);
        expect(fixture.window.settings.getSnapshot().conversationContentWidth).toBe(1200);
        expect(fixture.preferences.conversationContentWidth).toBe(1200);
    });

    it('user changes the default permission mode and another window receives it in its snapshot', async () => {
        fixture = await createSettingsPanelFixture({
            values: { language: 'en-US', default_permission_mode: 'full-access' },
        });

        expect(fixture.client.settings.getSnapshot().defaultPermissionMode).toBe('full-access');
        await fixture.preferences.updateDefaultPermissionMode('accept-edits');

        expect(fixture.saved('default_permission_mode')).toBe('accept-edits');
        expect(fixture.client.settings.getSnapshot().defaultPermissionMode).toBe('accept-edits');
        expect(fixture.window.settings.getSnapshot().defaultPermissionMode).toBe('accept-edits');
    });

    it('user stars models and other windows receive the same favorites after saving', async () => {
        fixture = await createSettingsPanelFixture({
            values: { language: 'en-US', favorite_model_ids: '[10,10,-2,"invalid"]' },
        });
        expect(fixture.client.settings.getSnapshot().favoriteModelIds).toEqual([10]);
        await fixture.preferences.updateFavoriteModelIds([10, 20]);
        expect(fixture.saved('favorite_model_ids')).toBe('[10,20]');
        expect(fixture.window.settings.getSnapshot().favoriteModelIds).toEqual([10, 20]);
    });

    it('user opens preferences without receiving browser or search business configuration', () => {
        const settings = createDefaultGeneralSettings();
        expect(settings).not.toHaveProperty('browserSettings');
        expect(settings).not.toHaveProperty('searchSettings');
        expect(getGeneralSettingDefinition('browser_settings' as never)).toBeNull();
        expect(getGeneralSettingDefinition('search_settings' as never)).toBeNull();
    });

    it('user applies scalar choices and sees their compatible serialized and event values', () => {
        const settings = createDefaultGeneralSettings();
        applyGeneralSettingValue(settings, 'start_on_boot', 'true');
        expect(settings.startOnBoot).toBe(true);
        expect(serializeGeneralSetting(settings, 'start_on_boot')).toBe('true');
        expect(getGeneralSettingEventValue(settings, 'start_on_boot')).toBe(true);
        applyGeneralSettingValue(settings, 'search_window_size_preset', 'large');
        expect(settings.searchWindowSizePreset).toBe('large');
        expect(settings.searchWindowDefaultSize).toMatchObject({ width: 938 });
    });

    it('user reopens invalid saved scalar choices and receives the existing defaults', () => {
        const settings = createDefaultGeneralSettings();
        applyPersistedGeneralSettingValue(settings, 'output_scroll_behavior', 'invalid');
        applyPersistedGeneralSettingValue(settings, 'search_window_size_preset', 'invalid');
        applyPersistedGeneralSettingValue(settings, 'app_update_auto_check', 'false');
        expect(settings.outputScrollBehavior).toBe('auto');
        expect(settings.searchWindowSizePreset).toBe('normal');
        expect(settings.searchWindowDefaultSize).toMatchObject({ width: 750 });
        expect(settings.appUpdateAutoCheck).toBe(false);
    });

    it('user edits a cloned projection without changing another view nested preferences', () => {
        const settings = createDefaultGeneralSettings();
        const clone = cloneGeneralSettingsSnapshot(settings);
        clone.searchKeybindings['search.history.open'] = 'Mod+J';
        clone.searchWindowDefaultSize.width = 900;
        expect(settings.searchKeybindings['search.history.open']).not.toBe('Mod+J');
        expect(settings.searchWindowDefaultSize.width).toBe(750);
    });

    it('user changes the projected shortcut and a computed control reflects that choice', () => {
        const settings = ref(createDefaultGeneralSettings());
        const controls = createGeneralSettingsComputedRefs(settings);
        expect(controls.globalShortcut.value).toBe('Alt+Space');
        settings.value.globalShortcut = 'Ctrl+Space';
        expect(controls.globalShortcut.value).toBe('Ctrl+Space');
    });

    it('user changes preferences through store commands and production main commits normalized values', async () => {
        fixture = await createSettingsPanelFixture({ values: { language: 'en-US' } });
        await fixture.preferences.updateAnimationSpeed('faster');
        await fixture.preferences.updateStartMinimized(false);
        await fixture.preferences.updateOutputScrollBehavior('stay_position');
        await fixture.preferences.updateSearchWindowSizePreset('large');
        expect(fixture.saved('animation_speed')).toBe('faster');
        expect(fixture.saved('start_minimized')).toBe('false');
        expect(fixture.saved('output_scroll_behavior')).toBe('stay_position');
        expect(fixture.saved('search_window_size_preset')).toBe('large');
        expect(fixture.client.settings.getSnapshot()).toMatchObject({
            animationSpeed: 'faster',
            startMinimized: false,
            outputScrollBehavior: 'stay_position',
            searchWindowDefaultSize: { width: 938 },
        });
    });

    it('user changes language through a client and another window observes the committed preference', async () => {
        fixture = await createSettingsPanelFixture({ values: { language: 'zh-CN' } });
        await fixture.preferences.updateLanguage('en-US');
        expect(fixture.saved('language')).toBe('en-US');
        expect(fixture.window.settings.getSnapshot().language).toBe('en-US');
        expect(fixture.preferences.language).toBe('en-US');
    });
});
