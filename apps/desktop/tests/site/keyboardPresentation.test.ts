import { describe, expect, it } from 'vitest';

import { renderKeyGroup } from '../../../site/src/components/ui/keyboard';

function readKeys(markup: string) {
    const container = document.createElement('div');
    container.innerHTML = markup;
    return {
        container,
        keys: Array.from(container.querySelectorAll('kbd[data-slot="kbd"]')),
    };
}

describe('user reads a website shortcut', () => {
    it('user sees each Windows key as a keyboard hint when reading a shortcut', () => {
        const { keys } = readKeys(renderKeyGroup(['Ctrl', 'Alt', 'Space']));

        expect(keys.map((key) => key.textContent)).toEqual(['Ctrl', 'Alt', 'Space']);
        expect(keys.every((key) => key.tagName === 'KBD')).toBe(true);
    });

    it('user sees Command and Option when reading the same shortcut on a Mac', () => {
        const { keys } = readKeys(renderKeyGroup(['Ctrl', 'Alt', 'Space'], true));

        expect(keys.map((key) => key.textContent)).toEqual(['⌘', '⌥', 'Space']);
    });

    it('user sees no empty hint when a shortcut has no keys', () => {
        expect(renderKeyGroup([])).toBe('');
    });

    it('user sees an unusual key label as text rather than active HTML', () => {
        const label = '<img src=x onerror="alert(1)">';
        const { container, keys } = readKeys(renderKeyGroup([label]));

        expect(keys[0]?.textContent).toBe(label);
        expect(container.querySelector('img')).toBeNull();
    });
});
