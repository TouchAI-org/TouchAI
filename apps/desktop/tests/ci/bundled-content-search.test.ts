import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

interface BundledSearchTarget {
    size: number;
    digest: string;
    binary_digest: string;
    format: string;
    archivePath: string;
    url: string;
}

const { rg } = JSON.parse(readFileSync('src-tauri/resources/binaries.json', 'utf8')) as {
    rg: { version: string; targets: Record<string, BundledSearchTarget> };
};

describe('given content search runs without a separately installed command', () => {
    it.each([
        'x86_64-pc-windows-msvc',
        'aarch64-pc-windows-msvc',
        'x86_64-apple-darwin',
        'aarch64-apple-darwin',
        'x86_64-unknown-linux-gnu',
        'aarch64-unknown-linux-gnu',
    ])('user installs the %s build then receives a pinned search executable', (target) => {
        const resource = rg.targets[target];
        expect(resource).toBeDefined();
        expect(resource!.size).toBeGreaterThan(0);
        expect(resource!.digest).toMatch(/^[a-f0-9]{64}$/);
        expect(resource!.binary_digest).toMatch(/^[a-f0-9]{64}$/);
        expect(resource!.archivePath).toMatch(/\/rg(?:\.exe)?$/);
        expect(resource!.url).toMatch(
            new RegExp(`^https://github\\.com/BurntSushi/ripgrep/releases/download/${rg.version}/`)
        );
        expect(resource!.format).toBe(target.includes('windows') ? 'zip' : 'tar.gz');
    });
});
