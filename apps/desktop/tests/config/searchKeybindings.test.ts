import { afterEach, describe, expect, it } from 'vitest';

import {
    createDefaultSearchKeybindings,
    getSearchKeybindingDefinition,
    normalizeSearchKeybindings,
    SEARCH_KEYBINDING_ACTION_IDS,
    SEARCH_KEYBINDING_DEFINITIONS,
    type SearchKeybindingActionId,
} from '@/config/searchKeybindings';

const originalPlatform = navigator.platform;

function setPlatform(platform: string) {
    Object.defineProperty(window.navigator, 'platform', {
        configurable: true,
        value: platform,
    });
}

describe('user changes the search shortcuts', () => {
    afterEach(() => {
        setPlatform(originalPlatform);
    });

    it('user keeps action ids and definitions in sync', () => {
        expect(SEARCH_KEYBINDING_DEFINITIONS.map((definition) => definition.id)).toEqual(
            SEARCH_KEYBINDING_ACTION_IDS
        );
    });

    it('user gets definitions for known actions and rejects unknown actions', () => {
        expect(getSearchKeybindingDefinition('search.window.maximize')).toMatchObject({
            id: 'search.window.maximize',
            defaultShortcut: 'F11',
            allowModifierlessFunctionShortcut: true,
        });

        expect(() =>
            getSearchKeybindingDefinition('search.request.cancel' as SearchKeybindingActionId)
        ).toThrow('Unknown search keybinding action: search.request.cancel');
    });

    it('user creates the default keybinding map from definitions', () => {
        const defaults = createDefaultSearchKeybindings();

        expect(defaults).toEqual({
            'search.submit.queue': 'Enter',
            'search.submit.priority': 'Mod+Enter',
            'search.history.open': 'Mod+H',
            'search.input.focus': 'Mod+E',
            'search.toolbar.toggle': 'Mod+J',
            'search.session.new': 'Mod+N',
            'search.session.reopenLastClosed': 'Mod+Shift+T',
            'search.model.toggle': 'Mod+M',
            'search.quickSearch.toggleView': 'Mod+G',
            'search.window.pin': 'Mod+P',
            'search.window.keepVisibleOnBlur': 'Mod+L',
            'search.window.maximize': 'F11',
            'search.settings.open': 'Mod+,',
        });
    });

    it('user can swap the submit shortcuts but cannot bind them to another key', () => {
        expect(
            normalizeSearchKeybindings({
                'search.submit.queue': 'Mod+Enter',
                'search.submit.priority': 'Enter',
            })
        ).toEqual({
            ...createDefaultSearchKeybindings(),
            'search.submit.queue': 'Mod+Enter',
            'search.submit.priority': 'Enter',
        });

        expect(
            normalizeSearchKeybindings({
                'search.submit.queue': 'Mod+Q',
                'search.submit.priority': 'Shift+Enter',
            })
        ).toEqual(createDefaultSearchKeybindings());
    });

    it('user cannot bind ordinary actions to the Enter submit gestures', () => {
        const normalized = normalizeSearchKeybindings({
            'search.history.open': 'Enter',
            'search.input.focus': 'Mod+Enter',
        });

        expect(normalized['search.history.open']).toBe('Mod+H');
        expect(normalized['search.input.focus']).toBe('Mod+E');
    });

    it('user normalizes persisted shortcuts and preserves disabled actions', () => {
        expect(
            normalizeSearchKeybindings({
                'search.history.open': ' ctrl + shift + h ',
                'search.input.focus': null,
                'search.session.new': '   ',
                'search.session.reopenLastClosed': 'Mod+Up',
                'search.model.toggle': 'Ctrl+Backspace',
                'search.window.maximize': 'f02',
                'search.settings.open': 'ctrl + ,',
                unknown: 'Alt+U',
            })
        ).toEqual({
            ...createDefaultSearchKeybindings(),
            'search.history.open': 'Mod+Shift+H',
            'search.input.focus': null,
            'search.window.maximize': 'F2',
            'search.settings.open': 'Mod+,',
        });
    });

    it('user rejects persisted shortcuts that bypass capture policy', () => {
        expect(
            normalizeSearchKeybindings({
                'search.history.open': 'H',
                'search.input.focus': 'L',
                'search.model.toggle': 'Shift+M',
                'search.window.maximize': 'F12',
            })
        ).toEqual({
            ...createDefaultSearchKeybindings(),
            'search.window.maximize': 'F12',
        });
    });

    it('user rejects persisted macOS system-reserved shortcuts', () => {
        setPlatform('MacIntel');

        expect(
            normalizeSearchKeybindings({
                'search.history.open': 'Cmd+Space',
                'search.input.focus': 'Ctrl+Space',
                'search.window.maximize': 'F12',
            })
        ).toEqual({
            ...createDefaultSearchKeybindings(),
            'search.window.maximize': 'F12',
        });
    });

    it('user rejects persisted shortcut duplicates while preserving disabled actions', () => {
        expect(
            normalizeSearchKeybindings({
                'search.history.open': 'Ctrl+Y',
                'search.input.focus': 'Ctrl+Y',
                'search.session.new': null,
                'search.model.toggle': 'Ctrl+N',
            })
        ).toEqual({
            ...createDefaultSearchKeybindings(),
            'search.history.open': 'Mod+Y',
            'search.session.new': null,
            'search.model.toggle': 'Mod+N',
        });
    });

    it('user does not let duplicate fallback defaults steal later persisted shortcuts', () => {
        expect(
            normalizeSearchKeybindings({
                'search.history.open': 'Ctrl+Y',
                'search.input.focus': 'Ctrl+Y',
                'search.settings.open': 'Ctrl+L',
            })
        ).toEqual({
            ...createDefaultSearchKeybindings(),
            'search.history.open': 'Mod+Y',
            'search.window.keepVisibleOnBlur': null,
            'search.settings.open': 'Mod+L',
        });
    });

    it('user preserves persisted shortcuts when they conflict with newly added defaults', () => {
        expect(
            normalizeSearchKeybindings({
                'search.window.pin': 'Mod+G',
            })
        ).toEqual({
            ...createDefaultSearchKeybindings(),
            'search.quickSearch.toggleView': null,
            'search.window.pin': 'Mod+G',
        });
    });

    it('user keeps normalized key order stable for persistence', () => {
        expect(
            Object.keys(
                normalizeSearchKeybindings({
                    'search.window.pin': 'Mod+G',
                })
            )
        ).toEqual(SEARCH_KEYBINDING_ACTION_IDS);
    });

    it('user falls back to defaults for invalid persisted payloads', () => {
        const defaults = createDefaultSearchKeybindings();

        expect(normalizeSearchKeybindings(null)).toEqual(defaults);
        expect(normalizeSearchKeybindings(undefined)).toEqual(defaults);
        expect(normalizeSearchKeybindings('Mod+H')).toEqual(defaults);
        expect(normalizeSearchKeybindings(['Mod+H'])).toEqual(defaults);
        expect(
            normalizeSearchKeybindings({
                'search.history.open': 42,
                'search.input.focus': false,
                'search.model.toggle': 'Ctrl+DefinitelyNotAKey',
                'search.window.pin': 'Ctrl+DefinitelyNotAKey+P',
                'search.window.maximize': 'F13',
                'search.settings.open': 'Ctrl+@',
            })
        ).toEqual(defaults);
    });
});
