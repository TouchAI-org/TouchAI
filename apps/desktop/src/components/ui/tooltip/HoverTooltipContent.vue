<script setup lang="ts">
    import './style.css';

    import {
        HoverCardContent,
        type HoverCardContentProps,
        HoverCardPortal,
        injectHoverCardRootContext,
        useForwardProps,
    } from 'reka-ui';
    import { computed, type HTMLAttributes } from 'vue';

    import { cn } from '@/lib/utils';

    import { useTooltipLifecycle } from './lifecycle';
    import { tooltipBoundary, tooltipPositioning, tooltipSurfaceClass } from './presentation';

    defineOptions({ inheritAttrs: false });
    interface Props extends HoverCardContentProps {
        class?: HTMLAttributes['class'];
    }
    const props = withDefaults(defineProps<Props>(), { ...tooltipPositioning, class: '' });
    const root = injectHoverCardRootContext();
    // Rich previews use HoverCard so covered controls cannot dismiss a clickable source.
    // This component stays mounted while closed, allowing blur to cancel pending opens.
    useTooltipLifecycle(root.triggerElement, root.open, root.onDismiss);
    const boundary = computed(() => tooltipBoundary(root.triggerElement.value));
    const delegated = computed(() => {
        const value = { ...props };
        Reflect.deleteProperty(value, 'class');
        return value;
    });
    const forwarded = useForwardProps(delegated);
</script>

<template>
    <HoverCardPortal>
        <HoverCardContent
            v-bind="{ ...$attrs, ...forwarded }"
            :collision-boundary="props.collisionBoundary ?? boundary"
            :class="cn(tooltipSurfaceClass, props.class)"
            data-slot="tooltip-content"
            data-no-i18n="true"
            prioritize-position
        >
            <slot />
        </HoverCardContent>
    </HoverCardPortal>
</template>
