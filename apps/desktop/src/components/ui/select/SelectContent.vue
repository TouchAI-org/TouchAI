<script setup lang="ts">
    import {
        SelectContent,
        type SelectContentEmits,
        type SelectContentProps,
        SelectPortal,
        SelectViewport,
        useForwardPropsEmits,
    } from 'reka-ui';
    import type { HTMLAttributes } from 'vue';
    import { computed, useAttrs } from 'vue';

    import { cn } from '@/lib/utils';

    defineOptions({
        inheritAttrs: false,
    });

    interface Props extends SelectContentProps {
        class?: HTMLAttributes['class'];
        disablePortal?: boolean;
    }

    const props = withDefaults(defineProps<Props>(), {
        class: '',
        position: 'popper',
        side: 'bottom',
        align: 'start',
        sideOffset: 4,
        avoidCollisions: true,
        disablePortal: false,
    });

    const emits = defineEmits<SelectContentEmits>();
    const attrs = useAttrs();

    const delegatedProps = computed(() => {
        const delegated = { ...props };
        Reflect.deleteProperty(delegated, 'class');
        Reflect.deleteProperty(delegated, 'disablePortal');
        return delegated;
    });

    const forwarded = useForwardPropsEmits(delegatedProps, emits);
    const contentProps = computed(() => ({
        ...forwarded.value,
        ...attrs,
    }));
</script>

<template>
    <SelectPortal :disabled="disablePortal">
        <SelectContent
            v-bind="contentProps"
            :style="{ maxHeight: 'var(--reka-select-content-available-height)' }"
            :class="
                cn(
                    'hairline relative z-popover flex min-w-32 flex-col overflow-hidden rounded-panel bg-popover p-1.5 font-serif text-popover-foreground shadow-popover',
                    't-dropdown',
                    props.class
                )
            "
        >
            <SelectViewport
                class="flex min-h-0 flex-col gap-1 [&>*]:shrink-0"
                data-scrollbar="hidden"
                data-dropdown-list
            >
                <slot />
            </SelectViewport>
        </SelectContent>
    </SelectPortal>
</template>
