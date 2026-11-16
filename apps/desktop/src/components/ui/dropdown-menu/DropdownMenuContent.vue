<script setup lang="ts">
    import { useScrollFade } from '@composables/useScrollFade';
    import {
        DropdownMenuContent,
        type DropdownMenuContentEmits,
        type DropdownMenuContentProps,
        DropdownMenuPortal,
        useForwardPropsEmits,
    } from 'reka-ui';
    import type { HTMLAttributes } from 'vue';
    import { computed, mergeProps, ref, useAttrs } from 'vue';

    import { cn } from '@/lib/utils';

    defineOptions({ inheritAttrs: false });

    interface Props extends DropdownMenuContentProps {
        class?: HTMLAttributes['class'];
        dataContextMenuId?: string;
        portalTarget?: HTMLElement;
        disablePortal?: boolean;
    }

    const attrs = useAttrs();

    const props = withDefaults(defineProps<Props>(), {
        sideOffset: 4,
        class: '',
        disablePortal: false,
    });
    const emits = defineEmits<DropdownMenuContentEmits>();
    const listRef = ref<HTMLElement | null>(null);
    const { scrollFadeStyle } = useScrollFade(listRef);

    const delegatedProps = computed(() => {
        const delegated = { ...props };
        Reflect.deleteProperty(delegated, 'class');
        Reflect.deleteProperty(delegated, 'dataContextMenuId');
        Reflect.deleteProperty(delegated, 'portalTarget');
        Reflect.deleteProperty(delegated, 'disablePortal');
        return delegated;
    });

    const forwarded = useForwardPropsEmits(delegatedProps, emits);
    const forwardedWithAttrs = computed(() => mergeProps(forwarded.value, attrs));
</script>

<template>
    <DropdownMenuPortal :to="props.portalTarget" :disabled="props.disablePortal">
        <DropdownMenuContent
            v-bind="forwardedWithAttrs"
            :data-context-menu-id="props.dataContextMenuId"
            :class="
                cn(
                    'z-popover flex min-w-40 flex-col overflow-hidden rounded-panel bg-popover py-1 text-popover-foreground shadow-popover',
                    't-dropdown',
                    props.class
                )
            "
        >
            <div
                ref="listRef"
                class="min-h-0 overflow-y-auto"
                data-dropdown-list
                data-scroll-fade
                :style="scrollFadeStyle"
            >
                <slot />
            </div>
        </DropdownMenuContent>
    </DropdownMenuPortal>
</template>
