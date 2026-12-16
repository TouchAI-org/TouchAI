// Copyright (c) 2026. 千诚. Licensed under GPL v3

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';

const MANIFEST = JSON.parse(readFileSync(new URL('../manifest.json', import.meta.url), 'utf8'));
const ICONS = {
    32: 'icons/32x32.png',
    128: 'icons/128x128.png',
};

describe('given Chrome loads the browser extension', () => {
    it('user sees TouchAI and the desktop logo in the extension manager and toolbar', () => {
        assert.equal(MANIFEST.name, 'TouchAI');
        assert.deepEqual(MANIFEST.icons, ICONS);
        assert.deepEqual(MANIFEST.action.default_icon, ICONS);

        for (const [size, extensionPath] of Object.entries(ICONS)) {
            const extensionIcon = readFileSync(new URL(`../${extensionPath}`, import.meta.url));
            const desktopIcon = readFileSync(
                new URL(`../../desktop/src-tauri/icons/${size}x${size}.png`, import.meta.url)
            );

            assert.deepEqual(extensionIcon, desktopIcon);
        }
    });
});
