<!-- Copyright (c) 2026. Qian Cheng. Licensed under GPL v3 -->

<script setup lang="ts">
    import AppIcon from '@components/AppIcon.vue';
    import { Button } from '@components/ui/button';
    import { motionSeconds, useMotion } from '@composables/useMotion';
    import { AnimatePresence, motion } from 'motion-v';
    import { computed, onBeforeUnmount, ref } from 'vue';

    defineOptions({
        name: 'UiCopyButton',
    });

    const COPY_FEEDBACK_DURATION_MS = 2000;
    // Reading an image original and writing it to the clipboard takes long enough
    // that the press would otherwise look ignored. Text copies finish sooner than
    // this delay, so they still swap straight to the check without a flash.
    const LOADING_DELAY_TOKEN = '--duration-quick-base';

    type CopyButtonAppearance = 'message' | 'code' | 'log' | 'plain' | 'overlay';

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
    const showLoading = ref(false);
    const { transitions } = useMotion();
    let copiedTimer: ReturnType<typeof setTimeout> | undefined;
    let loadingTimer: ReturnType<typeof setTimeout> | undefined;

    const currentLabel = computed(() => (copied.value ? props.copiedLabel : props.copyLabel));

    const buttonAppearances = {
        message: {
            variant: 'ghost',
            size: 'icon-sm',
            class: 'rounded-control-sm text-message-action hover:bg-message-action-surface hover:text-message-action-hover',
        },
        code: {
            variant: 'chrome',
            size: 'icon-sm',
            class: '',
        },
        log: {
            variant: 'ghost-neutral',
            size: undefined,
            class: 'h-7 w-7 rounded-control-sm',
        },
        overlay: {
            variant: 'overlay',
            size: 'icon-sm',
            class: '',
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

    function clearLoadingTimer() {
        if (loadingTimer !== undefined) {
            clearTimeout(loadingTimer);
            loadingTimer = undefined;
        }
    }

    /** The shared quick-duration token keeps the wait in step with the rest of the UI. */
    function loadingDelay() {
        const css =
            typeof document === 'undefined'
                ? undefined
                : getComputedStyle(document.documentElement);
        return motionSeconds(css?.getPropertyValue(LOADING_DELAY_TOKEN) ?? '') * 1000;
    }

    function startLoadingIndicator() {
        clearLoadingTimer();
        const delay = loadingDelay();
        if (!(delay > 0)) {
            showLoading.value = true;
            return;
        }
        loadingTimer = setTimeout(() => {
            loadingTimer = undefined;
            showLoading.value = true;
        }, delay);
    }

    async function handleCopy(event: MouseEvent) {
        event.stopPropagation();
        if (copying.value || props.disabled) return;

        copying.value = true;
        clearCopiedTimer();
        startLoadingIndicator();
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
            clearLoadingTimer();
            showLoading.value = false;
            copying.value = false;
        }
    }

    onBeforeUnmount(() => {
        clearCopiedTimer();
        clearLoadingTimer();
    });
</script>

<template>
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
                v-if="showLoading"
                key="copying"
                class="grid place-items-center"
                :initial="{ opacity: 0, scale: 0.5 }"
                :animate="{ opacity: 1, scale: 1 }"
                :exit="{ opacity: 0, scale: 0.5 }"
                :transition="transitions.quick"
                aria-hidden="true"
                data-copy-state="copying"
            >
                <AppIcon name="loading" class="animate-spin" :class="iconClass" />
            </motion.span>
            <motion.span
                v-else-if="copied"
                key="copied"
                class="grid place-items-center"
                :class="appearance === 'overlay' ? 'text-text-inverse' : 'text-status-success'"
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
</template>
