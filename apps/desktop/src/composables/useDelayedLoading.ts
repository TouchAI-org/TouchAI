// Copyright (c) 2026. 千诚. Licensed under GPL v3

import { onScopeDispose, type Ref, ref, watch } from 'vue';

/**
 * Anti-flicker delayed loading signal (DESIGN.md § 5.5):
 * - Waits `delayMs` (default 300ms) before showing a skeleton/spinner, so fast loads never flash.
 * - Once visible, stays visible at least `minVisibleMs` (default 500ms) to avoid strobe flicker.
 */
export function useDelayedLoading(
    loading: Readonly<Ref<boolean>>,
    delayMs = 300,
    minVisibleMs = 500
): Readonly<Ref<boolean>> {
    const visible = ref(false);
    let showTimer: ReturnType<typeof setTimeout> | undefined;
    let hideTimer: ReturnType<typeof setTimeout> | undefined;
    let shownAt = 0;

    const clearTimers = () => {
        if (showTimer !== undefined) {
            clearTimeout(showTimer);
            showTimer = undefined;
        }
        if (hideTimer !== undefined) {
            clearTimeout(hideTimer);
            hideTimer = undefined;
        }
    };

    watch(
        loading,
        (isLoading) => {
            clearTimers();
            if (isLoading) {
                if (visible.value) return;
                if (delayMs <= 0) {
                    shownAt = Date.now();
                    visible.value = true;
                    return;
                }
                showTimer = setTimeout(() => {
                    showTimer = undefined;
                    shownAt = Date.now();
                    visible.value = true;
                }, delayMs);
            } else {
                if (!visible.value) return;
                const elapsed = Date.now() - shownAt;
                const remaining = minVisibleMs - elapsed;
                if (remaining <= 0) {
                    visible.value = false;
                } else {
                    hideTimer = setTimeout(() => {
                        hideTimer = undefined;
                        visible.value = false;
                    }, remaining);
                }
            }
        },
        { immediate: true, flush: 'sync' }
    );

    onScopeDispose(clearTimers);

    return visible;
}
