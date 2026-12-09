// Copyright (c) 2026. 千诚. Licensed under GPL v3.

/**
 * Markdown link presentation guard.
 *
 * The renderer ships unlayered `.link-node` rules, and an unlayered rule beats every
 * layered one regardless of specificity. Link ink therefore has to sit outside
 * `@layer components`, and the class repeats once so the same rules also outrank the
 * renderer's scoped `:hover` underline. jsdom has no cascade, so this test pins the
 * placement the browser needs instead of the computed result.
 */
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const css = readFileSync(
    resolve(dirname(fileURLToPath(import.meta.url)), '../../src/styles/markdown.css'),
    'utf8'
);
const layerEnd = css.indexOf('/* markstream-vue ships unlayered styles');
const layered = css.slice(0, layerEnd);
const unlayered = css.slice(layerEnd);

describe('user reads a link inside rendered markdown', () => {
    it('user hovering a link sees the app underline alone instead of the renderer adding a second one', () => {
        expect(layerEnd).toBeGreaterThan(0);
        expect(layered).not.toContain('.link-node.link-node');
        expect(unlayered).toMatch(
            /\.touchai-markdown \.link-node\.link-node:hover\s*\{[^}]*text-decoration:\s*none/
        );
        expect(unlayered).toMatch(
            /\.touchai-markdown \.link-node\.link-node\s*\{[^}]*color:\s*var\(--color-link\)/
        );
    });
});
