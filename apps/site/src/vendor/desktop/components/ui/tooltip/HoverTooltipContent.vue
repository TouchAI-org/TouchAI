<!-- Vendored verbatim from TouchAI pr-920 (e62eb2b9): apps/desktop/src/components/ui/tooltip/HoverTooltipContent.vue -->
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
    import { tooltipPositioning, tooltipPresentation, tooltipSurfaceClass } from './presentation';

    defineOptions({ inheritAttrs: false });
    interface Props extends HoverCardContentProps {
        class?: HTMLAttributes['class'];
    }
    const props = withDefaults(defineProps<Props>(), { ...tooltipPositioning, class: '' });
    const root = injectHoverCardRootContext();
    // Rich previews use HoverCard so covered controls cannot dismiss a clickable source.
    // This component stays mounted while closed, allowing blur to cancel pending opens.
    useTooltipLifecycle(root.triggerElement, root.open, root.onDismiss);
    const presentation = computed(() =>
        tooltipPresentation(
            root.triggerElement.value,
            props.collisionBoundary,
            props.hideWhenDetached
        )
    );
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
            :collision-boundary="presentation.collisionBoundary"
            :hide-when-detached="presentation.hideWhenDetached"
            :class="cn(tooltipSurfaceClass, props.class)"
            data-slot="tooltip-content"
            data-no-i18n="true"
            prioritize-position
        >
            <slot />
        </HoverCardContent>
    </HoverCardPortal>
</template>
