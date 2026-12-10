<!-- Copyright (c) 2026. 千诚. Licensed under GPL v3 -->

<script setup lang="ts">
    defineOptions({
        name: 'UiSecretInput',
    });

    import AppIcon from '@components/AppIcon.vue';
    import type { AppIconName } from '@components/appIconMap';
    import { Button } from '@components/ui/button';
    import type { HTMLAttributes } from 'vue';
    import { computed, ref } from 'vue';

    import { t } from '@/i18n';
    import { cn } from '@/lib/utils';

    import Input from './Input.vue';

    interface Props {
        modelValue: string;
        placeholder?: string;
        disabled?: boolean;
        invalid?: boolean;
        inputClass?: HTMLAttributes['class'];
        inputTestId?: string;
        variant?: 'default' | 'filled';
        id?: string;
        name?: string;
        autocomplete?: string;
    }

    interface Emits {
        (e: 'update:modelValue', value: string): void;
        (e: 'input'): void;
    }

    withDefaults(defineProps<Props>(), {
        placeholder: '',
        disabled: false,
        invalid: false,
        inputClass: '',
        inputTestId: undefined,
        variant: 'default',
        id: undefined,
        name: undefined,
        autocomplete: 'off',
    });

    const emit = defineEmits<Emits>();

    const showSecret = ref(false);
    const visibilityIcon = computed<AppIconName>(() => (showSecret.value ? 'eye-off' : 'eye'));

    const toggleVisibility = () => {
        showSecret.value = !showSecret.value;
    };

    const handleInput = (event: Event) => {
        const target = event.target as HTMLInputElement;
        emit('update:modelValue', target.value);
        emit('input');
    };
</script>

<template>
    <div class="relative">
        <Input
            :id="id"
            :name="name"
            :autocomplete="autocomplete"
            :model-value="modelValue"
            :type="showSecret ? 'text' : 'password'"
            :placeholder="placeholder"
            :disabled="disabled"
            :invalid="invalid"
            :data-testid="inputTestId"
            :variant="variant"
            spellcheck="false"
            :class="cn('pr-10 font-sans tracking-normal', inputClass)"
            @input="handleInput"
        />
        <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            :disabled="disabled"
            :aria-label="showSecret ? t('common.password.hide') : t('common.password.show')"
            :aria-pressed="showSecret"
            class="absolute top-1/2 right-1.5 -translate-y-1/2 text-text-tertiary hover:text-text-secondary"
            @click="toggleVisibility"
        >
            <AppIcon :name="visibilityIcon" class="size-4" />
        </Button>
    </div>
</template>
