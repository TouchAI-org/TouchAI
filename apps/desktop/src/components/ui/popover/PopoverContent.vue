<!-- Copyright (c) 2026. 千诚. Licensed under GPL v3 -->

<script setup lang="ts">
    defineOptions({
        name: 'UiPopoverContent',
        inheritAttrs: false,
    });

    import {
        PopoverContent,
        type PopoverContentEmits,
        type PopoverContentProps,
        PopoverPortal,
        useForwardPropsEmits,
    } from 'reka-ui';
    import type { HTMLAttributes } from 'vue';
    import { computed } from 'vue';

    import { cn } from '@/lib/utils';

    interface Props extends PopoverContentProps {
        class?: HTMLAttributes['class'];
    }

    const props = withDefaults(defineProps<Props>(), {
        align: 'start',
        sideOffset: 4,
        class: '',
    });

    const emits = defineEmits<PopoverContentEmits>();

    const delegatedProps = computed(() => {
        const delegated = { ...props };
        Reflect.deleteProperty(delegated, 'class');
        return delegated;
    });

    const forwarded = useForwardPropsEmits(delegatedProps, emits);
</script>

<template>
    <PopoverPortal>
        <PopoverContent
            v-bind="{ ...forwarded, ...$attrs }"
            :class="
                cn(
                    't-dropdown hairline z-popover overflow-hidden rounded-panel bg-popover text-popover-foreground shadow-popover',
                    props.class
                )
            "
        >
            <slot />
        </PopoverContent>
    </PopoverPortal>
</template>
