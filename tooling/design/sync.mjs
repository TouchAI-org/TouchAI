// Copyright (c) 2026. 千诚. Licensed under GPL v3

import fs from 'node:fs';
import path from 'node:path';

const TOKEN_FILES = [
    'apps/desktop/src/styles/tokens/primitive.css',
    'apps/desktop/src/styles/tokens/semantic.css',
];

const GENERATED_FILE = 'apps/desktop/src/lib/designTokens.generated.ts';

const STANDARD_FONT_SIZES = ['xs', 'sm', 'base', 'lg', 'xl', '2xl', '3xl'];

function stripCssComments(source) {
    return source.replace(/\/\*[\s\S]*?\*\//gu, '');
}

function extractThemeBlockBodies(source) {
    const clean = stripCssComments(source);
    const bodies = [];
    const pattern = /@theme\s*\{([\s\S]*?)\n\}/gu;
    let match = pattern.exec(clean);
    while (match !== null) {
        bodies.push(match[1] ?? '');
        match = pattern.exec(clean);
    }
    return bodies.join('\n');
}

export function collectThemeTokenNames(projectRoot) {
    const fontSizes = new Set(STANDARD_FONT_SIZES);
    const radii = new Set(['none']);
    const colors = new Set();
    const zIndices = new Set();

    for (const rel of TOKEN_FILES) {
        const abs = path.join(projectRoot, rel);
        if (!fs.existsSync(abs)) continue;
        const body = extractThemeBlockBodies(fs.readFileSync(abs, 'utf8'));
        for (const match of body.matchAll(/^\s*(--[a-zA-Z0-9-]+)\s*:/gmu)) {
            const name = match[1];
            if (!name) continue;
            if (name.startsWith('--text-') && !name.slice(7).includes('--')) {
                fontSizes.add(name.slice(7));
            } else if (name.startsWith('--radius-')) {
                radii.add(name.slice(9));
            } else if (name.startsWith('--color-')) {
                colors.add(name.slice(8));
            } else if (name.startsWith('--z-')) {
                zIndices.add(name.slice(4));
            }
        }
    }

    return {
        fontSizes: [...fontSizes].sort(),
        radii: [...radii].sort(),
        colors: [...colors].sort(),
        zIndices: [...zIndices].sort(),
    };
}

function formatStringArray(name, values) {
    const lines = values.map((v) => `    '${v}',`);
    return `export const ${name} = [\n${lines.join('\n')}\n] as const;`;
}

export function renderGeneratedTokenFile(projectRoot) {
    const { fontSizes, radii, colors, zIndices } = collectThemeTokenNames(projectRoot);
    return [
        '// Copyright (c) 2026. 千诚. Licensed under GPL v3',
        '',
        '// Auto-generated from apps/desktop/src/styles/tokens/{primitive,semantic}.css.',
        '// Run `pnpm design:sync` after modifying token definitions; do not edit by hand.',
        '',
        formatStringArray('CUSTOM_FONT_SIZES', fontSizes),
        '',
        formatStringArray('CUSTOM_RADII', radii),
        '',
        formatStringArray('CUSTOM_COLORS', colors),
        '',
        formatStringArray('CUSTOM_Z_INDICES', zIndices),
        '',
    ].join('\n');
}

export function syncDesignTokens(projectRoot, { checkOnly = false } = {}) {
    const targetPath = path.join(projectRoot, GENERATED_FILE);
    const expected = renderGeneratedTokenFile(projectRoot);
    const current = fs.existsSync(targetPath) ? fs.readFileSync(targetPath, 'utf8') : null;
    const normalizedCurrent = current === null ? null : current.replace(/\r\n/gu, '\n');

    if (normalizedCurrent === expected) {
        return { synced: true, changed: false, file: GENERATED_FILE };
    }

    if (checkOnly) {
        return { synced: false, changed: false, file: GENERATED_FILE };
    }

    fs.mkdirSync(path.dirname(targetPath), { recursive: true });
    fs.writeFileSync(targetPath, expected, 'utf8');
    return { synced: true, changed: true, file: GENERATED_FILE };
}
