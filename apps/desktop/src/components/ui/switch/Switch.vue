<!-- Copyright (c) 2026. 千诚. Licensed under GPL v3 -->

<script setup lang="ts">
    defineOptions({
        name: 'UiSwitch',
    });

    import { SwitchRoot, SwitchThumb } from 'reka-ui';
    import type { HTMLAttributes } from 'vue';
    import { computed } from 'vue';

    import { cn } from '@/lib/utils';

    /*
     * Unified single-geometry tactile toggle (DESIGN.md § 5.5):
     * 36x20px track (h-5 w-9) + 16px thumb (size-4) with 2px inset and 16px travel (translate-x-4).
     * Eliminates legacy three-thumb mismatch and arbitrary translate-x-[18px].
     * Legacy `size` and `tone` props remain accepted for backwards compatibility.
     */
    type SwitchSize = 'sm' | 'md' | 'lg';
    type SwitchTone = 'default' | 'subtle';

    interface Props {
        modelValue?: boolean;
        disabled?: boolean;
        size?: SwitchSize;
        tone?: SwitchTone;
        class?: HTMLAttributes['class'];
        trackClass?: HTMLAttributes['class'];
        thumbClass?: HTMLAttributes['class'];
        id?: string;
    }

    const props = withDefaults(defineProps<Props>(), {
        modelValue: false,
        disabled: false,
        size: 'md',
        tone: 'default',
        class: '',
        trackClass: '',
        thumbClass: '',
        id: undefined,
    });

    const emit = defineEmits<{
        'update:modelValue': [value: boolean];
    }>();

    const trackClasses = computed(() =>
        cn(
            't-toggle-track relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full',
            'data-[state=checked]:bg-control data-[state=unchecked]:bg-control-disabled',
            props.disabled && 'cursor-not-allowed opacity-60',
            props.class,
            props.trackClass
        )
    );

    const thumbClasses = computed(() =>
        cn(
            't-toggle-thumb absolute top-0.5 left-0.5 size-4 rounded-full bg-control-foreground',
            'data-[state=checked]:translate-x-4 data-[state=unchecked]:translate-x-0',
            props.thumbClass
        )
    );

    const handleUpdate = (value: boolean) => {
        emit('update:modelValue', value);
    };
</script>

<template>
    <SwitchRoot
        :id="id"
        data-focus-managed
        :model-value="modelValue"
        :disabled="disabled"
        :class="trackClasses"
        @update:model-value="handleUpdate"
    >
        <SwitchThumb :class="thumbClasses" />
    </SwitchRoot>
</template>

<style scoped>
    :focus-visible .t-toggle-thumb {
        background-color: var(--color-focus-surface);
    }
</style>
