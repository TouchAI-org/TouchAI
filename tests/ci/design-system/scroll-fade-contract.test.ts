// Copyright (c) 2026. 千诚. Licensed under GPL v3.

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const viewsRoot = resolve(repositoryRoot, 'apps/desktop/src/views');

/**
 * Scrollable surfaces in the product views share one fade contract: the viewport
 * either renders `<ScrollFade>`, calls `useScrollFade`, or carries
 * `data-scroll-fade` / `settings-scroll-fade` so the shared mask in `tailwind.css`
 * can fade the edge while there is more content in that direction.
 *
 * Three hosts cannot own the mask, and each has a stated reason. Anything else is a
 * list that forgot the contract, which is exactly what a user notices as a hard cut.
 */
const EXEMPT_HOSTS: Record<string, string> = {
    'SearchView/components/AskUser/AskUserQuestions.vue':
        'the scroll host is a height-animated motion element, so the mask would clip the morph',
    'SearchView/components/SearchBar/index.vue':
        'the scroll host is the rich-text editor viewport; fading it would fade the caret',
    'SettingsView/components/Search/index.vue':
        'the scroll host is the draggable priority list root, which owns its own element',
};

const FADE_CONTRACT = /ScrollFade|useScrollFade|data-scroll-fade|settings-scroll-fade/u;

function vueFiles(directory: string): string[] {
    return readdirSync(directory).flatMap((entry) => {
        const path = join(directory, entry);
        if (statSync(path).isDirectory()) return vueFiles(path);
        return entry.endsWith('.vue') ? [path] : [];
    });
}

describe('user scrolls a settings or search list', () => {
    it('user given a scrollable view list when it overflows then sees the shared fade contract instead of a hard cut', () => {
        const offenders: string[] = [];

        for (const file of vueFiles(viewsRoot)) {
            const source = readFileSync(file, 'utf8');
            if (!/overflow-(?:y-auto|auto|y-scroll)/u.test(source)) continue;
            const relFile = relative(viewsRoot, file).replaceAll('\\', '/');
            if (EXEMPT_HOSTS[relFile]) continue;
            if (!FADE_CONTRACT.test(source)) offenders.push(relFile);
        }

        expect(offenders).toEqual([]);
    });

    it('user given the documented fade exemptions when reading them then each still scrolls and states why it is exempt', () => {
        for (const [relFile, reason] of Object.entries(EXEMPT_HOSTS)) {
            const source = readFileSync(join(viewsRoot, relFile), 'utf8');
            expect(source).toMatch(/overflow-(?:y-auto|auto|y-scroll)/u);
            expect(reason.length).toBeGreaterThan(20);
        }
    });

    it('user given the shared fade primitive when reading its source then it owns the mask attribute and the scroll position', () => {
        const primitive = readFileSync(
            join(repositoryRoot, 'apps/desktop/src/components/ui/scroll-fade/ScrollFade.vue'),
            'utf8'
        );

        expect(primitive).toContain('useScrollFade(viewport');
        expect(primitive).toContain('data-scroll-fade');
        expect(primitive).toContain('overflow-y-auto');
    });
});
