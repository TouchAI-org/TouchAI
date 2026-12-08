<!-- Vendored verbatim from TouchAI pr-920 (e62eb2b9): apps/desktop/src/components/ui/tooltip/Tooltip.vue -->
<!-- Copyright (c) 2026. 千诚. Licensed under GPL v3 -->

<script setup lang="ts">
    defineOptions({
        name: 'UiTooltip',
        inheritAttrs: false,
    });

    import {
        Slot,
        type TooltipContentProps,
        TooltipProvider,
        TooltipRoot,
        type TooltipRootEmits,
        type TooltipRootProps,
        useForwardExpose,
        useForwardPropsEmits,
    } from 'reka-ui';
    import { computed } from 'vue';

    import TooltipContent from './TooltipContent.vue';
    import TooltipLifecycle from './TooltipLifecycle.vue';
    import TooltipTrigger from './TooltipTrigger.vue';

    interface Props extends TooltipRootProps {
        /** Use the single default-slot child as the trigger without extra DOM. */
        asChild?: boolean;
        /**
         * 提示文本。提供该值时组件自动包好 trigger 与 content，
         * 调用点只需用默认插槽放触发元素。
         * 不提供时退化为纯 Root，需自行组合 Trigger / Content。
         */
        text?: string;
        /** Only show the label when the trigger, or this descendant selector, clips its text. */
        whenTruncated?: true | string;
        /** content 的额外 class */
        contentClass?: string;
        /** 展开延迟（毫秒） */
        delay?: number;
        /** Preferred side of the trigger. */
        side?: TooltipContentProps['side'];
    }

    const props = withDefaults(defineProps<Props>(), {
        text: undefined,
        whenTruncated: undefined,
        contentClass: '',
        delay: 300,
        ignoreNonKeyboardFocus: true,
        side: 'top',
    });

    const emits = defineEmits<TooltipRootEmits>();
    const { forwardRef } = useForwardExpose();

    const delegatedProps = computed(() => {
        const delegated = { ...props } as Record<string, unknown>;
        delete delegated.text;
        delete delegated.contentClass;
        delete delegated.delay;
        delete delegated.asChild;
        delete delegated.whenTruncated;
        delete delegated.side;
        if (props.asChild && !props.text) delegated.disabled = true;
        return delegated;
    });

    const forwarded = useForwardPropsEmits(delegatedProps, emits);
</script>

<template>
    <TooltipProvider v-if="!asChild || text" :delay-duration="delay">
        <TooltipRoot v-bind="forwarded">
            <TooltipLifecycle :when-truncated="whenTruncated">
                <TooltipTrigger
                    v-if="asChild"
                    :ref="forwardRef"
                    as-child
                    v-bind="$attrs"
                    :aria-description="$attrs['aria-description'] ?? text"
                >
                    <slot />
                </TooltipTrigger>
                <slot v-else />
                <TooltipContent v-if="text" :side="side" :class="contentClass">
                    {{ text }}
                </TooltipContent>
                <slot v-else name="content" />
            </TooltipLifecycle>
        </TooltipRoot>
    </TooltipProvider>
    <Slot v-else v-bind="$attrs"><slot /></Slot>
</template>
