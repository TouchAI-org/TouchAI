// Copyright (c) 2026. 千诚. Licensed under GPL v3.

/**
 * Token 数值守卫。
 *
 * 迁移到 token 之后，「视觉零变化」不再由调用点的字面值保证，而是由 token 的
 * 取值保证。这个测试把每个 token 的数值钉住：任何人改动 tokens/*.css 里的值，
 * 都会在这里看到明确的失败，而不是在某个页面里看到 1px 的偏移。
 *
 * 它同时守住分层边界：primitive 层不应出现语义名，semantic 层不应出现字面
 * 颜色值（必须 var() 指向 primitive）。这条边界是后续做暗色模式的前提。
 *
 * 位置说明：这里测的是 token 的取值本身，不涉及任何 CI 守卫脚本，所以放在
 * tests/styles/ 而不是 tests/ci/。tests/ci/ 下的设计系统测试都是守卫脚本的
 * 自测（drift 预算、token 契约、ESLint 规则），与这个文件无关。
 */
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const testDirectory = dirname(fileURLToPath(import.meta.url));
const stylesDirectory = resolve(testDirectory, '../../src/styles');

const readStyle = (relativePath: string) =>
    readFileSync(resolve(stylesDirectory, relativePath), 'utf8');
const readAppFile = (relativePath: string) =>
    readFileSync(resolve(testDirectory, '../../', relativePath), 'utf8');

const primitiveCss = readStyle('tokens/primitive.css');
const semanticCss = readStyle('tokens/semantic.css');

function readProductSourceFiles(directory = resolve(testDirectory, '../../src')): string[] {
    return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
        const path = resolve(directory, entry.name);
        if (entry.isDirectory()) return readProductSourceFiles(path);
        return /\.(?:vue|ts|css)$/.test(entry.name) ? [readFileSync(path, 'utf8')] : [];
    });
}

/** Reads a custom property declaration from a stylesheet body. */
function tokenValue(source: string, token: string): string | undefined {
    const match = source.match(new RegExp(`${token}\\s*:\\s*([^;]+);`));
    return match?.[1]?.trim();
}

function tokenNames(source: string): string[] {
    return [...source.matchAll(/^\s*(--[a-zA-Z0-9-]+)\s*:/gm)].map((match) => match[1] ?? '');
}

/**
 * Follows `var()` references until a literal is reached.
 *
 * A token may be declared in either layer, and a semantic role generally points
 * at a primitive. Resolving the chain is what lets the tests assert the colour
 * that actually renders, which is the property that matters.
 */
function resolveToken(...sources: string[]) {
    return (token: string, depth = 0): string | undefined => {
        if (depth > 8) {
            throw new Error(`var() chain too deep at ${token}`);
        }

        const declared = sources.map((source) => tokenValue(source, token)).find(Boolean);
        if (!declared) {
            return undefined;
        }

        const reference = declared.match(/^var\((--[a-zA-Z0-9-]+)\)$/);
        if (!reference) {
            return declared;
        }

        return resolveToken(...sources)(reference[1] ?? '', depth + 1);
    };
}

