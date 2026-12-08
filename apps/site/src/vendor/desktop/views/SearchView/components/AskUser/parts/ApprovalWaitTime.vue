<!-- Vendored verbatim from TouchAI pr-920 (e62eb2b9): apps/desktop/src/views/SearchView/components/AskUser/parts/ApprovalWaitTime.vue -->
<script setup lang="ts">
    import { motion } from 'motion-v';
    import { computed, onMounted, onUnmounted, ref, watch } from 'vue';

    import AppIcon from '@/components/AppIcon.vue';
    import { motionSeconds, useMotion } from '@/composables/useMotion';
    import { t } from '@/i18n';
    import { formatCompactDuration } from '@/utils/duration';

    const props = defineProps<{ createdAt: number }>();
    const { windowVisible, reducedMotion, duration } = useMotion();
    const documentVisible = ref(document.visibilityState !== 'hidden');
    const spinnerCycle = ref(0);
    const spinning = computed(
        () =>
            windowVisible.value &&
            documentVisible.value &&
            !reducedMotion.value &&
            spinnerCycle.value > 0
    );
    const now = ref(Date.now());
    const elapsed = computed(() =>
        formatCompactDuration(Math.max(0, now.value - props.createdAt), {
            minimumUnit: 'second',
            rounding: 'floor',
        })
    );

    // Keep one clock in this small view, and catch up from the request timestamp on reveal.
    watch(
        [windowVisible, documentVisible],
        ([windowShown, documentShown], _, onCleanup) => {
            now.value = Date.now();
            if (!windowShown || !documentShown) return;
            const timer = setInterval(() => (now.value = Date.now()), 1000);
            onCleanup(() => clearInterval(timer));
        },
        { immediate: true }
    );

    function updateVisibility() {
        documentVisible.value = document.visibilityState !== 'hidden';
    }

    onMounted(() => {
        spinnerCycle.value = motionSeconds(
            getComputedStyle(document.documentElement).getPropertyValue('--motion-spinner-cycle')
        );
        document.addEventListener('visibilitychange', updateVisibility);
    });
    onUnmounted(() => document.removeEventListener('visibilitychange', updateVisibility));
</script>

<template>
    <span
        role="timer"
        aria-live="off"
        class="inline-flex items-center gap-1.5 text-xs leading-5 text-text-tertiary tabular-nums"
    >
        <motion.span
            data-slot="approval-wait-spinner"
            aria-hidden="true"
            class="inline-flex size-3.5 shrink-0 items-center justify-center"
            :initial="false"
            :animate="{ rotate: spinning ? [0, 360] : 0 }"
            :transition="
                spinning
                    ? {
                          duration: duration(spinnerCycle * 1000) / 1000,
                          ease: 'linear',
                          repeat: Infinity,
                      }
                    : { duration: 0 }
            "
        >
            <AppIcon name="loader" class="size-3.5" />
        </motion.span>
        <span>{{ t('askUser.approval.waiting', { duration: elapsed ?? '' }) }}</span>
    </span>
</template>
