<!-- Copyright (c) 2026. Qian Cheng. Licensed under GPL v3 -->

<script setup lang="ts">
    import AppIcon from '@components/AppIcon.vue';
    import { Button } from '@components/ui/button';
    import { Tooltip } from '@components/ui/tooltip';
    import { useMotion } from '@composables/useMotion';
    import { AnimatePresence, motion } from 'motion-v';
    import { computed, onBeforeUnmount, ref } from 'vue';

    defineOptions({
        name: 'UiCopyButton',
    });

    const COPY_FEEDBACK_DURATION_MS = 2000;

    type CopyButtonAppearance = 'message' | 'code' | 'log' | 'plain';

    interface Props {
        copy: () => Promise<boolean>;
        copyLabel: string;
        copiedLabel: string;
        appearance?: CopyButtonAppearance;
        buttonClass?: string;
        iconClass?: string;
        disabled?: boolean;
    }

    const props = withDefaults(defineProps<Props>(), {
        appearance: 'plain',
        buttonClass: '',
        iconClass: 'size-4',
        disabled: false,
    });

    const copied = ref(false);
    const copying = ref(false);
    const { transitions } = useMotion();
    let copiedTimer: ReturnType<typeof setTimeout> | undefined;

    const currentLabel = computed(() => (copied.value ? props.copiedLabel : props.copyLabel));

    const buttonAppearances = {
        message: {
            variant: 'ghost',
            size: 'icon-sm',
            class: 'rounded-md text-message-action hover:bg-message-action-surface hover:text-message-action-hover',
        },
        code: {
            variant: 'chrome',
            size: 'icon-sm',
            class: '',
        },
        log: {
            variant: 'ghost-neutral',
            size: undefined,
            class: 'h-7 w-7 rounded-md',
        },
        plain: {
            variant: 'ghost-neutral',
            size: undefined,
            class: '',
        },
    } as const satisfies Record<CopyButtonAppearance, unknown>;

    const buttonAppearance = computed(() => buttonAppearances[props.appearance]);

    function clearCopiedTimer() {
        if (copiedTimer !== undefined) {
            clearTimeout(copiedTimer);
            copiedTimer = undefined;
        }
    }

    async function handleCopy(event: MouseEvent) {
        event.stopPropagation();
        if (copying.value || props.disabled) return;

        copying.value = true;
        clearCopiedTimer();
        try {
            if (!(await props.copy())) {
                copied.value = false;
                return;
            }
            copied.value = true;
            copiedTimer = setTimeout(() => {
                copied.value = false;
                copiedTimer = undefined;
            }, COPY_FEEDBACK_DURATION_MS);
        } finally {
            copying.value = false;
        }
    }

    onBeforeUnmount(clearCopiedTimer);
</script>

<template>
    <Tooltip as-child :text="currentLabel">
        <Button
            :variant="buttonAppearance.variant"
            :size="buttonAppearance.size"
            :class="[buttonAppearance.class, buttonClass]"
            :aria-label="currentLabel"
            :aria-busy="copying"
            :disabled="disabled"
            data-copy-button
            @click="handleCopy"
        >
            <AnimatePresence mode="wait" :initial="false">
                <motion.span
                    v-if="copied"
                    key="copied"
                    class="grid place-items-center text-status-success"
                    :initial="{ opacity: 0, scale: 0.5 }"
                    :animate="{ opacity: 1, scale: 1 }"
                    :exit="{ opacity: 0, scale: 0.5 }"
                    :transition="transitions.quick"
                    aria-hidden="true"
                    data-copy-state="copied"
                >
                    <AppIcon name="check" :class="iconClass" />
                </motion.span>
                <motion.span
                    v-else
                    key="copy"
                    class="grid place-items-center"
                    :initial="{ opacity: 0, scale: 0.5 }"
                    :animate="{ opacity: 1, scale: 1 }"
                    :exit="{ opacity: 0, scale: 0.5 }"
                    :transition="transitions.quick"
                    aria-hidden="true"
                    data-copy-state="copy"
                >
                    <AppIcon name="copy" :class="iconClass" />
                </motion.span>
            </AnimatePresence>
            <span class="sr-only" role="status" aria-live="polite" aria-atomic="true">
                {{ copied ? copiedLabel : '' }}
            </span>
        </Button>
    </Tooltip>
</template>