describe('primitive tokens', () => {
    it('declares a monospace family, so font-mono stops falling back', () => {
        const mono = tokenValue(primitiveCss, '--font-mono');

        expect(mono).toBeDefined();
        expect(mono).toContain('JetBrains Mono');
    });

    it('keeps the type steps that replace the arbitrary font sizes', () => {
        expect(tokenValue(primitiveCss, '--text-3xs')).toBe('9px');
        expect(tokenValue(primitiveCss, '--text-2xs')).toBe('10px');
        expect(tokenValue(primitiveCss, '--text-caption')).toBe('11px');
        /*
         * 12px has its own step rather than reusing Tailwind's `text-xs`, because
         * `text-xs` also sets a line-height (16px) while `text-[12px]` inherits.
         * The settings button relies on the inherited value; switching it to
         * `text-xs` made every settings button 16px tall instead of following its
         * own line box.
         */
        expect(tokenValue(primitiveCss, '--text-dense')).toBe('12px');
        expect(tokenValue(primitiveCss, '--text-compact')).toBe('13px');
        expect(tokenValue(primitiveCss, '--text-reading')).toBe('15px');
    });

    it('does not declare line heights for the custom type steps', () => {
        /*
         * Every step above must set font-size only. Declaring `--text-*--line-height`
         * would silently change element heights across the app, which is exactly
         * the regression `--text-dense` exists to avoid.
         */
        for (const step of [
            '3xs',
            '2xs',
            'caption',
            'dense',
            'compact',
            'reading',
            'subtitle',
            'title',
        ]) {
            expect(primitiveCss).not.toMatch(new RegExp(`--text-${step}--line-height`));
        }
    });

    it('user sees one component radius ladder from micro details through the window shell', () => {
        expect(tokenValue(primitiveCss, '--radius-micro')).toBe('0.125rem');
        expect(tokenValue(primitiveCss, '--radius-xs')).toBe('0.25rem');
        expect(tokenValue(primitiveCss, '--radius-badge')).toBe('0.375rem');
        expect(tokenValue(primitiveCss, '--radius-control-sm')).toBe('0.5rem');
        expect(tokenValue(primitiveCss, '--radius-control')).toBe('0.625rem');
        expect(tokenValue(primitiveCss, '--radius-card')).toBe('0.75rem');
        expect(tokenValue(primitiveCss, '--radius-panel')).toBe('1rem');
        expect(tokenValue(primitiveCss, '--radius-shell')).toBe('1.25rem');
        expect(tokenValue(primitiveCss, '--radius-action')).toBeUndefined();
    });

    it('user gets a native CJK fallback when the product font is unavailable', () => {
        const sans = tokenValue(primitiveCss, '--font-sans') ?? '';
        const serif = tokenValue(primitiveCss, '--font-serif') ?? '';
        const mono = tokenValue(primitiveCss, '--font-mono') ?? '';

        for (const family of [
            "'Segoe UI Variable Text'",
            "'Segoe UI'",
            '-apple-system',
            'BlinkMacSystemFont',
            "'Microsoft YaHei UI'",
            "'Microsoft YaHei'",
            "'PingFang SC'",
            "'Hiragino Sans GB'",
        ]) {
            expect(sans).toContain(family);
        }
        expect(sans.trim().endsWith('sans-serif')).toBe(true);

        for (const family of [
            "'Source Han Serif SC'",
            "'Noto Serif CJK SC'",
            "'Noto Serif SC'",
            "'Songti SC'",
            "'STSong'",
            "'SimSun'",
            "'NSimSun'",
        ]) {
            expect(serif).toContain(family);
        }
        expect(serif.trim().endsWith('serif')).toBe(true);

        for (const family of [
            "'JetBrains Mono'",
            "'Fira Code'",
            "'Cascadia Mono'",
            "'SFMono-Regular'",
            'Menlo',
            'Consolas',
            'Monaco',
            "'Noto Sans Mono CJK SC'",
            "'DejaVu Sans Mono'",
        ]) {
            expect(mono).toContain(family);
        }
        expect(mono.trim().endsWith('monospace')).toBe(true);
    });

    it('keeps the brand ramp the app was designed around', () => {
        expect(tokenValue(primitiveCss, '--color-primary-500')).toBe('#6b5f54');
        expect(tokenValue(primitiveCss, '--color-primary-700')).toBe('#4a4039');
    });

    it('contains no semantic role names', () => {
        const semanticRoleNames = [
            '--color-surface',
            '--color-canvas',
            '--color-card',
            '--color-text-primary',
            '--color-border-subtle',
            '--color-hover',
            '--color-active',
        ];

        for (const role of semanticRoleNames) {
            expect(tokenNames(primitiveCss)).not.toContain(role);
        }
    });
});

