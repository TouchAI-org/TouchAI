import { onBeforeUnmount, onMounted, type Ref, shallowRef, watch } from 'vue';

// Copyright (c) 2026. Qian Cheng. Licensed under GPL v3.
import type { Index as AttachmentIndex } from '@/app/api/attachments/presentation';
import { log } from '@/app/api/diagnostics';
import { useMiniappsApi } from '@/app/api/miniapps';
import { type MiniappLaunchReview, type MiniappLaunchSelection } from '@/app/api/miniapps';
import { miniappThemeSource } from '@/components/miniapps/runtimeTheme';

export function useMiniappSearchHost(options: {
    ready: Readonly<Ref<boolean>>;
    active: Readonly<Ref<boolean>>;
    onError: (error: unknown) => void;
    attachments?: () => readonly AttachmentIndex[];
}) {
    const { miniappInstances, miniappRuntime, search } = useMiniappsApi();
    if (!search) throw new Error('MINIAPP_SEARCH_HOST_UNAVAILABLE');
    const request = shallowRef<MiniappLaunchReview | null>(null);
    let settle: ((selection: MiniappLaunchSelection | null) => void) | undefined;
    let disposed = false;
    let stopSurfaces: (() => void) | undefined;
    let themeWorking = false,
        themeDirty = false;
    let lastTheme = '';
    let stopTheme: (() => void) | undefined;
    async function syncTheme() {
        if (disposed || !options.ready.value) return;
        themeDirty = true;
        if (themeWorking) return;
        themeWorking = true;
        try {
            while (themeDirty && !disposed) {
                themeDirty = false;
                const theme = miniappThemeSource.read();
                const serialized = JSON.stringify(theme);
                if (serialized === lastTheme) continue;
                await miniappRuntime.updateTheme(theme);
                lastTheme = serialized;
            }
        } catch (error) {
            if (!disposed) log.warn('[Miniapp] Window theme update failed', error);
        } finally {
            themeWorking = false;
        }
    }
    const themeChanged = () => {
        void syncTheme();
    };
    function resolve(selection: MiniappLaunchSelection | null) {
        settle?.(selection);
    }
    const review = (next: MiniappLaunchReview, openingHost = false) => {
        resolve(null);
        if (disposed || (!openingHost && !options.active.value) || next.signal.aborted)
            return Promise.resolve(null);
        return new Promise<MiniappLaunchSelection | null>((finish) => {
            const abort = () => complete(null);
            const complete = (selection: MiniappLaunchSelection | null) => {
                next.signal.removeEventListener('abort', abort);
                if (settle === complete) {
                    settle = undefined;
                    request.value = null;
                }
                finish(selection);
            };
            settle = complete;
            request.value = next;
            next.signal.addEventListener('abort', abort, { once: true });
        });
    };
    const launcher = search.createLauncher(review, miniappThemeSource.read, options.attachments);
    watch(
        options.ready,
        (ready) => {
            if (ready && !disposed)
                void launcher
                    .start()
                    .then(async () => {
                        if (disposed) return;
                        const restored = await miniappInstances.restoreWindows(
                            miniappThemeSource.read()
                        );
                        if (!disposed && (restored.diagnostics.length || restored.truncated))
                            options.onError(new Error('MINIAPP_RESTORE_INCOMPLETE'));
                    })
                    .catch((error) => {
                        if (!disposed) options.onError(error);
                    });
        },
        { immediate: true }
    );
    watch(
        options.active,
        (active) => {
            if (!active) resolve(null);
        },
        { flush: 'sync' }
    );
    onMounted(() => {
        void search
            .startSurfaceHost(
                (next) => review(next, true),
                miniappThemeSource.read,
                options.onError
            )
            .then((stop) => {
                if (disposed) stop();
                else stopSurfaces = stop;
            })
            .catch((error) => {
                if (!disposed) options.onError(error);
            });
        stopTheme = miniappThemeSource.subscribe(themeChanged);
    });
    onBeforeUnmount(() => {
        disposed = true;
        resolve(null);
        launcher.dispose();
        stopSurfaces?.();
        stopTheme?.();
    });
    return { request, resolve, cancel: () => resolve(null) };
}
