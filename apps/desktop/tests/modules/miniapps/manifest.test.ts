import { describe, expect, it } from 'vitest';

import { MINIAPP_HOST } from '@/modules/miniapps/compatibility';
import { checkMiniappCompatibility, parseMiniappManifest } from '@/modules/miniapps/index';

import { host, loanManifest, packageFiles } from '../../fixtures/miniapps/fixtures';
import manifests from '../../fixtures/miniapps/manifests.v1.json';

describe('given the portable native and frontend manifest corpus', () => {
    it.each(manifests.cases)('user gets the same validation decision for $name', (item) => {
        if (!item.valid) {
            expect(() => parseMiniappManifest(item.manifest, item.files)).toThrow();
        } else {
            const manifest = parseMiniappManifest(item.manifest, item.files);
            expect(checkMiniappCompatibility(manifest, MINIAPP_HOST).compatible).toBe(
                item.compatible
            );
        }
    });
});

describe('given a local HTML application package', () => {
    it('user given settings and namespaced metadata when importing an extension then retains validated declarations without adding authority', () => {
        const settings = {
            schema: {
                type: 'object',
                additionalProperties: false,
                properties: { currency: { type: 'string', enum: ['CNY', 'USD'] } },
                required: ['currency'],
            },
            defaults: { currency: 'CNY' },
        };
        const source = loanManifest();
        const parsed = parseMiniappManifest(
            {
                ...source,
                contributes: { ...source.contributes, settings },
                extensions: {
                    'org.example.catalog': { category: 'finance', permissions: ['shell:execute'] },
                },
            },
            packageFiles
        );
        expect(parsed.contributes).toMatchObject({ settings });
        expect(parsed).toMatchObject({
            extensions: { 'org.example.catalog': { category: 'finance' } },
        });
        expect(parsed.permissions).toEqual(source.permissions);
    });

    it('user given reserved or excessive extension metadata when importing then receives a manifest error', () => {
        for (const extensions of [
            { 'org.touchai.override': {} },
            { 'org.touch-ai.override': {} },
            { shell: {} },
            { 'org.example.catalog': 'x'.repeat(16384) },
        ])
            expect(() =>
                parseMiniappManifest({ ...loanManifest(), extensions }, packageFiles)
            ).toThrow();
    });

    it('user gets every declared surface when validating a complete package', () => {
        const manifest = parseMiniappManifest(loanManifest(), packageFiles);
        expect(Object.keys(manifest.contributes.entries[0]!.modes)).toEqual([
            'desktop_widget',
            'standalone_tool',
            'conversation_app',
        ]);
        expect(manifest.contributes.search[0]!.mode).toBe('standalone_tool');
    });

    it('user can register only a tool without being forced to supply a widget', () => {
        const source = loanManifest();
        Reflect.deleteProperty(source.contributes.entries[0]!.modes, 'desktop_widget');
        Reflect.deleteProperty(source.contributes.entries[0]!.modes, 'conversation_app');
        expect(parseMiniappManifest(source, ['tool.html']).contributes.entries).toHaveLength(1);
    });

    it.each([
        '../outside.html',
        '/root.html',
        'C:/app.html',
        'a\\b.html',
        'a/%2e%2e/b.html',
        'NUL.html',
        'x./tool.html',
        'tool.html?secret',
    ])('user cannot register an unsafe resource path when it is %s', (path) => {
        const source = loanManifest();
        source.contributes.entries[0]!.modes.standalone_tool.entry = path;
        expect(() => parseMiniappManifest(source, [...packageFiles, path])).toThrowError(
            expect.objectContaining({ code: 'INVALID_MANIFEST' })
        );
    });

    it('user sees a missing resource error when an entry file is absent', () => {
        expect(() => parseMiniappManifest(loanManifest(), ['tool.html'])).toThrowError(
            expect.objectContaining({ code: 'INVALID_MANIFEST' })
        );
    });

    it('user cannot import ambiguous files when names differ only by case', () => {
        expect(() =>
            parseMiniappManifest(loanManifest(), [...packageFiles, 'Tool.html'])
        ).toThrowError(expect.objectContaining({ code: 'INVALID_MANIFEST' }));
    });

    it('user sees an error when the default surface was not registered', () => {
        const source = loanManifest();
        Reflect.deleteProperty(source.contributes.entries[0]!.modes, 'standalone_tool');
        expect(() => parseMiniappManifest(source, packageFiles)).toThrowError(
            expect.objectContaining({ code: 'INVALID_MANIFEST' })
        );
    });

    it('user cannot register a search action for an undeclared surface', () => {
        const source = loanManifest();
        source.contributes.search[0]!.mode = 'unregistered';
        expect(() => parseMiniappManifest(source, packageFiles)).toThrowError(
            expect.objectContaining({ code: 'INVALID_MANIFEST' })
        );
    });

    it('user cannot silently replace an entry when its ID is duplicated', () => {
        const source = loanManifest();
        source.contributes.entries.push(structuredClone(source.contributes.entries[0]!));
        expect(() => parseMiniappManifest(source, packageFiles)).toThrowError(
            expect.objectContaining({ code: 'INVALID_MANIFEST' })
        );
    });

    it('user gets an explicit error when a manifest uses an unknown field or version', () => {
        expect(() =>
            parseMiniappManifest({ ...loanManifest(), shell: true }, packageFiles)
        ).toThrowError();
        expect(() =>
            parseMiniappManifest({ ...loanManifest(), manifestVersion: 2 }, packageFiles)
        ).toThrowError();
    });

    it('user keeps validated metadata unchanged when the original input is edited later', () => {
        const source = loanManifest();
        const manifest = parseMiniappManifest(source, packageFiles);
        source.contributes.entries[0]!.title = 'Changed';
        expect(manifest.contributes.entries[0]!.title).toBe('Loan planner');
        expect(() =>
            Object.assign(manifest.contributes.entries[0]!.modes, { standalone_tool: undefined })
        ).toThrow();
        expect(manifest.contributes.entries[0]!.modes.standalone_tool?.entry).toBe('tool.html');
    });

    it('user gets bounded validation when a cyclic or excessively nested document is supplied', () => {
        const cyclic: Record<string, unknown> = {};
        cyclic.loop = cyclic;
        expect(() => parseMiniappManifest(cyclic, packageFiles)).toThrowError(
            expect.objectContaining({ code: 'INVALID_MANIFEST' })
        );
        let deep: unknown = null;
        for (let depth = 0; depth < 80; depth++) deep = { child: deep };
        expect(() => parseMiniappManifest(deep, packageFiles)).toThrowError();
    });

    it('user cannot request an unknown native permission when importing a package', () => {
        const source = loanManifest();
        source.permissions = ['shell:execute'];
        expect(() => parseMiniappManifest(source, packageFiles)).toThrowError(
            expect.objectContaining({ code: 'INVALID_MANIFEST' })
        );
    });

    it('user cannot register a filename that Windows interprets as a wildcard or invalid name', () => {
        for (const path of ['<tool>.html', 'tool*.html', 'tool|pipe.html', 'tool"quote.html']) {
            const source = loanManifest();
            source.contributes.entries[0]!.modes.standalone_tool.entry = path;
            expect(() => parseMiniappManifest(source, [...packageFiles, path])).toThrowError();
        }
    });
});

describe('given an application declares versioned host dependencies', () => {
    it('user can use a compatible app when only an optional service is unavailable', () => {
        const result = checkMiniappCompatibility(
            parseMiniappManifest(loanManifest(), packageFiles),
            host
        );
        expect(result).toEqual({
            compatible: true,
            missingRequired: [],
            missingOptional: ['theme.tokens'],
        });
    });

    it('user gets a required service failure when its installed version is incompatible', () => {
        const result = checkMiniappCompatibility(
            parseMiniappManifest(loanManifest(), packageFiles),
            {
                apiVersion: '1.0.0',
                services: { 'storage.instance': '2.0.0' },
            }
        );
        expect(result.compatible).toBe(false);
        expect(result.missingRequired).toContain('storage.instance');
    });

    it('user cannot treat prerelease or malformed host versions as a compatible stable API', () => {
        const manifest = parseMiniappManifest(loanManifest(), packageFiles);
        expect(
            checkMiniappCompatibility(manifest, { ...host, apiVersion: '1.1.0-beta.1' }).compatible
        ).toBe(false);
        expect(
            checkMiniappCompatibility(manifest, { ...host, apiVersion: 'invalid' }).compatible
        ).toBe(false);
    });
});