describe('semantic tokens', () => {
    it('user given desktop control feedback when resolving its palette then retains white foreground and a visible pointer shadow', () => {
        const resolved = resolveToken(
            readAppFile('node_modules/tailwindcss/theme.css'),
            primitiveCss,
            semanticCss
        );

        expect(resolved('--color-text-inverse')).toBe('#fff');
        expect(resolved('--color-border-strong')).toBe(
            'color-mix(in srgb, var(--color-ink-800) 28%, transparent)'
        );
    });

    it('user given white and tea surfaces when interacting then sees one shared neutral ladder', () => {
        /*
         * The roles now point at the primitive neutral ladder rather than carrying
         * literals. Asserting the declared string would only prove the indirection
         * exists; what has to hold is the colour that lands on screen, so resolve
         * the var() chain and compare the final value.
         */
        const resolved = resolveToken(primitiveCss, semanticCss);

        expect(resolved('--color-surface-sunken')).toBe('#f3f2ee');
        expect(resolved('--color-surface-chip')).toBe('#f7f7f4');
        expect(resolved('--color-surface-track')).toBe('#f7f7f4');
        expect(resolved('--color-surface-panel')).toBe('#f3f2ee');
        expect(resolved('--color-surface-hover')).toBe('#efeee9');
        expect(resolved('--color-surface-hover-soft')).toBe('#f7f7f4');
        expect(resolved('--color-surface-active')).toBe('#efeee9');
        expect(resolved('--color-surface-active-strong')).toBe('#e5e4df');
        expect(resolved('--color-surface-selected')).toBe('#eae9e4');
        expect(resolved('--color-model-picker-selection')).toBe('#f7f7f4');
        expect(resolved('--color-canvas')).toBe('#fbfbfa');
        expect(resolved('--color-canvas-sunken')).toBe('#f3f2ee');
        expect(resolved('--color-surface-raised')).toBe('#fbfbfa');
        expect(resolved('--color-card')).toBe('#fbfbfa');
        expect(resolved('--color-popover')).toBe('#fbfbfa');
        expect(resolved('--color-conversation-composer')).toBe('#f7f6f2');
        expect(resolved('--color-search-surface')).toBe('#f7f6f2');
        expect(resolved('--color-message-bubble')).toBe('#eae9e4');
        expect(resolved('--color-search-footer')).toBe('#eaeae7');
    });

    it('routes every surface role through a primitive instead of a literal', () => {
        // The layer contract says semantic values point back at primitives. If a
        // role regains a literal, a palette change stops propagating.
        for (const role of [
            '--color-canvas',
            '--color-canvas-sunken',
            '--color-surface-raised',
            '--color-surface-sunken',
            '--color-surface-hover',
            '--color-surface-hover-soft',
            '--color-surface-active',
            '--color-surface-active-strong',
            '--color-surface-selected',
        ]) {
            expect(tokenValue(semanticCss, role), `${role} should be a var() reference`).toMatch(
                /^var\(--color-ui-\d+\)$/
            );
        }
    });

    it('defines the tokens that templates referenced while nothing declared them', () => {
        // bg-card / bg-hover / bg-active used to resolve only through a scoped
        // stylesheet. If these disappear the utilities silently stop working.
        expect(tokenValue(semanticCss, '--color-card')).toBeDefined();
        expect(tokenValue(semanticCss, '--color-hover')).toBeDefined();
        expect(tokenValue(semanticCss, '--color-active')).toBeDefined();
    });

    it('user given a warm white conversation when reading prose and tools then sees the shared warm charcoal palette', () => {
        const resolved = resolveToken(primitiveCss, semanticCss);

        expect(resolved('--color-background')).toBe('#fbfbfa');
        for (const role of [
            '--color-foreground',
            '--color-text-primary',
            '--color-markdown-body',
            '--color-card-foreground',
            '--color-code-foreground',
            '--color-message-foreground',
            '--color-search-text',
        ]) {
            expect(resolved(role)).toBe('#30302e');
        }
        expect(resolved('--color-markdown-heading')).toBe('#21201c');
        expect(resolved('--color-search-control')).toBe('#63635e');
        expect(resolved('--color-text-tertiary')).toBe('#666560');
    });

    it('user given controls and highlights when rendered then sees ink actions and neutral states', () => {
        expect(tokenValue(semanticCss, '--color-primary')).toBe('var(--color-ink-700)');
        expect(tokenValue(semanticCss, '--color-secondary')).toBe('var(--color-ui-50)');
        expect(tokenValue(semanticCss, '--color-accent')).toBe('var(--color-ui-200)');
        expect(tokenValue(semanticCss, '--color-ring')).toBe('var(--color-ui-800)');
    });
});

