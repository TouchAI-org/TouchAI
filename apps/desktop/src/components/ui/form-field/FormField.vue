<!-- Copyright (c) 2026. 千诚. Licensed under GPL v3 -->

<script setup lang="ts">
    defineOptions({
        name: 'UiFormField',
    });

    import AppIcon from '@components/AppIcon.vue';
    import { Tooltip } from '@components/ui/tooltip';
    import type { HTMLAttributes } from 'vue';
    import { computed } from 'vue';

    import { cn } from '@/lib/utils';

    /*
     * Channel 2A controlled field validation (DESIGN.md § 4.1):
     * Never renders a standalone red error text line below the input.
     * Instead passes `invalid` to the control and mounts a trailing 14px solid-circle
     * terracotta-cinnabar alert icon button with a matte Warm Paper Tooltip (0.0px layout shift).
     */
    interface Props {
        label?: string;
        htmlFor?: string;
        hint?: string;
        error?: string;
        required?: boolean;
        class?: HTMLAttributes['class'];
    }

    const props = withDefaults(defineProps<Props>(), {
        label: undefined,
        htmlFor: undefined,
        hint: undefined,
        error: undefined,
        required: false,
        class: '',
    });

    const hasError = computed(() => Boolean(props.error?.trim()));
</script>

<template>
    <div data-slot="form-field" :class="cn('flex min-w-0 flex-col gap-1.5', props.class)">
        <div v-if="label || $slots.label || hint" class="flex items-baseline justify-between gap-2">
            <label
                v-if="label || $slots.label"
                :for="htmlFor"
                class="text-compact font-medium text-text-heading"
            >
                <slot name="label">{{ label }}</slot>
                <span v-if="required" class="ml-0.5 text-text-tertiary" aria-hidden="true">*</span>
            </label>
            <span v-if="hint" class="text-caption text-text-tertiary">
                {{ hint }}
            </span>
        </div>

        <div class="relative flex min-w-0 items-center">
            <div class="min-w-0 flex-1">
                <slot :invalid="hasError" />
            </div>

            <Tooltip v-if="hasError" as-child :text="error" side="top">
                <button
                    type="button"
                    role="alert"
                    data-slot="field-error-trigger"
                    :aria-label="error"
                    class="t-press absolute top-1/2 right-2 inline-flex size-7 -translate-y-1/2 items-center justify-center rounded-full text-status-danger outline-none hover:bg-status-danger-surface focus-visible:bg-focus-surface"
                >
                    <AppIcon name="alert-circle" class="size-3.5" />
                    <span class="sr-only">{{ error }}</span>
                </button>
            </Tooltip>
        </div>
    </div>
</template>
