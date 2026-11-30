<!--
  Ported from registry/default/ask-user-questions.tsx (Row subcomponent).
  Adapted: React effect-based registerItem → Vue mount/unmount lifecycle.
-->

<template>
    <div
        ref="rowRef"
        :data-proximity-index="index"
        :data-state="isSelected ? 'checked' : 'unchecked'"
        :role="role ?? undefined"
        :aria-checked="ariaCheckedAttr"
        :aria-label="ariaLabel"
        :aria-keyshortcuts="String(chipContent)"
        :tabindex="tabIndex"
        :class="[
            'ask-row-pad hairline relative z-10 flex cursor-pointer gap-3 outline-none select-none',
            bodyLayout === 'stacked' ? 'min-h-12 items-start py-2.5' : 'min-h-10 items-center py-2',
            shape.item,
        ]"
        @focus="handleFocus"
        @blur="onBlurAny"
        @click="onClick"
        @keydown="onKeyDown"
    >
        <Badge variant="option" :active="isSelected" aria-hidden="true">
            <slot name="chip">{{ chipContent }}</slot>
        </Badge>
        <span
            :class="[
                'min-w-0 flex-1 text-compact leading-6',
                bodyLayout === 'stacked' ? 'flex flex-col gap-1' : 'inline-flex items-center gap-0',
            ]"
        >
            <slot />
        </span>
        <span
            v-if="role === null"
            class="inline-flex size-6 shrink-0 items-center justify-center text-text-secondary"
        >
            <AnimatePresence :initial="false">
                <motion.span
                    v-if="showArrow && onArrowClick"
                    key="submit"
                    :initial="{ opacity: 0 }"
                    :animate="{ opacity: 1 }"
                    :exit="{ opacity: 0 }"
                    :transition="transitions.quick"
                >
                    <Button
                        variant="chrome"
                        size="icon-xs"
                        :aria-label="t('askUser.questions.continue')"
                        @click="handleArrowClick"
                    >
                        <AppIcon name="arrow-right" class="size-3.5" />
                    </Button>
                </motion.span>
            </AnimatePresence>
        </span>
    </div>
</template>

<script setup lang="ts">
    import AppIcon from '@components/AppIcon.vue';
    import { AnimatePresence, motion } from 'motion-v';

    defineOptions({ name: 'AskUserRow' });
    import { useMotion } from '@composables/useMotion';
    import { computed, onMounted, onUnmounted, ref } from 'vue';

    import { Badge } from '@/components/ui/badge';
    import { Button } from '@/components/ui/button';
    import { t } from '@/i18n';

    import { shape } from '../lib/shape';
    const { transitions } = useMotion();

    interface Props {
        index: number;
        registerItem: (index: number, element: HTMLElement | null) => void;
        role: 'radio' | 'checkbox' | null;
        isSelected: boolean;
        tabIndex: number;
        chipContent: string | number;
        ariaLabel?: string;
        ariaChecked?: boolean;
        showArrow?: boolean;
        onArrowClick?: () => void;
        bodyLayout?: 'inline' | 'stacked';
        onFocusVisible: () => void;
        onBlurAny: () => void;
        onClick: () => void;
        onKeyDown?: (e: KeyboardEvent) => void;
    }

    const props = withDefaults(defineProps<Props>(), {
        bodyLayout: 'inline',
        showArrow: false,
    });

    const rowRef = ref<HTMLDivElement | null>(null);

    const ariaCheckedAttr = computed(() =>
        props.role === 'radio' || props.role === 'checkbox' ? !!props.ariaChecked : undefined
    );

    function handleFocus(e: FocusEvent): void {
        const target = e.target as HTMLElement | null;
        if (target?.matches(':focus-visible')) {
            props.onFocusVisible();
        }
    }

    function handleArrowClick(e: MouseEvent): void {
        if (!props.onArrowClick) return;
        e.stopPropagation();
        props.onArrowClick();
    }

    onMounted(() => {
        props.registerItem(props.index, rowRef.value);
    });
    onUnmounted(() => {
        props.registerItem(props.index, null);
    });
</script>

<style scoped>
    /* The moving fill owns unselected rows; selected rows keep the panel fill. */
    .ask-row-pad:focus-visible {
        background-image: none;
    }

    .ask-row-pad[data-state='checked']:focus-visible [data-slot='badge'] {
        background-color: var(--color-control-hover);
    }
</style>