describe('token layering', () => {
    it('loads primitive before semantic, so aliases resolve', () => {
        const tailwindCss = readStyle('tailwind.css');
        const primitiveIndex = tailwindCss.indexOf('./tokens/primitive.css');
        const semanticIndex = tailwindCss.indexOf('./tokens/semantic.css');

        expect(primitiveIndex).toBeGreaterThan(-1);
        expect(semanticIndex).toBeGreaterThan(-1);
        expect(primitiveIndex).toBeLessThan(semanticIndex);
    });

    it('declares every token inside @theme, which is the only block that generates utilities', () => {
        // A token declared in :root produces no utility class and fails silently
        // when used as a class name, which is exactly the bug this structure fixes.
        //
        // The widget radius aliases are the deliberate exception: they are not
        // utilities, they are values the show-widget runtime reads and copies into
        // the widget host. They must stay out of @theme, and this test names them
        // explicitly rather than letting the rule grow a blanket ignore.
        const nonUtilityTokens = new Set([
            '--border-radius-md',
            '--border-radius-lg',
            '--border-radius-xl',
        ]);

        for (const [name, source] of [
            ['primitive', primitiveCss],
            ['semantic', semanticCss],
        ] as const) {
            const themeBlocks = [...source.matchAll(/@theme\s*\{([\s\S]*?)\n\}/g)];
            const themeBody = themeBlocks.map((block) => block[1]).join('\n');
            const declared = tokenNames(source);

            expect(declared.length, `${name} declares no tokens`).toBeGreaterThan(0);
            for (const token of declared) {
                if (nonUtilityTokens.has(token)) {
                    continue;
                }

                expect(themeBody, `${token} in ${name}.css is declared outside @theme`).toContain(
                    token
                );
            }
        }
    });

    it('keeps the widget radius aliases out of @theme', () => {
        // Declaring these in @theme would also generate rounded-md / rounded-lg /
        // rounded-xl utilities with widget values, colliding with the app scale.
        const themeBlocks = [...semanticCss.matchAll(/@theme\s*\{([\s\S]*?)\n\}/g)];
        const themeBody = themeBlocks.map((block) => block[1]).join('\n');

        for (const token of ['--border-radius-md', '--border-radius-lg', '--border-radius-xl']) {
            expect(semanticCss, `${token} missing from semantic.css`).toContain(token);
            expect(themeBody, `${token} must not be in @theme`).not.toContain(token);
        }
    });

    it('does not declare the same token twice across layers', () => {
        const primitiveNames = new Set(tokenNames(primitiveCss));
        const duplicates = tokenNames(semanticCss).filter((name) => primitiveNames.has(name));

        expect(duplicates).toEqual([]);
    });
});

