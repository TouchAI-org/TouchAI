<!-- Copyright (c) 2026. 千诚. Licensed under GPL v3 -->

<script setup lang="ts">
    import AppIcon from '@components/AppIcon.vue';
    import { motion } from 'motion-v';
    import { toast } from 'vue-sonner';

    import { useMotion } from '@/composables/useMotion';

    const props = defineProps<{
        message: string;
        toastId?: string | number;
        actionLabel?: string;
        onAction?: () => void;
        countdownMs?: number;
    }>();

    const { reducedMotion, transitions } = useMotion();

    const handleAction = () => {
        props.onAction?.();
        if (props.toastId !== undefined) {
            toast.dismiss(props.toastId);
        }
    };
</script>

<template>
    <div class="flex min-w-0 items-center gap-2.5">
        <span
            v-if="countdownMs && countdownMs > 0"
            class="relative inline-flex size-5 shrink-0 items-center justify-center text-text-secondary"
            aria-hidden="true"
        >
            <svg class="size-5 -rotate-90" viewBox="0 0 20 20">
                <circle
                    cx="10"
                    cy="10"
                    r="8"
                    fill="none"
                    stroke="var(--color-hairline)"
                    stroke-width="1.5"
                />
                <circle
                    cx="10"
                    cy="10"
                    r="8"
                    fill="none"
                    stroke="var(--color-control)"
                    stroke-width="1.5"
                    stroke-linecap="round"
                    stroke-dasharray="50.265"
                    class="t-undo-ring-progress"
                    :style="{ animationDuration: `${countdownMs}ms` }"
                />
            </svg>
            <AppIcon name="undo" class="absolute size-2.5 text-text-primary" />
        </span>

        <motion.span
            class="min-w-0 truncate text-compact text-popover-foreground"
            :initial="{
                opacity: 0,
                filter: reducedMotion ? 'blur(0px)' : 'blur(2px)',
            }"
            :animate="{ opacity: 1, filter: 'blur(0px)' }"
            :transition="transitions.fast"
        >
            {{ message }}
        </motion.span>

        <button
            v-if="actionLabel && onAction"
            type="button"
            data-button
            class="t-press ml-1 inline-flex h-7 shrink-0 items-center justify-center rounded-control bg-control px-2.5 text-dense font-medium text-control-foreground hover:bg-control-hover"
            @click="handleAction"
        >
            {{ actionLabel }}
        </button>
    </div>
</template>
