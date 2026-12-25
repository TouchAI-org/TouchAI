import { closeTestDatabases } from '@tests/database/sqliteHarness';
import { createSettingsWindowFixture } from '@tests/utils/settingsWindow';
import { afterEach, describe, expect, it } from 'vitest';

let fixture: ReturnType<typeof createSettingsWindowFixture> | undefined;
afterEach(() => {
    fixture?.dispose();
    fixture = undefined;
    closeTestDatabases();
});

import { createDefaultSearchKeybindings } from '@/config/searchKeybindings';

function legacySearchKeybindings(
    overrides: Partial<ReturnType<typeof createDefaultSearchKeybindings>> = {}
) {
    const keybindings: Record<string, string | null> = {
        ...createDefaultSearchKeybindings(),
        ...overrides,
    };
    delete keybindings['search.window.keepVisibleOnBlur'];
    return keybindings;
}

describe('given the main writer owns saved search shortcuts', () => {
    it('user opens preferences with no saved shortcuts and receives persisted defaults', async () => {
        fixture = createSettingsWindowFixture();
        const store = fixture.store();
        await store.initialize();
        expect(store.settings.searchKeybindings).toEqual(createDefaultSearchKeybindings());
        expect(store.settings.searchKeybindings['search.window.maximize']).toBe('F11');
        expect(store.settings.searchKeybindings['search.settings.open']).toBe('Mod+,');
        expect(JSON.parse(fixture.values.get('search_keybindings')!)).toEqual(
            createDefaultSearchKeybindings()
        );
    });

    it('user keeps preferences usable after a default write fails and can save a later choice', async () => {
        let fail = true;
        fixture = createSettingsWindowFixture({
            query: {
                beforeQuery({ sql, params }) {
                    if (fail && sql.startsWith('insert') && params[0] === 'search_keybindings')
                        throw new Error('database locked');
                },
            },
        });
        const store = fixture.store();
        await store.initialize();
        expect(store.initialized).toBe(true);
        expect(store.settings.searchKeybindings).toEqual(createDefaultSearchKeybindings());
        expect(fixture.values.get('search_keybindings')).toBeUndefined();
        fail = false;
        await store.updateSearchKeybindings({
            ...store.settings.searchKeybindings,
            'search.input.focus': 'Mod+K',
        });
        expect(JSON.parse(fixture.values.get('search_keybindings')!)).toMatchObject({
            'search.input.focus': 'Mod+K',
        });
    });

    it('user opens legacy shortcuts and keeps their valid choice while missing defaults merge', async () => {
        fixture = createSettingsWindowFixture({
            values: {
                search_keybindings: JSON.stringify({
                    'search.history.open': 'Mod+Y',
                    'search.request.cancel': null,
                    'search.draft.clearAll': 'Mod+Backspace',
                }),
            },
        });
        const store = fixture.store();
        await store.initialize();
        const expected = { ...createDefaultSearchKeybindings(), 'search.history.open': 'Mod+Y' };
        expect(store.settings.searchKeybindings).toEqual(expected);
        expect(JSON.parse(fixture.values.get('search_keybindings')!)).toEqual(expected);
    });

    it('user upgrades legacy default focus and keep-visible shortcuts when no custom conflict exists', async () => {
        fixture = createSettingsWindowFixture({
            values: {
                search_keybindings: JSON.stringify({
                    'search.submit.queue': 'Enter',
                    'search.submit.priority': 'Mod+Enter',
                    'search.history.open': 'Mod+H',
                    'search.input.focus': 'Mod+L',
                    'search.session.new': 'Mod+N',
                    'search.session.reopenLastClosed': 'Mod+Shift+T',
                    'search.model.toggle': 'Mod+M',
                    'search.quickSearch.toggleView': 'Mod+G',
                    'search.window.pin': 'Mod+P',
                    'search.window.maximize': 'F11',
                    'search.settings.open': 'Mod+,',
                }),
            },
        });
        const store = fixture.store();
        await store.initialize();
        const expected = createDefaultSearchKeybindings();
        expect(expected['search.input.focus']).toBe('Mod+E');
        expect(expected['search.window.keepVisibleOnBlur']).toBe('Mod+L');
        expect(store.settings.searchKeybindings).toEqual(expected);
        expect(JSON.parse(fixture.values.get('search_keybindings')!)).toEqual(expected);
    });

    it('user keeps a custom Mod+E shortcut when upgrading the legacy focus default', async () => {
        fixture = createSettingsWindowFixture({
            values: {
                search_keybindings: JSON.stringify({
                    'search.input.focus': 'Mod+L',
                    'search.settings.open': 'Mod+E',
                }),
            },
        });
        const store = fixture.store();
        await store.initialize();
        expect(store.settings.searchKeybindings).toEqual({
            ...createDefaultSearchKeybindings(),
            'search.input.focus': 'Mod+L',
            'search.window.keepVisibleOnBlur': null,
            'search.settings.open': 'Mod+E',
        });
    });

    it('user keeps legacy focus when the saved global shortcut owns Mod+E', async () => {
        fixture = createSettingsWindowFixture({
            values: {
                global_shortcut: 'Mod+E',
                search_keybindings: JSON.stringify(
                    legacySearchKeybindings({ 'search.input.focus': 'Mod+L' })
                ),
            },
        });
        const store = fixture.store();
        await store.initialize();
        const expected = {
            ...createDefaultSearchKeybindings(),
            'search.input.focus': 'Mod+L',
            'search.window.keepVisibleOnBlur': null,
        };
        expect(store.settings.globalShortcut).toBe('Mod+E');
        expect(store.settings.searchKeybindings).toEqual(expected);
        expect(JSON.parse(fixture.values.get('search_keybindings')!)).toEqual(expected);

        await store.updateSearchKeybindings({
            ...store.settings.searchKeybindings,
            'search.history.open': 'Mod+Y',
        });
        expect(store.settings.searchKeybindings['search.history.open']).toBe('Mod+Y');
    });

    it('user keeps legacy focus defaults when no shortcuts are saved and global owns Mod+E', async () => {
        fixture = createSettingsWindowFixture({
            values: {
                global_shortcut: 'Mod+E',
            },
        });
        const store = fixture.store();
        await store.initialize();
        const expected = {
            ...createDefaultSearchKeybindings(),
            'search.input.focus': 'Mod+L',
            'search.window.keepVisibleOnBlur': null,
        };
        expect(store.settings.globalShortcut).toBe('Mod+E');
        expect(store.settings.searchKeybindings).toEqual(expected);
        expect(JSON.parse(fixture.values.get('search_keybindings')!)).toEqual(expected);
    });

    it('user leaves keep-visible unbound when the saved global shortcut owns Mod+L', async () => {
        fixture = createSettingsWindowFixture({
            values: {
                global_shortcut: 'Mod+L',
                search_keybindings: JSON.stringify(
                    legacySearchKeybindings({ 'search.input.focus': 'Mod+K' })
                ),
            },
        });
        const store = fixture.store();
        await store.initialize();
        const expected = {
            ...createDefaultSearchKeybindings(),
            'search.input.focus': 'Mod+K',
            'search.window.keepVisibleOnBlur': null,
        };
        expect(store.settings.globalShortcut).toBe('Mod+L');
        expect(store.settings.searchKeybindings).toEqual(expected);
        expect(JSON.parse(fixture.values.get('search_keybindings')!)).toEqual(expected);
    });

    it('user preserves a saved settings shortcut when it already owns Mod+L', async () => {
        fixture = createSettingsWindowFixture({
            values: {
                search_keybindings: JSON.stringify(
                    legacySearchKeybindings({
                        'search.input.focus': 'Mod+K',
                        'search.settings.open': 'Mod+L',
                    })
                ),
            },
        });
        const store = fixture.store();
        await store.initialize();
        const expected = {
            ...createDefaultSearchKeybindings(),
            'search.input.focus': 'Mod+K',
            'search.window.keepVisibleOnBlur': null,
            'search.settings.open': 'Mod+L',
        };
        expect(store.settings.searchKeybindings).toEqual(expected);
        expect(JSON.parse(fixture.values.get('search_keybindings')!)).toEqual(expected);
    });

    it('user preserves a saved maximize shortcut when it already owns Mod+L', async () => {
        fixture = createSettingsWindowFixture({
            values: {
                search_keybindings: JSON.stringify(
                    legacySearchKeybindings({
                        'search.input.focus': 'Mod+K',
                        'search.window.maximize': 'Mod+L',
                    })
                ),
            },
        });
        const store = fixture.store();
        await store.initialize();
        const expected = {
            ...createDefaultSearchKeybindings(),
            'search.input.focus': 'Mod+K',
            'search.window.keepVisibleOnBlur': null,
            'search.window.maximize': 'Mod+L',
        };
        expect(store.settings.searchKeybindings).toEqual(expected);
        expect(JSON.parse(fixture.values.get('search_keybindings')!)).toEqual(expected);
    });

    it('user keeps a deliberate Mod+L focus shortcut after saving the new keybinding shape', async () => {
        const custom = {
            ...createDefaultSearchKeybindings(),
            'search.input.focus': 'Mod+L',
            'search.window.keepVisibleOnBlur': null,
        };
        fixture = createSettingsWindowFixture({
            values: {
                search_keybindings: JSON.stringify(custom),
            },
        });
        const store = fixture.store();
        await store.initialize();
        expect(store.settings.searchKeybindings).toEqual(custom);
    });

    it('user changes a shortcut and receives the same committed value in preferences and storage', async () => {
        fixture = createSettingsWindowFixture();
        const store = fixture.store();
        await store.initialize();
        const next = { ...createDefaultSearchKeybindings(), 'search.input.focus': 'Mod+K' };
        await store.updateSearchKeybindings(next);
        expect(store.settings.searchKeybindings).toEqual(next);
        expect(JSON.parse(fixture.values.get('search_keybindings')!)).toEqual(next);
    });
});