describe('desktop window shell', () => {
    const tailwindCss = readStyle('tailwind.css');
    const markdownCss = readStyle('markdown.css');

    it('user gets anti-aliased CSS window corners from a transparent shell', () => {
        expect(tailwindCss).toContain('.window-shell {');
        expect(tailwindCss).toMatch(
            /\.window-shell\s*\{[^}]*background:\s*var\(--color-background-primary\);[^}]*border-radius:\s*var\(--radius-window\);[^}]*overflow:\s*hidden;/s
        );
        expect(tailwindCss).toContain(":root[data-window-maximized='true'] .window-shell");
        expect(tailwindCss).toMatch(/html,\s*body,\s*#app\s*\{[^}]*background:\s*transparent;/s);
        expect(tailwindCss).not.toMatch(/#app\s*\{[^}]*border-radius:/s);
    });

    it('user gets a drop shadow with transparent room around a floating window', () => {
        expect(tokenValue(primitiveCss, '--spacing-window-gutter')).toBe('24px');
        expect(tailwindCss).toMatch(
            /\.window-frame\s*\{[^}]*--window-frame-gutter:\s*var\(--spacing-window-gutter\);[^}]*padding:\s*var\(--window-frame-gutter\);/s
        );
        expect(tailwindCss).toMatch(
            /\.window-shell-floating\s*\{[^}]*box-shadow:\s*var\(--shadow-window-ambient\);/s
        );
        expect(tailwindCss).toMatch(
            /:root\[data-window-maximized='true'\]\s+\.window-frame\s*\{\s*--window-frame-gutter:\s*0px;/s
        );
        expect(tailwindCss).toMatch(
            /:root\[data-window-maximized='true'\]\s+\.window-shell-floating,\s*:root\[data-window-maximized='true'\]\s+\.window-shell-floating::after\s*\{\s*box-shadow:\s*none;/s
        );
    });

    it('user given a floating window when its edge paints then sees a restrained warm ring and Whisper Shadow', () => {
        const resolve = resolveToken(primitiveCss, semanticCss);
        const shadow = ['--shadow-window-ring', '--shadow-window-contact', '--shadow-window-far']
            .map((token) => resolve(token))
            .join(', ');

        // Keep the shadow inside the existing 24px transparent gutter.
        expect(shadow).toContain('inset 0 0 0 var(--stroke-hairline)');
        expect(resolve('--color-window-border')).toBe('rgb(33 32 28 / 0.055)');
        expect(resolve('--color-main-window-border')).toBe(resolve('--color-window-border'));
        expect(tokenValue(primitiveCss, '--shadow-window-ring')).toBe(
            'inset 0 0 0 var(--stroke-hairline) var(--color-window-stroke)'
        );
        expect(tokenValue(semanticCss, '--shadow-window-stroke')).toBe('var(--shadow-window-ring)');
        expect(tokenValue(semanticCss, '--shadow-window-ambient')).toBe(
            'var(--shadow-window-contact), var(--shadow-window-far)'
        );
        expect(shadow).toContain('0 1px 2px rgb(33 32 28 / 0.04)');
        expect(shadow).toContain('0 4px 16px -4px rgb(33 32 28 / 0.08)');
        expect(resolve('--radius-window')).toBe('1.25rem');
    });

    it('user gets the window stroke on the search edge with the shared ambient shadow', () => {
        expect(
            resolveToken(tailwindCss, semanticCss, primitiveCss)('--search-surface-border')
        ).toBe('rgb(33 32 28 / 0.055)');
        expect(tokenValue(tailwindCss, '--search-surface-border-width')).toBe('1px');
        expect(tailwindCss).toMatch(
            /\.search-surface-elevated\s*\{[^}]*box-shadow:\s*var\(--shadow-window-ambient\);/s
        );
    });

    it('user opening a panel above the input sees four diffuse neutral shadow layers', () => {
        const shadow = tokenValue(semanticCss, '--shadow-composer-panel');
        expect(shadow?.match(/var\(--color-ink-800\)/g)).toHaveLength(4);
        expect(shadow).toContain('0 -18px 56px -20px');
    });

    it('user given a tray menu when opening then sees a clipped window surface with shared shadow room', () => {
        const trayView = readAppFile('src/views/TrayView/index.vue');

        expect(trayView).toContain('rounded-window');
        expect(trayView).toContain('shadow-window-ambient');
        expect(trayView).toContain('window-frame');
        expect(trayView).toContain('overflow-hidden');
    });

    it('user sees nested radii derived from the parent instead of an unrelated step', () => {
        const segmentedControl = readAppFile(
            'src/components/ui/segmented-control/SegmentedControl.vue'
        );
        const concentricUtilities = readAppFile('src/styles/utilities/concentric.css');
        const searchProviderCard = readAppFile(
            'src/views/SettingsView/components/Search/SearchProviderCard.vue'
        );

        // The formula lives once, in the named utility, and the control consumes it.
        expect(concentricUtilities).toContain(
            'border-radius: calc(var(--radius-control-sm) - var(--spacing) / 2 - var(--stroke-css-pixel));'
        );
        expect(concentricUtilities).toContain('t-radius-logo-inner');
        expect(segmentedControl).toContain('t-radius-segment-inner');
        expect(searchProviderCard).toContain('t-radius-logo-inner');
        expect(searchProviderCard).toContain("'--search-provider-logo-radius': editing");
        expect(searchProviderCard).toContain(
            "'--search-provider-logo-inset': editing ? '2px' : '8px'"
        );
        expect(concentricUtilities).toContain(
            'var(--search-provider-logo-radius) - var(--search-provider-logo-inset)'
        );
        expect(searchProviderCard).toContain('t-radius-inherit');
    });

    it('user sees product radii come from the semantic ladder rather than arbitrary aliases', () => {
        const violations: string[] = [];

        for (const source of readProductSourceFiles()) {
            for (const match of source.matchAll(
                /rounded-(?:action|sm|md|lg|xl|2xl|3xl|\[[^\]]+\])/g
            )) {
                violations.push(match[0]);
            }

            for (const match of source.matchAll(/border-radius\s*:\s*([^;]+);/g)) {
                const value = match[1]?.trim() ?? '';
                if (
                    !/^(?:var\(|max\(|calc\(|inherit$|0(?:px)?(?: !important)?$|50%$)/.test(value)
                ) {
                    violations.push(`border-radius: ${value}`);
                }
            }
        }

        expect(violations).toEqual([]);
    });

    it('user gets the shared serif default font stack without a generic family in the middle', () => {
        expect(tailwindCss).toContain('font-family: var(--font-serif);');
        expect(markdownCss).toContain('font-family: var(--font-serif);');
        expect(markdownCss).toContain('font-family: var(--font-mono);');
        expect(markdownCss).toContain('--diffs-font-family: var(--font-mono);');
        expect(markdownCss).not.toContain("'Source Serif Pro'");
        expect(markdownCss).not.toContain("content: '流程图'");
    });
});
