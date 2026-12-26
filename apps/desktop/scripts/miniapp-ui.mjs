import { writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import tailwindcss from '@tailwindcss/vite';
import vue from '@vitejs/plugin-vue';
import Icons from 'unplugin-icons/vite';
import { build } from 'vite';

const root = fileURLToPath(new URL('..', import.meta.url));
const id = 'virtual:touchai-miniapp-ui';

export async function buildMiniappUi() {
    const output = await build({
        configFile: false,
        root,
        publicDir: false,
        logLevel: 'error',
        plugins: [
            Icons({ compiler: 'vue3', collectionsNodeResolvePath: root }),
            vue(),
            tailwindcss(),
        ],
        resolve: {
            alias: [
                {
                    find: '@components/AppIcon.vue',
                    replacement: resolve(root, 'src/components/miniapps/MiniappAppIcon.vue'),
                },
                {
                    find: '@/i18n',
                    replacement: resolve(root, 'src/components/miniapps/miniappI18n.ts'),
                },
                { find: '@components', replacement: resolve(root, 'src/components') },
                { find: '@', replacement: resolve(root, 'src') },
            ],
        },
        define: { 'process.env.NODE_ENV': '"production"' },
        build: {
            write: false,
            target: 'chrome105',
            minify: true,
            reportCompressedSize: false,
            lib: {
                entry: resolve(root, 'src/components/miniapps/ui.ts'),
                name: 'TouchAIMiniappUI',
                formats: ['iife'],
            },
        },
    });
    const files = (Array.isArray(output) ? output : [output]).flatMap((bundle) => bundle.output);
    const scripts = files.filter((file) => file.type === 'chunk');
    const styles = files.filter((file) => file.type === 'asset' && file.fileName.endsWith('.css'));
    if (scripts.length !== 1 || styles.length !== 1 || files.length !== 2)
        throw new Error('Miniapp UI must be a self-contained script and stylesheet');
    const css = JSON.stringify(String(styles[0].source)).replaceAll('<', '\\u003c');
    const source =
        `(()=>{const style=document.createElement('style');style.dataset.touchaiUi='1';style.textContent=${css};document.head.appendChild(style)})();\n${scripts[0].code}`.replace(
            /<\/script/giu,
            '<\\/script'
        );
    if (Buffer.byteLength(source) > 512 * 1024) throw new Error('Miniapp UI exceeds 512 KiB');
    return { source, dependencies: Object.keys(scripts[0].modules) };
}

/** Both srcdoc and native documents consume the same compiled primitive bundle. */
export function miniappUiPlugin() {
    let pending;
    return {
        name: 'touchai-miniapp-ui',
        resolveId(source) {
            return source === id ? `\0${id}` : undefined;
        },
        async load(source) {
            if (source !== `\0${id}`) return;
            pending ??= buildMiniappUi();
            const bundle = await pending;
            for (const dependency of bundle.dependencies) this.addWatchFile(dependency);
            return `export default ${JSON.stringify(bundle.source)}`;
        },
        watchChange() {
            pending = undefined;
        },
    };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
    if (!process.argv[2]) throw new Error('An output filename is required');
    const { source } = await buildMiniappUi();
    await writeFile(process.argv[2], source);
}
