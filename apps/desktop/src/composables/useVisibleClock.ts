// Copyright (c) 2026. Qian Cheng. Licensed under GPL v3

import { useMotion } from '@composables/useMotion';
import { onBeforeUnmount, onMounted, type Ref, ref, watch } from 'vue';

/**
 * 仅在活跃且窗口可见时按固定间隔推进当前时间戳。
 * 窗口隐藏时停止定时器，恢复可见时立即重算，避免后台空转。
 */
export function useVisibleClock(isActive: () => boolean, intervalMs: number): Ref<number> {
    const { windowVisible } = useMotion();
    const now = ref(Date.now());
    let timer: ReturnType<typeof setInterval> | null = null;

    function stop(): void {
        if (timer !== null) {
            clearInterval(timer);
            timer = null;
        }
    }

    function isDocumentHidden(): boolean {
        return !windowVisible.value || document.visibilityState === 'hidden';
    }

    function sync(): void {
        stop();
        now.value = Date.now();
        if (isActive() && !isDocumentHidden()) {
            timer = setInterval(() => {
                now.value = Date.now();
            }, intervalMs);
        }
    }

    watch([isActive, windowVisible], sync, { immediate: true });

    onMounted(() => {
        document.addEventListener('visibilitychange', sync);
    });

    onBeforeUnmount(() => {
        document.removeEventListener('visibilitychange', sync);
        stop();
    });

    return now;
}
