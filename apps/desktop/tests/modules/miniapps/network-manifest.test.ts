import { expect, it } from 'vitest';

import { parseMiniappManifest } from '@/modules/miniapps/manifest';

import { loanManifest, packageFiles } from '../../fixtures/miniapps/fixtures';

it('user given declared external APIs when reviewing a package then sees only exact canonical HTTPS origins', () => {
    const manifest = {
        ...loanManifest(),
        permissions: ['network:request'],
        network: { origins: ['https://api.example.com'] },
    };
    expect(parseMiniappManifest(manifest, packageFiles).network?.origins).toEqual([
        'https://api.example.com',
    ]);
    for (const origin of [
        'https://*.example.com',
        'http://api.example.com',
        'https://api.example.com/',
        'https://user:pass@api.example.com',
        'https://localhost',
        'https://127.0.0.1',
        'https://[::1]',
        'https://api.example.com:8443',
        'https://API.example.com',
        'https://api.example.com/path',
        'https://api.example.com?query',
        'https://api.local',
        'https://api.example.com.',
    ]) {
        expect(
            () =>
                parseMiniappManifest({ ...manifest, network: { origins: [origin] } }, packageFiles),
            origin
        ).toThrow('INVALID_MANIFEST');
    }
    expect(() => parseMiniappManifest({ ...manifest, permissions: [] }, packageFiles)).toThrow(
        'INVALID_MANIFEST'
    );
    expect(() =>
        parseMiniappManifest(
            {
                ...manifest,
                network: { origins: ['https://api.example.com', 'https://api.example.com'] },
            },
            packageFiles
        )
    ).toThrow('INVALID_MANIFEST');
});
