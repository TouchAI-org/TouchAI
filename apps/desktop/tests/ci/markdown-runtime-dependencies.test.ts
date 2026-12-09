import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

import { describe, expect, it } from 'vitest';

const desktopManifestPath = join(process.cwd(), 'package.json');
const desktopRequire = createRequire(desktopManifestPath);
const desktopManifest = JSON.parse(readFileSync(desktopManifestPath, 'utf8')) as {
    dependencies: Record<string, string>;
};
const markstreamDirectory = dirname(desktopRequire.resolve('markstream-vue/index.css'));
const runtimeEntry = join(markstreamDirectory, 'streamDiffs.js');
const runtimeSource = readFileSync(runtimeEntry, 'utf8');

describe('Markdown code block runtime dependencies', () => {
    it('user gets the stream-diffs renderer through Markstream 2', () => {
        expect(desktopManifest.dependencies['markstream-vue']).toBe('2.0.33');
        expect(desktopManifest.dependencies['stream-diffs']).toBe('0.0.6');
        expect(runtimeSource).toContain('import("stream-diffs/markstream")');
    });

    it('user does not load a legacy Monaco renderer', () => {
        expect(desktopManifest.dependencies).not.toHaveProperty('monaco-editor');
        expect(desktopManifest.dependencies).not.toHaveProperty('stream-monaco');
        expect(desktopManifest.dependencies).not.toHaveProperty('vite-plugin-monaco-editor-esm');
    });
});
