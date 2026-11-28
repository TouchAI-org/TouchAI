import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { build } from 'esbuild';
import type { Plugin } from 'vite';

const moduleId = 'virtual:touchai-widget-scrollbars';
const root = fileURLToPath(new URL('..', import.meta.url));

/** Inline the same Motion controller into the opaque widget realm; no network or bridge. */
export function widgetScrollbarsPlugin(): Plugin {
    return {
        name: 'touchai-widget-scrollbars',
        resolveId: (id) => (id === moduleId ? `\0${moduleId}` : null),
        async load(id) {
            if (id !== `\0${moduleId}`) return;
            const result = await build({
                absWorkingDir: root,
                entryPoints: ['src/components/ui/scroll-area/sandbox-entry.ts'],
                bundle: true,
                write: false,
                metafile: true,
                format: 'iife',
                minify: true,
                target: 'es2020',
                define: { 'process.env.NODE_ENV': '"production"' },
            });
            for (const input of Object.keys(result.metafile.inputs))
                this.addWatchFile(resolve(root, input));
            return `export default ${JSON.stringify(result.outputFiles[0]!.text)};`;
        },
    };
}
