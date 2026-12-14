<!-- Copyright (c) 2026. 千诚. Licensed under GPL v3 -->

<script setup lang="ts">
    defineOptions({
        name: 'UiTooltipContent',
        inheritAttrs: false,
    });

    import './style.css';

    import {
        injectTooltipRootContext,
        TooltipContent,
        type TooltipContentEmits,
        type TooltipContentProps,
        TooltipPortal,
        type TooltipPortalProps,
        useForwardPropsEmits,
    } from 'reka-ui';
    import type { HTMLAttributes } from 'vue';
    import { computed } from 'vue';

    import { cn } from '@/lib/utils';

    import { tooltipPositioning, tooltipPresentation, tooltipSurfaceClass } from './presentation';

    interface Props extends TooltipContentProps {
        class?: HTMLAttributes['class'];
        /** Portal target; defaults to the app's configured tooltip root (body). */
        to?: TooltipPortalProps['to'];
    }

    const props = withDefaults(defineProps<Props>(), {
        ...tooltipPositioning,
        class: '',
        to: undefined,
    });

    const emits = defineEmits<TooltipContentEmits>();
    const root = injectTooltipRootContext();
    const presentation = computed(() =>
        tooltipPresentation(root.trigger.value, props.collisionBoundary, props.hideWhenDetached)
    );

    const delegatedProps = computed(() => {
        const delegated = { ...props };
        Reflect.deleteProperty(delegated, 'class');
        Reflect.deleteProperty(delegated, 'to');
        return delegated;
    });

    const forwarded = useForwardPropsEmits(delegatedProps, emits);
</script>

<template>
    <TooltipPortal :to="props.to">
        <TooltipContent
            v-bind="{ ...$attrs, ...forwarded }"
            :collision-boundary="presentation.collisionBoundary"
            :hide-when-detached="presentation.hideWhenDetached"
            data-slot="tooltip-content"
            data-no-i18n="true"
            prioritize-position
            :class="cn(tooltipSurfaceClass, props.class)"
        >
            <slot />
        </TooltipContent>
    </TooltipPortal>
</template>
