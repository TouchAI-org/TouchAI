<script setup lang="ts">
    import AppIcon from '@components/AppIcon.vue';
    import { SelectIcon, SelectTrigger, type SelectTriggerProps, useForwardProps } from 'reka-ui';
    import type { HTMLAttributes } from 'vue';
    import { computed } from 'vue';

    import { cn } from '@/lib/utils';

    interface Props extends SelectTriggerProps {
        class?: HTMLAttributes['class'];
        iconClass?: HTMLAttributes['class'];
    }

    const props = defineProps<Props>();

    const delegatedProps = computed(() => {
        const delegated = { ...props };
        delete delegated.class;
        delete delegated.iconClass;
        return delegated;
    });

    const forwarded = useForwardProps(delegatedProps);
</script>

<template>
    <SelectTrigger
        v-bind="forwarded"
        data-focus-managed
        :class="
            cn(
                't-dropdown-trigger hairline flex h-9 w-full cursor-pointer items-center justify-between rounded-control bg-surface-raised px-3 py-2 text-left font-serif text-sm text-text-primary transition-colors focus-visible:bg-focus-surface disabled:cursor-not-allowed disabled:bg-surface-sunken disabled:text-text-tertiary',
                props.class
            )
        "
    >
        <slot />
        <SelectIcon as-child>
            <AppIcon
                name="chevron-down"
                :class="cn('t-dropdown-chevron h-4 w-4 text-text-secondary', props.iconClass)"
            />
        </SelectIcon>
    </SelectTrigger>
</template>
