import { describe, expect, it } from 'vitest';

import {
    bindMiniappTheme,
    createMiniappThemeSnapshot,
    readMiniappThemeSnapshot,
} from '@/components/miniapps/theme';

const metadata = {
    revision: 'theme-1',
    mode: 'light' as const,
    locale: 'zh-CN',
    reducedMotion: false,
};

function source(overrides: Record<string, string> = {}) {
    return {
        '--color-canvas': '#fff',
        '--color-surface-raised': '#f8f8f8',
        '--color-text-primary': '#222',
        '--color-text-secondary': '#666',
        '--color-border-subtle': 'rgba(0,0,0,.12)',
        '--color-primary': '#4355db',
        '--color-focus': '#6b97ff',
        '--font-sans': 'Segoe UI, sans-serif',
        '--font-mono': 'monospace',
        '--radius-control': '10px',
        '--radius-card': '12px',
        ...overrides,
    };
}

describe('given TouchAI exposes a resolved public theme snapshot', () => {
    it('user can use mapped variables while unlisted host tokens stay private', () => {
        const snapshot = createMiniappThemeSnapshot(
            { ...source(), '--color-private': 'secret' },
            metadata
        );
        expect(snapshot.tokens).toEqual(
            expect.objectContaining({
                '--touchai-color-canvas': '#fff',
                '--touchai-radius-card': '12px',
            })
        );
        expect(snapshot.tokens).not.toHaveProperty('--color-private');
        expect(snapshot).toMatchObject({ contractVersion: 1, mode: 'light', locale: 'zh-CN' });
    });

    it('user can omit all variables and keep a fully custom application style', () => {
        expect(createMiniappThemeSnapshot({}, metadata).tokens).toEqual({});
    });

    it('user receives resolved public variables when the host publishes its current styles', () => {
        const root = document.createElement('div');
        root.style.setProperty('--color-primary', '#334455');
        root.style.setProperty('--font-sans', "'Segoe UI',\n sans-serif");
        root.style.setProperty('--private-token', 'private');
        document.body.append(root);
        try {
            const snapshot = readMiniappThemeSnapshot(root, metadata);
            expect(snapshot.tokens['--touchai-color-accent']).toBe('#334455');
            expect(snapshot.tokens['--touchai-font-sans']).toContain('sans-serif');
            expect(Object.keys(snapshot.tokens).sort()).toEqual([
                '--touchai-color-accent',
                '--touchai-font-sans',
            ]);
        } finally {
            root.remove();
        }
    });

    it('user keeps custom typography and content when applying or removing optional variables', () => {
        const root = document.createElement('div');
        root.className = 'brand';
        root.setAttribute('lang', 'fr');
        root.style.fontFamily = 'serif';
        root.style.color = 'red';
        root.style.margin = '2px';
        root.style.colorScheme = 'dark';
        const content = document.createElement('input');
        content.value = 'current input';
        root.append(content);
        const binding = bindMiniappTheme(root, createMiniappThemeSnapshot(source(), metadata));
        binding.update(
            createMiniappThemeSnapshot(source({ '--color-primary': '#555' }), {
                ...metadata,
                revision: '2',
                mode: 'dark',
            })
        );
        expect(root.className).toBe('brand');
        expect(root.lang).toBe('fr');
        expect(root.style.fontFamily).toBe('serif');
        expect(root.style.color).toBe('red');
        expect(root.style.margin).toBe('2px');
        expect(root.style.colorScheme).toBe('dark');
        expect(root.firstChild).toBe(content);
        expect(content.value).toBe('current input');
        binding.dispose();
        expect(content.value).toBe('current input');
    });

    it.each(['bad; color', 'body { color: red }', 'url(http://example.test/x)'])(
        'user cannot receive an unsafe theme value %s',
        (value) => {
            expect(() =>
                createMiniappThemeSnapshot(source({ '--color-primary': value }), metadata)
            ).toThrowError(expect.objectContaining({ code: 'INVALID_PARAMS' }));
        }
    );

    it('user sees theme changes update variables without replacing the application root', () => {
        const root = document.createElement('div');
        root.className = 'app-owned-class';
        root.style.setProperty('--touchai-color-accent', 'original');
        const binding = bindMiniappTheme(root, createMiniappThemeSnapshot(source(), metadata));
        const sameRoot = root;
        binding.update(
            createMiniappThemeSnapshot(source({ '--color-primary': '#111' }), {
                ...metadata,
                revision: 'theme-2',
                reducedMotion: true,
            })
        );
        expect(root).toBe(sameRoot);
        expect(root.className).toBe('app-owned-class');
        expect(root.style.getPropertyValue('--touchai-color-accent')).toBe('#111');
        expect(root.style.getPropertyValue('--color-primary')).toBe('');
    });

    it('user keeps application-owned values after the optional theme bridge is disposed', () => {
        const root = document.createElement('div');
        root.style.setProperty('--touchai-color-accent', 'app-value');
        const binding = bindMiniappTheme(root, createMiniappThemeSnapshot(source(), metadata));
        binding.dispose();
        binding.dispose();
        expect(root.style.getPropertyValue('--touchai-color-accent')).toBe('app-value');
        expect(() => binding.update(createMiniappThemeSnapshot(source(), metadata))).toThrowError(
            expect.objectContaining({ code: 'APP_UNAVAILABLE' })
        );
    });

    it('user keeps custom values and priorities when a snapshot omits them', () => {
        const root = document.createElement('div');
        root.style.setProperty('--touchai-color-accent', 'purple', 'important');
        const binding = bindMiniappTheme(root, createMiniappThemeSnapshot({}, metadata));
        expect(root.style.getPropertyValue('--touchai-color-accent')).toBe('purple');
        expect(root.style.getPropertyPriority('--touchai-color-accent')).toBe('important');
        binding.update(createMiniappThemeSnapshot(source(), metadata));
        binding.update(createMiniappThemeSnapshot({}, metadata));
        expect(root.style.getPropertyValue('--touchai-color-accent')).toBe('purple');
        expect(root.style.getPropertyPriority('--touchai-color-accent')).toBe('important');
        binding.dispose();
    });

    it('user retains a newer application-owned variable when disposing the optional binding', () => {
        const root = document.createElement('div');
        const binding = bindMiniappTheme(root, createMiniappThemeSnapshot(source(), metadata));
        root.style.setProperty('--touchai-color-accent', 'gold', 'important');
        binding.dispose();
        expect(root.style.getPropertyValue('--touchai-color-accent')).toBe('gold');
        expect(root.style.getPropertyPriority('--touchai-color-accent')).toBe('important');
    });

    it.each([
        ['--color-primary', '12px'],
        ['--radius-card', 'red'],
        ['--color-primary', 'URL(https://example.test/x)'],
        ['--color-primary', 'var(--private-color)'],
        ['--radius-card', 'inherit'],
    ])('user rejects a value of the wrong type for %s when publishing %s', (name, value) => {
        expect(() => createMiniappThemeSnapshot(source({ [name]: value }), metadata)).toThrowError(
            expect.objectContaining({ code: 'INVALID_PARAMS' })
        );
    });

    it('user retains the prior theme when any token in an update is invalid', () => {
        const root = document.createElement('div');
        const initial = createMiniappThemeSnapshot(source(), metadata);
        const binding = bindMiniappTheme(root, initial);
        const updated = {
            ...initial,
            tokens: {
                ...initial.tokens,
                '--touchai-color-accent': '#111',
                '--touchai-radius-card': 'red',
            },
        };
        const before = root.style.cssText;
        expect(() => binding.update(updated)).toThrowError();
        expect(root.style.cssText).toBe(before);
        binding.dispose();
    });
});
