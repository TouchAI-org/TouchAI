import tailwindcss from '@tailwindcss/vite';
import vue from '@vitejs/plugin-vue';
import Icons from 'unplugin-icons/vite';

import { miniappUiPlugin } from './scripts/miniapp-ui.mjs';

export function createDesktopVitePlugins(desktopRoot) {
    if (!desktopRoot) throw new Error('desktopRoot is required');
    return [
        Icons({
            compiler: 'vue3',
            collectionsNodeResolvePath: desktopRoot,
        }),
        miniappUiPlugin(),
        tailwindcss(),
        vue(),
    ];
}
