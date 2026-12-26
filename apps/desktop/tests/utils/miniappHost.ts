import { config } from '@vue/test-utils';
import { afterEach, beforeEach } from 'vitest';

import { miniappsApiKey } from '@/app/api/miniapps';
import { assembleMiniappsWindow } from '@/app/composition/miniapps';
import type { MiniappSearchHost, MiniappWindowApi } from '@/app/workflows/miniapps/contracts';
import { createMiniappLauncher } from '@/app/workflows/miniapps/launcher';
import { startMiniappSurfaceHost } from '@/app/workflows/miniapps/surfaceHost';

import { createTestSearchHost } from './searchHost';

/** Production capabilities with native effects controlled at the existing IPC test boundary. */
export function createTestMiniapps(searchHost?: MiniappSearchHost): MiniappWindowApi {
    let host = searchHost;
    return {
        ...assembleMiniappsWindow(),
        search: {
            createLauncher(review, theme, attachments) {
                if (!host) {
                    const owned = createTestSearchHost();
                    host = {
                        providers: { registerProvider: owned.registerProvider },
                        actions: { register: owned.registerAction },
                    };
                }
                return createMiniappLauncher(host, review, theme, attachments);
            },
            startSurfaceHost: startMiniappSurfaceHost,
        },
    };
}

export function provideTestMiniapps(
    app: { provide: (key: typeof miniappsApiKey, api: MiniappWindowApi) => unknown },
    host?: MiniappSearchHost
) {
    app.provide(miniappsApiKey, createTestMiniapps(host));
}

export function installTestMiniapps() {
    beforeEach(() => {
        Reflect.set(config.global.provide, miniappsApiKey, createTestMiniapps());
    });
    afterEach(() => {
        Reflect.deleteProperty(config.global.provide, miniappsApiKey);
    });
}
